#!/usr/bin/env node
/**
 * Unit tests for the change-evaluation runner + the two starter cards.
 * Zero deps: run with `node eval/evaluate.test.js`.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const RUNNER = path.join(__dirname, 'evaluate.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'evaluate-test-'));

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  ok  ${name}`); passed++; }
  catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); failed++; }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }

let counter = 0;

// Build a fake deliver run under a "deliver" parent dir.
function makeRun(parent, id, { persistTokens, persistMs, persistTools, tasks, reqIndex, reqMd, taskBodies }) {
  const dir = path.join(parent, id);
  fs.mkdirSync(path.join(dir, 'outputs', 'blocks'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tasks'), { recursive: true });

  const checkpoints = [
    JSON.stringify({ event: 'run_start', run_id: id }),
    JSON.stringify({ event: 'agent_end', stage: 'plan-persist', agent_type: 'task-planner', total_tokens: persistTokens, duration_ms: persistMs, tool_uses: persistTools, status: 'ok' }),
  ].join('\n');
  fs.writeFileSync(path.join(dir, 'checkpoints.jsonl'), checkpoints);

  if (reqIndex) fs.writeFileSync(path.join(dir, 'outputs', 'blocks', 'requirements-index.json'), JSON.stringify(reqIndex));
  if (reqMd) fs.writeFileSync(path.join(dir, 'outputs', 'phase-1-requirements.md'), reqMd);

  for (let i = 0; i < tasks; i++) {
    const body = (taskBodies && taskBodies[i]) || `## Functional requirements to enforce\n- **FR-1**: body one.`;
    const refs = (taskBodies && taskBodies[`refs${i}`]) || 'FR-1';
    fs.writeFileSync(path.join(dir, 'tasks', `t${i}.md`),
      `---\nid: t${i}\nphase: "4.5"\nrequirement_refs: "${refs}"\n---\n\n${body}\n`);
  }
  return dir;
}

function run(parent, extra = []) {
  const r = spawnSync('node', [RUNNER, '--deliver-runs', parent, ...extra], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
}

const REQ_INDEX = { requirements: [{ id: 'FR-1', summary: 's' }, { id: 'FR-2', summary: 's' }], edge_cases: [] };
const REQ_MD = '## Functional Requirements\n- FR-1: body one is here.\n- FR-2: body two is here.\n';

// -------- cost card --------

test('cost card: before/after split by cutoff, per-task normalization', () => {
  const parent = path.join(TMP, `d${counter++}`);
  fs.mkdirSync(parent, { recursive: true });
  // 1 old run: 8000 tok / 4 tasks = 2000/task
  makeRun(parent, '2026-09-01-120000-old', { persistTokens: 8000, persistMs: 40000, persistTools: 8, tasks: 4, reqIndex: REQ_INDEX, reqMd: REQ_MD });
  // 1 new run: 1000 tok / 2 tasks = 500/task
  makeRun(parent, '2026-11-10-120000-new', { persistTokens: 1000, persistMs: 6000, persistTools: 2, tasks: 2, reqIndex: REQ_INDEX, reqMd: REQ_MD });
  const r = run(parent, ['--cutoff', '2026-11-05']);
  assert(r.code === 0, `exit ${r.code}; ${r.err}`);
  assert(/2000 → 500 tok\/task/.test(r.out), `expected before/after delta; got:\n${r.out}`);
  assert(/cheaper/.test(r.out), 'expected cheaper verdict');
});

test('cost card: baseline only when no after runs', () => {
  const parent = path.join(TMP, `d${counter++}`);
  fs.mkdirSync(parent, { recursive: true });
  makeRun(parent, '2026-09-01-120000-old', { persistTokens: 8000, persistMs: 40000, persistTools: 8, tasks: 4, reqIndex: REQ_INDEX, reqMd: REQ_MD });
  const r = run(parent, ['--cutoff', '2026-11-05', '--only', 'cost']);
  assert(r.code === 0, `exit ${r.code}; ${r.err}`);
  assert(/baseline 2000 tok\/task/.test(r.out), `expected baseline; got:\n${r.out}`);
  assert(/no "after" runs yet/.test(r.out));
});

// -------- faithfulness card --------

test('faithfulness: pass when task files match source', () => {
  const parent = path.join(TMP, `d${counter++}`);
  fs.mkdirSync(parent, { recursive: true });
  makeRun(parent, '2026-09-01-120000-faithful', {
    persistTokens: 8000, persistMs: 40000, persistTools: 8, tasks: 1, reqIndex: REQ_INDEX, reqMd: REQ_MD,
    taskBodies: { 0: '## Functional requirements to enforce\n- **FR-1**: body one is here.', refs0: 'FR-1' },
  });
  const r = run(parent, ['--only', 'task-file-faithfulness']);
  assert(r.code === 0, `exit ${r.code}; ${r.err}`);
  assert(/faithful — 0 drift/.test(r.out), `expected pass; got:\n${r.out}`);
});

test('faithfulness: warns on dropped id, invented id, and paraphrase', () => {
  const parent = path.join(TMP, `d${counter++}`);
  fs.mkdirSync(parent, { recursive: true });
  makeRun(parent, '2026-09-01-120000-drifty', {
    persistTokens: 8000, persistMs: 40000, persistTools: 8, tasks: 1, reqIndex: REQ_INDEX, reqMd: REQ_MD,
    taskBodies: {
      // refs say FR-1,FR-2 but section only mentions FR-2 (dropped FR-1 → completeness),
      // mentions FR-9 (not in index → validity), and FR-2 body is reworded (fidelity).
      0: '## Functional requirements to enforce\n- **FR-2**: totally different wording.\n- **FR-9**: bonus.',
      refs0: 'FR-1, FR-2',
    },
  });
  const r = run(parent, ['--only', 'task-file-faithfulness']);
  assert(r.code === 0, `exit ${r.code}; ${r.err}`); // warn is not a hard fail
  assert(/drift finding/.test(r.out), `expected warn with findings; got:\n${r.out}`);
});

// -------- runner mechanics --------

test('runner: --only selects a single card', () => {
  const parent = path.join(TMP, `d${counter++}`);
  fs.mkdirSync(parent, { recursive: true });
  makeRun(parent, '2026-09-01-120000-x', { persistTokens: 8000, persistMs: 40000, persistTools: 8, tasks: 2, reqIndex: REQ_INDEX, reqMd: REQ_MD });
  const r = run(parent, ['--only', 'cost']);
  assert(/1 card\(s\)/.test(r.out), `expected 1 card; got:\n${r.out}`);
  assert(!/faithfulness/.test(r.out), 'faithfulness should not run under --only cost');
});

test('runner: --changed gates targeted cards, always-on still runs', () => {
  const parent = path.join(TMP, `d${counter++}`);
  fs.mkdirSync(parent, { recursive: true });
  makeRun(parent, '2026-09-01-120000-y', { persistTokens: 8000, persistMs: 40000, persistTools: 8, tasks: 2, reqIndex: REQ_INDEX, reqMd: REQ_MD });
  // change touches an unrelated file: cost (always-on) runs, faithfulness (watches task-planner) does not.
  const r = run(parent, ['--changed', 'skills/review/SKILL.md']);
  assert(/cost/.test(r.out), 'always-on cost should run');
  assert(!/task-file-faithfulness/.test(r.out), 'faithfulness should be gated out');
  // change touches the task-planner: faithfulness runs too.
  const r2 = run(parent, ['--changed', 'agents/task-planner.md']);
  assert(/task-file-faithfulness/.test(r2.out), 'faithfulness should run when task-planner changes');
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
