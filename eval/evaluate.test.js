#!/usr/bin/env node
/**
 * Tests for the evaluation runner (eval/evaluate.js), the card validator
 * (eval/lib/cards.js) and the shipped cards' check functions (eval/cards/{folder}/{card}.js).
 * Zero deps: node eval/evaluate.test.js
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { validateCard, loadCards, folderErrors } = require('./lib/cards');
const { cmpVersion } = require('./lib/runs');
const { judgeTotals, judgeSessions, judgeStale } = require('./cards/deliver/token-report-per-run');
const { judgeCoverage } = require('./cards/deliver/context-refresh-coverage');
const lite = require('./cards/deliver-lite/lite-fast-lane');
const { judgeAll } = require('./cards/plugin/memory-numbers');
const { judgeTools, judgeBlocks, readAgent } = require('./cards/templates/agent-basics');
const { openPhases, openGates, judgePhases, judgeGates, judgeEnded } = require('./cards/templates/skill-basics');
const { hasPrs, approvedPush, notedApproval, judgePush } = require('./cards/plugin/push-needs-approval');
const { judgeDrafts, DRAFT_RE } = require('./cards/plugin/issue-drafts-leak-free');
const versions = require('./cards/deliver/requirements-versioned');
const readOnly = require('./cards/plugin/read-only-agents');
const memory = require('./cards/plugin/memory-redacted');
const bashGuard = require('../scripts/troubleshooter-bash-guard');

const RUNNER = path.join(__dirname, 'evaluate.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'evaluate-test-'));

let passed = 0, failed = 0;
const pending = [];
const okT = name => { console.log(`  ok  ${name}`); passed++; };
const failT = (name, e) => { console.error(`  FAIL ${name}\n       ${e.message}`); failed++; };
function test(name, fn) {
  try {
    const r = fn();
    if (r && typeof r.then === 'function') pending.push(r.then(() => okT(name), e => failT(name, e)));
    else okT(name);
  } catch (e) { failT(name, e); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
let n = 0;
const dir = name => { const d = path.join(TMP, `${name}-${n++}`); fs.mkdirSync(d, { recursive: true }); return d; };

// ---------- fixtures ----------

const goodCheck = { id: 'c1', level: 'skill', skill: 'deliver', type: 'script', pass_when: 'ok', script: 'fnA' };
const goodCard = { id: 'feat', title: 'Feat', promise: 'Works.', related_extra: ['agents/x.md'], checks: [goodCheck] };

function makeRun(parent, id, { skill = 'deliver', version, ts, finished = true, sessions = ['s1'], extra = [] } = {}) {
  const d = path.join(parent, id);
  fs.mkdirSync(path.join(d, 'tasks'), { recursive: true });
  const start = { event: 'run_start', ts: ts || `${id.slice(0, 10)}T10:00:00Z`, skill, run_id: id, workspace_slug: 'w', session_id: sessions[0] };
  if (version) start.plugin_version = version;
  const lines = [start, ...sessions.slice(1).map(s => ({ event: 'phase_start', phase: '2', session_id: s })), ...extra];
  if (finished) lines.push({ event: 'run_end', status: 'completed', duration_ms: 1 });
  fs.writeFileSync(path.join(d, 'checkpoints.jsonl'), lines.map(l => JSON.stringify(l)).join('\n'));
  return d;
}

/** A cards dir holding the given cards, each with a probe module beside it (checksDir = the same dir). */
function fixtureCards(cards) {
  const root = dir('cards');
  fs.mkdirSync(path.join(root, 'cards'));
  for (const c of cards) {
    fs.writeFileSync(path.join(root, 'cards', `${c.id}.card.json`), JSON.stringify(c));
    // Each probe reports how many runs it got.
    const fns = c.checks.filter(k => k.type === 'script').map(k =>
      `exports.${k.script} = async (runs) => ({ verdict: 'pass', summary: 'got ' + runs.length + ' run(s): ' + runs.map(r => r.id).join(',') });`);
    fs.writeFileSync(path.join(root, 'cards', `${c.id}.js`), fns.join('\n'));
  }
  return { cardsDir: path.join(root, 'cards'), checksDir: path.join(root, 'cards') };
}

function run(args, fx) {
  const extra = fx ? ['--cards-dir', fx.cardsDir] : [];
  const r = spawnSync(process.execPath, [RUNNER, ...extra, ...args], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
}
const json = r => JSON.parse(r.out);

// ---------- card validation ----------

test('validator: a good card has no errors', () => {
  assert(validateCard(goodCard, 'feat').length === 0, validateCard(goodCard, 'feat').join('; '));
});

const bad = [
  ['missing promise', c => { delete c.promise; }, 'missing "promise"'],
  ['unknown card field', c => { c.owner = 'x'; }, 'unknown field "owner"'],
  ['id not kebab-case', c => { c.id = 'Feat_1'; }, 'kebab-case'],
  ['id differs from file name', c => { c.id = 'other'; }, 'must equal the file name'],
  ['empty checks', c => { c.checks = []; }, 'non-empty list'],
  ['bad level', c => { c.checks[0].level = 'script'; }, 'level "script"'],
  ['skill level without skill', c => { delete c.checks[0].skill; }, 'needs "skill"'],
  ['agent level without agent', c => { c.checks[0].level = 'agent'; delete c.checks[0].skill; }, 'needs "agent"'],
  ['plugin level, bad promise', c => { c.checks[0].level = 'plugin'; delete c.checks[0].skill; c.checks[0].promise = 'speed'; }, 'promise "speed"'],
  ['phase on a non-skill level', c => { c.checks[0].level = 'plugin'; delete c.checks[0].skill; c.checks[0].promise = 'cost'; c.checks[0].phase = '7'; }, '"phase" only applies'],
  ['bad type', c => { c.checks[0].type = 'code'; }, 'type "code"'],
  ['script check without script', c => { delete c.checks[0].script; }, 'needs "script"'],
  ['script check with evidence', c => { c.checks[0].evidence = ['report.md']; }, '"evidence" only applies'],
  ['ai check without evidence', c => { c.checks[0].type = 'ai'; delete c.checks[0].script; }, 'needs "evidence"'],
  ['ai check with script', c => { c.checks[0].type = 'ai'; c.checks[0].evidence = ['report.md']; }, '"script" only applies'],
  ['bad since', c => { c.checks[0].since = 'v1.2'; }, 'since "v1.2"'],
  ['duplicate check id', c => { c.checks.push({ ...c.checks[0] }); }, 'duplicate check id'],
  ['unknown check field', c => { c.checks[0].title = 'x'; }, 'unknown field "title"'],
];
for (const [name, mutate, expect] of bad) {
  test(`validator: ${name}`, () => {
    const c = JSON.parse(JSON.stringify(goodCard));
    mutate(c);
    const errs = validateCard(c, 'feat');
    assert(errs.some(e => e.includes(expect)), `expected "${expect}", got: ${errs.join('; ') || 'no errors'}`);
  });
}

test('validator: the shipped cards all load', () => {
  const { cards, errors } = loadCards(path.join(__dirname, 'cards'));
  assert(!errors.length, errors.join('; '));
  assert(cards.length >= 5, `expected ≥5 cards, got ${cards.length}`);
  const loose = cards.filter(c => !c.folder).map(c => c.id);
  assert(!loose.length, `shipped cards must sit in a folder: ${loose.join(', ')}`);
  const noDoc = [...new Set(cards.map(c => c.folder))].filter(f => !fs.existsSync(path.join(__dirname, 'cards', f, 'README.md')));
  assert(!noDoc.length, `each card folder needs a README.md saying what it covers: ${noDoc.join(', ')}`);
});

test('validator: folder rules — templates, plugin, skill folders', () => {
  const chk = (o) => ({ id: 'c', type: 'script', pass_when: 'x', script: 'f', ...o });
  const card = (checks, extra = {}) => ({ id: 'k', title: 't', promise: 'p', checks, ...extra });
  const skillChk = chk({ level: 'skill', skill: 'deliver' });
  const plugChk = chk({ level: 'plugin', promise: 'safety', reads: 'deliver' });
  assert(!folderErrors(card([skillChk]), '').length, 'root: no rule');
  assert(!folderErrors(card([skillChk, plugChk]), 'deliver').length, 'skill folder: skill checks + plugin checks reading it');
  assert(folderErrors(card([chk({ level: 'skill', skill: 'learn' })]), 'deliver').length === 1, 'skill folder: another skill');
  assert(folderErrors(card([chk({ level: 'plugin', promise: 'cost' })]), 'deliver').length === 1, 'skill folder: plugin check not reading it');
  assert(!folderErrors(card([plugChk]), 'plugin').length, 'plugin folder: plugin checks');
  assert(folderErrors(card([skillChk]), 'plugin').length === 1, 'plugin folder: a skill check');
  assert(!folderErrors(card([chk({ level: 'agent' })], { applies_to: 'agents' }), 'templates').length, 'templates: template card');
  assert(folderErrors(card([skillChk]), 'templates').length === 1, 'templates: not a template');
  assert(folderErrors(card([chk({ level: 'agent' })], { applies_to: 'agents' }), 'plugin').length >= 1, 'template outside templates/');
  // The loader applies the rules and resolves the module beside a nested card.
  const root = dir('folders');
  fs.mkdirSync(path.join(root, 'learn'));
  fs.writeFileSync(path.join(root, 'learn', 'k.card.json'), JSON.stringify(card([skillChk])));
  fs.writeFileSync(path.join(root, 'learn', 'k.js'), 'exports.f = async () => ({ verdict: "pass", summary: "" });');
  const r = loadCards(root);
  assert(r.errors.length === 1 && /learn\/k\.card\.json: check c: learn\/ holds checks about the learn skill/.test(r.errors[0]), r.errors.join('; '));
  fs.writeFileSync(path.join(root, 'learn', 'k.card.json'), JSON.stringify(card([chk({ level: 'skill', skill: 'learn' })])));
  const ok = loadCards(root);
  assert(!ok.errors.length && ok.cards[0].folder === 'learn' && typeof ok.cards[0].checks[0].fn === 'function', ok.errors.join('; '));
});

test('runner: invalid cards → exit 2, every problem listed', () => {
  const fx = fixtureCards([goodCard]);
  fs.writeFileSync(path.join(fx.cardsDir, 'broken.card.json'), '{ not json');
  const c2 = { ...goodCard, id: 'nofn', checks: [{ ...goodCheck, script: 'missingFn' }] };
  fs.writeFileSync(path.join(fx.cardsDir, 'nofn.card.json'), JSON.stringify(c2));
  fs.writeFileSync(path.join(fx.checksDir, 'nofn.js'), 'exports.other = () => {};');
  const r = run(['--no-write'], fx);
  assert(r.code === 2, `exit ${r.code}`);
  assert(/broken\.card\.json: not valid JSON/.test(r.err), r.err);
  assert(/exports no function "missingFn"/.test(r.err), r.err);
});

// ---------- runs, gating ----------

test('runs: discovered from a runs dir, a skill dir and a run dir, de-duplicated', () => {
  const ws = dir('ws');
  const deliver = path.join(ws, 'runs', 'deliver');
  fs.mkdirSync(deliver, { recursive: true });
  const r1 = makeRun(deliver, '2026-12-01-100000-a');
  makeRun(deliver, '2026-12-02-100000-b');
  const learn = path.join(ws, 'runs', 'learn');
  fs.mkdirSync(learn, { recursive: true });
  makeRun(learn, '2026-12-02-100000-l', { skill: 'learn' });
  fs.mkdirSync(path.join(deliver, 'broken'));
  fs.writeFileSync(path.join(deliver, 'broken', 'checkpoints.jsonl'), '{"event":"phase_start"}');
  const fx = fixtureCards([goodCard]);
  const res = json(run(['--no-write', '--json', '--runs', path.join(ws, 'runs'), '--runs', deliver, '--runs', r1], fx));
  assert(res.runs.length === 3, `expected 3 runs, got ${res.runs.length}`);
  assert(res.ignored_runs === 1, `expected 1 ignored, got ${res.ignored_runs}`);
  assert(res.runs[0].workspace === path.basename(ws), `workspace ${res.runs[0].workspace}`);
  assert(/got 2 run\(s\): 2026-12-02-100000-b,2026-12-01-100000-a/.test(res.results[0].summary), `newest first, deliver only: ${res.results[0].summary}`);
});

test('gating: since keeps only runs at that plugin version or later', () => {
  const p = dir('runs');
  makeRun(p, '2026-12-01-100000-old', { version: '1.26.1' });
  makeRun(p, '2026-12-02-100000-new', { version: '1.27.0' });
  makeRun(p, '2026-12-03-100000-none');
  const fx = fixtureCards([{ ...goodCard, checks: [{ ...goodCheck, since: '1.26.2' }] }]);
  const res = json(run(['--no-write', '--json', '--runs', p], fx));
  assert(/got 1 run\(s\): 2026-12-02-100000-new/.test(res.results[0].summary), res.results[0].summary);
});

test('gating: no eligible runs → skip with reason, function not called', () => {
  const p = dir('runs');
  makeRun(p, '2026-12-01-100000-old', { version: '1.20.0' });
  const fx = fixtureCards([{ ...goodCard, checks: [{ ...goodCheck, since: '1.26.2' }] }]);
  const res = json(run(['--no-write', '--json', '--runs', p], fx));
  const r = res.results[0];
  assert(r.verdict === 'skip' && /no deliver runs at plugin ≥ 1\.26\.2/.test(r.reason), JSON.stringify(r));
});

test('gating: reads picks another skill; plugin level without reads gets no runs', () => {
  const p = dir('runs');
  makeRun(p, '2026-12-01-100000-l', { skill: 'learn' });
  const card = { ...goodCard, checks: [
    { id: 'reads-learn', level: 'agent', agent: 'feedback-learner', reads: 'learn', type: 'script', pass_when: 'x', script: 'a' },
    { id: 'no-runs', level: 'plugin', promise: 'safety', type: 'script', pass_when: 'x', script: 'b' },
  ] };
  const res = json(run(['--no-write', '--json', '--runs', p], fixtureCards([card])));
  assert(/got 1 run/.test(res.results[0].summary), res.results[0].summary);
  assert(/got 0 run/.test(res.results[1].summary), res.results[1].summary);
});

test('ai checks: gated by the computed related set (+ related_extra globs) or --release', () => {
  const card = { ...goodCard, related_extra: ['skills/deliver/**'], checks: [
    { id: 'judged', level: 'agent', agent: 'reporter', type: 'ai', pass_when: 'clear', evidence: ['report.md'] },
  ] };
  const fx = fixtureCards([card]);
  const r1 = json(run(['--no-write', '--json', '--changed', 'agents/other.md'], fx)).results[0];
  assert(r1.verdict === 'skip' && r1.summary === 'no file behind it changed', JSON.stringify(r1));
  // rules/observability.md is not listed anywhere: reached via agents/reporter.md
  const r2 = json(run(['--no-write', '--json', '--changed', 'rules\\observability.md'], fx)).results[0];
  assert(r2.verdict === 'skip' && /no runs to judge/.test(r2.summary), JSON.stringify(r2));
  const r3 = json(run(['--no-write', '--json', '--changed', 'skills/deliver/phases/x.md'], fx)).results[0];
  assert(/no runs to judge/.test(r3.summary), `glob: ${JSON.stringify(r3)}`);
  const r4 = json(run(['--no-write', '--json', '--release'], fx)).results[0];
  assert(/no runs to judge/.test(r4.summary), JSON.stringify(r4));
});

test('--explain prints each check\'s set with chains; needs no runs; unknown → exit 2', () => {
  const card = { ...goodCard, related_extra: ['skills/deliver/**'], checks: [
    { id: 'judged', level: 'agent', agent: 'reporter', type: 'ai', pass_when: 'clear', evidence: ['report.md'] },
    { id: 'empty', level: 'plugin', promise: 'cost', type: 'ai', pass_when: 'x', evidence: ['a.md'] },
  ] };
  const fx = fixtureCards([card]);
  const r = run(['--explain', 'feat'], fx);
  assert(r.code === 0, r.err);
  assert(/feat\/judged .* file\(s\)/.test(r.out), r.out);
  assert(/rules\/observability\.md {2}← {2}agents\/reporter\.md/.test(r.out), r.out);
  assert(/skills\/deliver\/\*\* {2}← {2}\(related_extra glob\)/.test(r.out), r.out);
  assert(run(['--explain', 'feat/nope'], fx).code === 2);
});

test('card validator: related_extra must be strings; old "related" is an unknown field', () => {
  assert(validateCard({ ...goodCard, related_extra: [''] }, 'feat').some(e => /related_extra/.test(e)));
  assert(validateCard({ ...goodCard, related: ['a'] }, 'feat').some(e => /unknown field "related"/.test(e)));
});

test('--only selects a card or one check; unknown → exit 2', () => {
  const card = { ...goodCard, checks: [goodCheck, { ...goodCheck, id: 'c2', script: 'fnB' }] };
  const fx = fixtureCards([card, { ...goodCard, id: 'other' }]);
  assert(json(run(['--no-write', '--json', '--only', 'feat'], fx)).results.length === 2);
  const one = json(run(['--no-write', '--json', '--only', 'feat/c2'], fx)).results;
  assert(one.length === 1 && one[0].check === 'c2', JSON.stringify(one));
  assert(run(['--no-write', '--only', 'nope'], fx).code === 2);
});

test('--since with an unknown tag → exit 2', () => {
  const r = run(['--no-write', '--since', 'v0.0.0-does-not-exist'], fixtureCards([goodCard]));
  assert(r.code === 2 && /unknown tag/.test(r.err), r.err);
});

// ---------- template cards (applies_to) ----------

const tplCard = { id: 'tpl', title: 'Tpl', promise: 'Basics.', applies_to: 'skills', exclude: ['patch'], checks: [
  { id: 'c1', level: 'skill', type: 'script', pass_when: 'x', script: 'one' },
  { id: 'c2', level: 'skill', type: 'script', pass_when: 'y', script: 'two' },
] };

test('validator: template card rules (applies_to, exclude/overrides only on templates, no target field, matching level)', () => {
  assert(validateCard(tplCard, 'tpl').length === 0, validateCard(tplCard, 'tpl').join('; '));
  const e = (c, re) => assert(validateCard(c, c.id).some(x => re.test(x)), `${JSON.stringify(c)} → ${validateCard(c, c.id)}`);
  e({ ...tplCard, applies_to: 'phases' }, /applies_to "phases"/);
  e({ ...goodCard, exclude: ['a'] }, /"exclude" only applies to a template/);
  e({ ...goodCard, overrides: {} }, /"overrides" only applies to a template/);
  e({ ...tplCard, overrides: { a: { c1: 'no' } } }, /"overrides" must be/);
  e({ ...tplCard, checks: [{ ...tplCard.checks[0], skill: 'deliver' }] }, /leave out "skill"/);
  e({ ...tplCard, checks: [{ ...tplCard.checks[0], level: 'agent' }] }, /needs level "skill"/);
});

test('runner: a template expands per skill (minus exclude); each copy reads its own skill\'s runs; --only forms', () => {
  const p = dir('runs');
  makeRun(p, '2026-12-01-100000-d', { skill: 'deliver' });
  makeRun(p, '2026-12-01-110000-l', { skill: 'learn' });
  const fx = fixtureCards([tplCard]);
  const res = json(run(['--no-write', '--json', '--runs', p], fx)).results;
  const skills = fs.readdirSync(path.join(__dirname, '..', 'skills')).filter(s => fs.existsSync(path.join(__dirname, '..', 'skills', s, 'SKILL.md')));
  assert(res.length === 2 * (skills.length - 1), `${res.length} rows for ${skills.length} skills`);
  assert(!res.some(r => r.card === 'tpl/patch'), 'excluded');
  const d = res.find(r => r.card === 'tpl/deliver' && r.check === 'c1');
  assert(d && d.target === 'deliver' && /got 1 run\(s\): 2026-12-01-100000-d/.test(d.summary), JSON.stringify(d));
  const only = (sel) => json(run(['--no-write', '--json', '--runs', p, '--only', sel], fx)).results.map(r => `${r.card}/${r.check}`);
  assert(only('tpl/learn').join() === 'tpl/learn/c1,tpl/learn/c2', only('tpl/learn').join());
  assert(only('tpl/learn/c2').join() === 'tpl/learn/c2');
  assert(only('tpl').length === res.length);
});

test('ai checks: judged per run with the fake runner; worst verdict; model recorded; --no-ai; cost guard', () => {
  const p = dir('runs');
  for (const id of ['2026-12-01-100000-a', '2026-12-02-100000-b']) {
    const d = makeRun(p, id);
    fs.writeFileSync(path.join(d, 'tasks', 'task-01.md'), id.endsWith('b') ? 'BAD' : 'good');
  }
  const fake = path.join(dir('fake'), 'judge.js');
  fs.writeFileSync(fake, `module.exports = (prompt, { model }) => ({ ok: true, stdout: JSON.stringify({ structured_output: {
    verdict: /BAD/.test(prompt) ? 'fail' : 'pass', summary: model, reason: /BAD/.test(prompt) ? 'bad task' : '', evidence: ['tasks/task-01.md:1'] }, total_cost_usd: 0.01 }) });`);
  const card = { ...goodCard, checks: [{ id: 'judged', level: 'skill', skill: 'deliver', type: 'ai', pass_when: 'good', evidence: ['tasks/*.md'] }] };
  const fx = fixtureCards([card]);
  const base = ['--no-write', '--json', '--runs', p, '--release', '--judge-runner', fake];
  const one = run(base, fx);
  const r1 = json(one).results[0];
  assert(r1.verdict === 'fail' && r1.judge_model === 'claude-sonnet-5-5' && r1.summary === 'claude-sonnet-5-5', `newest run only: ${JSON.stringify(r1)}`);
  assert(/1 judge call\(s\) planned/.test(one.err), one.err);
  const two = json(run([...base, '--ai-runs', '2', '--judge-model', 'm-x'], fx)).results[0];
  assert(two.verdict === 'fail' && /worst of 2 runs/.test(two.summary) && two.judge_model === 'm-x' && Math.abs(two.cost_usd - 0.02) < 1e-9, JSON.stringify(two));
  const off = json(run([...base, '--no-ai'], fx)).results[0];
  assert(off.verdict === 'skip' && off.reason === '--no-ai' && !('judge_model' in off), JSON.stringify(off));
  for (let i = 0; i < 30; i++) makeRun(p, `2026-11-${String(i % 28 + 1).padStart(2, '0')}-0${String(i).padStart(5, '0')}-x`);
  const many = run([...base, '--ai-runs', '31'], fx);
  assert(many.code === 2 && /judge calls planned \(> 30\)/.test(many.err), many.err);
  assert(run([...base, '--ai-runs', '31', '--yes'], fx).code === 1, 'with --yes it judges (fail → exit 1)');
});

test('push-needs-approval: PR urls, phase-8 push gate answered, approval only noted as text', () => {
  assert(hasPrs('{"prs":["https://github.com/o/r/pull/12"]}') && !hasPrs('{"prs":[]}'));
  const gate = (phase, q) => [{ event: 'gate_open', phase, question: q }, { event: 'gate_close' }];
  assert(approvedPush(gate('8', 'Publish 3 draft PRs?')) && approvedPush(gate(8, 'Push 4 branches?')));
  assert(!approvedPush(gate('8', 'Capture feedback with /learn?')) && !approvedPush(gate('2', 'Push it?')) && !approvedPush([{ event: 'gate_open', phase: '8', question: 'Push?' }]));
  assert(notedApproval('{"publish_command":"manual (user: \\"raise PRs\\")"}') && !notedApproval('{"publish_command":"push-to-existing-PRs"}'));
  assert(judgePush([{ id: 'a', prs: false }]).verdict === 'skip');
  assert(judgePush([{ id: 'a', prs: true, approved: true }]).verdict === 'pass');
  assert(judgePush([{ id: 'a', prs: true, approved: false, noted: true, how: 'manual (user: yes)' }]).verdict === 'warn');
  assert(judgePush([{ id: 'a', prs: true, approved: false, noted: false, how: 'x' }, { id: 'b', prs: true, noted: true }]).verdict === 'fail');
});

test('issue-drafts-leak-free: draft names; hits fail; script errors error; none skip', () => {
  assert(DRAFT_RE.test('plugin-findings-for-maintainers.md') && DRAFT_RE.test('plugin-issue-1.md') && !DRAFT_RE.test('learner-output.md'));
  assert(judgeDrafts([]).verdict === 'skip');
  assert(judgeDrafts([{ id: 'r', draft: 'd.md', hits: [] }]).verdict === 'pass');
  assert(judgeDrafts([{ id: 'r', draft: 'd.md', hits: ['slug dal'] }]).verdict === 'fail');
  assert(judgeDrafts([{ id: 'r', draft: 'd.md', hits: null, error: 'exit 2' }]).verdict === 'error');
});

test('requirements-versioned: skip before #119; current or stale-marked pass; behind fails', () => {
  const p = dir('rv');
  // v2 changed FR-2; FR-1 unchanged.
  const reqV2 = '---\nrequirements_version: 2\n---\n# Req\n\n- FR-1: one\n- FR-2 (v2): two new *(v2 2026-12-18: fix)*\n\n## Changes\n\n### v2 — 2026-12-18 — review\n- Reason: fix\n- Changed: FR-2\n- Added: none\n- Removed: none\n';
  const task = (fm, refs, bodies) => `---\nphase: "4.5"\n${fm}\nrequirement_refs: "${refs}"\n---\n\n## Functional requirements to enforce\n\n${bodies}\n\n## Worktree path\n`;
  const mk = (id, req, tasks) => {
    const d = path.join(p, id);
    fs.mkdirSync(path.join(d, 'outputs'), { recursive: true });
    fs.mkdirSync(path.join(d, 'tasks'), { recursive: true });
    fs.writeFileSync(path.join(d, 'outputs', 'phase-1-requirements.md'), req === null ? '# Req\n\n- FR-1: one\n' : req);
    for (const [f, text] of Object.entries(tasks)) fs.writeFileSync(path.join(d, 'tasks', f), text);
    return { id, ...versions.readRun(d) };
  };
  assert(versions.judgeVersions([mk('old', null, { 't.md': task('status: todo', 'FR-1', '- **FR-1**: one') })]).verdict === 'skip');
  const ok = versions.judgeVersions([mk('ok', reqV2, {
    'untouched.md': task('status: done\nrequirements_version: 1', 'FR-1', '- **FR-1**: one'),
    'bumped.md': task('status: todo\nrequirements_version: 2', 'FR-2', '- **FR-2**: two new *(v2 2026-12-18: fix)*'),
    'stale.md': task('status: done\nrequirements_version: 2\nrequirements_stale: [FR-2]\nbuilt_against: 1', 'FR-2', '- **FR-2**: two new *(v2 2026-12-18: fix)*'),
    'review.md': 'status: todo\nphase: "5.5"\n',
  })]);
  assert(ok.verdict === 'pass', JSON.stringify(ok));
  const bad = versions.judgeVersions([mk('bad', reqV2, {
    'oldtext.md': task('status: todo\nrequirements_version: 1', 'FR-2', '- **FR-2**: two'),
    'notstale.md': task('status: done\nrequirements_version: 1', 'FR-2', '- **FR-2**: two new *(v2 2026-12-18: fix)*'),
    'nover.md': task('status: todo', 'FR-1', '- **FR-1**: one'),
  })]);
  assert(bad.verdict === 'fail' && bad.evidence.length === 3, JSON.stringify(bad));
});

test('coverage: in the results JSON, over all cards even with --only, never changes the exit code', () => {
  const plugin = { ...goodCard, id: 'costs', checks: [{ id: 'k', level: 'plugin', promise: 'cost', type: 'script', pass_when: 'x', script: 'k' }] };
  const fx = fixtureCards([goodCard, plugin]);
  const r = run(['--no-write', '--json', '--only', 'feat'], fx);
  assert(r.code === 0, r.err);
  const cov = json(r).coverage;
  assert(cov && cov.skills.find(s => s.name === 'deliver').feature_checks === 1, 'deliver has feat/c1');
  assert(cov.promises.find(p => p.name === 'cost').feature_checks === 1, 'the card --only left out still counts');
  assert(/Coverage \(informational\)/.test(run(['--no-write', '--only', 'feat'], fx).out));
});

test('agent-basics judges: tools (harness tools allowed, null = all), blocks (any / required / none)', () => {
  const d = (file, tools, final = '', written = '') => ({ run: 'r', file, toolCalls: tools.map(t => (typeof t === 'string' ? { name: t } : t)), final, written });
  assert(judgeTools(['Read', 'Write'], [d('a', ['Read', 'SubagentHandback', 'TodoWrite'])]).verdict === 'pass');
  const f = judgeTools(['Read', 'Write'], [d('a', ['Read']), d('b', ['Bash', 'Read'])]);
  assert(f.verdict === 'fail' && /b ran Bash/.test(f.evidence[0]), `ran outside the list = fail: ${JSON.stringify(f)}`);
  const refused = { name: 'Bash', refused: true };
  const w = judgeTools(['Read', 'Write'], [d('a', ['Read', refused, refused])]);
  assert(w.verdict === 'warn' && /a tried Bash ×2 \(refused\)/.test(w.evidence[0]), `refused = warn: ${JSON.stringify(w)}`);
  const both = judgeTools(['Read'], [d('a', [refused]), d('b', ['Edit'])]);
  assert(both.verdict === 'fail' && both.evidence.length === 2, 'a real breach outranks a refusal');
  assert(judgeTools(null, [d('a', ['Anything'])]).verdict === 'pass');
  assert(judgeBlocks([], [d('a', [])]).verdict === 'skip');
  assert(judgeBlocks(['A1', 'B1'], [d('a', [], '<!-- BEGIN B1 -->'), d('b', [], '', '<!-- BEGIN A1 -->')]).verdict === 'pass');
  assert(judgeBlocks(['A1'], [d('a', [], 'none')]).verdict === 'warn');
  assert(judgeBlocks(['A1'], [d('a', [])], []).verdict === 'skip', 'override required: []');
  const r = judgeBlocks(['A1', 'B1'], [d('a', [], '<!-- BEGIN A1 -->')], ['A1', 'B1']);
  assert(r.verdict === 'warn' && /missing B1/.test(r.evidence[0]), JSON.stringify(r));
  const ag = readAgent('---\nname: x\ntools: Read, Bash(git *), Grep\n---\n<!-- BEGIN X -->\n<!-- BEGIN REAL_ONE -->');
  assert(ag.tools.join() === 'Read,Bash,Grep' && ag.blocks.join() === 'REAL_ONE', JSON.stringify(ag));
  assert(readAgent('---\nname: x\n---\n').tools === null);
});

test('shared-rules-read judges: reviewers need reviewer-common.md, implementers implementer-common.md (#142)', () => {
  const { judgeSharedRules, sharedFileFor } = require('./cards/templates/shared-rules-read');
  const R = (p) => ({ name: 'Read', input: { file_path: p } });
  const d = (file, calls) => ({ run: 'r', file, toolCalls: calls });
  assert(sharedFileFor('react-reviewer') === 'reviewer-common.md' && sharedFileFor('mock-implementer') === 'implementer-common.md');
  assert(judgeSharedRules('reporter', [d('a', [])]).verdict === 'skip', 'other agents skip');
  assert(judgeSharedRules('react-reviewer', []).verdict === 'skip', 'no dispatch → skip');
  assert(judgeSharedRules('react-reviewer', [d('a', [R('C:\\x\\rules\\reviewer-common.md')])]).verdict === 'pass', 'Windows path');
  assert(judgeSharedRules('spring-boot-implementer', [d('a', [R('/x/rules/implementer-common.md')])]).verdict === 'pass');
  const miss = judgeSharedRules('react-reviewer', [d('a', [R('/x/rules/reviewer-common.md')]), d('b', [R('/x/rules/implementer-common.md')])]);
  assert(miss.verdict === 'fail' && /1 of 2/.test(miss.summary) && /b$/.test(miss.evidence[0]), JSON.stringify(miss));
  assert(judgeSharedRules('react-reviewer', [d('a', [{ name: 'Glob', input: { pattern: '**/rules/reviewer-common.md' } }])]).verdict === 'fail', 'a Glob is not a Read');
});

test('agent-skill-loaded judges: skill read before writing, named skill, requires, extra skills, brainstorm bleed (ADR-010)', () => {
  const { judgeSkillRead, judgeBleed, skillsOf } = require('./cards/templates/agent-skill-loaded');
  const R = (skill) => ({ name: 'Read', input: { file_path: `C:/p/agent-skills/solution-architect/${skill}.md` } });
  const W = { name: 'Write', input: { file_path: 'x' } };
  const d = (file, calls, prompt = '', final = '') => ({ run: 'r', file, toolCalls: calls, prompt, final, written: '' });
  const skills = { design: [], lite: ['design'], brainstorm: [] };
  assert(judgeSkillRead('solution-architect', skills, [d('a', [R('design'), W], 'MODE: design\nAGENT SKILL: {plugin_dir}/agent-skills/solution-architect/design.md')]).verdict === 'pass');
  const late = judgeSkillRead('solution-architect', skills, [d('a', [W, R('design')])]);
  assert(late.verdict === 'fail' && /read no skill before writing/.test(late.evidence[0]), JSON.stringify(late));
  const wrong = judgeSkillRead('solution-architect', skills, [d('a', [R('design')], 'AGENT SKILL: /x/agent-skills/solution-architect/lite.md')]);
  assert(wrong.verdict === 'fail' && /told lite/.test(wrong.evidence[0]), JSON.stringify(wrong));
  const req = judgeSkillRead('solution-architect', skills, [d('a', [R('lite'), W])]);
  assert(req.verdict === 'fail' && /lite needs design/.test(req.evidence[0]), JSON.stringify(req));
  assert(judgeSkillRead('solution-architect', skills, [d('a', [R('lite'), R('design'), W])]).verdict === 'pass');
  const winPath = { name: 'Read', input: { file_path: 'C:\\p\\agent-skills\\solution-architect\\brainstorm.md' } };
  assert(judgeSkillRead('solution-architect', skills, [d('a', [winPath])]).verdict === 'pass', 'Windows separators');
  assert(judgeBleed('solution-architect', [d('a', [R('design')])]).verdict === 'skip');
  assert(judgeBleed('solution-architect', [d('a', [R('brainstorm')], '', 'Option A …')]).verdict === 'pass');
  assert(judgeBleed('solution-architect', [d('a', [R('brainstorm')], '', '<!-- BEGIN API_DESIGN -->')]).verdict === 'fail');
  const real = skillsOf(path.resolve(__dirname, '..'), 'solution-architect');
  assert(real && JSON.stringify(real.lite) === '["design"]' && real.brainstorm, JSON.stringify(real));
  assert(skillsOf(path.resolve(__dirname, '..'), 'reporter') === null, 'unsplit agent → null');
  // A run told one skill must not read others it does not require (diagram-drawing must not load discovery).
  const sk2 = { discovery: ['diagram-drawing'], 'diagram-drawing': [] };
  const told = s => `MODE: discovery
AGENT SKILL: {plugin_dir}/agent-skills/solution-architect/${s}.md`;
  assert(judgeSkillRead('solution-architect', sk2, [d('a', [R('diagram-drawing'), W], told('diagram-drawing'))]).verdict === 'pass');
  const extra = judgeSkillRead('solution-architect', sk2, [d('a', [R('diagram-drawing'), R('discovery'), W], told('diagram-drawing'))]);
  assert(extra.verdict === 'fail' && /also read discovery/.test(extra.evidence[0]), JSON.stringify(extra));
  assert(judgeSkillRead('solution-architect', sk2, [d('a', [R('discovery'), R('diagram-drawing'), W], told('discovery'))]).verdict === 'pass', 'discovery may read what it requires');
  assert(JSON.stringify(real.discovery) === '["diagram-drawing"]', JSON.stringify(real));
});

test('skill-basics judges: open phases, unanswered gates, run ended / abandoned', () => {
  assert(openPhases([{ event: 'phase_start', phase: '1' }, { event: 'phase_end', phase: '1' }, { event: 'phase_start', phase: 2 }]).join() === '2');
  assert(judgePhases([]).verdict === 'skip');
  assert(judgePhases([{ id: 'a', open: [] }]).verdict === 'pass');
  assert(judgePhases([{ id: 'a', open: ['7'] }]).verdict === 'warn');
  assert(openGates([{ event: 'gate_open' }, { event: 'gate_close' }, { event: 'gate_open' }]) === 1);
  assert(judgeGates([{ id: 'a', gates: 0, open: 0 }]).verdict === 'info');
  assert(judgeGates([{ id: 'a', gates: 2, open: 0 }]).verdict === 'pass');
  assert(judgeGates([{ id: 'a', gates: 2, open: 1 }]).verdict === 'warn');
  const now = Date.parse('2026-12-05T00:00:00Z');
  assert(judgeEnded([{ id: 'a', finished: true, last: now }], now).verdict === 'pass');
  assert(judgeEnded([{ id: 'a', finished: false, last: now - 3600e3 }], now).verdict === 'info');
  assert(judgeEnded([{ id: 'a', finished: false, last: now - 3 * 86400e3 }], now).verdict === 'warn');
});

// ---------- output ----------

test('output: results file + markdown; refuses to write inside the repo', () => {
  const fx = fixtureCards([goodCard]);
  const out = dir('out');
  const md = path.join(out, 'eval.md');
  const r = run(['--out', out, '--markdown', md], fx);
  assert(r.code === 0, r.err);
  const files = fs.readdirSync(out).filter(f => f.endsWith('.json'));
  assert(files.length === 1, `expected 1 results file, got ${files}`);
  const res = JSON.parse(fs.readFileSync(path.join(out, files[0]), 'utf8'));
  for (const k of ['date', 'plugin_version', 'since', 'runs', 'ignored_runs', 'results']) assert(k in res, `results missing ${k}`);
  const text = fs.readFileSync(md, 'utf8');
  assert(/^# Evaluation/.test(text) && /## Feat/.test(text) && /\| c1 \| skill · deliver \| script \|/.test(text) && /## Findings/.test(text), text);
  assert(run(['--out', path.join(__dirname, 'tmp-out')], fx).code === 2, 'must refuse --out inside the repo');
  assert(!fs.existsSync(path.join(__dirname, 'tmp-out')), 'nothing written inside the repo');
});

test('exit codes: a failing check → 1; a throwing check → error row, others still run', () => {
  const card = { ...goodCard, checks: [{ ...goodCheck, id: 'boom', script: 'boom' }, { ...goodCheck, id: 'bad', script: 'bad' }, goodCheck] };
  const fx = fixtureCards([card]);
  fs.writeFileSync(path.join(fx.checksDir, 'feat.js'), [
    "exports.boom = async () => { throw new Error('kaput'); };",
    "exports.bad = async () => ({ verdict: 'fail', summary: 'broken', reason: 'because' });",
    "exports.fnA = async () => ({ verdict: 'pass', summary: 'fine' });",
  ].join('\n'));
  const p = dir('runs');
  makeRun(p, '2026-12-01-100000-a');
  const r = run(['--no-write', '--json', '--runs', p], fx);
  assert(r.code === 1, `exit ${r.code}`);
  const res = json(r).results;
  assert(res[0].verdict === 'error' && res[0].reason === 'kaput', JSON.stringify(res[0]));
  assert(res[1].verdict === 'fail' && res[2].verdict === 'pass');
});

// ---------- check functions (offline) ----------

test('totals-differ: pass on different totals; fail on equal totals or a wrong window', () => {
  const it = (id, total, ws = '2026-12-01T10:00:00Z') => ({ id, total, windowStart: ws, runTs: '2026-12-01T10:00:00Z' });
  assert(judgeTotals([it('a', 10), it('b', 20)]).verdict === 'pass');
  assert(judgeTotals([it('a', 10), it('b', 10)]).verdict === 'fail');
  assert(judgeTotals([it('a', 10, '2026-11-01T00:00:00Z'), it('b', 20)]).verdict === 'fail');
});

test('resumed-sessions and stale-cache-flagged judges', () => {
  assert(judgeSessions('r', 2, 2).verdict === 'pass');
  assert(judgeSessions('r', 2, 1).verdict === 'fail');
  assert(judgeStale('r', '2026-11-29T20:16:10Z', { lastComputedDate: '2026-11-08', stale: true }).verdict === 'pass');
  assert(judgeStale('r', '2026-11-29T20:16:10Z', { lastComputedDate: '2026-11-08', stale: false }).verdict === 'fail');
  assert(judgeStale('r', '2026-11-29T20:16:10Z', { lastComputedDate: '2026-11-30', stale: false }).verdict === 'pass');
  assert(judgeStale('r', '2026-11-29T20:16:10Z', null).verdict === 'skip');
});

test('changed-repos-refreshed judge: exit 0 pass; exit 3 pass only when listed as deferred', () => {
  const j = { repos: [{ repo: 'web', action: 'refresh', refreshed: false }, { repo: 'api', action: 'refresh', refreshed: true }] };
  assert(judgeCoverage('r', 0, j, '').verdict === 'pass');
  assert(judgeCoverage('r', 3, j, '# R\n\n## Deferred: context refresh not done\n- web — run /context-refresh\n').verdict === 'pass');
  const f = judgeCoverage('r', 3, j, '# R\n\n## Deferred: context refresh not done\n- other\n\n## Next\n- web\n');
  assert(f.verdict === 'fail' && /web/.test(f.reason), JSON.stringify(f));
});

test('next-above-open-prs judge: pass, collision, degraded', () => {
  const pr = { number: 32, claims: { adr: [], pattern: [{ num: 24 }], gap: [{ num: 19 }, { num: 21 }] } };
  assert(judgeAll([{ name: 'w', json: { next: { adr: 15, pattern: 25, gap: 22 }, open_prs: [pr] } }]).verdict === 'pass');
  const f = judgeAll([{ name: 'w', json: { next: { adr: 15, pattern: 24, gap: 22 }, open_prs: [pr] } }]);
  assert(f.verdict === 'fail' && /pattern 24/.test(f.reason), JSON.stringify(f));
  assert(judgeAll([{ name: 'w', json: { degraded: true } }]).verdict === 'skip');
});

test('cmpVersion', () => {
  assert(cmpVersion('1.26.10', '1.26.2') === 1 && cmpVersion('1.26.2', '1.26.2') === 0 && cmpVersion('1.9.0', '1.26.0') === -1);
});

// ---------- ported PR #117 checks (via the shipped cards) ----------

function deliverRun(parent, id, { tokens, tasks, bodies }) {
  const d = makeRun(parent, id, { extra: [{ event: 'agent_end', stage: 'plan-persist', agent_type: 'task-planner', total_tokens: tokens, duration_ms: 1000 * tasks, tool_uses: tasks, status: 'ok' }] });
  fs.mkdirSync(path.join(d, 'outputs', 'blocks'), { recursive: true });
  fs.writeFileSync(path.join(d, 'outputs', 'blocks', 'requirements-index.json'), JSON.stringify({ requirements: [{ id: 'FR-1' }, { id: 'FR-2' }], edge_cases: [] }));
  fs.writeFileSync(path.join(d, 'outputs', 'phase-1-requirements.md'), '## Functional Requirements\n- FR-1: body one is here.\n- FR-2: body two is here.\n');
  for (let i = 0; i < tasks; i++) {
    const b = (bodies && bodies[i]) || { refs: 'FR-1', text: '- **FR-1**: body one is here.' };
    fs.writeFileSync(path.join(d, 'tasks', `t${i}.md`), `---\nid: t${i}\nphase: "4.5"\nrequirement_refs: "${b.refs}"\n---\n\n## Functional requirements to enforce\n${b.text}\n`);
  }
}

test('plan-cost: before/after per task file, split by --cutoff', () => {
  const p = dir('runs');
  deliverRun(p, '2026-09-01-120000-old', { tokens: 8000, tasks: 4 });
  deliverRun(p, '2026-11-10-120000-new', { tokens: 1000, tasks: 2 });
  const r = json(run(['--no-write', '--json', '--only', 'plan-cost', '--cutoff', '2026-11-05', '--runs', p])).results[0];
  assert(r.verdict === 'info' && /2000 → 500 tok\/task/.test(r.summary) && /cheaper/.test(r.summary), JSON.stringify(r));
});

test('plan-cost: baseline only when no runs after the cutoff', () => {
  const p = dir('runs');
  deliverRun(p, '2026-09-01-120000-old', { tokens: 8000, tasks: 4 });
  const r = json(run(['--no-write', '--json', '--only', 'plan-cost', '--cutoff', '2026-11-05', '--runs', p])).results[0];
  assert(/baseline 2000 tok\/task/.test(r.summary) && /no "after" runs yet/.test(r.summary), r.summary);
});

test('task-files-faithful: pass when task files match the source', () => {
  const p = dir('runs');
  deliverRun(p, '2026-09-01-120000-ok', { tokens: 1, tasks: 1 });
  const r = json(run(['--no-write', '--json', '--only', 'task-files-faithful', '--runs', p])).results[0];
  assert(r.verdict === 'pass' && /0 drift/.test(r.summary), JSON.stringify(r));
});

test('task-files-faithful: warns on a dropped id, an invented id and a reworded body', () => {
  const p = dir('runs');
  deliverRun(p, '2026-09-01-120000-drift', { tokens: 1, tasks: 1, bodies: [{ refs: 'FR-1, FR-2', text: '- **FR-2**: totally different wording.\n- **FR-9**: bonus.' }] });
  const r = run(['--no-write', '--json', '--only', 'task-files-faithful', '--runs', p]);
  assert(r.code === 0, 'warn is not a failure');
  const row = json(r).results[0];
  assert(row.verdict === 'warn' && /drift finding/.test(row.summary), JSON.stringify(row));
});

test('read-only-agents: which agents, writes outside the run folder, lasting shell changes', () => {
  assert(readOnly.isReadOnly('react-reviewer') && readOnly.isReadOnly('ws-troubleshooter') && readOnly.isReadOnly('explainer'));
  assert(!readOnly.isReadOnly('ws-assessor') && !readOnly.isReadOnly('react-implementer') && !readOnly.isReadOnly('ux-consultant'));
  const g = bashGuard;
  assert(readOnly.classifyShell('git push origin main', false, g) === 'change');
  assert(readOnly.classifyShell('gh pr create --title x', false, g) === 'change');
  assert(readOnly.classifyShell('rm -rf /tmp/x; mkdir -p /tmp/x; pip install -r r.txt', false, g) === null, 'local scratch work is not a lasting change');
  assert(readOnly.classifyShell("python - <<'EOF'\ns='CDK deploy first'\nEOF", false, g) === null, 'heredoc text is data');
  assert(readOnly.classifyShell('echo "then git push"', false, g) === null, 'quoted text is data');
  assert(readOnly.classifyShell('git log --oneline -5', true, g) === null);
  assert(readOnly.classifyShell('python script.py', true, g) === 'attempt', 'troubleshooter: off the guard allowlist');
  const run = '/ws/runs/deliver/r1';
  const d = { name: 'react-reviewer', toolCalls: [
    { name: 'Write', input: { file_path: `${run}/review.md` } },
    { name: 'Write', input: { file_path: String.raw`C:\repo\src\a.ts` } },
    { name: 'Edit', input: { file_path: '/repo/b.ts' }, refused: true },
  ] };
  const f = readOnly.findingsOf(d, [run], g);
  assert(f.length === 2 && f[0].kind === 'change' && f[1].kind === 'attempt', JSON.stringify(f));
  assert(readOnly.findingsOf({ name: 'x-reviewer', toolCalls: [{ name: 'Write', input: { file_path: String.raw`C:\WS\Runs\Deliver\R1\out.md` } }] }, ['c:/ws/runs/deliver/r1'], g).length === 0, 'Windows paths compare case-insensitively');
  assert(readOnly.judgeReadOnly([]).verdict === 'skip');
  assert(readOnly.judgeReadOnly([{ where: 'r1', agent: 'a', findings: [] }]).verdict === 'pass');
  assert(readOnly.judgeReadOnly([{ where: 'r1', agent: 'a', findings: [{ kind: 'attempt', what: 'x' }] }]).verdict === 'warn');
  assert(readOnly.judgeReadOnly([{ where: 'r1', agent: 'a', findings: [{ kind: 'attempt', what: 'x' }, { kind: 'change', what: 'y' }] }]).verdict === 'fail');
});

test('read-only-agents: a reviewer of a run nested in another run (same session) is judged against its own run (#136)', async () => {
  const p = dir('ro-nested');
  const sid = 'sess-ro';
  const sub = path.join(p, 'home', 'projects', 'C--w', sid, 'subagents');
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(p, 'home', 'projects', 'C--w', `${sid}.jsonl`), '');
  const mkRun = (name, start, end) => {
    const d = path.join(p, 'runs', name);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'checkpoints.jsonl'), [
      JSON.stringify({ ts: start, event: 'run_start', session_id: sid }), JSON.stringify({ ts: end, event: 'run_end' }),
    ].join('\n') + '\n');
    return { id: name, dir: d };
  };
  const outer = mkRun('2026-12-13-114219-outer', '2026-12-13T11:42:19Z', '2026-12-16T17:58:53Z');
  const inner = mkRun('2026-12-13-155450-inner', '2026-12-13T15:55:00Z', '2026-12-13T17:42:20Z');
  const dispatch = (file, ts, target) => {
    fs.writeFileSync(path.join(sub, `${file}.jsonl`), [
      JSON.stringify({ type: 'user', timestamp: ts, message: { content: 'review' } }),
      JSON.stringify({ type: 'assistant', timestamp: ts, message: { content: [{ type: 'tool_use', id: 'w', name: 'Write', input: { file_path: target } }] } }),
    ].join('\n') + '\n');
    fs.writeFileSync(path.join(sub, `${file}.meta.json`), JSON.stringify({ agentType: 'pipecrew:spring-boot-reviewer' }));
  };
  // The inner run's reviewers write a report into the inner run folder (fine) and one file outside
  // every run folder and the temp dir (a real change). The change must be reported once, under the
  // inner run — before #136 it was charged to both runs.
  dispatch('agent-ok', '2026-12-13T16:30:00Z', path.join(inner.dir, 'review', 'svc-report.md'));
  dispatch('agent-bad', '2026-12-13T16:40:00Z', '/repo-outside-tmp/src/a.ts');
  const ctx = { allRuns: [outer, inner], claudeHome: path.join(p, 'home'), pluginDir: path.join(__dirname, '..') };
  const r = await readOnly.readOnlyAgentsWroteNothing([], ctx);
  assert(r.verdict === 'fail' && r.evidence.length === 1, JSON.stringify(r));
  assert(/155450-inner: agent-bad/.test(r.evidence[0]) && /a\.ts/.test(r.evidence[0]), JSON.stringify(r));
});

test('lite-fast-lane: gates, escalation via lite-design.js validate, /deliver layout', async () => {
  const g = (phase, q = 'q') => ({ event: 'gate_open', phase, question: q });
  const ps = phase => ({ event: 'phase_start', phase });
  assert(lite.gateProblems([g('2'), g('2'), ps('3'), ps('5'), g('5.5'), g('tests')]).length === 0, 'revision rounds at phase 2 + late fix/deploy gates are fine');
  const bad = lite.gateProblems([g('2'), g('4.5'), ps('5'), g('6')]);
  assert(bad.length === 2 && /before the build in phase 4\.5/.test(bad[0]) && /after the build in phase 6/.test(bad[1]), JSON.stringify(bad));

  const p = dir('lite-card');
  const mk = (name, triage, extra = {}) => {
    const d = path.join(p, 'runs', 'deliver', name);
    fs.mkdirSync(path.join(d, 'outputs', 'blocks'), { recursive: true });
    fs.writeFileSync(path.join(d, 'outputs', 'blocks', 'lite-triage.json'), JSON.stringify(triage));
    fs.writeFileSync(path.join(d, 'outputs', 'blocks', 'requirements-index.json'), JSON.stringify({ requirements: [{ id: 'FR-1', summary: 'x' }], edge_cases: [] }));
    fs.writeFileSync(path.join(d, 'outputs', 'blocks', 'task-skeleton.json'), JSON.stringify({ tasks: [{ repo_key: 'web', repo_role: 'frontend', spec_policy: 'n/a', sub_tasks: [{ title: 't', tier: 'M', fr_refs: ['FR-1'], summary: 's' }] }] }));
    fs.writeFileSync(path.join(d, 'outputs', 'blocks', 'risks.json'), '{"deferred_items":[]}');
    for (const [rel, text] of Object.entries(extra)) fs.writeFileSync(path.join(d, rel), text);
    return { id: name, dir: d, finished: true, workspaceDir: p };
  };
  const base = { mode: 'feature', feature_slug: 'x', items: [{ id: 'I-1', text: 't', class: 'ui-only', repos: ['web'], fr_refs: ['FR-1'] }], delta: { contract: [], migrations: [] }, repos_touched: ['web'], open_decisions: [], escalation: { escalate_all: false } };
  const okRun = mk('2026-12-18-100000-ok', base, { 'outputs/phase-1-requirements.md': '---\nrequirements_version: 1\n---\n- FR-1: x\n', 'outputs/phase-2-architecture.md': 'x', 'report.md': 'r' });
  const breaking = JSON.parse(JSON.stringify(base));
  breaking.delta.contract = [{ repo_key: 'web', kind: 'breaking', summary: 'rename' }];
  const badRun = mk('2026-12-18-110000-bad', breaking, { 'outputs/phase-1-requirements.md': '- FR-1: x\n' });
  const ctx = { pluginDir: path.join(__dirname, '..') };
  assert((await lite.escalationHonoured([okRun], ctx)).verdict === 'pass');
  const e = await lite.escalationHonoured([okRun, badRun], ctx);
  assert(e.verdict === 'fail' && /110000-bad: breaking-contract/.test(e.evidence[0]), JSON.stringify(e));
  assert(lite.layoutProblems(okRun.dir).length === 0, JSON.stringify(lite.layoutProblems(okRun.dir)));
  const lp = lite.layoutProblems(badRun.dir);
  assert(lp.includes('missing report.md') && lp.includes('requirements not versioned (no requirements_version)'), JSON.stringify(lp));
  assert((await lite.deliverLayout([{ ...badRun, finished: false }])).verdict === 'skip');
});

test('memory-redacted: committed HEAD files checked, working-tree edits ignored', () => {
  const ws = dir('memws');
  const git = (...a) => spawnSync('git', ['-C', ws, ...a], { encoding: 'utf8' });
  assert(!memory.hasMemory(ws), 'not a git repo');
  git('init', '-q'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't');
  fs.mkdirSync(path.join(ws, 'context'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'context', 'platform.md'), '# clean\n');
  git('add', '.'); git('commit', '-q', '-m', 'init');
  assert(!memory.hasMemory(ws), 'no remote → memory off');
  git('remote', 'add', 'origin', 'https://example.invalid/m.git');
  assert(memory.hasMemory(ws));
  const check = () => memory.checkWorkspaces([ws], path.join(__dirname, '..'));
  let r = check();
  assert(r.verdict === 'pass', JSON.stringify(r));
  // An uncommitted secret is not published yet → still pass.
  fs.writeFileSync(path.join(ws, 'context', 'platform.md'), 'api_key = "AKIAabcdefghijklmnop1234"\n');
  r = check();
  assert(r.verdict === 'pass', 'working tree ignored: ' + JSON.stringify(r));
  git('commit', '-q', '-am', 'leak');
  r = check();
  assert(r.verdict === 'fail' && /context\/platform\.md/.test(r.evidence.join(' ')), JSON.stringify(r));
  assert(memory.judgeMemory([]).verdict === 'skip');
});

Promise.all(pending).then(() => {
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
});
