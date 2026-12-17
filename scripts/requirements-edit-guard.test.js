#!/usr/bin/env node
'use strict';
/**
 * Unit tests for requirements-edit-guard.js (ADR-007 silent-edit guard).
 * Zero deps: run with `node requirements-edit-guard.test.js`.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const guard = require('./requirements-edit-guard.js');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  ok  ${name}`); passed++; }
  catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); failed++; }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'req-guard-test-'));
function makeRun(name, { versioned = true, open = false } = {}) {
  const runDir = path.join(TMP, name);
  fs.mkdirSync(path.join(runDir, 'outputs', 'requirements-history'), { recursive: true });
  const body = '# Feature\n\n- FR-1: one\n';
  fs.writeFileSync(path.join(runDir, 'outputs', 'phase-1-requirements.md'), versioned ? `---\nrequirements_version: 2\n---\n\n${body}` : body);
  if (open) fs.writeFileSync(path.join(runDir, 'outputs', guard.WINDOW_MARKER), '{}\n');
  return runDir;
}
const reqOf = (d) => path.join(d, 'outputs', 'phase-1-requirements.md');
const edit = (file_path, tool_name = 'Edit') => ({ tool_name, tool_input: { file_path } });
const bash = (command, cwd) => ({ tool_name: 'Bash', tool_input: { command }, cwd });

const locked = makeRun('locked');
const open = makeRun('open', { open: true });
const draft = makeRun('draft', { versioned: false });

test('Edit/Write/MultiEdit on agreed requirements with no window → deny', () => {
  for (const t of ['Edit', 'Write', 'MultiEdit']) {
    const r = guard.classify(edit(reqOf(locked), t));
    assert(r && r.deny && /begin --run-dir/.test(r.reason), `${t}: ${JSON.stringify(r)}`);
  }
});

test('edit allowed inside an open window', () => {
  assert(guard.classify(edit(reqOf(open))) === null);
});

test('edit allowed before agreement (no version header — Phase 1 drafting)', () => {
  assert(guard.classify(edit(reqOf(draft))) === null);
});

test('Windows backslash paths are recognised', () => {
  const r = guard.classify(edit(reqOf(locked).replace(/\//g, '\\')));
  assert(r && r.deny, JSON.stringify(r));
});

test('requirements-history is never editable, even with a window open', () => {
  const r = guard.classify(edit(path.join(open, 'outputs', 'requirements-history', 'v1.md'), 'Write'));
  assert(r && r.deny && /audit-only/.test(r.reason), JSON.stringify(r));
});

test('unrelated files and same-named files outside outputs/ → no decision', () => {
  assert(guard.classify(edit(path.join(locked, 'tasks', 'a.md'))) === null);
  assert(guard.classify(edit(path.join(locked, 'phase-1-requirements.md'))) === null);
  assert(guard.classify(edit('/repo/src/app.ts')) === null);
  assert(guard.classify({ tool_name: 'Read', tool_input: { file_path: reqOf(locked) } }) === null);
});

test('Bash writes to agreed requirements → deny', () => {
  const p = reqOf(locked);
  for (const cmd of [
    `echo x >> "${p}"`,
    `cat new.md > ${p}`,
    `sed -i 's/one/two/' ${p}`,
    `perl -pi -e 's/a/b/' ${p}`,
    `cp /tmp/new.md ${p}`,
    `mv /tmp/new.md "${p}"`,
    `echo x | tee ${p}`,
    `node -e "require('fs').writeFileSync('${p}', 'x')"`,
    `rm ${p}`,
  ]) {
    const r = guard.classify(bash(cmd));
    assert(r && r.deny && /shell writes/.test(r.reason), `${cmd} → ${JSON.stringify(r)}`);
  }
});

test('Bash relative path resolves against payload cwd', () => {
  const r = guard.classify(bash('sed -i s/a/b/ outputs/phase-1-requirements.md', locked));
  assert(r && r.deny, JSON.stringify(r));
});

test('Bash reads and PipeCrew scripts → no decision', () => {
  const p = reqOf(locked);
  for (const cmd of [
    `cat ${p}`,
    `grep -n FR ${p} > /tmp/out.txt`,
    `cp ${p} /tmp/copy.md`,
    `node scripts/amend-requirements.js amend --run-dir ${locked} --reason x --source review`,
    `node scripts/split-design.js ${p}`,
    `ls ${path.join(locked, 'outputs', 'requirements-history')}`,
  ]) {
    assert(guard.classify(bash(cmd)) === null, cmd);
  }
});

test('PipeCrew script name does not whitelist a chained write', () => {
  const p = reqOf(locked);
  const r = guard.classify(bash(`node scripts/split-design.js ${p} && echo x >> ${p}`));
  assert(r && r.deny, JSON.stringify(r));
});

test('Bash writes inside an open window or before agreement → no decision', () => {
  assert(guard.classify(bash(`sed -i s/a/b/ ${reqOf(open)}`)) === null);
  assert(guard.classify(bash(`cp /tmp/mock/requirements.md ${reqOf(draft)}`)) === null);
});

test('denyOutput is a PreToolUse deny decision', () => {
  const o = JSON.parse(guard.denyOutput('why'));
  assert(o.hookSpecificOutput.hookEventName === 'PreToolUse' && o.hookSpecificOutput.permissionDecision === 'deny');
  assert(/why/.test(o.hookSpecificOutput.permissionDecisionReason));
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
