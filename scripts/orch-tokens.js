#!/usr/bin/env node
'use strict';
/**
 * orch-tokens.js — deterministically compute a run's ORCHESTRATOR (main-loop)
 * token overhead by summing the session transcript's own assistant usage.
 *
 * WHY: the old `orch_checkpoint` mechanism asked the orchestrator to
 * byte-offset-diff its own session JSONL inline and subtract agent tokens —
 * too complex, so it was skipped (real runs emit EMPTY orch_checkpoints → the
 * site-view always showed 0 orchestrator overhead, under-reporting total run
 * cost by the orchestrator's 20-40% share).
 *
 * The orchestrator's tokens (loading skills, reading files/specs, scratchpad
 * updates, approval gates, and reading agent RESULTS) are exactly the
 * `message.usage` on the session's own `assistant` lines. Sub-agent tokens live
 * in SEPARATE transcripts (`subagents/agent-*.jsonl`), so they are NOT in the
 * parent session's usage — **no subtraction is needed**. So orchestrator
 * overhead = sum of the session's assistant `message.usage`. Deterministic,
 * one pass, no LLM math.
 *
 * Headline `total` = input + output + cacheCreate (the new tokens generated).
 * cache-read is tracked but excluded from `total` — it counts re-reads of the
 * growing context every turn and would dwarf the new-token count. It is NOT
 * excluded from `costUSD`: cache reads bill at the cache-read rate and are the
 * dominant token class on long orchestrator sessions, so every costUSD figure
 * here sums all four fields (in + out + cacheWrite + cacheRead) at per-model
 * list rates. Never use `total` as a cost basis — use `costUSD`.
 *
 * costUSD is null (unmeasured, not zero) when the model id is unknown to the
 * pricing table or the agent's sub-transcript is absent. Consumers must report
 * "unmeasured", never fabricate an estimate. When any model is unpriced, the
 * output carries `warnings[]` + `totals.unmeasuredModels[]`, and
 * `totals.measuredCostUSD` still reports the priced portion so a stale rate
 * card never blanks the whole run.
 *
 * Rates come from scripts/pricing.json (data file — update it on price/model
 * changes, no code edit needed); `--pricing=<json>` overrides it, and the
 * baked-in DEFAULT_PRICING is the last-resort fallback.
 *
 * Cache dynamics: `orchestrator.windowEstimate` is the last assistant turn's
 * input+cacheRead+cacheCreate (≈ the current context window), and
 * `rewarmFactor` = cacheCreate / windowEstimate — how many times the window
 * was re-written into the prompt cache after >TTL idle waits.
 *
 * Usage:
 *   node orch-tokens.js --session=<id|path>   # id resolved under ~/.claude/projects
 *   node orch-tokens.js --run-dir=<dir>       # the run's own session (run_start.session_id), clipped to
 *                                             # run_start.ts → run_end.ts; adds statsCache staleness
 *                                             # (--no-clip: whole transcript; --stats-cache=<path>)
 *   node orch-tokens.js --run-dir=<dir> --window  # minimal {windowTokens, assistantTurns, model} for in-run gates
 *   node orch-tokens.js --input=<lines.json>  # offline test hook (array of transcript lines)
 *   node orch-tokens.js --pricing=<json>      # override rates: {"opus": {"input":5,"output":25,"cacheWrite":6.25,"cacheRead":0.5}, ...}
 *   (--projects-dir overrides ~/.claude/projects. Session precedence: --session → --run-dir's
 *    run_start.session_id → $CLAUDE_CODE_SESSION_ID)
 *
 * Exit 0 success · 1 could not resolve the session JSONL. Zero dependencies.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

function arg(name) {
  const p = `--${name}=`;
  const a = process.argv.find((x) => x.startsWith(p));
  return a ? a.slice(p.length) : null;
}

function defaultProjectsDir() {
  return path.join(os.homedir(), '.claude', 'projects');
}

// Resolve a session id (or a direct path) to its transcript JSONL.
function resolveSessionJsonl(session, projectsDir) {
  if (!session) return null;
  if (session.endsWith('.jsonl') || session.includes('/') || session.includes('\\')) {
    return fs.existsSync(session) ? session : null;
  }
  const base = projectsDir || defaultProjectsDir();
  let dirs;
  try { dirs = fs.readdirSync(base); } catch (_) { return null; }
  for (const d of dirs) {
    const f = path.join(base, d, session + '.jsonl');
    if (fs.existsSync(f)) return f;
  }
  return null;
}

// Pure core: sum orchestrator assistant usage from parsed transcript lines.
// Also buckets per model id (`byModel`) so cost can be computed at the right rate.
function orchFromLines(lines) {
  const t = { input: 0, output: 0, cacheCreate: 0, cacheRead: 0, assistantTurns: 0, byModel: {} };
  let last = null;
  for (const o of Array.isArray(lines) ? lines : []) {
    if (!o || o.type !== 'assistant' || !o.message || !o.message.usage) continue;
    const u = o.message.usage;
    const inp = u.input_tokens || 0;
    const out = u.output_tokens || 0;
    const cw = u.cache_creation_input_tokens || 0;
    const cr = u.cache_read_input_tokens || 0;
    t.input += inp;
    t.output += out;
    t.cacheCreate += cw;
    t.cacheRead += cr;
    t.assistantTurns += 1;
    const m = o.message.model || 'unknown';
    const b = t.byModel[m] || (t.byModel[m] = { input: 0, output: 0, cacheCreate: 0, cacheRead: 0 });
    b.input += inp; b.output += out; b.cacheCreate += cw; b.cacheRead += cr;
    last = { inp, cw, cr, model: m };
  }
  t.total = t.input + t.output + t.cacheCreate;
  // The last turn's prompt side ≈ the current context window (everything the
  // final request carried, however it was billed).
  t.windowEstimate = last ? last.inp + last.cw + last.cr : 0;
  t.lastModel = last ? last.model : null;
  t.rewarmFactor = t.windowEstimate > 0
    ? Math.round((t.cacheCreate / t.windowEstimate) * 10) / 10
    : null;
  return t;
}

// $ per 1M tokens, keyed by a substring of the model id — first match wins.
// Baked-in fallback only: scripts/pricing.json is the editable source of truth
// (same array shape); --pricing=<json path> overrides both.
const DEFAULT_PRICING = [
  ['fable', { input: 10, output: 50, cacheWrite: 12.5, cacheRead: 1 }],
  ['mythos', { input: 10, output: 50, cacheWrite: 12.5, cacheRead: 1 }],
  ['opus', { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 }],
  ['sonnet', { input: 3, output: 15, cacheWrite: 3.75, cacheRead: 0.3 }],
  ['haiku', { input: 1, output: 5, cacheWrite: 1.25, cacheRead: 0.1 }],
];

// Effective rate card when the caller passes none: pricing.json beside this
// script (a data change, not a script edit), else DEFAULT_PRICING.
// Read + parse a pricing JSON file. Strips a UTF-8 BOM first — Windows
// editors and PowerShell redirects add one, and JSON.parse rejects it.
function parsePricingFile(file) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
  return Array.isArray(raw) ? raw : Object.entries(raw);
}

let cachedPricing;
function loadPricing() {
  if (cachedPricing !== undefined) return cachedPricing;
  try {
    const arr = parsePricingFile(path.join(__dirname, 'pricing.json'));
    cachedPricing = arr.length ? arr : DEFAULT_PRICING;
  } catch (_) {
    cachedPricing = DEFAULT_PRICING;
  }
  return cachedPricing;
}

function rateFor(model, pricing) {
  const m = String(model || '').toLowerCase();
  for (const [key, rate] of pricing || DEFAULT_PRICING) {
    if (m.includes(key)) return rate;
  }
  return null; // unknown model → cost is unmeasured, never guessed
}

// Dollar cost of a byModel bucket map. cache-read IS included (at its own
// rate) — it dominates long sessions. Returns { usd, unmeasured, unmatchedModels }
// where unmeasured=true means at least one bucket had no pricing match.
function costFromByModel(byModel, pricing) {
  let usd = 0;
  const unmatchedModels = [];
  for (const model of Object.keys(byModel || {})) {
    const u = byModel[model];
    const r = rateFor(model, pricing);
    if (!r) { unmatchedModels.push(model); continue; }
    usd += (u.input * r.input + u.output * r.output + u.cacheCreate * r.cacheWrite + u.cacheRead * r.cacheRead) / 1e6;
  }
  return { usd: Math.round(usd * 10000) / 10000, unmeasured: unmatchedModels.length > 0, unmatchedModels };
}

// Per-agent tokens/duration from the session transcript. Each Agent/Task
// dispatch pairs to its tool_result's `toolUseResult` (totalTokens /
// totalDurationMs) — metadata the orchestrator model CANNOT see, so it's
// derived here. Returns [{ subagentType, description, tokens, durationMs, agentId }].
function agentsFromLines(lines) {
  const byId = new Map();
  for (const o of Array.isArray(lines) ? lines : []) {
    if (!o) continue;
    if (o.type === 'assistant' && o.message && Array.isArray(o.message.content)) {
      for (const c of o.message.content) {
        if (c && c.type === 'tool_use' && (c.name === 'Agent' || c.name === 'Task') && c.id) {
          byId.set(c.id, {
            subagentType: (c.input && c.input.subagent_type) || 'agent',
            description: (c.input && c.input.description) || '',
            tokens: null, durationMs: null, agentId: null,
          });
        }
      }
    } else if (o.type === 'user' && o.message && Array.isArray(o.message.content)) {
      const tur = o.toolUseResult;
      for (const c of o.message.content) {
        if (!c || c.type !== 'tool_result' || !byId.has(c.tool_use_id)) continue;
        const a = byId.get(c.tool_use_id);
        // Synchronous agents: totals are on the tool_result line's toolUseResult.
        if (tur) {
          if (typeof tur.totalTokens === 'number') a.tokens = tur.totalTokens;
          if (typeof tur.totalDurationMs === 'number') a.durationMs = tur.totalDurationMs;
          if (tur.agentId) a.agentId = tur.agentId;
        }
        // Async agents: the inline result is a launch ack carrying "agentId: X";
        // capture it so we can read the sub-agent transcript for its tokens.
        if (!a.agentId) {
          const txt = typeof c.content === 'string' ? c.content
            : (Array.isArray(c.content) ? c.content.map((b) => (b && b.text) || '').join(' ') : '');
          const m = txt.match(/agentId:\s*([A-Za-z0-9]+)/);
          if (m) a.agentId = m[1];
        }
      }
    }
  }
  // Keep any agent we can attribute — has tokens, or an agentId to look up.
  return [...byId.values()].filter((a) => a.tokens != null || a.durationMs != null || a.agentId);
}

// One transcript read → orchestrator overhead, the per-agent list, and run
// totals. Every agent with a resolvable sub-transcript under
// {session}/subagents/agent-{agentId}.jsonl gets its full 4-field `usage`
// breakdown (incl. cacheRead + byModel) and a `costUSD`; agents whose
// transcript is absent keep `usage` undefined and `costUSD` null — the
// consumer reports those as unmeasured, never estimated.
function sessionSummaryFromFile(sessionJsonl, pricing, opts = {}) {
  const out = summaryFromSources([{ jsonl: sessionJsonl, window: opts.window }], pricing);
  if (!out) return null;
  if (opts.window) out.window = { start: opts.window.start || null, end: opts.window.end || null, clipped: out.clipped };
  delete out.clipped;
  return out;
}

// Sum one run across several (session transcript, time window) sources — a run
// resumed in a new Claude Code session spans more than one transcript. Lines are
// concatenated in source order, so orchestrator windowEstimate reflects the last
// session. Null when no source transcript is readable.
function summaryFromSources(sources, pricing) {
  const rates = pricing || loadPricing();
  const lines = [];
  const agents = [];
  let clipped = 0;
  let readable = 0;
  for (const src of sources) {
    let text;
    try { text = fs.readFileSync(src.jsonl, 'utf8'); } catch (_) { continue; }
    readable++;
    const parsed = [];
    for (const l of text.split(/\r?\n/)) { const s = l.trim(); if (!s) continue; try { parsed.push(JSON.parse(s)); } catch (_) {} }
    const c = clipLines(parsed, src.window);
    clipped += c.clipped;
    for (const l of c.lines) lines.push(l);
    const subDir = path.join(String(src.jsonl).replace(/\.jsonl$/i, ''), 'subagents');
    for (const a of agentsFromLines(c.lines)) agents.push(Object.assign(a, { _subDir: subDir }));
  }
  if (!readable) return null;
  const orch = orchFromLines(lines);
  const unmatched = new Set();
  for (const a of agents) {
    a.costUSD = null;
    const subDir = a._subDir;
    delete a._subDir;
    if (!a.agentId) continue;
    try {
      const sub = fs.readFileSync(path.join(subDir, 'agent-' + a.agentId + '.jsonl'), 'utf8');
      const sl = [];
      for (const l of sub.split(/\r?\n/)) { const s = l.trim(); if (!s) continue; try { sl.push(JSON.parse(s)); } catch (_) {} }
      const st = orchFromLines(sl);            // the sub-agent's own assistant usage = its token cost
      if (st.assistantTurns) {
        a.usage = st;
        const c = costFromByModel(st.byModel, rates);
        a.costUSD = c.unmeasured ? null : c.usd;
        for (const m of c.unmatchedModels) unmatched.add(m);
      }
      if (a.tokens == null && st.total) a.tokens = st.total;
    } catch (_) { /* transcript absent (older/cleaned run) — leave unmeasured */ }
  }
  const oc = costFromByModel(orch.byModel, rates);
  orch.costUSD = oc.unmeasured ? null : oc.usd;
  for (const m of oc.unmatchedModels) unmatched.add(m);
  // Run totals. costUSD stays null when ANY orchestrator model is unpriced
  // (never fabricate a complete-looking figure); measuredCostUSD always
  // reports the priced portion so a stale rate card can't blank the run.
  const measured = agents.filter((a) => a.usage);
  const agentCost = measured.reduce((s, a) => s + (a.costUSD || 0), 0);
  const measuredCost = Math.round((oc.usd + agentCost) * 10000) / 10000;
  const totals = {
    newTokens: orch.total + agents.reduce((s, a) => s + (a.usage ? a.usage.total : (a.tokens || 0)), 0),
    cacheReadTokens: orch.cacheRead + measured.reduce((s, a) => s + a.usage.cacheRead, 0),
    costUSD: orch.costUSD == null ? null : Math.round((orch.costUSD + agentCost) * 10000) / 10000,
    measuredCostUSD: measuredCost,
    unmeasuredModels: [...unmatched],
    agentsWithUsage: measured.length,
    agentsTotal: agents.length,
  };
  if (totals.costUSD != null && totals.costUSD > 0) {
    totals.orchestratorCostShare = Math.round((orch.costUSD / totals.costUSD) * 1000) / 1000;
  }
  const warnings = [...unmatched].map((m) =>
    `rate card has no entry for "${m}" — cost unmeasured; update scripts/pricing.json or pass --pricing=<file>`);
  return { orch, agents, totals, warnings, clipped };
}

// Keep only transcript lines whose `timestamp` falls inside [start, end].
// Lines without a parseable timestamp are kept. A null bound is open.
function clipLines(lines, window) {
  if (!window || (!window.start && !window.end)) return { lines, clipped: 0 };
  const lo = window.start ? Date.parse(window.start) : -Infinity;
  const hi = window.end ? Date.parse(window.end) : Infinity;
  const kept = [];
  let clipped = 0;
  for (const o of lines) {
    const t = o && typeof o.timestamp === 'string' ? Date.parse(o.timestamp) : NaN;
    if (Number.isNaN(t) || (t >= lo && t <= hi)) kept.push(o);
    else clipped++;
  }
  return { lines: kept, clipped };
}

function readEvents(runDir) {
  const out = [];
  try {
    for (const l of fs.readFileSync(path.join(runDir, 'checkpoints.jsonl'), 'utf8').split(/\r?\n/)) {
      const s = l.trim();
      if (!s) continue;
      try { out.push(JSON.parse(s)); } catch (_) {}
    }
  } catch (_) {}
  return out;
}

// The run's overall time window: first run_start.ts → run_end.ts, where the end
// is set only when run_end is the LAST event (a run paused with run_end
// resumed_later and then resumed is still open).
function readRunWindow(runDir) {
  const ev = readEvents(runDir);
  const w = { start: null, end: null };
  for (const e of ev) if (e.event === 'run_start' && e.ts) { w.start = e.ts; break; }
  const last = ev[ev.length - 1];
  if (last && last.event === 'run_end' && last.ts) w.end = last.ts;
  return w;
}

// Split a run into session segments — one per stretch of work in one Claude
// Code session. A segment starts at run_start, after a run_end (pause, e.g.
// resumed_later), or at any event whose session_id differs from the current
// segment's (a resume in a new session records it on its phase_start). A
// segment ends at a run_end or where the next segment begins; the final
// segment is open (end null) when the run has not ended.
// Returns [{ session|null, start, end|null }].
function readRunSegments(runDir) {
  const segs = [];
  let cur = null;
  let lastSession = null;
  let prevTs = null;
  for (const e of readEvents(runDir)) {
    const sid = e.session_id || e.sessionId || null;
    if (!cur) {
      cur = { session: sid || lastSession, start: e.ts || prevTs, end: null };
    } else if (sid && cur.session && sid !== cur.session) {
      cur.end = prevTs;
      segs.push(cur);
      cur = { session: sid, start: e.ts || prevTs, end: null };
    } else if (sid && !cur.session) {
      cur.session = sid;
    }
    if (sid) lastSession = sid;
    if (e.ts) prevTs = e.ts;
    if (e.event === 'run_end') {
      cur.end = e.ts || prevTs;
      segs.push(cur);
      cur = null;
    }
  }
  if (cur) segs.push(cur);
  return segs;
}

// Is ~/.claude/stats-cache.json older than the run? Null when the file is
// missing or unreadable.
function statsCacheStaleness(statsPath, runStartIso) {
  let j;
  try { j = JSON.parse(fs.readFileSync(statsPath, 'utf8')); } catch (_) { return null; }
  const last = typeof j.lastComputedDate === 'string' ? j.lastComputedDate : null;
  const runDate = runStartIso ? String(runStartIso).slice(0, 10) : null;
  return { path: statsPath, lastComputedDate: last, stale: !!(last && runDate && last < runDate) };
}

// Read the session id a run recorded in its run_start checkpoint (if any).
function readSessionIdFromRunDir(runDir) {
  try {
    const cp = fs.readFileSync(path.join(runDir, 'checkpoints.jsonl'), 'utf8').split(/\r?\n/);
    for (const l of cp) {
      const s = l.trim();
      if (!s) continue;
      let e;
      try { e = JSON.parse(s); } catch (_) { continue; }
      if (e.event === 'run_start' && (e.session_id || e.sessionId)) return e.session_id || e.sessionId;
    }
  } catch (_) {}
  return null;
}

// Compute orchestrator overhead for a session JSONL path.
function computeFromFile(sessionJsonl, opts = {}) {
  let text;
  try { text = fs.readFileSync(sessionJsonl, 'utf8'); } catch (_) { return null; }
  const lines = [];
  for (const l of text.split(/\r?\n/)) {
    const s = l.trim();
    if (!s) continue;
    try { lines.push(JSON.parse(s)); } catch (_) { /* skip partial */ }
  }
  return orchFromLines(clipLines(lines, opts.window).lines);
}

module.exports = {
  resolveSessionJsonl,
  orchFromLines,
  agentsFromLines,
  sessionSummaryFromFile,
  readSessionIdFromRunDir,
  readRunWindow,
  readRunSegments,
  summaryFromSources,
  clipLines,
  statsCacheStaleness,
  computeFromFile,
  defaultProjectsDir,
  DEFAULT_PRICING,
  loadPricing,
  rateFor,
  costFromByModel,
};

if (require.main === module) {
  const input = arg('input');
  if (input != null) {
    const parsed = JSON.parse(fs.readFileSync(input, 'utf8'));
    process.stdout.write(JSON.stringify(orchFromLines(Array.isArray(parsed) ? parsed : parsed.lines), null, 2));
    process.exit(0);
  }
  // Precedence: explicit --session → the sessions the run recorded (run_start,
  // plus a phase_start session_id on each resume in a new session) → the current
  // session, only for a still-open segment with nothing recorded. A finished
  // segment with no recorded session is never measured from an unrelated session;
  // if nothing resolves, exit 1 so consumers use legacy tokens.
  const runDir = arg('run-dir');
  const projectsDir = arg('projects-dir');
  const noClip = process.argv.includes('--no-clip');
  const runWindow = runDir ? readRunWindow(runDir) : null;
  const sources = [];
  const unresolved = [];
  if (arg('session') || !runDir) {
    const jsonl = resolveSessionJsonl(arg('session') || process.env.CLAUDE_CODE_SESSION_ID, projectsDir);
    if (jsonl) sources.push({ jsonl, window: runDir && !noClip ? runWindow : null });
  } else {
    const segs = readRunSegments(runDir);
    segs.forEach((seg, i) => {
      const open = i === segs.length - 1 && seg.end == null;
      const sid = seg.session || (open ? process.env.CLAUDE_CODE_SESSION_ID : null);
      const jsonl = resolveSessionJsonl(sid, projectsDir);
      if (!jsonl) { unresolved.push(seg); return; }
      if (noClip && sources.some((s) => s.jsonl === jsonl)) return;
      sources.push({ jsonl, session: sid, window: noClip ? null : { start: seg.start, end: seg.end } });
    });
  }
  if (!sources.length) {
    console.error('orch-tokens: could not resolve the session JSONL — pass --session=<id|path>, ensure $CLAUDE_CODE_SESSION_ID is set, or that run_start recorded session_id.');
    process.exit(1);
  }
  const jsonl = sources[sources.length - 1].jsonl;
  if (process.argv.includes('--window')) {
    // Minimal mode for in-run phase gates: the CURRENT (last) session's window
    // estimate only, no pricing, no sub-transcript reads.
    const t = computeFromFile(jsonl, { window: sources[sources.length - 1].window });
    process.stdout.write(JSON.stringify({
      windowTokens: t ? t.windowEstimate : 0,
      assistantTurns: t ? t.assistantTurns : 0,
      model: t ? t.lastModel : null,
    }, null, 2));
    process.exit(0);
  }
  let pricing = null;
  const pricingPath = arg('pricing');
  if (pricingPath) pricing = parsePricingFile(pricingPath);
  const summary = summaryFromSources(sources, pricing);
  for (const w of summary.warnings) console.error(`orch-tokens: RATE CARD STALE — ${w}`);
  for (const seg of unresolved) {
    const w = `session segment ${seg.start || '?'} → ${seg.end || 'open'} (session ${seg.session || 'not recorded'}) has no readable transcript — its tokens are unmeasured`;
    summary.warnings.push(w);
    console.error(`orch-tokens: ${w}`);
  }
  let statsCache;
  if (runDir) {
    const sp = arg('stats-cache') || path.join(os.homedir(), '.claude', 'stats-cache.json');
    statsCache = statsCacheStaleness(sp, runWindow && runWindow.start);
    if (statsCache && statsCache.stale) {
      const w = `stats-cache.json last computed ${statsCache.lastComputedDate}, before this run started (${runWindow.start.slice(0, 10)}) — daily budget figures are stale; do not present them as today's`;
      summary.warnings.push(w);
      console.error(`orch-tokens: ${w}`);
    }
  }
  process.stdout.write(JSON.stringify({
    session: path.basename(String(jsonl), '.jsonl'),
    sessions: sources.map((s) => ({
      session: path.basename(String(s.jsonl), '.jsonl'),
      start: s.window ? s.window.start || null : null,
      end: s.window ? s.window.end || null : null,
    })),
    window: runDir && !noClip ? { start: runWindow.start, end: runWindow.end, clipped: summary.clipped } : null,
    statsCache: statsCache === undefined ? undefined : statsCache,
    orchestrator: summary.orch,
    agents: summary.agents,
    totals: summary.totals,
    warnings: summary.warnings,
    note: 'costUSD sums input+output+cacheWrite+cacheRead at per-model rates; total excludes cacheRead (new-token count, NOT a cost basis). null costUSD = unmeasured (unknown model or absent sub-transcript) — report as unmeasured, never estimate; totals.measuredCostUSD is the priced portion. windowEstimate ≈ current context window; rewarmFactor = cacheCreate / windowEstimate (TTL re-warms of unchanged content).',
  }, null, 2));
  process.exit(0);
}
