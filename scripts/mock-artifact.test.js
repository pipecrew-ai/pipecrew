#!/usr/bin/env node
/**
 * Unit tests for mock-artifact.js.
 * Zero deps: run with `node mock-artifact.test.js`.
 *
 * Covers --list and --validate exit-code contract (0/1/2) and FR-8 validity
 * rules. Uses --mocks-dir=<path> to bypass workspace-registry resolution.
 */

'use strict';

const fs   = require('fs');
const os   = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, 'mock-artifact.js');
const TMP    = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-artifact-test-'));

let passed = 0, failed = 0;
function test(name, fn) {
  try   { fn(); console.log(`  ok  ${name}`); passed++; }
  catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); failed++; }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function run(...extraArgs) {
  const r = spawnSync('node', [SCRIPT, ...extraArgs], { encoding: 'utf8' });
  return { exitCode: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}

function makeArtifact(baseDir, slug, opts = {}) {
  const dir = path.join(baseDir, slug);
  fs.mkdirSync(path.join(dir, 'screens'), { recursive: true });

  // MOCKS_INDEX.md
  if (opts.noIndex) {
    // don't create it
  } else if (opts.emptyIndex) {
    fs.writeFileSync(path.join(dir, 'MOCKS_INDEX.md'), '');
  } else {
    fs.writeFileSync(path.join(dir, 'MOCKS_INDEX.md'),
      `# Mocks Index\n- requirements.md\n- implementation-spec.md\n`);
  }

  // requirements.md
  if (opts.noRequirements) {
    // don't create it
  } else if (opts.noRequirementsIndex) {
    fs.writeFileSync(path.join(dir, 'requirements.md'),
      '# Requirements\n\nJust prose, no index block.\n');
  } else if (opts.emptyRequirementsArray) {
    fs.writeFileSync(path.join(dir, 'requirements.md'), [
      '# Requirements',
      '',
      '<!-- BEGIN REQUIREMENTS_INDEX -->',
      '```json',
      JSON.stringify({ requirements: [], edge_cases: [] }, null, 2),
      '```',
      '<!-- END REQUIREMENTS_INDEX -->',
    ].join('\n'));
  } else if (opts.malformedJson) {
    fs.writeFileSync(path.join(dir, 'requirements.md'), [
      '# Requirements',
      '',
      '<!-- BEGIN REQUIREMENTS_INDEX -->',
      '```json',
      '{ this is not valid json }',
      '```',
      '<!-- END REQUIREMENTS_INDEX -->',
    ].join('\n'));
  } else {
    // Valid requirements
    const reqIndex = {
      requirements: [{ id: 'FR-1', summary: 'User can do something' }],
      edge_cases:   [{ id: 'EC-1', summary: 'Empty state', applies_to: ['FR-1'] }],
    };
    fs.writeFileSync(path.join(dir, 'requirements.md'), [
      '# Requirements',
      '',
      '## Overview',
      'This feature does X.',
      '',
      '<!-- BEGIN REQUIREMENTS_INDEX -->',
      '```json',
      JSON.stringify(reqIndex, null, 2),
      '```',
      '<!-- END REQUIREMENTS_INDEX -->',
    ].join('\n'));
  }

  // implementation-spec.md (names the default screen so there is no drift)
  if (opts.noSpec) {
    // don't create it
  } else if (opts.noSpecDelims) {
    fs.writeFileSync(path.join(dir, 'implementation-spec.md'),
      '# Spec\n\nJust prose, no IMPLEMENTATION_SPEC delimiters.\n');
  } else if (opts.specBody) {
    fs.writeFileSync(path.join(dir, 'implementation-spec.md'), [
      '# Spec',
      '',
      '<!-- BEGIN IMPLEMENTATION_SPEC -->',
      opts.specBody,
      '<!-- END IMPLEMENTATION_SPEC -->',
    ].join('\n'));
  } else {
    fs.writeFileSync(path.join(dir, 'implementation-spec.md'), [
      '# Spec',
      '',
      '<!-- BEGIN IMPLEMENTATION_SPEC -->',
      '### Implementation Specification',
      'Screens: main-screen. FLOW: entry = main-screen.',
      '<!-- END IMPLEMENTATION_SPEC -->',
    ].join('\n'));
  }

  // screens/ — one html by default; opts.noScreens leaves it empty;
  // opts.driftScreen adds a second screen the spec does not name
  if (!opts.noScreens) {
    fs.writeFileSync(path.join(dir, 'screens', 'main-screen.html'), '<!doctype html><title>Main</title>');
  }
  if (opts.driftScreen) {
    fs.writeFileSync(path.join(dir, 'screens', 'orphan-screen.html'), '<!doctype html><title>Orphan</title>');
  }

  return dir;
}

// ---------------------------------------------------------------------------
// --list tests
// ---------------------------------------------------------------------------
const listDir = path.join(TMP, 'list-tests');
fs.mkdirSync(listDir, { recursive: true });

test('--list: absent mocks dir → exit 0, empty output', () => {
  const absentDir = path.join(TMP, 'does-not-exist-mocks');
  const r = run('--list', `--mocks-dir=${absentDir}`);
  assert(r.exitCode === 0, `expected exit 0, got ${r.exitCode}`);
  assert(r.stdout.trim() === '', `expected empty stdout, got: ${JSON.stringify(r.stdout)}`);
});

test('--list: empty mocks dir → exit 0, empty output', () => {
  const emptyDir = path.join(TMP, 'empty-mocks');
  fs.mkdirSync(emptyDir, { recursive: true });
  const r = run('--list', `--mocks-dir=${emptyDir}`);
  assert(r.exitCode === 0, `expected exit 0, got ${r.exitCode}`);
  assert(r.stdout.trim() === '', `expected empty stdout, got: ${JSON.stringify(r.stdout)}`);
});

test('--list: one slug → prints it', () => {
  const dir = path.join(TMP, 'one-slug-mocks');
  fs.mkdirSync(path.join(dir, 'my-feature'), { recursive: true });
  const r = run('--list', `--mocks-dir=${dir}`);
  assert(r.exitCode === 0, `expected exit 0, got ${r.exitCode}`);
  assert(r.stdout.trim() === 'my-feature', `expected 'my-feature', got: ${JSON.stringify(r.stdout.trim())}`);
});

test('--list: multiple slugs → each on its own line', () => {
  const dir = path.join(TMP, 'multi-slug-mocks');
  fs.mkdirSync(path.join(dir, 'feature-a'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'feature-b'), { recursive: true });
  const r = run('--list', `--mocks-dir=${dir}`);
  assert(r.exitCode === 0, `expected exit 0, got ${r.exitCode}`);
  const lines = r.stdout.trim().split('\n').sort();
  assert(lines.includes('feature-a'), 'feature-a missing');
  assert(lines.includes('feature-b'), 'feature-b missing');
});

// ---------------------------------------------------------------------------
// --validate tests
// ---------------------------------------------------------------------------
const validateDir = path.join(TMP, 'validate-mocks');
fs.mkdirSync(validateDir, { recursive: true });

test('--validate: missing dir → exit 2 (EC-2 hard stop)', () => {
  const r = run('--validate=nonexistent-slug', `--mocks-dir=${validateDir}`);
  assert(r.exitCode === 2, `expected exit 2, got ${r.exitCode}`);
  const result = JSON.parse(r.stdout.trim());
  assert(result.valid === false, 'expected valid: false');
  assert(result.exit_code === 2, 'expected exit_code: 2 in result');
});

test('--validate: well-formed artifact → exit 0', () => {
  makeArtifact(validateDir, 'well-formed');
  const r = run('--validate=well-formed', `--mocks-dir=${validateDir}`);
  assert(r.exitCode === 0, `expected exit 0, got ${r.exitCode}; stderr: ${r.stderr}`);
  const result = JSON.parse(r.stdout.trim());
  assert(result.valid === true, `expected valid: true, got: ${JSON.stringify(result)}`);
  assert(result.defect === null, `expected no defect, got: ${result.defect}`);
});

test('--validate: MOCKS_INDEX.md absent → exit 1, invalid', () => {
  makeArtifact(validateDir, 'no-index', { noIndex: true });
  const r = run('--validate=no-index', `--mocks-dir=${validateDir}`);
  assert(r.exitCode === 1, `expected exit 1, got ${r.exitCode}`);
  const result = JSON.parse(r.stdout.trim());
  assert(result.valid === false, 'expected valid: false');
  assert(result.defect && result.defect.includes('MOCKS_INDEX.md'), `defect should mention MOCKS_INDEX.md: ${result.defect}`);
});

test('--validate: MOCKS_INDEX.md empty → exit 1, invalid', () => {
  makeArtifact(validateDir, 'empty-index', { emptyIndex: true });
  const r = run('--validate=empty-index', `--mocks-dir=${validateDir}`);
  assert(r.exitCode === 1, `expected exit 1, got ${r.exitCode}`);
  const result = JSON.parse(r.stdout.trim());
  assert(result.valid === false, 'expected valid: false');
});

test('--validate: REQUIREMENTS_INDEX block absent → exit 1, invalid', () => {
  makeArtifact(validateDir, 'no-req-index', { noRequirementsIndex: true });
  const r = run('--validate=no-req-index', `--mocks-dir=${validateDir}`);
  assert(r.exitCode === 1, `expected exit 1, got ${r.exitCode}`);
  const result = JSON.parse(r.stdout.trim());
  assert(result.valid === false, 'expected valid: false');
  assert(result.defect && result.defect.includes('REQUIREMENTS_INDEX'), `defect should mention REQUIREMENTS_INDEX: ${result.defect}`);
});

test('--validate: REQUIREMENTS_INDEX with empty requirements[] → exit 1, invalid', () => {
  makeArtifact(validateDir, 'empty-req-array', { emptyRequirementsArray: true });
  const r = run('--validate=empty-req-array', `--mocks-dir=${validateDir}`);
  assert(r.exitCode === 1, `expected exit 1, got ${r.exitCode}`);
  const result = JSON.parse(r.stdout.trim());
  assert(result.valid === false, 'expected valid: false');
  assert(result.defect && result.defect.includes('empty'), `defect should mention empty: ${result.defect}`);
});

test('--validate: malformed JSON in REQUIREMENTS_INDEX → exit 1, invalid', () => {
  makeArtifact(validateDir, 'bad-json', { malformedJson: true });
  const r = run('--validate=bad-json', `--mocks-dir=${validateDir}`);
  assert(r.exitCode === 1, `expected exit 1, got ${r.exitCode}`);
  const result = JSON.parse(r.stdout.trim());
  assert(result.valid === false, 'expected valid: false');
  assert(result.defect && result.defect.includes('malformed'), `defect should mention malformed: ${result.defect}`);
});

test('--validate: implementation-spec.md absent → exit 1, invalid', () => {
  makeArtifact(validateDir, 'no-spec', { noSpec: true });
  const r = run('--validate=no-spec', `--mocks-dir=${validateDir}`);
  assert(r.exitCode === 1, `expected exit 1, got ${r.exitCode}`);
  const result = JSON.parse(r.stdout.trim());
  assert(result.valid === false, 'expected valid: false');
  assert(result.defect && result.defect.includes('implementation-spec.md'), `defect should mention implementation-spec.md: ${result.defect}`);
});

test('--validate: spec without IMPLEMENTATION_SPEC delimiters → exit 1, invalid', () => {
  makeArtifact(validateDir, 'no-spec-delims', { noSpecDelims: true });
  const r = run('--validate=no-spec-delims', `--mocks-dir=${validateDir}`);
  assert(r.exitCode === 1, `expected exit 1, got ${r.exitCode}`);
  const result = JSON.parse(r.stdout.trim());
  assert(result.valid === false, 'expected valid: false');
  assert(result.defect && result.defect.includes('IMPLEMENTATION_SPEC'), `defect should mention IMPLEMENTATION_SPEC: ${result.defect}`);
});

test('--validate: empty screens/ → exit 1, invalid', () => {
  makeArtifact(validateDir, 'no-screens', { noScreens: true });
  const r = run('--validate=no-screens', `--mocks-dir=${validateDir}`);
  assert(r.exitCode === 1, `expected exit 1, got ${r.exitCode}`);
  const result = JSON.parse(r.stdout.trim());
  assert(result.valid === false, 'expected valid: false');
  assert(result.defect && result.defect.includes('screens'), `defect should mention screens: ${result.defect}`);
});

test('--validate: spec<->screens drift → exit 0 valid, with a warning', () => {
  makeArtifact(validateDir, 'drift', { driftScreen: true });
  const r = run('--validate=drift', `--mocks-dir=${validateDir}`);
  assert(r.exitCode === 0, `expected exit 0 (warnings do not fail), got ${r.exitCode}; stderr: ${r.stderr}`);
  const result = JSON.parse(r.stdout.trim());
  assert(result.valid === true, `expected valid: true, got ${JSON.stringify(result)}`);
  assert(Array.isArray(result.warnings) && result.warnings.some(w => w.includes('orphan-screen.html')),
    `expected a drift warning for orphan-screen.html, got ${JSON.stringify(result.warnings)}`);
});

test('--validate: well-formed artifact has empty warnings[]', () => {
  const r = run('--validate=well-formed', `--mocks-dir=${validateDir}`);
  assert(r.exitCode === 0, `expected exit 0, got ${r.exitCode}`);
  const result = JSON.parse(r.stdout.trim());
  assert(Array.isArray(result.warnings) && result.warnings.length === 0, `expected no warnings, got ${JSON.stringify(result.warnings)}`);
});

test('--validate: result JSON includes path field', () => {
  const r = run('--validate=well-formed', `--mocks-dir=${validateDir}`);
  assert(r.exitCode === 0, `expected exit 0, got ${r.exitCode}`);
  const result = JSON.parse(r.stdout.trim());
  assert(result.path, 'expected path field in result');
  assert(result.path.endsWith('well-formed'), `expected path to end with 'well-formed': ${result.path}`);
});

// ---------------------------------------------------------------------------
// spec_depth (#101) — reported, never fails validity, never a warning
// ---------------------------------------------------------------------------
const DEEP_SPEC = [
  '### Implementation Specification',
  'Screens: main-screen. FLOW: entry = main-screen.',
  '**Component tree**:',
  '- MainScreen > ItemsTable',
  '**Layout spec**:',
  'Two-column grid.',
  '**Component choices**:',
  'DataTable, Button.',
  '**State specs**:',
  'Loading: skeleton rows. Empty: empty-state card. Error: inline alert with retry.',
  '**Interaction specs**:',
  'Row click opens the detail dialog.',
  '**Data requirements**:',
  'GET /items → items[].name',
].join('\n');

test('spec_depth: full per-component spec → ok, no missing', () => {
  makeArtifact(validateDir, 'deep-spec', { specBody: DEEP_SPEC });
  const r = run('--validate=deep-spec', `--mocks-dir=${validateDir}`);
  assert(r.exitCode === 0, `expected exit 0, got ${r.exitCode}`);
  const result = JSON.parse(r.stdout.trim());
  assert(result.spec_depth && result.spec_depth.ok === true, `expected spec_depth.ok true, got ${JSON.stringify(result.spec_depth)}`);
  assert(result.spec_depth.missing.length === 0, `expected no missing, got ${JSON.stringify(result.spec_depth.missing)}`);
});

test('spec_depth: heading-style labels (### States, ## Interactions) are detected', () => {
  const body = DEEP_SPEC
    .replace('**State specs**:', '### States')
    .replace('**Interaction specs**:', '## Interactions')
    .replace('**Data requirements**:', '- **Data binding**:');
  makeArtifact(validateDir, 'heading-spec', { specBody: body });
  const result = JSON.parse(run('--validate=heading-spec', `--mocks-dir=${validateDir}`).stdout.trim());
  assert(result.spec_depth.ok === true, `expected ok, got ${JSON.stringify(result.spec_depth)}`);
});

test('spec_depth: per-screen-only spec → not ok, still valid, warnings[] untouched', () => {
  const r = run('--validate=well-formed', `--mocks-dir=${validateDir}`);
  assert(r.exitCode === 0, `thin spec must stay valid, got exit ${r.exitCode}`);
  const result = JSON.parse(r.stdout.trim());
  assert(result.valid === true, 'expected valid: true');
  assert(result.warnings.length === 0, `spec depth must not add warnings, got ${JSON.stringify(result.warnings)}`);
  assert(result.spec_depth.ok === false, 'expected spec_depth.ok false');
  for (const m of ['section:components', 'section:layout', 'section:states', 'section:interactions', 'section:data', 'state:loading', 'state:empty', 'state:error']) {
    assert(result.spec_depth.missing.includes(m), `expected missing to include ${m}: ${JSON.stringify(result.spec_depth.missing)}`);
  }
});

test('spec_depth: mid-sentence section words do not count; missing state words are listed', () => {
  const body = [
    'The layout is simple and the components are standard.',
    '**Component tree**: A',
    '**Layout spec**: B',
    '**State specs**: Loading spinner only.',
    '**Interaction specs**: C',
    '**Data requirements**: D',
  ].join('\n');
  makeArtifact(validateDir, 'partial-states', { specBody: body });
  const result = JSON.parse(run('--validate=partial-states', `--mocks-dir=${validateDir}`).stdout.trim());
  assert(result.spec_depth.ok === false, 'expected not ok');
  assert(JSON.stringify(result.spec_depth.missing) === JSON.stringify(['state:empty', 'state:error']),
    `expected only empty/error missing, got ${JSON.stringify(result.spec_depth.missing)}`);

  makeArtifact(validateDir, 'prose-only', { specBody: 'The layout is simple; states: loading, empty, error. Interactions are clicks.' });
  const r2 = JSON.parse(run('--validate=prose-only', `--mocks-dir=${validateDir}`).stdout.trim());
  assert(r2.spec_depth.missing.includes('section:layout'), `mid-sentence "layout" must not count: ${JSON.stringify(r2.spec_depth.missing)}`);
  assert(r2.spec_depth.missing.includes('section:interactions'), `mid-sentence "Interactions" must not count: ${JSON.stringify(r2.spec_depth.missing)}`);
});

test('spec_depth: absent when the artifact is invalid', () => {
  const r = run('--validate=no-spec-delims', `--mocks-dir=${validateDir}`);
  const result = JSON.parse(r.stdout.trim());
  assert(result.valid === false && result.spec_depth === undefined, `expected no spec_depth on invalid, got ${r.stdout}`);
});

// ---------------------------------------------------------------------------
// No-args error
// ---------------------------------------------------------------------------
test('no args → exit 1 with usage message', () => {
  const r = spawnSync('node', [SCRIPT], { encoding: 'utf8' });
  assert(r.status === 1, `expected exit 1, got ${r.status}`);
  assert((r.stderr || '').includes('usage:'), 'expected usage message on stderr');
});

// Cleanup
fs.rmSync(TMP, { recursive: true, force: true });

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
