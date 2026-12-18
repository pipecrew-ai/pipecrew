#!/usr/bin/env node
/**
 * Unit tests for assemble-task-file.js.
 * Zero deps: run with `node assemble-task-file.test.js`.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, 'assemble-task-file.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'assemble-task-test-'));

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  ok  ${name}`); passed++; }
  catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); failed++; }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }

let counter = 0;

// Build a minimal run_dir fixture; returns { runDir, descriptorPath, write }.
function makeRun(blocks, reqMd, archMd) {
  const runDir = path.join(TMP, `run-${counter++}`);
  const blocksDir = path.join(runDir, 'outputs', 'blocks');
  fs.mkdirSync(blocksDir, { recursive: true });
  for (const [name, obj] of Object.entries(blocks)) {
    fs.writeFileSync(path.join(blocksDir, `${name}.json`), JSON.stringify(obj, null, 2));
  }
  if (reqMd !== undefined) fs.writeFileSync(path.join(runDir, 'outputs', 'phase-1-requirements.md'), reqMd);
  if (archMd !== undefined) fs.writeFileSync(path.join(runDir, 'outputs', 'phase-2-architecture.md'), archMd);
  return runDir;
}

function writeDescriptor(runDir, descriptor) {
  const p = path.join(runDir, `descriptor-${counter++}.json`);
  fs.writeFileSync(p, JSON.stringify(descriptor, null, 2));
  return p;
}

function run(runDir, descriptorPath, extra = []) {
  const r = spawnSync('node', [SCRIPT, '--run-dir', runDir, '--descriptor', descriptorPath, ...extra], { encoding: 'utf8' });
  return { exitCode: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}

const REQ_MD = [
  '# Feature: Delivery Options',
  '<!-- BEGIN FUNCTIONAL_REQUIREMENTS -->',
  '## Functional Requirements',
  '- FR-1: Customer can choose a delivery option when ordering.',
  '- FR-2: The delivery option is persisted on the Order entity.',
  '- FR-7: Bulk update of delivery options across many orders.',
  '<!-- END FUNCTIONAL_REQUIREMENTS -->',
  '<!-- BEGIN EDGE_CASES -->',
  '## Edge Cases',
  '- EC-1: Reject unknown delivery option with HTTP 400.',
  '<!-- END EDGE_CASES -->',
  '<!-- BEGIN OUT_OF_SCOPE -->',
  '## Out of Scope',
  '- Bulk delete of delivery options.',
  '<!-- END OUT_OF_SCOPE -->',
].join('\n');

const REQ_INDEX = {
  requirements: [
    { id: 'FR-1', summary: 'choose delivery option' },
    { id: 'FR-2', summary: 'persist on Order' },
    { id: 'FR-7', summary: 'bulk update' },
  ],
  edge_cases: [{ id: 'EC-1', summary: 'reject unknown', applies_to: ['FR-1'] }],
};

const RISKS = {
  risks: [],
  deferred_items: [
    { id: 'DEF-1', tag: 'v2', summary: 'Bulk endpoint', rationale: 'low v1 usage', owning_repo: 'order-service' },
    { id: 'DEF-2', tag: 'out-of-scope', summary: 'Cross-repo audit log', rationale: 'later', owning_repo: null },
  ],
};

// -------- backend api-first --------

test('backend api-first task: FR bodies pasted, contract reference built, written to tasks/', () => {
  const runDir = makeRun(
    {
      'requirements-index': REQ_INDEX,
      risks: RISKS,
      'api-design': { services: [{ name: 'order-service', endpoints: [{ method: 'POST', path: '/delivery-options', summary: 'create', change_kind: 'added' }] }] },
      'data-model': { entities: [{ name: 'DeliveryOption', service: 'order-service', change_kind: 'added' }], database_changes: [] },
    },
    REQ_MD,
  );
  const d = writeDescriptor(runDir, {
    task_id: 'delivery-options-aaa111',
    feature_slug: 'delivery-options',
    repo_key: 'order-service',
    repo_role: 'api-service',
    repo_type: 'spring-boot',
    tier: 'M',
    title: 'DTOs / Models',
    fr_refs: ['FR-1', 'FR-2'],
    spec_policy: 'api-first',
    spec_file: 'openapi/spec.yaml',
    worktree_path: '/wt/order-service-delivery-options',
    checklist_md: '1. DeliveryOptionType enum\n2. DTOs',
    anti_pattern_bullets: [],
  });
  const r = run(runDir, d);
  assert(r.exitCode === 0, `exit ${r.exitCode}; stderr: ${r.stderr}`);
  const file = fs.readFileSync(path.join(runDir, 'tasks', 'delivery-options-aaa111.md'), 'utf8');
  assert(file.includes('Customer can choose a delivery option'), 'FR-1 body not pasted');
  assert(file.includes('The delivery option is persisted'), 'FR-2 body not pasted');
  assert(file.includes('**Spec policy**: `api-first`'), 'api-first header missing');
  assert(file.includes('openapi/spec.yaml'), 'spec path missing');
  assert(file.includes('POST /delivery-options'), 'endpoint missing');
  assert(!file.includes('## Report format'), 'report format should NOT be pasted — it lives in implementer-common.md § Final report delivery');
  // Out of scope: DEF-1 (owned) + DEF-2 (null/cross-repo) both present.
  assert(file.includes('Bulk endpoint'), 'owned deferred item missing');
  assert(file.includes('Cross-repo audit log'), 'cross-repo deferred item missing');
});

// -------- frontend with fe_refs --------

test('frontend task filters components/routes/api by fe_refs ids', () => {
  const FA = {
    components: [
      { id: 'c-page', name: 'DeliveryOptionsPage', path: 'src/pages/DeliveryOptionsPage.tsx', kind: 'page', change_kind: 'added', purpose: 'host', children: ['DeliveryOptionList'] },
      { id: 'c-list', name: 'DeliveryOptionList', path: 'src/features/delivery-options/DeliveryOptionList.tsx', kind: 'component', change_kind: 'added', purpose: 'list', children: [] },
      { id: 'c-dialog', name: 'DeliveryOptionDialog', path: 'src/features/delivery-options/DeliveryOptionDialog.tsx', kind: 'component', change_kind: 'added', purpose: 'detail', children: [] },
    ],
    routes: [{ id: 'r-delivery-options', path: '/delivery-options', change_kind: 'added', page_component: 'DeliveryOptionsPage', guard: 'customer' }],
    api_integration: [{ id: 'a-list', service_function: 'listDeliveryOptions', file: 'src/api/delivery-options.ts', endpoint: 'GET /delivery-options', request_type: 'void', response_type: 'DeliveryOption[]' }],
  };
  const runDir = makeRun({ 'requirements-index': REQ_INDEX, risks: RISKS, 'frontend-architecture': FA }, REQ_MD);
  const d = writeDescriptor(runDir, {
    task_id: 'delivery-options-fe001',
    feature_slug: 'delivery-options',
    repo_key: 'frontend',
    repo_role: 'frontend',
    repo_type: 'react',
    tier: 'M',
    title: 'Page + components',
    fr_refs: ['FR-1'],
    spec_policy: 'n/a',
    worktree_path: null,
    fe_refs: { component_ids: ['c-page', 'c-list'], route_ids: ['r-delivery-options'], api_ids: ['a-list'] },
    checklist_md: '1. page\n2. list',
    anti_pattern_bullets: [],
  });
  const r = run(runDir, d);
  assert(r.exitCode === 0, `exit ${r.exitCode}; stderr: ${r.stderr}`);
  const file = fs.readFileSync(path.join(runDir, 'tasks', 'delivery-options-fe001.md'), 'utf8');
  assert(file.includes('DeliveryOptionsPage'), 'selected component missing');
  assert(file.includes('DeliveryOptionList'), 'selected component missing');
  assert(!file.includes('DeliveryOptionDialog'), 'unselected component leaked in');
  assert(file.includes('/delivery-options'), 'route missing');
  assert(file.includes('listDeliveryOptions'), 'api integration missing');
  assert(!file.includes('## Contract Reference'), 'frontend should omit Contract Reference');
  assert(file.includes('TBD — Phase 5 will create a worktree'), 'worktree TBD line missing');
});

// -------- fail-loud paths --------

test('exit 3 when an fr_ref is absent from requirements-index.json', () => {
  const runDir = makeRun({ 'requirements-index': REQ_INDEX, risks: RISKS }, REQ_MD);
  const d = writeDescriptor(runDir, {
    task_id: 'x-bad', feature_slug: 'x', repo_key: 'order-service', repo_role: 'api-service',
    repo_type: 'spring-boot', tier: 'M', title: 'T', fr_refs: ['FR-99'], spec_policy: 'api-first',
    worktree_path: '/wt/x', checklist_md: '1', anti_pattern_bullets: [],
  });
  const r = run(runDir, d);
  assert(r.exitCode === 3, `expected 3, got ${r.exitCode}; stderr: ${r.stderr}`);
});

test('exit 4 when an fe_ref names an unknown id', () => {
  const FA = { components: [{ id: 'c-a', name: 'A', path: 'a.tsx', change_kind: 'added' }], routes: [], api_integration: [] };
  const runDir = makeRun({ 'requirements-index': REQ_INDEX, risks: RISKS, 'frontend-architecture': FA }, REQ_MD);
  const d = writeDescriptor(runDir, {
    task_id: 'x-fe', feature_slug: 'x', repo_key: 'frontend', repo_role: 'frontend', repo_type: 'react',
    tier: 'M', title: 'T', fr_refs: ['FR-1'], spec_policy: 'n/a', worktree_path: null,
    fe_refs: { component_ids: ['c-nope'], route_ids: [], api_ids: [] }, checklist_md: '1', anti_pattern_bullets: [],
  });
  const r = run(runDir, d);
  assert(r.exitCode === 4, `expected 4, got ${r.exitCode}; stderr: ${r.stderr}`);
});

test('exit 5 when FR body cannot be found in phase-1-requirements.md', () => {
  const reqMdNoBody = REQ_MD.replace('- FR-1: Customer can choose a delivery option when ordering.', '');
  const runDir = makeRun({ 'requirements-index': REQ_INDEX, risks: RISKS }, reqMdNoBody);
  const d = writeDescriptor(runDir, {
    task_id: 'x-nobody', feature_slug: 'x', repo_key: 'order-service', repo_role: 'api-service',
    repo_type: 'spring-boot', tier: 'M', title: 'T', fr_refs: ['FR-1'], spec_policy: 'api-first',
    worktree_path: '/wt/x', checklist_md: '1', anti_pattern_bullets: [],
  });
  const r = run(runDir, d);
  assert(r.exitCode === 5, `expected 5, got ${r.exitCode}; stderr: ${r.stderr}`);
});

// -------- anti-patterns omission (EC-5) --------

test('anti-patterns section omitted when fewer than 3 bullets survive', () => {
  const runDir = makeRun({ 'requirements-index': REQ_INDEX, risks: RISKS, 'api-design': { services: [] } }, REQ_MD);
  const d = writeDescriptor(runDir, {
    task_id: 'x-ap', feature_slug: 'x', repo_key: 'order-service', repo_role: 'api-service',
    repo_type: 'spring-boot', tier: 'M', title: 'T', fr_refs: ['FR-1'], spec_policy: 'api-first',
    worktree_path: '/wt/x', checklist_md: '1', anti_pattern_bullets: ['only one'],
  });
  const r = run(runDir, d);
  assert(r.exitCode === 0, `exit ${r.exitCode}; stderr: ${r.stderr}`);
  const file = fs.readFileSync(path.join(runDir, 'tasks', 'x-ap.md'), 'utf8');
  assert(!file.includes('## Known Anti-Patterns'), 'anti-patterns should be omitted (<3 bullets)');
});

// -------- old-schema frontend fallback (EC-7) --------

test('old-schema frontend-architecture (no ids) assembles with pre-filtered arrays', () => {
  const FA = { components: [{ name: 'A', path: 'a.tsx', change_kind: 'added' }], routes: [], api_integration: [] };
  const runDir = makeRun({ 'requirements-index': REQ_INDEX, risks: RISKS, 'frontend-architecture': FA }, REQ_MD);
  const d = writeDescriptor(runDir, {
    task_id: 'x-old', feature_slug: 'x', repo_key: 'frontend', repo_role: 'frontend', repo_type: 'react',
    tier: 'M', title: 'T', fr_refs: ['FR-1'], spec_policy: 'n/a', worktree_path: null,
    fe_components: [{ name: 'A', path: 'a.tsx', change_kind: 'added' }], checklist_md: '1', anti_pattern_bullets: [],
  });
  const r = run(runDir, d);
  assert(r.exitCode === 0, `exit ${r.exitCode}; stderr: ${r.stderr}`);
  const file = fs.readFileSync(path.join(runDir, 'tasks', 'x-old.md'), 'utf8');
  assert(file.includes('A (a.tsx'), 'fallback component missing');
});

// -------- array descriptor + usage error --------

test('array descriptor writes multiple files; stdout lists all', () => {
  const runDir = makeRun({ 'requirements-index': REQ_INDEX, risks: RISKS, 'api-design': { services: [] } }, REQ_MD);
  const d = writeDescriptor(runDir, [
    { task_id: 't1', feature_slug: 'x', repo_key: 'order-service', repo_role: 'api-service', repo_type: 'spring-boot', tier: 'M', title: 'A', fr_refs: ['FR-1'], spec_policy: 'api-first', worktree_path: '/wt/x', checklist_md: '1', anti_pattern_bullets: [] },
    { task_id: 't2', feature_slug: 'x', repo_key: 'order-service', repo_role: 'api-service', repo_type: 'spring-boot', tier: 'M', title: 'B', fr_refs: ['FR-2'], spec_policy: 'api-first', worktree_path: '/wt/x', checklist_md: '1', anti_pattern_bullets: [] },
  ]);
  const r = run(runDir, d);
  assert(r.exitCode === 0, `exit ${r.exitCode}; stderr: ${r.stderr}`);
  assert(fs.existsSync(path.join(runDir, 'tasks', 't1.md')), 't1 missing');
  assert(fs.existsSync(path.join(runDir, 'tasks', 't2.md')), 't2 missing');
  const out = JSON.parse(r.stdout);
  assert(out.tasks.length === 2, 'stdout task count mismatch');
});

// -------- approved slice vs Out of Scope (issue #110) --------

const SLICE_RISKS = {
  risks: [],
  deferred_items: [
    { id: 'DEF-1', tag: 'v2', summary: 'Bulk endpoint', rationale: 'low v1 usage', owning_repo: 'order-service' },
    { id: 'DEF-2', tag: 'out-of-scope', summary: 'Cross-repo audit log', rationale: 'later', owning_repo: null },
    { id: 'DEF-3', tag: 'follow-up', summary: 'Legacy-cited item', rationale: 'old form', owning_repo: 'order-service' },
    { id: 'DEF-4', tag: 'v2', summary: 'Frontend-delivered item', rationale: 'fe', owning_repo: null },
  ],
};
const SLICE_SKELETON = {
  feature_summary: 'x',
  tasks: [
    { repo_key: 'order-service', sub_tasks: [
      { id_hint: 'be-a', title: 'A', tier: 'M', fr_refs: ['FR-1'] },
      { id_hint: 'be-bulk', title: 'Bulk', tier: 'D', fr_refs: ['FR-7'], deferral_reason: 'RISKS DEF-1 — low v1 usage' },
      { id_hint: 'be-legacy', title: 'Legacy', tier: 'D', fr_refs: ['FR-7'], deferral_reason: 'RISKS §3 — old form' },
    ] },
    { repo_key: 'storefront', sub_tasks: [
      { id_hint: 'fe-x', title: 'X', tier: 'D', fr_refs: ['FR-1'], deferral_reason: 'RISKS DEF-4 — fe' },
    ] },
  ],
};
const sliceDescriptor = (extra = {}) => ({
  task_id: `slice-${counter++}`, feature_slug: 'x', repo_key: 'order-service', repo_role: 'api-service',
  repo_type: 'spring-boot', tier: 'D', title: 'Bulk', fr_refs: ['FR-7'], spec_policy: 'n/a',
  worktree_path: '/wt/x', checklist_md: '1', anti_pattern_bullets: [], ...extra,
});
function oosOf(runDir, taskId) {
  const f = fs.readFileSync(path.join(runDir, 'tasks', `${taskId}.md`), 'utf8');
  return f.slice(f.indexOf('## Out of Scope'));
}

test('slice all: D-cited deferred items dropped (incl. other-repo D), uncited + legacy kept', () => {
  const runDir = makeRun({ 'requirements-index': REQ_INDEX, risks: SLICE_RISKS, 'task-skeleton': SLICE_SKELETON }, REQ_MD);
  const desc = sliceDescriptor();
  const r = run(runDir, writeDescriptor(runDir, desc), ['--approved-slice', 'all']);
  assert(r.exitCode === 0, `exit ${r.exitCode}; stderr: ${r.stderr}`);
  const oos = oosOf(runDir, desc.task_id);
  assert(!oos.includes('Bulk endpoint'), 'DEF-1 (cited by D) must not be out of scope on all');
  assert(!oos.includes('Frontend-delivered item'), 'DEF-4 (cited by another repo D) must be dropped (EC-3)');
  assert(oos.includes('Cross-repo audit log'), 'DEF-2 (uncited) must stay (EC-4)');
  assert(oos.includes('Legacy-cited item'), 'DEF-3 (legacy deferral_reason, no DEF id) must stay (EC-2)');
  assert(oos.includes('Bulk delete of delivery options'), 'phase-1 OUT_OF_SCOPE prose must stay');
});

test('slice minimum-only and omitted: legacy behaviour, all owned deferred items listed', () => {
  for (const extra of [['--approved-slice', 'minimum-only'], []]) {
    const runDir = makeRun({ 'requirements-index': REQ_INDEX, risks: SLICE_RISKS, 'task-skeleton': SLICE_SKELETON }, REQ_MD);
    const desc = sliceDescriptor();
    const r = run(runDir, writeDescriptor(runDir, desc), extra);
    assert(r.exitCode === 0, `exit ${r.exitCode}; stderr: ${r.stderr}`);
    const oos = oosOf(runDir, desc.task_id);
    assert(oos.includes('Bulk endpoint') && oos.includes('Frontend-delivered item'), `items missing for ${extra.join(' ') || 'no flag'}`);
  }
});

test('slice all without task-skeleton.json: warns, keeps every item (EC-1)', () => {
  const runDir = makeRun({ 'requirements-index': REQ_INDEX, risks: SLICE_RISKS }, REQ_MD);
  const desc = sliceDescriptor();
  const r = run(runDir, writeDescriptor(runDir, desc), ['--approved-slice', 'all']);
  assert(r.exitCode === 0, `exit ${r.exitCode}; stderr: ${r.stderr}`);
  assert(/task-skeleton\.json is missing/.test(r.stderr), 'missing-skeleton warning not emitted');
  assert(oosOf(runDir, desc.task_id).includes('Bulk endpoint'), 'item should be kept when skeleton absent');
});

test('per-descriptor approved_slice overrides the CLI flag (EC-5)', () => {
  const runDir = makeRun({ 'requirements-index': REQ_INDEX, risks: SLICE_RISKS, 'task-skeleton': SLICE_SKELETON }, REQ_MD);
  const a = sliceDescriptor({ approved_slice: 'all' });
  const b = sliceDescriptor();
  const r = run(runDir, writeDescriptor(runDir, [a, b]), ['--approved-slice', 'minimum-only']);
  assert(r.exitCode === 0, `exit ${r.exitCode}; stderr: ${r.stderr}`);
  assert(!oosOf(runDir, a.task_id).includes('Bulk endpoint'), 'descriptor all should drop DEF-1');
  assert(oosOf(runDir, b.task_id).includes('Bulk endpoint'), 'CLI minimum-only should keep DEF-1');
});

test('exit 2 on an invalid approved slice (CLI or descriptor)', () => {
  const runDir = makeRun({ 'requirements-index': REQ_INDEX, risks: SLICE_RISKS, 'task-skeleton': SLICE_SKELETON }, REQ_MD);
  let r = run(runDir, writeDescriptor(runDir, sliceDescriptor()), ['--approved-slice', 'everything']);
  assert(r.exitCode === 2, `CLI: expected 2, got ${r.exitCode}`);
  r = run(runDir, writeDescriptor(runDir, sliceDescriptor({ approved_slice: 'some' })));
  assert(r.exitCode === 2, `descriptor: expected 2, got ${r.exitCode}`);
});

test('exit 2 on missing args', () => {
  const r = spawnSync('node', [SCRIPT], { encoding: 'utf8' });
  assert(r.status === 2, `expected 2, got ${r.status}`);
});

// Cleanup
fs.rmSync(TMP, { recursive: true, force: true });

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
