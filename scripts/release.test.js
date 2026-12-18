#!/usr/bin/env node
'use strict';
const assert = require('assert');
const { cmp, unreleasedBody, sectionsOf, suggestVersion, datedChangelog, versionSection, releaseNotes, runsDirs } = require('./release');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ok - ${name}`); }
  catch (e) { failed++; console.log(`  FAIL - ${name}\n    ${e.message}`); }
}

const CL = [
  '# Changelog', '', '## [Unreleased]', '', '### Added', '- New thing.', '', '### Fixed', '- A bug.', '',
  '## [1.2.0] — 2026-01-01', '', '### Changed', '- Old change.', '',
].join('\n');

test('cmp orders versions numerically', () => {
  assert(cmp('1.10.0', '1.9.9') > 0);
  assert(cmp('1.2.3', '1.2.3') === 0);
});

test('unreleasedBody reads up to the next version heading', () => {
  const b = unreleasedBody(CL);
  assert(b.startsWith('### Added') && b.includes('- A bug.') && !b.includes('Old change'), b);
});

test('unreleasedBody: missing heading → null, empty → ""', () => {
  assert.strictEqual(unreleasedBody('# Changelog\n## [1.0.0]\n'), null);
  assert.strictEqual(unreleasedBody('## [Unreleased]\n\n## [1.0.0]\n- x\n'), '');
});

test('unreleasedBody handles CRLF', () => {
  assert(unreleasedBody(CL.replace(/\n/g, '\r\n')).includes('- New thing.'));
});

test('suggestVersion: Added/Changed → minor, Fixed only → patch, BREAKING → major', () => {
  assert.strictEqual(suggestVersion('1.2.0', '### Added\n- x'), '1.3.0');
  assert.strictEqual(suggestVersion('1.2.3', '### Changed\n- x'), '1.3.0');
  assert.strictEqual(suggestVersion('1.2.3', '### Fixed\n- x\n### Internal\n- y'), '1.2.4');
  assert.strictEqual(suggestVersion('1.2.3', '### Changed\n- BREAKING: x'), '2.0.0');
  assert.deepStrictEqual(sectionsOf('### Added\n- a\n### Fixed\n- b'), ['Added', 'Fixed']);
});

test('datedChangelog moves [Unreleased] content under the new version and keeps an empty [Unreleased]', () => {
  const out = datedChangelog(CL, '1.3.0', '2026-02-02');
  assert(/## \[Unreleased\]\n\n## \[1\.3\.0\] — 2026-02-02\n\n### Added/.test(out), out);
  assert.strictEqual(unreleasedBody(out), '');
  assert(versionSection(out, '1.3.0').includes('- A bug.'));
});

test('datedChangelog keeps CRLF line endings', () => {
  const out = datedChangelog(CL.replace(/\n/g, '\r\n'), '1.3.0', '2026-02-02');
  assert(out.includes('## [1.3.0] — 2026-02-02\r\n') && !/[^\r]\n/.test(out));
});

test('datedChangelog refuses an empty [Unreleased] and a duplicate version', () => {
  assert.throws(() => datedChangelog('## [Unreleased]\n\n## [1.0.0]\n- x\n', '1.0.1', 'd'), /empty/);
  assert.throws(() => datedChangelog(CL, '1.2.0', 'd'), /already has/);
});

test('versionSection returns the body without its heading, null when missing', () => {
  assert.strictEqual(versionSection(CL, '1.2.0'), '### Changed\n- Old change.');
  assert.strictEqual(versionSection(CL, '9.9.9'), null);
});

test('releaseNotes adds a gate line, naming waivers', () => {
  assert(/### Release gate\nEval cards on real runs since v1\.2\.0: no failures\./.test(releaseNotes('### Fixed\n- x', { since: 'v1.2.0' })));
  const w = releaseNotes('x', { waivers: ['push-needs-approval/pr-after-gate: old manual publishes'] });
  assert(w.includes('Waived: `push-needs-approval/pr-after-gate` (old manual publishes).'), w);
});

test('runsDirs skips the demo workspace and folders without runs/', () => {
  const reg = { workspaces: [{ slug: 'a', path: 'C:\\w\\a' }, { slug: 'simulate-run-demo', path: '/d' }, { slug: 'b', path: '/w/b' }] };
  assert.deepStrictEqual(runsDirs(reg, d => d !== '/w/b/runs'), ['C:/w/a/runs']);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
