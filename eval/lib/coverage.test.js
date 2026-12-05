#!/usr/bin/env node
/** Tests for eval/lib/coverage.js (+ unrecorded runs in runs.js, coverage views). node eval/lib/coverage.test.js */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { computeCoverage, summary, phasesOf } = require('./coverage');
const { discoverRuns } = require('./runs');
const { coverageLines, markdown } = require('./render');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  ok  ${name}`); passed++; }
  catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); failed++; }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'coverage-test-'));

const cards = [
  { id: 'f1', checks: [
    { id: 'a', level: 'skill', skill: 'deliver', phase: '7' },
    { id: 'b', level: 'skill', skill: 'deliver' },
    { id: 'c', level: 'agent', agent: 'reporter' },
    { id: 'd', level: 'plugin', promise: 'cost' },
    { id: 'e', level: 'skill', skill: 'ghost' },
  ] },
  { id: 'skill-basics', applies_to: 'skills', exclude: ['learn'], checks: [{ id: 'x' }, { id: 'y' }] },
  { id: 'agent-basics', applies_to: 'agents', checks: [{ id: 'z' }] },
];

test('computeCoverage: feature vs basic checks, runs, phases, gaps, promises, unknown targets', () => {
  const cov = computeCoverage({
    cards, skills: ['deliver', 'learn', 'review'], agents: ['reporter', 'tester'],
    phases: { deliver: ['1', '7'] }, runsBySkill: { deliver: 3 }, dispatchesByAgent: { reporter: 2 },
    unrecordedBySkill: { review: 4 },
  });
  const [deliver, learn, review] = cov.skills;
  assert(deliver.feature_checks === 2, `deliver feature ${deliver.feature_checks}`);
  assert(deliver.basic_checks === 2 && deliver.runs === 3 && deliver.gaps.length === 0, JSON.stringify(deliver));
  assert(JSON.stringify(deliver.phases) === '[{"phase":"1","feature_checks":0},{"phase":"7","feature_checks":1}]', JSON.stringify(deliver.phases));
  assert(learn.basic_checks === 0, 'excluded from the template');
  assert(learn.gaps.join() === 'no feature check,no run data', learn.gaps.join());
  assert(review.unrecorded_runs === 4 && review.gaps.includes('runs not recorded'), JSON.stringify(review));
  const [reporter, tester] = cov.agents;
  assert(reporter.feature_checks === 1 && reporter.basic_checks === 1 && reporter.dispatches === 2 && !reporter.gaps.length, JSON.stringify(reporter));
  assert(tester.gaps.join() === 'no feature check,no run data');
  assert(cov.promises.find(p => p.name === 'cost').feature_checks === 1 && cov.promises.find(p => p.name === 'safety').gaps[0] === 'no feature check');
  assert(cov.unknown_targets.join() === 'skill ghost', cov.unknown_targets.join());
  const s = summary(cov);
  assert(s.skills.total === 3 && s.skills.with_feature === 1 && s.skills.no_run_data === 2 && s.agents.with_feature === 1, JSON.stringify(s));
});

test('phasesOf: ids from phases/phase-{id}-*.md, numeric order', () => {
  const root = path.join(TMP, 'plugin');
  const dir = path.join(root, 'skills', 's', 'phases');
  fs.mkdirSync(dir, { recursive: true });
  for (const f of ['phase-5.5-review.md', 'phase-10-x.md', 'phase-2-b.md', 'pre-flight.md', 'phase-2-extra.md']) fs.writeFileSync(path.join(dir, f), '');
  assert(phasesOf(root, 's').join() === '2,5.5,10', phasesOf(root, 's').join());
  assert(phasesOf(root, 'none').length === 0);
});

test('discoverRuns: run dirs with no checkpoints / no run_start are counted per skill as unrecorded', () => {
  const runs = path.join(TMP, 'ws', 'runs');
  const mk = (rel, lines) => {
    fs.mkdirSync(path.join(runs, rel), { recursive: true });
    if (lines) fs.writeFileSync(path.join(runs, rel, 'checkpoints.jsonl'), lines.map(l => JSON.stringify(l)).join('\n'));
  };
  mk('deliver/r1', [{ event: 'run_start', ts: '2026-12-01T10:00:00Z', skill: 'deliver', run_id: 'r1' }]);
  mk('deliver/r0');
  mk('explain/e1');
  mk('explain/e2');
  mk('mock-requirements/m1', [{ event: 'phase_start' }]);
  const d = discoverRuns([runs]);
  assert(d.runs.length === 1 && d.ignored === 1, JSON.stringify({ n: d.runs.length, ignored: d.ignored }));
  assert(JSON.stringify(d.unrecorded) === '{"deliver":1,"explain":2,"mock-requirements":1}', JSON.stringify(d.unrecorded));
  assert(JSON.stringify(discoverRuns([path.join(runs, 'explain')]).unrecorded) === '{"explain":2}', 'a skill dir works too');
});

test('views: terminal lines and markdown section show counts and gaps', () => {
  const cov = computeCoverage({ cards, skills: ['deliver', 'review'], agents: ['reporter'], unrecordedBySkill: { review: 4 } });
  const t = coverageLines(cov).join('\n');
  assert(/skills 2: 1 with a feature check · 0 with run data/.test(t) && /runs not recorded .*review \(4\)/.test(t) && /none for: safety/.test(t), t);
  const md = markdown({ date: '2026-12-05T00:00:00Z', since: null, plugin_version: '1', runs: [], ignored_runs: 0, results: [], coverage: cov });
  assert(/## Coverage/.test(md) && /\| review \| 0 \| 2 \| 0 \| 4 \|/.test(md), md);
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
