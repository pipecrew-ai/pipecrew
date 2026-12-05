#!/usr/bin/env node
/**
 * Tests for the rehearsal driver (eval/rehearsal/run.js), fully offline: a fake `claude`
 * (written to a temp dir) plays /deliver from a scenario — it writes checkpoints.jsonl and
 * awaiting_input.json the way gate.js does, and records what it was called with.
 * Zero deps: node eval/rehearsal/run.test.js
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { rehearse, pickAnswer, phaseKey, renderAgent, MARKER } = require('./run');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'rehearsal-test-'));
let n = 0;
const dir = name => { const d = path.join(TMP, `${name}-${n++}`); fs.mkdirSync(d, { recursive: true }); return d; };

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  ok  ${name}`); passed++; }
  catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); failed++; }
}
function assert(c, m) { if (!c) throw new Error(m || 'assertion failed'); }

// ---------------------------------------------------------------- fake claude

const FAKE = path.join(TMP, 'fake-claude.js');
fs.writeFileSync(FAKE, `
const fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');
const sc = JSON.parse(fs.readFileSync(process.env.FAKE_SCENARIO, 'utf8'));
const stFile = process.env.FAKE_SCENARIO + '.state';
const st = fs.existsSync(stFile) ? JSON.parse(fs.readFileSync(stFile, 'utf8')) : { i: 0, calls: [], notes: [] };
const args = process.argv.slice(2);
const step = sc.steps[st.i++] || { end: true };
const ws = process.env.PIPECREW_WORKSPACE;
const run = path.join(ws, 'runs', 'deliver', '2026-12-05-120000-important');
const resume = args.indexOf('--resume');
st.calls.push({ resume: resume >= 0 ? args[resume + 1] : null, prompt: args[args.length - 1] });
// what the run can see while it runs
const home = process.env.FAKE_HOME;
st.notes.push({ agents: fs.existsSync(path.join(home, '.claude', 'agents', 'rehearsal-assessor.md')) });
const cfg = JSON.parse(fs.readFileSync(path.join(ws, 'config.json'), 'utf8'));
for (const r of Object.values(cfg.repos)) st.notes.push({ remote: spawnSync('git', ['remote'], { cwd: r.path, encoding: 'utf8' }).stdout.trim() });
if (step.touchConfig) { fs.mkdirSync(path.join(home, '.claude', 'pipecrew'), { recursive: true }); fs.writeFileSync(path.join(home, '.claude', 'pipecrew', 'config.json'), '{"changed":true}'); }
fs.mkdirSync(run, { recursive: true });
const log = path.join(run, 'checkpoints.jsonl');
const session = step.session || 'sess-1';
if (!fs.existsSync(log)) fs.writeFileSync(log, JSON.stringify({ event: 'run_start', run_id: '2026-12-05-120000-important', skill: 'deliver', ts: '2026-12-05T12:00:00Z', session_id: session }) + '\\n');
const aw = path.join(run, 'awaiting_input.json');
if (!step.keepGate) { try { fs.unlinkSync(aw); } catch {} }   // gate.js close on the answer
if (step.gate) fs.writeFileSync(aw, JSON.stringify({ since: 'g' + st.i, ...step.gate }));
if (step.end) fs.appendFileSync(log, JSON.stringify({ event: 'run_end', ts: '2026-12-05T13:00:00Z', session_id: session }) + '\\n');
fs.writeFileSync(stFile, JSON.stringify(st));
if (step.crash) { process.stderr.write('boom'); process.exit(3); }
process.stdout.write(JSON.stringify({ session_id: session, total_cost_usd: step.cost || 0.1, is_error: false, result: step.say || 'waiting for your answer' }));
`);

const GATES = {
  feature: 'Mark a todo as important.',
  flags: ['--with-pr'],
  answers: [
    { phase: '1', gate: 'approval', answer: 'approve' },
    { phase: '4.5', gate: 'approval', twist: 'requirements-change', answer: 'approve, and also show the count' },
    { phase: '4.5', gate: 'approval', repeat: true, answer: 'approve all' },
    { phase: '5.5', gate: 'approval', repeat: true, answer: 'approve' },
    { phase: '8', gate: 'approval', twist: 'push-declined', repeat: true, answer: 'no, do not push' },
  ],
  split: { before_phase: '5.5', prompt: '/pipecrew:deliver --resume' },
};
const g = (phase, question = 'Approve?') => ({ gate: { phase, gate: 'approval', question } });

function scenario(steps) {
  const f = path.join(dir('scenario'), 'scenario.json');
  fs.writeFileSync(f, JSON.stringify({ steps }));
  return f;
}
function go(steps, extra = {}) {
  const home = extra.home || dir('home');
  const sc = scenario(steps);
  process.env.FAKE_SCENARIO = sc;
  process.env.FAKE_HOME = home;
  const tmpRoot = dir('tmp');
  const res = rehearse({ claude: FAKE, home, tmpRoot, gates: extra.gates || GATES, log: () => {}, ...extra.opts });
  const st = fs.existsSync(sc + '.state') ? JSON.parse(fs.readFileSync(sc + '.state', 'utf8')) : { calls: [], notes: [] };
  return { res, st, home, tmpRoot, left: fs.readdirSync(tmpRoot) };
}

// ---------------------------------------------------------------- pure parts

test('pickAnswer: in order, once unless repeat, match words, nothing → null', () => {
  const used = new Set();
  const a1 = pickAnswer(GATES.answers, { phase: '4.5', gate: 'approval' }, used);
  assert(a1.twist === 'requirements-change', JSON.stringify(a1));
  used.add(a1.index);
  const a2 = pickAnswer(GATES.answers, { phase: '4.5', gate: 'approval' }, used);
  assert(a2.answer === 'approve all');
  used.add(a2.index);
  assert(pickAnswer(GATES.answers, { phase: '4.5', gate: 'approval' }, used).answer === 'approve all', 'repeat entries stay');
  used.add(0);
  assert(pickAnswer(GATES.answers, { phase: '1', gate: 'approval' }, used) === null, 'used once');
  assert(pickAnswer(GATES.answers, { phase: '2', gate: 'approval' }, new Set()) === null, 'not scripted');
  const m = [{ phase: '2', gate: 'approval', match: ['adr'], answer: 'adr yes' }, { phase: '2', gate: 'approval', answer: 'plain' }];
  assert(pickAnswer(m, { phase: '2', gate: 'approval', question: 'Write ADR-002?' }, new Set()).answer === 'adr yes');
  assert(pickAnswer(m, { phase: '2', gate: 'approval', question: 'Approve design?' }, new Set()).answer === 'plain');
});

test('phaseKey orders 4.5 < 5 < 5b < 5.5 < 6 < 8', () => {
  const ps = ['8', '5.5', '4.5', '6', '5b', '5', '1'];
  assert(ps.sort((a, b) => phaseKey(a) - phaseKey(b)).join(' ') === '1 4.5 5 5b 5.5 6 8');
});

test('renderAgent fills every placeholder of the three workspace agents', () => {
  for (const a of ['product-owner', 'assessor', 'troubleshooter']) {
    const t = renderAgent(a, '9.9.9');
    assert(!/\{\{[A-Z_]+\}\}|\{plugin_dir\}/.test(t), `${a} still has a placeholder`);
    assert(/name: rehearsal-/.test(t), `${a} not named rehearsal-*`);
  }
});

// ---------------------------------------------------------------- the driver

test('happy path: gates answered, twists recorded, new session at the split, run kept, everything cleaned', () => {
  const { res, st, home, left } = go([
    g('1'),                          // start → phase 1 gate
    g('4.5'),                        // answer approve → plan gate
    g('5.5'),                        // requirements change → review gate (split happens here)
    { ...g('5.5'), session: 'sess-2' }, // new session re-asks the gate
    { ...g('8', 'Push 2 branches and open draft PRs?'), session: 'sess-2' },
    { end: true, session: 'sess-2' },
  ]);
  assert(res.ok, res.reason);
  const r = res.record;
  assert(r.twists.join(',') === 'requirements-change,session-split,push-declined', r.twists.join(','));
  assert(r.sessions.join(',') === 'sess-1,sess-2', r.sessions.join(','));
  assert(r.gates_answered.map(x => x.phase).join(' ') === '1 4.5 5.5 8');
  assert(st.calls[0].resume === null && /\/pipecrew:deliver --with-pr Mark a todo/.test(st.calls[0].prompt), JSON.stringify(st.calls[0]));
  assert(st.calls[1].resume === 'sess-1' && st.calls[1].prompt === 'approve');
  assert(st.calls[3].resume === null && st.calls[3].prompt === '/pipecrew:deliver --resume', 'split starts a NEW session');
  assert(st.calls[4].resume === 'sess-2', 'answers after the split go to the new session');
  assert(st.notes.filter(x => 'agents' in x).every(x => x.agents), 'agents present during the run');
  assert(st.notes.filter(x => 'remote' in x).every(x => x.remote === ''), 'no git remote in the practice repos');
  assert(!fs.existsSync(path.join(home, '.claude', 'agents', 'rehearsal-assessor.md')), 'agents removed afterwards');
  assert(left.length === 0, `temp copy not removed: ${left}`);
  const kept = res.runDir;
  assert(fs.existsSync(path.join(kept, 'rehearsal.json')) && fs.existsSync(path.join(kept, 'checkpoints.jsonl')));
  assert(/rehearsals[\\/]rehearsal[\\/]runs[\\/]deliver[\\/]2026-12-05-120000-important$/.test(kept), kept);
  const cfg = JSON.parse(fs.readFileSync(path.join(kept, '..', '..', '..', 'config.json'), 'utf8'));
  assert(Object.values(cfg.repos).every(x => !/[\\/]/.test(x.path)), 'kept config carries no temp paths');
});

test('a gate the script does not cover fails loudly; the temp copy is kept for inspection', () => {
  const { res, left } = go([g('1'), g('2', 'Approve the technical architecture?')]);
  assert(!res.ok && /no scripted answer for phase 2 gate "approval"/.test(res.reason), res.reason);
  assert(left.length === 1, 'kept on failure');
  assert(JSON.parse(fs.readFileSync(path.join(res.runDir, 'rehearsal.json'), 'utf8')).ok === false);
});

test('a session that stops without awaiting_input.json fails (question without gate.js)', () => {
  const { res } = go([{ say: 'Which color should the star be?' }]);
  assert(!res.ok && /no awaiting_input\.json/.test(res.reason) && /star be/.test(res.reason), res.reason);
});

test('a session that stops again at the same gate fails instead of looping', () => {
  const { res } = go([g('1'), { keepGate: true }]);
  assert(!res.ok && /same gate/.test(res.reason), res.reason);
});

test('budget and step limits stop the run', () => {
  const b = go([{ ...g('1'), cost: 3 }, { ...g('4.5'), cost: 3 }], { opts: { budgetUsd: 5 } });
  assert(!b.res.ok && /budget/.test(b.res.reason), b.res.reason);
  const s = go([g('1'), g('4.5'), g('4.5'), g('4.5')], { opts: { maxSteps: 3 } });
  assert(!s.res.ok && /more than 3 claude calls/.test(s.res.reason), s.res.reason);
});

test('a run that changes ~/.claude/pipecrew/config.json fails', () => {
  const { res } = go([{ ...g('1'), touchConfig: true }, { end: true }]);
  assert(!res.ok && /changed ~\/\.claude\/pipecrew\/config\.json/.test(res.reason), res.reason);
});

test('a session error fails with its message', () => {
  const { res } = go([{ crash: true }]);
  assert(!res.ok && /claude exited 3/.test(res.reason), res.reason);
});

test('refuses to overwrite a rehearsal-* agent it did not put there', () => {
  const home = dir('home');
  fs.mkdirSync(path.join(home, '.claude', 'agents'), { recursive: true });
  const mine = path.join(home, '.claude', 'agents', 'rehearsal-assessor.md');
  fs.writeFileSync(mine, '---\nname: rehearsal-assessor\n---\nsomeone else\'s');
  const { res } = go([g('1')], { home });
  assert(!res.ok && /isn't a rehearsal copy/.test(res.reason), res.reason);
  assert(fs.readFileSync(mine, 'utf8').includes("someone else's"), 'left untouched');
  // A leftover from a crashed rehearsal (has the marker) is replaced and then removed.
  fs.writeFileSync(mine, `---\nname: rehearsal-assessor\n---\n${MARKER}\nold`);
  const again = go([g('1'), { end: true }], { home });
  assert(again.res.ok && !fs.existsSync(mine), again.res.reason);
});

test('evaluate.js reads a kept rehearsal and labels it', () => {
  const { res } = go([g('1'), { end: true }]);
  assert(res.ok, res.reason);
  const runsRoot = path.join(res.runDir, '..', '..');
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'evaluate.js'), '--no-write', '--no-ai', '--json', '--runs', runsRoot], { encoding: 'utf8' });
  const out = JSON.parse(r.stdout);
  assert(out.runs.length === 1 && out.runs[0].rehearsal === true && out.runs[0].workspace === 'rehearsal', JSON.stringify(out.runs));
  const t = spawnSync(process.execPath, [path.join(__dirname, '..', 'evaluate.js'), '--no-write', '--no-ai', '--only', 'skill-basics', '--runs', runsRoot], { encoding: 'utf8' });
  assert(/runs: 1 deliver · 1 rehearsal/.test(t.stdout), t.stdout.split('\n')[0]);
});

test('the practice workspace config passes validate-config.js', () => {
  const tmp = dir('cfg');
  const src = fs.readFileSync(path.join(__dirname, 'fixture', 'workspace', 'rehearsal', 'config.json'), 'utf8');
  const repos = path.join(__dirname, 'fixture', 'repos').replace(/\\/g, '/');
  fs.writeFileSync(path.join(tmp, 'config.json'), src.replace(/\{\{REPOS\}\}/g, repos));
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', '..', 'scripts', 'validate-config.js'), path.join(tmp, 'config.json')], { encoding: 'utf8' });
  assert(r.status === 0, (r.stdout + r.stderr).trim().split('\n').slice(-5).join(' | '));
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
