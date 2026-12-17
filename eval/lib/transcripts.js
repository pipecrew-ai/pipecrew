/**
 * Subagent transcripts of a run (ADR-006 § 10).
 *
 * A run's checkpoints carry its session id(s). Claude Code keeps each session at
 * ~/.claude/projects/{dir}/{session}.jsonl, and each subagent it dispatched at
 * {session}/subagents/agent-{id}.jsonl (+ agent-{id}.meta.json with agentType).
 * Only dispatches that start inside the run's window (run_start → run_end) belong to it.
 *
 * Read-only; results are cached per run. Missing transcripts → [] (never an error).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const cache = new Map();
const infoCache = new Map();

const readLines = file => {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const out = [];
  for (const l of text.split(/\r?\n/)) {
    if (!l) continue;
    try { out.push(JSON.parse(l)); } catch { /* EC-5: skip non-JSON */ }
  }
  return out;
};

const textOf = content => {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter(c => c && c.type === 'text').map(c => c.text || '').join('\n');
};

/** Session ids and window from a run's checkpoints. */
function runInfo(run) {
  if (infoCache.has(run.dir)) return infoCache.get(run.dir);
  const ids = new Set();
  let start = null, end = null;
  for (const ev of readLines(path.join(run.dir, 'checkpoints.jsonl'))) {
    if (ev.session_id) ids.add(ev.session_id);
    if (ev.event === 'run_start' && !start) start = ev.ts;
    if (ev.event === 'run_end') end = ev.ts;
  }
  const info = { ids: [...ids], start: start ? Date.parse(start) : null, end: end ? Date.parse(end) : null };
  infoCache.set(run.dir, info);
  return info;
}

function findSession(id, projectsDir) {
  let dirs;
  try { dirs = fs.readdirSync(projectsDir); } catch { return null; }
  for (const d of dirs) {
    const f = path.join(projectsDir, d, `${id}.jsonl`);
    if (fs.existsSync(f)) return f;
  }
  return null;
}

/** Parse one subagent transcript (pure over lines + meta). */
function parseDispatch(lines, meta = {}, file = '') {
  const agentType = meta.agentType || '';
  const firstTs = (lines.find(l => l.timestamp) || {}).timestamp || null;
  const firstUser = lines.find(l => l.type === 'user' && l.message);
  const toolCalls = [];
  let final = '';
  const written = [];
  // Tool results come back in user lines; "No such tool available" = the harness refused the call.
  const refusedIds = new Set();
  for (const l of lines) {
    if (l.type !== 'user' || !l.message || !Array.isArray(l.message.content)) continue;
    for (const c of l.message.content) {
      if (c.type !== 'tool_result') continue;
      const t = typeof c.content === 'string' ? c.content : JSON.stringify(c.content || '');
      if (c.is_error && /No such tool available/.test(t)) refusedIds.add(c.tool_use_id);
    }
  }
  let handback = null;
  for (const l of lines) {
    if (l.type !== 'assistant' || !l.message || !Array.isArray(l.message.content)) continue;
    for (const c of l.message.content) {
      if (c.type === 'tool_use') {
        toolCalls.push({ name: c.name, input: c.input || {}, refused: refusedIds.has(c.id) });
        const inp = c.input || {};
        for (const k of ['content', 'new_string']) if (typeof inp[k] === 'string') written.push(inp[k]);
        // Background subagents return their answer through this tool, not a final text message.
        if (c.name === 'SubagentHandback' && typeof inp.message === 'string') handback = inp.message;
      }
    }
    const t = textOf(l.message.content);
    if (t.trim()) final = t;
  }
  if (handback !== null) final = handback;
  return {
    agentType,
    name: agentType.replace(/^pipecrew:/, ''),
    file: path.basename(file),
    ts: firstTs,
    prompt: firstUser ? textOf(firstUser.message.content) : '',
    toolCalls,
    final,
    written: written.join('\n'),
  };
}

/**
 * Does another run own this dispatch? One session can host several runs at once (a /deliver
 * started inside a longer /test-and-fix). A dispatch belongs to the innermost run whose window
 * contains it: same session, latest start. (#136)
 */
function ownedByInnerRun(run, t, sessionId, others) {
  if (t === null) return false;
  const self = runInfo(run);
  for (const o of others) {
    if (!o || o.dir === run.dir) continue;
    const oi = runInfo(o);
    if (!oi.ids.includes(sessionId) || oi.start === null) continue;
    const oEnd = oi.end === null ? Infinity : oi.end;
    if (t < oi.start || t > oEnd) continue;
    if (self.start === null || oi.start > self.start) return true;
  }
  return false;
}

/**
 * Every subagent dispatch in a run's window.
 * opts.claudeHome overrides ~/.claude (tests).
 * opts.allRuns: every run being evaluated — a dispatch that falls inside a run nested in this
 * one (same session, later start) is left to that run.
 */
function subagentsFor(run, opts = {}) {
  const others = opts.allRuns || [];
  const key = `${run.dir}|${opts.claudeHome || ''}|${others.length}`;
  if (cache.has(key)) return cache.get(key);
  const projectsDir = path.join(opts.claudeHome || path.join(os.homedir(), '.claude'), 'projects');
  const { ids, start, end } = runInfo(run);
  const out = [];
  for (const id of ids) {
    const session = findSession(id, projectsDir);
    if (!session) continue;
    const dir = path.join(session.replace(/\.jsonl$/i, ''), 'subagents');
    let files = [];
    try { files = fs.readdirSync(dir).filter(f => /^agent-.*\.jsonl$/.test(f)).sort(); } catch { continue; }
    for (const f of files) {
      let meta = {};
      try { meta = JSON.parse(fs.readFileSync(path.join(dir, f.replace(/\.jsonl$/, '.meta.json')), 'utf8')); } catch { /* none */ }
      const d = parseDispatch(readLines(path.join(dir, f)), meta, f);
      const t = d.ts ? Date.parse(d.ts) : null;
      if (t !== null && start !== null && t < start) continue;
      if (t !== null && end !== null && t > end) continue;
      if (ownedByInnerRun(run, t, id, others)) continue;
      out.push({ ...d, run: run.id });
    }
  }
  cache.set(key, out);
  return out;
}

module.exports = { subagentsFor, parseDispatch, runInfo };
