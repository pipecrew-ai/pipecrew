#!/usr/bin/env node
/** Tests for eval/lib/targets.js — template card expansion (ADR-006 § 10). node eval/lib/targets.test.js */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { TARGETS, expand, expandAll } = require('./targets');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  ok  ${name}`); passed++; }
  catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); failed++; }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'targets-test-'));
for (const f of ['agents/a.md', 'agents/b.md', 'agents/notes.txt', 'skills/s1/SKILL.md', 'skills/s2/SKILL.md', 'skills/empty/README.md']) {
  fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
  fs.writeFileSync(path.join(root, f), '');
}

const tpl = {
  id: 'agent-basics', title: 'T', promise: 'P', applies_to: 'agents',
  exclude: ['b'],
  overrides: { a: { c1: { required: ['X1'] } } },
  checks: [{ id: 'c1', level: 'agent', type: 'script', pass_when: 'x', script: 'f' }, { id: 'c2', level: 'agent', type: 'script', pass_when: 'y', script: 'g' }],
};

test('TARGETS: agents = agents/*.md, skills = dirs with SKILL.md', () => {
  assert(JSON.stringify(TARGETS.agents(root).map(t => t.name)) === '["a","b"]');
  assert(JSON.stringify(TARGETS.skills(root).map(t => t.name)) === '["s1","s2"]');
  assert(TARGETS.skills(root)[0].file === 'skills/s1/SKILL.md');
});

test('expand: one copy per target minus exclude; ids, target field, target object, overrides', () => {
  const out = expand(tpl, root);
  assert(out.length === 1 && out[0].id === 'agent-basics/a' && out[0].template === 'agent-basics', JSON.stringify(out.map(c => c.id)));
  const [c1, c2] = out[0].checks;
  assert(c1.agent === 'a' && c1.target.file === 'agents/a.md' && c1.target.kind === 'agent');
  assert(JSON.stringify(c1.override) === '{"required":["X1"]}' && JSON.stringify(c2.override) === '{}');
  assert(tpl.checks[0].agent === undefined, 'the template itself is not mutated');
});

test('expand: skills template sets check.skill; non-template cards pass through', () => {
  const s = expand({ ...tpl, applies_to: 'skills', exclude: [], overrides: {}, checks: [{ id: 'c', level: 'skill', type: 'script', pass_when: 'x', script: 'f' }] }, root);
  assert(s.map(c => c.checks[0].skill).join() === 's1,s2');
  const plain = { id: 'feat', checks: [] };
  assert(expand(plain, root)[0] === plain);
  assert(expandAll([plain, tpl], root).length === 2);
});

fs.rmSync(root, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
