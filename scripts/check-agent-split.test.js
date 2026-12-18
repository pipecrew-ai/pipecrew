#!/usr/bin/env node
'use strict';
const assert = require('assert');
const { checkSplit } = require('./check-agent-split');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ok - ${name}`); }
  catch (e) { failed++; console.log(`  FAIL - ${name}\n    ${e.message}`); }
}

const ORIGINAL = ['---', 'name: a', '---', '', '# Intro', '', '## Mode A', 'rule a1', 'rule a2', '', '## Mode B', 'rule b1', '', '## Shared', 'rule s'].join('\n') + '\n';
const fm = (n) => `---\nname: ${n}\nagent: a\nrequires: []\n---\n`;
const CORE = ['---', 'name: a', '---', '', '# Intro', '', '## Agent skills', 'load one', '', '## Shared', 'rule s'].join('\n') + '\n';

test('pure move passes and lists core additions', () => {
  const r = checkSplit(ORIGINAL, CORE, { 'a.md': fm('a') + '## Mode A\nrule a1\nrule a2\n', 'b.md': fm('b') + '## Mode B\nrule b1\n' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.deepStrictEqual(r.coreAdditions, ['## Agent skills', 'load one']);
});

test('a dropped line fails', () => {
  const r = checkSplit(ORIGINAL, CORE, { 'a.md': fm('a') + '## Mode A\nrule a1\n', 'b.md': fm('b') + '## Mode B\nrule b1\n' });
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(r.missing.map((m) => m.line), ['rule a2']);
});

test('a reworded line in a skill fails (missing + skill addition)', () => {
  const r = checkSplit(ORIGINAL, CORE, { 'a.md': fm('a') + '## Mode A\nrule a1 (reworded)\nrule a2\n', 'b.md': fm('b') + '## Mode B\nrule b1\n' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.missing[0].line, 'rule a1');
  assert.strictEqual(r.skillAdditions[0].line, 'rule a1 (reworded)');
});

test('a line duplicated into two skills is a skill addition', () => {
  const r = checkSplit(ORIGINAL, CORE, { 'a.md': fm('a') + '## Mode A\nrule a1\nrule a2\nrule b1\n', 'b.md': fm('b') + '## Mode B\nrule b1\n' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.skillAdditions.length, 1);
});

test('skill frontmatter is ignored; blank-line differences do not fail', () => {
  const r = checkSplit(ORIGINAL, CORE, { 'a.md': fm('a') + '\n\n## Mode A\nrule a1\nrule a2\n', 'b.md': fm('b') + '## Mode B\nrule b1' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
});

test('CRLF and LF compare equal', () => {
  const r = checkSplit(ORIGINAL.replace(/\n/g, '\r\n'), CORE, { 'a.md': fm('a') + '## Mode A\nrule a1\nrule a2\n', 'b.md': fm('b') + '## Mode B\nrule b1\n' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
