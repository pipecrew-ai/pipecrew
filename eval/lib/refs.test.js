#!/usr/bin/env node
/**
 * Tests for eval/lib/refs.js — the related-set walk (ADR-006 § 9).
 * Builds small fake plugin trees in a temp dir; one check runs against the real plugin.
 * Zero deps: node eval/lib/refs.test.js
 */

const fs = require('fs');
const { loadCards } = require('./cards');
const os = require('os');
const path = require('path');
const { seeds, refsIn, relatedSet, explain, touches } = require('./refs');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  ok  ${name}`); passed++; }
  catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); failed++; }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'refs-test-'));
let n = 0;
/** Write a fake plugin tree: { 'agents/a.md': 'text', ... } → root dir. */
function tree(files) {
  const root = path.join(TMP, `p${n++}`);
  for (const [rel, body] of Object.entries(files)) {
    const f = path.join(root, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, body);
  }
  return root;
}

// ---------- refsIn: each pattern ----------

test('refsIn: scripts, templates, rules, agents (all forms); only existing files', () => {
  const p = tree({
    'agents/a.md': [
      'run `{plugin_dir}/scripts/one.js` then scripts/two.js and scripts/missing.js',
      'see {plugin_dir}/templates/blocks/x.example.json and templates/t.md.template.',
      'a dir: templates/blocks/ (ignored)',
      'follow {plugin_dir}/rules/r1.md and rules/r2.md',
      'dispatch pipecrew:b, **subagent_type**: `c`, read {plugin_dir}/agents/d.md; pipecrew:learn is a skill',
    ].join('\n'),
    'scripts/one.js': '', 'scripts/two.js': '',
    'templates/blocks/x.example.json': '{}', 'templates/t.md.template': '',
    'rules/r1.md': '', 'rules/r2.md': '',
    'agents/b.md': '', 'agents/c.md': '', 'agents/d.md': '',
  });
  const got = refsIn('agents/a.md', p);
  const want = ['scripts/one.js', 'scripts/two.js', 'templates/blocks/x.example.json', 'templates/t.md.template',
    'rules/r1.md', 'rules/r2.md', 'agents/b.md', 'agents/c.md', 'agents/d.md'];
  assert(same(got, want), JSON.stringify(got));
});

test('refsIn: prose is not a path (EC-4)', () => {
  const p = tree({ 'rules/r.md': 'the skills folder; rules of thumb; myscripts/x.js; the agents directory', 'scripts/x.js': '' });
  assert(refsIn('rules/r.md', p).length === 0, JSON.stringify(refsIn('rules/r.md', p)));
});

test('refsIn: skills/ and phases/ only inside the same skill', () => {
  const p = tree({
    'skills/s/SKILL.md': 'phases/phase-1-a.md · {plugin_dir}/skills/s/helper.md · skills/other/SKILL.md',
    'skills/s/phases/phase-1-a.md': '', 'skills/s/helper.md': '', 'skills/other/SKILL.md': '',
    'rules/r.md': 'see skills/s/helper.md',
  });
  assert(same(refsIn('skills/s/SKILL.md', p), ['skills/s/phases/phase-1-a.md', 'skills/s/helper.md']), JSON.stringify(refsIn('skills/s/SKILL.md', p)));
  assert(refsIn('rules/r.md', p).length === 0, 'a rule mentioning a skill file is a pointer, not followed');
  assert(same(refsIn('skills/s/SKILL.md', p, { noPhases: true }), ['skills/s/helper.md']), 'noPhases');
});

test('refsIn: scripts follow require(./x); templates are leaves', () => {
  const p = tree({
    'scripts/a.js': "const b = require('./b'); const c = require('./c.js'); require('fs');",
    'scripts/b.js': '', 'scripts/c.js': '',
    'templates/t.md': 'rules/r.md scripts/b.js', 'rules/r.md': '',
  });
  assert(same(refsIn('scripts/a.js', p), ['scripts/b.js', 'scripts/c.js']), JSON.stringify(refsIn('scripts/a.js', p)));
  assert(refsIn('templates/t.md', p).length === 0, 'templates are leaves');
});

// ---------- seeds ----------

test('seeds: agent, skill, skill + phase (4.5 falls back to phase-4-*), plugin = none', () => {
  const p = tree({
    'agents/a.md': '', 'skills/s/SKILL.md': '',
    'skills/s/phases/phase-4-plan.md': '', 'skills/s/phases/phase-5-build.md': '', 'skills/s/phases/phase-5.5-review.md': '',
  });
  assert(same(seeds({ level: 'agent', agent: 'a' }, p), ['agents/a.md']));
  assert(same(seeds({ level: 'skill', skill: 's' }, p), ['skills/s/SKILL.md']));
  assert(same(seeds({ level: 'skill', skill: 's', phase: '5' }, p), ['skills/s/SKILL.md', 'skills/s/phases/phase-5-build.md']));
  assert(same(seeds({ level: 'skill', skill: 's', phase: '5.5' }, p), ['skills/s/SKILL.md', 'skills/s/phases/phase-5.5-review.md']));
  assert(same(seeds({ level: 'skill', skill: 's', phase: '4.5' }, p), ['skills/s/SKILL.md', 'skills/s/phases/phase-4-plan.md']));
  assert(seeds({ level: 'plugin', promise: 'cost' }, p).length === 0);
  assert(seeds({ level: 'agent', agent: 'missing' }, p).length === 0);
});

// ---------- relatedSet ----------

const walkTree = () => tree({
  'agents/a.md': 'follow rules/common.md',
  'rules/common.md': 'run scripts/x.js; see rules/loop.md',
  'rules/loop.md': 'back to rules/common.md and itself rules/loop.md',
  'scripts/x.js': "require('./y')",
  'scripts/y.js': '',
  'skills/s/SKILL.md': 'phases/phase-1-a.md phases/phase-2-b.md rules/common.md',
  'skills/s/phases/phase-1-a.md': 'dispatch pipecrew:a',
  'skills/s/phases/phase-2-b.md': 'scripts/z.js',
  'scripts/z.js': '',
});

test('relatedSet: transitive walk, cycles terminate (EC-6), scripts follow require', () => {
  const p = walkTree();
  const via = relatedSet({ level: 'agent', agent: 'a' }, {}, { pluginDir: p });
  assert(same(via.keys(), ['agents/a.md', 'rules/common.md', 'rules/loop.md', 'scripts/x.js', 'scripts/y.js']), JSON.stringify([...via.keys()]));
});

test('relatedSet: a phase check does not inherit the other phases through SKILL.md', () => {
  const p = walkTree();
  const via = relatedSet({ level: 'skill', skill: 's', phase: '1' }, {}, { pluginDir: p });
  assert(via.has('skills/s/phases/phase-1-a.md') && via.has('agents/a.md') && via.has('rules/common.md'), JSON.stringify([...via.keys()]));
  assert(!via.has('skills/s/phases/phase-2-b.md') && !via.has('scripts/z.js'), JSON.stringify([...via.keys()]));
  const whole = relatedSet({ level: 'skill', skill: 's' }, {}, { pluginDir: p });
  assert(whole.has('skills/s/phases/phase-2-b.md') && whole.has('scripts/z.js'), 'whole skill includes every phase');
});

test('relatedSet: ignore list; scripts a check ran; related_extra (file + glob); plugin level (EC-3)', () => {
  const p = walkTree();
  const ig = relatedSet({ level: 'agent', agent: 'a' }, {}, { pluginDir: p, ignore: ['rules/common.md'] });
  assert(same(ig.keys(), ['agents/a.md']), `ignored files are not followed: ${JSON.stringify([...ig.keys()])}`);
  const sc = relatedSet({ level: 'plugin', promise: 'cost' }, {}, { pluginDir: p, scripts: ['x', 'nope'] });
  assert(same(sc.keys(), ['scripts/x.js', 'scripts/y.js']), JSON.stringify([...sc.keys()]));
  const ex = relatedSet({ level: 'plugin', promise: 'cost' }, { related_extra: ['agents/a.md', 'skills/s/**'] }, { pluginDir: p });
  assert(ex.has('agents/a.md') && ex.has('rules/common.md'), 'related_extra files are walked too');
  assert(ex.globs.length === 1, 'glob kept as a matcher');
  const empty = relatedSet({ level: 'plugin', promise: 'cost' }, {}, { pluginDir: p });
  assert(empty.size === 0 && empty.globs.length === 0, 'plugin level without related_extra is empty');
});

test('explain: chain back to the seed / (script) / (related_extra)', () => {
  const p = walkTree();
  const via = relatedSet({ level: 'agent', agent: 'a' }, {}, { pluginDir: p });
  assert(JSON.stringify(explain(via, 'scripts/y.js')) === JSON.stringify(['scripts/y.js', 'scripts/x.js', 'rules/common.md', 'agents/a.md']), JSON.stringify(explain(via, 'scripts/y.js')));
  const sc = relatedSet({ level: 'plugin', promise: 'cost' }, { related_extra: ['agents/a.md'] }, { pluginDir: p, scripts: ['x'] });
  assert(explain(sc, 'scripts/y.js').slice(-1)[0] === '(script)', JSON.stringify(explain(sc, 'scripts/y.js')));
  assert(explain(sc, 'rules/common.md').slice(-1)[0] === '(related_extra)', JSON.stringify(explain(sc, 'rules/common.md')));
  assert(explain(via, 'not/there.md').length === 0);
});

test('touches: set members and related_extra globs; Windows paths normalised (EC-2)', () => {
  const p = walkTree();
  const via = relatedSet({ level: 'agent', agent: 'a' }, { related_extra: ['docs/**'] }, { pluginDir: p });
  assert(same(touches(via, ['rules\\common.md', 'docs/x/y.md', 'agents/other.md']), ['rules/common.md', 'docs/x/y.md']));
  assert(touches(via, []).length === 0);
});

// ---------- the real plugin: former hand-written lists (ADR-006 § 9 expected entries) ----------

test('real plugin: each card\'s former related files are in its computed sets', () => {
  const root = path.resolve(__dirname, '..', '..');
  const cardsDir = path.join(__dirname, '..', 'cards');
  const expected = {
    'token-report-per-run': { scripts: ['orch-tokens'], files: ['scripts/orch-tokens.js', 'agents/reporter.md'] },
    'task-files-faithful': { scripts: [], files: ['agents/task-planner.md', 'scripts/assemble-task-file.js'] },
    'plan-cost': { scripts: [], files: ['agents/task-planner.md', 'scripts/assemble-task-file.js', 'skills/deliver/phases/phase-4-plan.md'] },
    'context-refresh-coverage': { scripts: ['changed-repos'], files: ['scripts/changed-repos.js', 'skills/deliver/phases/phase-7-report.md', 'skills/deliver/phases/phase-8-pr-publish.md'] },
    'memory-numbers': { scripts: ['memory-numbers'], files: ['scripts/memory-numbers.js', 'scripts/sync-memory.js', 'skills/learn/SKILL.md', 'skills/memory-sync/SKILL.md'] },
  };
  const misses = [];
  for (const [id, exp] of Object.entries(expected)) {
    const card = loadCards(cardsDir).cards.find(c => c.id === id);
    const union = new Set();
    let globs = [];
    for (const check of card.checks) {
      const via = relatedSet(check, card, { pluginDir: root, scripts: exp.scripts });
      for (const f of via.keys()) union.add(f);
      globs = globs.concat(via.globs);
    }
    for (const f of exp.files) if (!union.has(f) && !globs.some(re => re.test(f))) misses.push(`${id}: ${f}`);
  }
  assert(!misses.length, `missing: ${misses.join(', ')}`);
});

test('refsIn: a ${CLAUDE_PLUGIN_ROOT}/ path (accepted, though shared files use {plugin_dir}/) resolves like {plugin_dir}/', () => {
  const p = tree({
    'agents/a.md': 'Apply `${CLAUDE_PLUGIN_ROOT}/rules/r.md`. Run `node ${CLAUDE_PLUGIN_ROOT}/scripts/s.js`. Use `{plugin_dir}/rules/q.md`.',
    'rules/r.md': 'r', 'rules/q.md': 'q', 'scripts/s.js': '',
  });
  const got = refsIn('agents/a.md', p);
  assert(same(got, ['rules/r.md', 'rules/q.md', 'scripts/s.js']), JSON.stringify(got));
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
