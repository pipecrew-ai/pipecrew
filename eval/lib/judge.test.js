#!/usr/bin/env node
/** Tests for eval/lib/judge.js with a fake runner — no tokens spent. node eval/lib/judge.test.js */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { JUDGE_MODEL, evidenceFiles, buildPrompt, parseVerdict, judge, combine } = require('./judge');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  ok  ${name}`); passed++; }
  catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); failed++; }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'judge-test-'));
const runDir = path.join(TMP, 'run');
for (const [rel, body] of Object.entries({
  'outputs/phase-1-requirements.md': 'FR-1 a\nFR-2 b',
  'tasks/task-01.md': 'task one',
  'tasks/task-02.md': 'task two',
  'tasks/notes.txt': 'x',
})) {
  fs.mkdirSync(path.dirname(path.join(runDir, rel)), { recursive: true });
  fs.writeFileSync(path.join(runDir, rel), body);
}
const card = { title: 'Feature', promise: 'It holds.' };
const check = { id: 'c', pass_when: 'Tasks match requirements.', evidence: ['outputs/phase-1-requirements.md', 'tasks/*.md'] };
const run = { id: 'r1', dir: runDir };

test('model is pinned to Sonnet 5.5', () => assert(JUDGE_MODEL === 'claude-sonnet-5-5'));

test('evidenceFiles: globs inside the run, order kept, cap reports dropped (EC-3)', () => {
  const e = evidenceFiles(runDir, check.evidence);
  assert(e.files.join() === 'outputs/phase-1-requirements.md,tasks/task-01.md,tasks/task-02.md' && e.dropped === 0, JSON.stringify(e));
  const c = evidenceFiles(runDir, ['**'], 2);
  assert(c.files.length === 2 && c.dropped === 2, JSON.stringify(c));
});

test('buildPrompt: promise, rubric, numbered file contents, truncation note', () => {
  const p = buildPrompt({ card, check, runId: 'r1', files: [{ rel: 'a.md', text: 'one\ntwo' }, { rel: 'big.md', text: 'x'.repeat(70 * 1024) }], dropped: 3 });
  assert(/Promise: It holds\./.test(p) && /Rubric \(pass when\): Tasks match requirements\./.test(p), p.slice(0, 300));
  assert(/=== a\.md ===\n1: one\n2: two/.test(p) && /\(3 more not shown\)/.test(p) && /big\.md \(truncated at 60 KB\)/.test(p));
});

test('parseVerdict: structured_output, JSON in result text (fenced), bad replies → null (EC-2)', () => {
  const v = parseVerdict(JSON.stringify({ structured_output: { verdict: 'fail', summary: 's', reason: 'r', evidence: ['a.md:3'] }, total_cost_usd: 0.12 }));
  assert(v.verdict === 'fail' && v.cost_usd === 0.12 && v.evidence[0] === 'a.md:3', JSON.stringify(v));
  const t = parseVerdict(JSON.stringify({ result: 'Here:\n```json\n{"verdict":"pass","summary":"ok","reason":"","evidence":[]}\n```' }));
  assert(t.verdict === 'pass' && t.reason === null, JSON.stringify(t));
  assert(parseVerdict('not json') === null);
  assert(parseVerdict(JSON.stringify({ result: '{"verdict":"maybe"}' })) === null, 'unknown verdict rejected');
});

test('judge: fake runner gets the prompt + model; evidence prefixed with the run; failures → error; no files → skip', () => {
  let seen = null;
  const ok = (prompt, opts) => { seen = { prompt, opts }; return { ok: true, stdout: JSON.stringify({ structured_output: { verdict: 'warn', summary: 'partly', reason: 'task-02 drifts', evidence: ['tasks/task-02.md:1'] } }) }; };
  const r = judge({ card, check, run }, { runner: ok });
  assert(r.verdict === 'warn' && r.evidence[0] === 'r1: tasks/task-02.md:1', JSON.stringify(r));
  assert(seen.opts.model === 'claude-sonnet-5-5' && /=== tasks\/task-01\.md ===/.test(seen.prompt));
  assert(judge({ card, check, run }, { runner: () => ({ ok: false, error: 'claude CLI not found on PATH' }) }).verdict === 'error', 'EC-1');
  assert(judge({ card, check, run }, { runner: () => ({ ok: true, stdout: 'hello' }) }).verdict === 'error');
  assert(judge({ card, check: { ...check, evidence: ['missing.md'] }, run }, { runner: ok }).verdict === 'skip');
});

test('combine: worst verdict across runs, skips ignored, cost summed', () => {
  const c = combine([
    { verdict: 'pass', summary: 'a', reason: null, evidence: ['r1: x'], cost_usd: 0.1 },
    { verdict: 'fail', summary: 'b', reason: 'broke', evidence: ['r2: y'], cost_usd: 0.2 },
    { verdict: 'skip', summary: 'c', reason: 'none', evidence: [] },
  ]);
  assert(c.verdict === 'fail' && /worst of 2 runs/.test(c.summary) && c.reason === 'broke' && Math.abs(c.cost_usd - 0.3) < 1e-9, JSON.stringify(c));
  assert(combine([{ verdict: 'skip', summary: 's', reason: 'r', evidence: [] }]).verdict === 'skip');
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
