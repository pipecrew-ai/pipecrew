/**
 * The ai-check judge (ADR-006 § 3; slice 2). One pinned model so verdicts stay comparable.
 *
 * judge() builds a prompt from the card's promise, the check's pass_when rubric and the run's
 * evidence files, runs `claude -p` with every tool off, and parses a verdict. The runner
 * (`runner`) is injectable for tests — the default spawns the real CLI (costs tokens).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const JUDGE_MODEL = 'claude-sonnet-5-5'; // decided 2026-12-05 (ADR-006 open question 2)
const MAX_FILE_BYTES = 60 * 1024;
const MAX_FILES = 20;
const VERDICTS = ['pass', 'warn', 'fail', 'info'];

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['verdict', 'summary', 'reason', 'evidence'],
  properties: {
    verdict: { enum: VERDICTS },
    summary: { type: 'string' },
    reason: { type: 'string' },
    evidence: { type: 'array', items: { type: 'string' } },
  },
};

const SYSTEM = [
  'You are a strict evaluator of a software tool\'s run artifacts.',
  'Judge ONLY against the rubric, using ONLY the files given. Do not assume anything not in the files.',
  'Verdicts: pass = the rubric holds; fail = it clearly does not; warn = partly, or a likely problem;',
  'info = the files don\'t contain enough to decide.',
  'Reply with JSON only: {"verdict","summary" (one line),"reason" (why, for anything but pass),',
  '"evidence" (short "file:line" pointers)}.',
].join(' ');

/** Expand evidence entries (run-relative; * and ** globs) into existing files, capped. */
function evidenceFiles(runDir, patterns, max = MAX_FILES) {
  const all = [];
  const walk = (d, rel) => {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(d, e.name), r);
      else all.push(r);
    }
  };
  walk(runDir, '');
  const out = [];
  for (const p of patterns) {
    const re = new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*')}$`);
    for (const f of all.sort()) if (re.test(f) && !out.includes(f)) out.push(f);
  }
  return { files: out.slice(0, max), dropped: Math.max(0, out.length - max) };
}

/** The prompt text (pure). files: [{ rel, text }]. */
function buildPrompt({ card, check, runId, files, dropped = 0 }) {
  const parts = [
    `Feature: ${card.title}`,
    `Promise: ${card.promise}`,
    `Rubric (pass when): ${check.pass_when}`,
    `Run: ${runId}`,
    '',
    `Evidence — ${files.length} file(s)${dropped ? ` (${dropped} more not shown)` : ''}, numbered lines:`,
  ];
  for (const f of files) {
    let text = f.text;
    let note = '';
    if (Buffer.byteLength(text) > MAX_FILE_BYTES) {
      text = text.slice(0, MAX_FILE_BYTES);
      note = ' (truncated at 60 KB)';
    }
    const numbered = text.split(/\r?\n/).map((l, i) => `${i + 1}: ${l}`).join('\n');
    parts.push('', `=== ${f.rel}${note} ===`, numbered);
  }
  parts.push('', 'Return the JSON verdict now.');
  return parts.join('\n');
}

/** Pull a verdict out of the CLI's JSON output (structured_output, or JSON in the result text). */
function parseVerdict(stdout) {
  let outer = null;
  try { outer = JSON.parse(stdout); } catch { /* maybe plain text */ }
  const candidates = [];
  if (outer && typeof outer === 'object') {
    if (outer.structured_output) candidates.push(outer.structured_output);
    if (typeof outer.result === 'string') candidates.push(outer.result);
    if (outer.verdict) candidates.push(outer);
  } else candidates.push(String(stdout || ''));
  for (const c of candidates) {
    let v = c;
    if (typeof c === 'string') {
      const m = c.match(/\{[\s\S]*\}/);
      if (!m) continue;
      try { v = JSON.parse(m[0]); } catch { continue; }
    }
    if (v && VERDICTS.includes(v.verdict)) {
      return {
        verdict: v.verdict,
        summary: String(v.summary || ''),
        reason: v.reason ? String(v.reason) : null,
        evidence: Array.isArray(v.evidence) ? v.evidence.map(String).slice(0, 10) : [],
        cost_usd: outer && typeof outer.total_cost_usd === 'number' ? outer.total_cost_usd : null,
      };
    }
  }
  return null;
}

/**
 * The claude executable to spawn WITHOUT a shell (a shell would mangle the long arguments).
 * On Windows `claude` is an npm .cmd shim; read the .exe it points at.
 */
function resolveClaude(bin) {
  if (bin) return bin;
  if (process.platform !== 'win32') return 'claude';
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    const exe = path.join(dir, 'claude.exe');
    if (fs.existsSync(exe)) return exe;
    const cmd = path.join(dir, 'claude.cmd');
    if (!fs.existsSync(cmd)) continue;
    const m = fs.readFileSync(cmd, 'utf8').match(/"%dp0%\\([^"]+\.exe)"/i);
    if (m && fs.existsSync(path.join(dir, m[1]))) return path.join(dir, m[1]);
  }
  return 'claude';
}

/** Default runner: the real CLI, every tool off, no session saved, outside any project. */
function claudeRunner(prompt, { model, bin }) {
  const r = spawnSync(resolveClaude(bin), [
    '-p', '--model', model, '--output-format', 'json',
    '--tools', '', '--strict-mcp-config', '--no-session-persistence',
    '--system-prompt', SYSTEM, '--json-schema', JSON.stringify(SCHEMA),
  ], { input: prompt, encoding: 'utf8', cwd: os.tmpdir(), timeout: 300000, maxBuffer: 16 * 1024 * 1024 });
  if (r.error) return { ok: false, error: r.error.code === 'ENOENT' ? 'claude CLI not found on PATH' : r.error.message };
  if (r.status !== 0) return { ok: false, error: `claude exited ${r.status}: ${(r.stderr || r.stdout || '').trim().slice(0, 200)}` };
  return { ok: true, stdout: r.stdout };
}

/**
 * Judge one run for one ai check.
 * Returns { verdict, summary, reason, evidence[], cost_usd } (verdict 'skip' / 'error' possible).
 */
function judge({ card, check, run }, { model = JUDGE_MODEL, runner = claudeRunner, bin } = {}) {
  const { files, dropped } = evidenceFiles(run.dir, check.evidence);
  if (!files.length) return { verdict: 'skip', summary: 'no evidence files in this run', reason: `none of ${check.evidence.join(', ')} found in ${run.id}`, evidence: [] };
  const loaded = files.map(rel => ({ rel, text: fs.readFileSync(path.join(run.dir, rel), 'utf8') }));
  const prompt = buildPrompt({ card, check, runId: run.id, files: loaded, dropped });
  const out = runner(prompt, { model, bin });
  if (!out.ok) return { verdict: 'error', summary: 'judge call failed', reason: out.error, evidence: [] };
  const v = parseVerdict(out.stdout);
  if (!v) return { verdict: 'error', summary: 'judge reply had no valid verdict', reason: String(out.stdout || '').slice(0, 200), evidence: [] };
  return { ...v, evidence: v.evidence.map(e => `${run.id}: ${e}`) };
}

const RANK = { fail: 5, error: 4, warn: 3, info: 2, pass: 1, skip: 0 };
/** Worst verdict across runs; evidence and reasons kept per run. */
function combine(perRun) {
  const judged = perRun.filter(r => r.verdict !== 'skip');
  if (!judged.length) return perRun[0] || { verdict: 'skip', summary: 'no runs judged', reason: 'no runs', evidence: [] };
  const worst = judged.reduce((a, b) => (RANK[b.verdict] > RANK[a.verdict] ? b : a));
  const cost = judged.reduce((s, r) => s + (r.cost_usd || 0), 0);
  return {
    verdict: worst.verdict,
    summary: judged.length > 1 ? `${worst.summary} (worst of ${judged.length} runs)` : worst.summary,
    reason: worst.verdict === 'pass' ? null : judged.filter(r => r.verdict !== 'pass').map(r => r.reason).filter(Boolean).join(' | ') || worst.reason,
    evidence: judged.flatMap(r => r.evidence).slice(0, 10),
    cost_usd: cost || null,
  };
}

module.exports = { JUDGE_MODEL, SCHEMA, SYSTEM, evidenceFiles, buildPrompt, parseVerdict, judge, combine, claudeRunner, resolveClaude };
