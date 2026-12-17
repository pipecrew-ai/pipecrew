#!/usr/bin/env node
/**
 * Unit tests for lite-design.js (/deliver-lite, ADR-009).
 * Zero deps: run with `node lite-design.test.js`.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, 'lite-design.js');
const ASSEMBLE = path.join(__dirname, 'assemble-task-file.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lite-design-test-'));

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  ok  ${name}`); passed++; }
  catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); failed++; }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
const clone = (o) => JSON.parse(JSON.stringify(o));

const CONFIG = {
  repos: {
    'book-service': { path: '/repos/book-service', type: 'spring-boot', role: 'api-service', spec_file: 'openapi/specs.yaml' },
    'web-app': { path: '/repos/web-app', type: 'react', role: 'frontend' },
    'mock-server': { path: '/repos/mock-server', type: 'node-mock', role: 'mock-server' },
    'auth-service': { path: '/repos/auth-service', type: 'spring-boot', role: 'api-service' },
  },
};

// Mixed fixture: ui-only + contract-additive + question + escalate (issue #132 acceptance).
const TRIAGE = {
  mode: 'feedback',
  feature_slug: 'book-list-filters',
  items: [
    { id: 'I-1', text: 'Publisher column', class: 'ui-only', repos: ['web-app'], fr_refs: ['FR-1'] },
    { id: 'I-2', text: 'Filter by name', class: 'contract-additive', repos: ['book-service', 'web-app'], fr_refs: ['FR-2', 'EC-1'] },
    { id: 'I-3', text: 'Why a drafts endpoint?', class: 'question', answer: 'Drafts live in authoring.', evidence: ['book-service/src/Books.java:42'] },
    { id: 'I-4', text: 'Reviewers approve own books', class: 'escalate', escalate_reasons: ['new-role-or-auth'] },
  ],
  delta: { contract: [{ repo_key: 'book-service', kind: 'additive', summary: 'GET /books ?name=' }], migrations: [], new_cross_service_events: [], infra: false, rollout_order: false },
  repos_touched: ['book-service', 'web-app'],
  open_decisions: [],
  escalation: { escalate_all: false, reasons: [] },
};

const SKELETON = {
  feature_summary: 'Book list: publisher column + name filter',
  tasks: [
    { repo_key: 'book-service', repo_role: 'api-service', spec_policy: 'api-first', sub_tasks: [
      { id_hint: 'be-filter', title: 'Name filter in repository + controller', tier: 'M', fr_refs: ['FR-2', 'EC-1'], summary: 'optional name param, case-insensitive' },
      { id_hint: 'be-tests', title: 'Tests', tier: 'M', fr_refs: ['FR-2', 'EC-1'], summary: 'controller + repository' },
    ] },
    { repo_key: 'web-app', repo_role: 'frontend', spec_policy: 'n/a', sub_tasks: [
      { id_hint: 'fe-col', title: 'Publisher column', tier: 'M', fr_refs: ['FR-1'], summary: 'books table', fe_refs: { component_ids: ['C-1'], route_ids: [], api_ids: [] } },
      { id_hint: 'fe-filter', title: 'Name filter input', tier: 'M', fr_refs: ['FR-2'], summary: 'debounced', fe_refs: { component_ids: ['C-2'], route_ids: [], api_ids: ['A-1'] } },
    ] },
  ],
};

const REQ_INDEX = {
  requirements: [{ id: 'FR-1', summary: 'publisher column' }, { id: 'FR-2', summary: 'name filter' }],
  edge_cases: [{ id: 'EC-1', summary: 'empty name = no filter', applies_to: ['FR-2'] }],
};

const REQ_MD = [
  '# Feature: book list filters', '',
  '<!-- BEGIN FUNCTIONAL_REQUIREMENTS -->', '## Functional Requirements',
  '- FR-1: The books table shows a publisher column. Acceptance: each row shows the publisher name.',
  '- FR-2: Books can be filtered by name. Acceptance: typing "dune" lists only matching books.',
  '<!-- END FUNCTIONAL_REQUIREMENTS -->', '',
  '<!-- BEGIN EDGE_CASES -->', '## Edge Cases',
  '- EC-1: An empty name applies no filter.',
  '<!-- END EDGE_CASES -->', '',
].join('\n');

let n = 0;
function makeRun({ triage = TRIAGE, skeleton = SKELETON, index = REQ_INDEX, risks = { deferred_items: [] }, fa } = {}) {
  const runDir = path.join(TMP, `run-${n++}`);
  const blocks = path.join(runDir, 'outputs', 'blocks');
  fs.mkdirSync(blocks, { recursive: true });
  const w = (name, obj) => obj !== null && fs.writeFileSync(path.join(blocks, `${name}.json`), JSON.stringify(obj, null, 2));
  w('lite-triage', triage); w('task-skeleton', skeleton); w('requirements-index', index); w('risks', risks);
  w('frontend-architecture', fa || {
    components: [{ id: 'C-1', name: 'BooksTable', path: 'src/books/BooksTable.tsx', change_kind: 'modify' }, { id: 'C-2', name: 'NameFilter', path: 'src/books/NameFilter.tsx', change_kind: 'add' }],
    routes: [], api_integration: [{ id: 'A-1', service_function: 'listBooks', file: 'src/api/books.ts', endpoint: 'GET /books', request_type: 'ListBooksParams', response_type: 'BookPage' }],
  });
  fs.writeFileSync(path.join(runDir, 'outputs', 'phase-1-requirements.md'), REQ_MD);
  const cfg = path.join(runDir, 'config.json');
  fs.writeFileSync(cfg, JSON.stringify(CONFIG));
  return { runDir, cfg };
}

function run(args) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* not json */ }
  return { code: r.status, json, err: r.stderr, out: r.stdout };
}

// ---------- validate ----------

test('validate: mixed fixture (ui-only + contract-additive + question + escalate) passes with the right summary', () => {
  const { runDir, cfg } = makeRun();
  const r = run(['validate', '--run-dir', runDir, '--config', cfg]);
  assert(r.code === 0, r.err + r.out);
  const s = r.json;
  assert(s.ok && s.build_items === 2 && s.counts.question === 1 && s.counts.escalate === 1, JSON.stringify(s));
  assert(s.contract_changed === true && s.migration === false && s.all_escalated === false, JSON.stringify(s));
  assert(s.repos_touched.join() === 'book-service,web-app' && s.escalated_items.join() === 'I-4', JSON.stringify(s));
});

test('validate: structural errors are reported, exit 1', () => {
  const t = clone(TRIAGE);
  t.items[0].class = 'tweak';
  t.items[1].fr_refs = ['FR-9'];
  t.items[2].evidence = [];
  t.items[3].escalate_reasons = ['because'];
  t.items.push({ id: 'I-5', text: 'archived?', class: 'product-decision' });
  const { runDir, cfg } = makeRun({ triage: t });
  const r = run(['validate', '--run-dir', runDir, '--config', cfg]);
  assert(r.code === 1, `code ${r.code}`);
  const e = r.json.errors.join(' | ');
  for (const want of ['class must be one of', "fr_ref 'FR-9'", 'needs evidence', "unknown escalate reason 'because'", 'needs decision_question', 'open_decisions']) {
    assert(e.includes(want), `missing "${want}" in: ${e}`);
  }
});

test('escalation rule: breaking contract, non-additive migration, new event, infra, rollout order → violations', () => {
  const t = clone(TRIAGE);
  t.delta = {
    contract: [{ repo_key: 'book-service', kind: 'breaking', summary: 'rename field title → name' }],
    migrations: [{ repo_key: 'book-service', kind: 'backfill', summary: 'fill publisher_id' }],
    new_cross_service_events: ['BookArchived'],
    infra: true,
    rollout_order: true,
  };
  const { runDir, cfg } = makeRun({ triage: t });
  const r = run(['validate', '--run-dir', runDir, '--config', cfg]);
  assert(r.code === 1, `code ${r.code}`);
  const v = r.json.escalation_violations.join(' | ');
  for (const want of ['breaking-contract', 'data-migration', 'new-cross-service-event', 'infra', 'rollout-order']) assert(v.includes(want), `missing ${want}: ${v}`);
});

test('escalation rule: more than 3 repos → too-many-repos', () => {
  const t = clone(TRIAGE);
  t.items[1].repos = ['book-service', 'web-app', 'mock-server', 'auth-service'];
  t.repos_touched = ['book-service', 'web-app', 'mock-server', 'auth-service'];
  const s = clone(SKELETON);
  for (const k of ['mock-server', 'auth-service']) s.tasks.push({ repo_key: k, repo_role: 'api-service', spec_policy: 'n/a', sub_tasks: [{ id_hint: 'x', title: 'x', tier: 'M', fr_refs: ['FR-2'], summary: 'x' }] });
  const { runDir, cfg } = makeRun({ triage: t, skeleton: s });
  const r = run(['validate', '--run-dir', runDir, '--config', cfg]);
  assert(r.code === 1 && r.json.escalation_violations.some(x => x.startsWith('too-many-repos')), JSON.stringify(r.json));
});

test('escalate_all: triggers allowed, nothing to build, all_escalated true', () => {
  const t = clone(TRIAGE);
  t.items = [{ id: 'I-1', text: 'New reviewer role', class: 'escalate', escalate_reasons: ['new-role-or-auth', 'breaking-contract'] }];
  t.delta = { contract: [{ repo_key: 'auth-service', kind: 'breaking', summary: 'roles' }], migrations: [], new_cross_service_events: [], infra: false, rollout_order: false };
  t.repos_touched = [];
  t.escalation = { escalate_all: true, reasons: ['new-role-or-auth'] };
  const { runDir, cfg } = makeRun({ triage: t, skeleton: null, index: null });
  const r = run(['validate', '--run-dir', runDir, '--config', cfg]);
  assert(r.code === 0 && r.json.all_escalated === true && r.json.contract_changed === false, r.err + r.out);
});

test('validate: TASK_SKELETON must match the build repos, have no D tiers, and only build fr_refs; RISKS required', () => {
  const s = clone(SKELETON);
  s.tasks[0].sub_tasks[1].tier = 'D';
  s.tasks[1].sub_tasks[0].fr_refs = ['FR-1', 'FR-3'];
  s.tasks.push({ repo_key: 'mock-server', repo_role: 'mock-server', spec_policy: 'n/a', sub_tasks: [] });
  const { runDir, cfg } = makeRun({ skeleton: s, risks: null });
  const r = run(['validate', '--run-dir', runDir, '--config', cfg]);
  const e = r.json.errors.join(' | ');
  assert(r.code === 1 && e.includes('TASK_SKELETON repos') && e.includes('no deferred (D)') && e.includes("'FR-3' belongs to no build item") && e.includes('RISKS block missing'), e);
});

test('validate: repo not in config and missing LITE_TRIAGE', () => {
  const t = clone(TRIAGE);
  t.items[0].repos = ['ghost-repo'];
  t.repos_touched = ['book-service', 'ghost-repo', 'web-app'];
  const { runDir, cfg } = makeRun({ triage: t });
  assert(run(['validate', '--run-dir', runDir, '--config', cfg]).json.errors.some(x => x.includes("'ghost-repo' is not in config.repos")));
  const { runDir: d2 } = makeRun({ triage: null });
  const r2 = run(['validate', '--run-dir', d2]);
  assert(r2.code === 1 && /LITE_TRIAGE/.test(r2.err), r2.err);
});

// ---------- descriptors → assembler ----------

test('descriptors: one per repo, merged checklist, union fr/fe refs, stable ids; assembler writes the task files', () => {
  const { runDir, cfg } = makeRun();
  const wt = path.join(runDir, 'wt.json');
  fs.writeFileSync(wt, JSON.stringify({ 'book-service': '/wt/book-service-book-list-filters', 'web-app': '/wt/web-app-book-list-filters' }));
  const r = run(['descriptors', '--run-dir', runDir, '--config', cfg, '--worktrees', wt]);
  assert(r.code === 0, r.err);
  const ds = JSON.parse(fs.readFileSync(r.json.file, 'utf8'));
  assert(ds.length === 2, JSON.stringify(ds));
  const be = ds.find(d => d.repo_key === 'book-service');
  const fe = ds.find(d => d.repo_key === 'web-app');
  assert(be.fr_refs.join() === 'FR-2,EC-1' && be.spec_file === 'openapi/specs.yaml' && be.repo_type === 'spring-boot' && be.worktree_path.includes('book-service'), JSON.stringify(be));
  assert(/^book-list-filters-[0-9a-f]{6}$/.test(be.task_id) && be.checklist_md.startsWith('1. **Name filter'), JSON.stringify(be));
  assert(fe.fe_refs.component_ids.join() === 'C-1,C-2' && fe.fe_refs.api_ids.join() === 'A-1' && fe.fr_refs.join() === 'FR-1,FR-2', JSON.stringify(fe));
  const again = run(['descriptors', '--run-dir', runDir, '--config', cfg, '--worktrees', wt]);
  assert(again.json.tasks[0].task_id === r.json.tasks[0].task_id, 'ids are stable across reruns');

  const a = spawnSync(process.execPath, [ASSEMBLE, '--run-dir', runDir, '--descriptor', r.json.file, '--config', cfg, '--approved-slice', 'all'], { encoding: 'utf8' });
  assert(a.status === 0, a.stderr);
  const list = run(['dispatch-list', '--run-dir', runDir]);
  assert(list.code === 0 && list.json.tasks.length === 2, list.err);
  const beTask = list.json.tasks.find(t => t.repo === 'book-service');
  assert(beTask && beTask.id === be.task_id && beTask.status === 'todo', JSON.stringify(list.json));
  const text = fs.readFileSync(beTask.file, 'utf8');
  assert(text.includes('- **FR-2**: Books can be filtered by name.') && text.includes('/wt/book-service-book-list-filters/openapi/specs.yaml'), text);
});

test('descriptors: empty skeleton fails', () => {
  const { runDir, cfg } = makeRun({ skeleton: { feature_summary: 'x', tasks: [] } });
  assert(run(['descriptors', '--run-dir', runDir, '--config', cfg]).code === 1);
});

// ---------- dispatch-list ----------

test('dispatch-list: from frontmatter only; review tasks skipped; id/file mismatch fails', () => {
  const runDir = path.join(TMP, `run-${n++}`);
  fs.mkdirSync(path.join(runDir, 'tasks'), { recursive: true });
  const t = (id, phase, repo) => `---\nid: ${id}\ntitle: "x"\nstatus: todo\nphase: "${phase}"\nrepo: "${repo}"\n---\n`;
  fs.writeFileSync(path.join(runDir, 'tasks', 'f-aaaaaa.md'), t('f-aaaaaa', '4.5', 'web-app'));
  fs.writeFileSync(path.join(runDir, 'tasks', 'f-review-critical-x.md'), t('f-review-critical-x', '5.5', 'web-app'));
  const ok = run(['dispatch-list', '--run-dir', runDir]);
  assert(ok.code === 0 && ok.json.tasks.length === 1 && ok.json.tasks[0].repo === 'web-app', ok.err);
  fs.writeFileSync(path.join(runDir, 'tasks', 'f-bbbbbb.md'), t('f-cccccc', '4.5', 'book-service'));
  const bad = run(['dispatch-list', '--run-dir', runDir]);
  assert(bad.code === 1 && /does not match the file name/.test(bad.err), bad.err);
});

test('usage errors → exit 2', () => {
  assert(run(['validate']).code === 2);
  assert(run(['bogus', '--run-dir', TMP]).code === 2);
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
