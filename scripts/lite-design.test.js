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
    'order-service': { path: '/repos/order-service', type: 'spring-boot', role: 'api-service', spec_file: 'openapi/specs.yaml' },
    'web-app': { path: '/repos/web-app', type: 'react', role: 'frontend' },
    'mock-server': { path: '/repos/mock-server', type: 'node-mock', role: 'mock-server' },
    'auth-service': { path: '/repos/auth-service', type: 'spring-boot', role: 'api-service' },
  },
};

// Mixed fixture: ui-only + contract-additive + question + escalate (issue #132 acceptance).
const TRIAGE = {
  mode: 'feedback',
  feature_slug: 'order-list-filters',
  items: [
    { id: 'I-1', text: 'Customer column', class: 'ui-only', repos: ['web-app'], fr_refs: ['FR-1'] },
    { id: 'I-2', text: 'Filter by name', class: 'contract-additive', repos: ['order-service', 'web-app'], fr_refs: ['FR-2', 'EC-1'] },
    { id: 'I-3', text: 'Why a drafts endpoint?', class: 'question', answer: 'Drafts live in authoring.', evidence: ['order-service/src/Orders.java:42'] },
    { id: 'I-4', text: 'Customers approve own refunds', class: 'escalate', escalate_reasons: ['new-role-or-auth'] },
  ],
  delta: { contract: [{ repo_key: 'order-service', kind: 'additive', summary: 'GET /orders ?name=' }], migrations: [], new_cross_service_events: [], infra: false, rollout_order: false },
  repos_touched: ['order-service', 'web-app'],
  open_decisions: [],
  escalation: { escalate_all: false, reasons: [] },
};

const SKELETON = {
  feature_summary: 'Order list: customer column + name filter',
  tasks: [
    { repo_key: 'order-service', repo_role: 'api-service', spec_policy: 'api-first', sub_tasks: [
      { id_hint: 'be-filter', title: 'Name filter in repository + controller', tier: 'M', fr_refs: ['FR-2', 'EC-1'], summary: 'optional name param, case-insensitive' },
      { id_hint: 'be-tests', title: 'Tests', tier: 'M', fr_refs: ['FR-2', 'EC-1'], summary: 'controller + repository' },
    ] },
    { repo_key: 'web-app', repo_role: 'frontend', spec_policy: 'n/a', sub_tasks: [
      { id_hint: 'fe-col', title: 'Customer column', tier: 'M', fr_refs: ['FR-1'], summary: 'orders table', fe_refs: { component_ids: ['C-1'], route_ids: [], api_ids: [] } },
      { id_hint: 'fe-filter', title: 'Name filter input', tier: 'M', fr_refs: ['FR-2'], summary: 'debounced', fe_refs: { component_ids: ['C-2'], route_ids: [], api_ids: ['A-1'] } },
    ] },
  ],
};

const REQ_INDEX = {
  requirements: [{ id: 'FR-1', summary: 'customer column' }, { id: 'FR-2', summary: 'name filter' }],
  edge_cases: [{ id: 'EC-1', summary: 'empty name = no filter', applies_to: ['FR-2'] }],
};

const REQ_MD = [
  '# Feature: order list filters', '',
  '<!-- BEGIN FUNCTIONAL_REQUIREMENTS -->', '## Functional Requirements',
  '- FR-1: The orders table shows a customer column. Acceptance: each row shows the customer name.',
  '- FR-2: Orders can be filtered by customer name. Acceptance: typing "lee" lists only matching orders.',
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
    components: [{ id: 'C-1', name: 'OrdersTable', path: 'src/orders/OrdersTable.tsx', change_kind: 'modify' }, { id: 'C-2', name: 'NameFilter', path: 'src/orders/NameFilter.tsx', change_kind: 'add' }],
    routes: [], api_integration: [{ id: 'A-1', service_function: 'listOrders', file: 'src/api/orders.ts', endpoint: 'GET /orders', request_type: 'ListOrdersParams', response_type: 'OrderPage' }],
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
  assert(s.repos_touched.join() === 'order-service,web-app' && s.escalated_items.join() === 'I-4', JSON.stringify(s));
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
    contract: [{ repo_key: 'order-service', kind: 'breaking', summary: 'rename field title → name' }],
    migrations: [{ repo_key: 'order-service', kind: 'backfill', summary: 'fill customer_id' }],
    new_cross_service_events: ['OrderArchived'],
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
  t.items[1].repos = ['order-service', 'web-app', 'mock-server', 'auth-service'];
  t.repos_touched = ['order-service', 'web-app', 'mock-server', 'auth-service'];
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
  t.repos_touched = ['order-service', 'ghost-repo', 'web-app'];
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
  fs.writeFileSync(wt, JSON.stringify({ 'order-service': '/wt/order-service-order-list-filters', 'web-app': '/wt/web-app-order-list-filters' }));
  const r = run(['descriptors', '--run-dir', runDir, '--config', cfg, '--worktrees', wt]);
  assert(r.code === 0, r.err);
  const ds = JSON.parse(fs.readFileSync(r.json.file, 'utf8'));
  assert(ds.length === 2, JSON.stringify(ds));
  const be = ds.find(d => d.repo_key === 'order-service');
  const fe = ds.find(d => d.repo_key === 'web-app');
  assert(be.fr_refs.join() === 'FR-2,EC-1' && be.spec_file === 'openapi/specs.yaml' && be.repo_type === 'spring-boot' && be.worktree_path.includes('order-service'), JSON.stringify(be));
  assert(/^order-list-filters-[0-9a-f]{6}$/.test(be.task_id) && be.checklist_md.startsWith('1. **Name filter'), JSON.stringify(be));
  assert(fe.fe_refs.component_ids.join() === 'C-1,C-2' && fe.fe_refs.api_ids.join() === 'A-1' && fe.fr_refs.join() === 'FR-1,FR-2', JSON.stringify(fe));
  const again = run(['descriptors', '--run-dir', runDir, '--config', cfg, '--worktrees', wt]);
  assert(again.json.tasks[0].task_id === r.json.tasks[0].task_id, 'ids are stable across reruns');

  const a = spawnSync(process.execPath, [ASSEMBLE, '--run-dir', runDir, '--descriptor', r.json.file, '--config', cfg, '--approved-slice', 'all'], { encoding: 'utf8' });
  assert(a.status === 0, a.stderr);
  const list = run(['dispatch-list', '--run-dir', runDir]);
  assert(list.code === 0 && list.json.tasks.length === 2, list.err);
  const beTask = list.json.tasks.find(t => t.repo === 'order-service');
  assert(beTask && beTask.id === be.task_id && beTask.status === 'todo', JSON.stringify(list.json));
  const text = fs.readFileSync(beTask.file, 'utf8');
  assert(text.includes('- **FR-2**: Orders can be filtered by customer name.') && text.includes('/wt/order-service-order-list-filters/openapi/specs.yaml'), text);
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
  fs.writeFileSync(path.join(runDir, 'tasks', 'f-bbbbbb.md'), t('f-cccccc', '4.5', 'order-service'));
  const bad = run(['dispatch-list', '--run-dir', runDir]);
  assert(bad.code === 1 && /does not match the file name/.test(bad.err), bad.err);
});

// ---------- slice 2: items / baseline / seed / cases ----------

test('items: bullets, numbered lines with continuations, or paragraphs → I-N', () => {
  const runDir = path.join(TMP, `run-${n++}`);
  const f = path.join(TMP, `fb-${n++}.md`);
  fs.writeFileSync(f, 'UAT notes\n\n- Add customer column\n- Filter by name,\n  case-insensitive\n2. Why a drafts endpoint?\n');
  const r = run(['items', '--run-dir', runDir, '--input', f]);
  assert(r.code === 0 && r.json.count === 3, r.err + r.out);
  assert(r.json.items[1].text === 'Filter by name, case-insensitive' && r.json.items[2].id === 'I-3', JSON.stringify(r.json.items));
  const p = path.join(TMP, `fb-${n++}.md`);
  fs.writeFileSync(p, 'First thing\nstill first\n\nSecond thing\n');
  const r2 = run(['items', '--run-dir', runDir, '--input', p]);
  assert(r2.json.items.map(i => i.text).join('|') === 'First thing still first|Second thing', JSON.stringify(r2.json.items));
  fs.writeFileSync(p, '   \n');
  assert(run(['items', '--run-dir', runDir, '--input', p]).code === 1, 'empty batch fails');
});

const git = (cwd, ...a) => spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8' });

test('baseline: finds the run by branch, its worktrees, and the test-case lineage; seed copies + versions + opens the window', () => {
  const ws = path.join(TMP, `ws-${n++}`);
  const runsDir = path.join(ws, 'runs', 'deliver');
  fs.mkdirSync(runsDir, { recursive: true });
  const base = path.join(runsDir, '2026-12-10-120000-order-list');
  fs.mkdirSync(path.join(base, 'outputs'), { recursive: true });
  fs.writeFileSync(path.join(base, 'outputs', 'phase-1-requirements.md'),
    REQ_MD + '\n<!-- BEGIN REQUIREMENTS_INDEX -->\n```json\n' + JSON.stringify(REQ_INDEX) + '\n```\n<!-- END REQUIREMENTS_INDEX -->\n');
  fs.mkdirSync(path.join(ws, 'testcases'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'testcases', 'order-list.md'), '---\nfeature: order-list\nrun_id: 2026-12-10-120000-order-list\n---\n\n### TC-order-list-01 — x\n- **Covers**: FR-1\n');
  // a real repo with a worktree on feature/order-list
  const repo = path.join(TMP, `repo-${n++}`);
  fs.mkdirSync(repo);
  git(repo, 'init', '-q'); git(repo, 'config', 'user.email', 't@t'); git(repo, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a'); git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'init');
  const wt = path.join(TMP, `repo-wt-${n++}`);
  assert(git(repo, 'worktree', 'add', '-q', wt, '-b', 'feature/order-list').status === 0, 'worktree add');
  const cfg = path.join(ws, 'config.json');
  fs.writeFileSync(cfg, JSON.stringify({ repos: { 'web-app': { path: repo, type: 'react', role: 'frontend' } } }));

  const b = run(['baseline', '--ws', ws, '--config', cfg, '--branch', 'feature/order-list']);
  assert(b.code === 0, b.err);
  assert(b.json.run_id === '2026-12-10-120000-order-list' && b.json.feature_slug === 'order-list' && b.json.requirements_version === 1, JSON.stringify(b.json));
  assert(b.json.worktrees['web-app'] && fs.realpathSync(b.json.worktrees['web-app']) === fs.realpathSync(wt), JSON.stringify(b.json.worktrees));
  assert(b.json.cases_lineage_ok === true, 'cases authored by the baseline run');
  assert(run(['baseline', '--ws', ws, '--config', cfg, '--branch', 'feature/nope']).code === 1, 'unknown branch fails');
  assert(run(['baseline', '--ws', ws, '--config', cfg, '--from-run', '2026-12-10-120000-order-list']).json.branch === 'feature/order-list');

  const lite = path.join(runsDir, '2026-12-18-100000-order-list-feedback');
  const s = run(['seed', '--run-dir', lite, '--from', base]);
  assert(s.code === 0 && s.json.version === 1 && s.json.edit_window_open, s.err);
  const seeded = fs.readFileSync(path.join(lite, 'outputs', 'phase-1-requirements.md'), 'utf8');
  assert(/^---\nrequirements_version: 1\n---/.test(seeded), seeded.slice(0, 60));
  assert(fs.existsSync(path.join(lite, 'outputs', 'requirements-history', 'v1.md')) && fs.existsSync(path.join(lite, 'outputs', '.requirements-edit-open')));
  assert(fs.existsSync(path.join(lite, 'outputs', 'blocks', 'requirements-index.json')), 'index split');
  assert(!/requirements_version/.test(fs.readFileSync(path.join(base, 'outputs', 'phase-1-requirements.md'), 'utf8')), 'baseline untouched');
  const lin = JSON.parse(fs.readFileSync(path.join(lite, 'outputs', 'lineage.json'), 'utf8'));
  assert(lin.baseline_run_id === '2026-12-10-120000-order-list' && lin.lineage.join() === '2026-12-10-120000-order-list', JSON.stringify(lin));
  // a second feedback round on the lite run keeps the original feature slug and lineage
  const b2 = run(['baseline', '--ws', ws, '--config', cfg, '--from-run', '2026-12-18-100000-order-list-feedback']);
  assert(b2.json.feature_slug === 'order-list' && b2.json.cases_lineage_ok === true && b2.json.lineage.length === 2, JSON.stringify(b2.json));
  git(repo, 'worktree', 'remove', '--force', wt);
});

test('baseline: trailing-digit slugs, worktree-branch ownership (no name-similarity hijack), and empty worktrees error (#164)', () => {
  const ws = path.join(TMP, `ws-${n++}`);
  const runsDir = path.join(ws, 'runs', 'deliver');
  fs.mkdirSync(runsDir, { recursive: true });
  const repo = path.join(TMP, `repo-${n++}`);
  fs.mkdirSync(repo);
  git(repo, 'init', '-q'); git(repo, 'config', 'user.email', 't@t'); git(repo, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a'); git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'init');

  const wtOauth = path.join(TMP, `repo-wt-oauth-${n++}`);
  const wtOauth2 = path.join(TMP, `repo-wt-oauth2-${n++}`);
  const wtAlt = path.join(TMP, `repo-wt-alt-${n++}`);
  assert(git(repo, 'worktree', 'add', '-q', wtOauth, '-b', 'feature/oauth').status === 0, 'wt oauth');
  assert(git(repo, 'worktree', 'add', '-q', wtOauth2, '-b', 'feature/oauth-2').status === 0, 'wt oauth-2');
  assert(git(repo, 'worktree', 'add', '-q', wtAlt, '-b', 'feature/oauth-alt').status === 0, 'wt oauth-alt');

  const cfg = path.join(ws, 'config.json');
  fs.writeFileSync(cfg, JSON.stringify({ repos: { 'web-app': { path: repo, type: 'react', role: 'frontend' } } }));

  const mkRun = (id, { worktrees, scratchpad, slug } = {}) => {
    const dir = path.join(runsDir, id);
    fs.mkdirSync(path.join(dir, 'outputs', 'blocks'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'outputs', 'phase-1-requirements.md'),
      REQ_MD + '\n<!-- BEGIN REQUIREMENTS_INDEX -->\n```json\n' + JSON.stringify(REQ_INDEX) + '\n```\n<!-- END REQUIREMENTS_INDEX -->\n');
    if (worktrees) fs.writeFileSync(path.join(dir, 'outputs', 'worktrees.json'), JSON.stringify(worktrees));
    if (scratchpad) fs.writeFileSync(path.join(dir, 'scratchpad.md'), scratchpad);
    if (slug) {
      fs.mkdirSync(path.join(dir, 'tasks'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'tasks', 't-1.md'), `---\nid: t-1\nfeature: ${slug}\nrepo: "web-app"\nphase: "4.5"\n---\n`);
    }
    return dir;
  };

  // Run owning feature/oauth (older)
  mkRun('2026-12-10-120000-oauth', { worktrees: { 'web-app': wtOauth }, slug: 'oauth' });
  // Run owning feature/oauth-2 via scratchpad Worktree column, with a different run directory name
  const owner2 = mkRun('2026-12-12-120000-custom-login-2', {
    slug: 'oauth-2',
    scratchpad: `# Run Scratchpad\n\n## Implementation Tasks\n| # | Task | Repo | Agent | Status | Worktree |\n|---|---|---|---|---|---|\n| 1 | t1 | web-app | fe | COMPLETED | ${wtOauth2} |\n`,
  });
  // Newer, name-similar run that actually owns a DIFFERENT branch (and even mentions feature/oauth-2 in prose)
  mkRun('2026-12-20-120000-oauth-2', {
    worktrees: { 'web-app': wtAlt },
    scratchpad: '# Run Scratchpad\n- **Feature**: unrelated follow-up referencing feature/oauth-2 in notes\n',
  });

  // 1) Branch whose slug ends in a number resolves to the run that owns its worktree, preserving trailing digits
  const r2 = run(['baseline', '--ws', ws, '--config', cfg, '--branch', 'feature/oauth-2']);
  assert(r2.code === 0, r2.err + r2.out);
  assert(r2.json.run_id === '2026-12-12-120000-custom-login-2', `wrong run: ${JSON.stringify(r2.json)}`);
  assert(r2.json.feature_slug === 'oauth-2', `slug stripped digits: ${JSON.stringify(r2.json)}`);
  assert(r2.json.branch === 'feature/oauth-2', JSON.stringify(r2.json));
  assert(fs.realpathSync(r2.json.worktrees['web-app']) === fs.realpathSync(wtOauth2), JSON.stringify(r2.json.worktrees));

  // 2) Prefix branch feature/oauth resolves to its own run, NOT the newer oauth-2 run
  const r1 = run(['baseline', '--ws', ws, '--config', cfg, '--branch', 'feature/oauth']);
  assert(r1.code === 0 && r1.json.run_id === '2026-12-10-120000-oauth' && r1.json.feature_slug === 'oauth', r1.err + r1.out);

  // 3) Name-similar run on a different branch is NOT selected when no run owns the queried branch
  mkRun('2026-12-21-120000-billing-3', { worktrees: { 'web-app': wtAlt } });
  const rWrong = run(['baseline', '--ws', ws, '--config', cfg, '--branch', 'feature/billing-3']);
  assert(rWrong.code === 1 && /no \/deliver run found/.test(rWrong.err), `should reject name-similar run on different branch: ${rWrong.code} ${rWrong.err} ${rWrong.out}`);

  // 4) --from-run + seed preserve trailing digits in slug and branch
  const lite = path.join(runsDir, '2026-12-22-100000-oauth-2-feedback');
  const seeded = run(['seed', '--run-dir', lite, '--from', owner2]);
  assert(seeded.code === 0, seeded.err);
  const rFromSeeded = run(['baseline', '--ws', ws, '--config', cfg, '--from-run', '2026-12-22-100000-oauth-2-feedback']);
  assert(rFromSeeded.code === 0 && rFromSeeded.json.feature_slug === 'oauth-2' && rFromSeeded.json.branch === 'feature/oauth-2', rFromSeeded.err + rFromSeeded.out);
  assert(fs.realpathSync(rFromSeeded.json.worktrees['web-app']) === fs.realpathSync(wtOauth2), JSON.stringify(rFromSeeded.json.worktrees));

  // 5) Empty worktrees map raises a visible error unless --no-worktrees is passed
  git(repo, 'worktree', 'remove', '--force', wtOauth2);
  const rEmpty = run(['baseline', '--ws', ws, '--config', cfg, '--from-run', '2026-12-22-100000-oauth-2-feedback']);
  assert(rEmpty.code === 1 && /no worktrees found for branch feature\/oauth-2/.test(rEmpty.err), `expected empty-worktrees error, got: ${rEmpty.code} ${rEmpty.err} ${rEmpty.out}`);
  const rNoWt = run(['baseline', '--ws', ws, '--config', cfg, '--from-run', '2026-12-22-100000-oauth-2-feedback', '--no-worktrees']);
  assert(rNoWt.code === 0 && Object.keys(rNoWt.json.worktrees).length === 0, rNoWt.err + rNoWt.out);

  git(repo, 'worktree', 'remove', '--force', wtOauth);
  git(repo, 'worktree', 'remove', '--force', wtAlt);
});

test('cases: re-run cases covering built or changed FR/EC, update cases covering changed/removed ones, report uncovered additions', () => {
  const { runDir } = makeRun();
  const req = '---\nrequirements_version: 2\n---\n# x\n\n- FR-1: a\n- FR-2 (v2): b2 *(v2 2026-12-18: fb)*\n- FR-3 (v2): c *(v2 2026-12-18: fb)*\n- EC-1: e\n\n## Changes\n\n### v2 — 2026-12-18 — followup\n- Reason: fb\n- Changed: FR-2\n- Added: FR-3\n- Removed: EC-2\n';
  fs.writeFileSync(path.join(runDir, 'outputs', 'phase-1-requirements.md'), req);
  const f = path.join(runDir, 'cases.md');
  fs.writeFileSync(f, [
    '---', 'run_id: x', '---', '# Test cases', '',
    '### TC-order-list-01 — customer column', '- **Covers**: FR-1', '- **Surface**: ui', '',
    '### TC-order-list-02 — filter', '- **Covers**: FR-2, EC-1', '',
    '### TC-order-list-03 — archived', '- **Covers**: EC-2', '',
    '### TC-order-list-04 — unrelated', '- **Covers**: FR-9', '',
    '## Retired', '', '### TC-order-list-00 — old', '- **Covers**: FR-2', '',
  ].join('\n'));
  const r = run(['cases', '--run-dir', runDir, '--cases-file', f]);
  assert(r.code === 0, r.err);
  // TRIAGE build items: FR-1, FR-2, EC-1
  assert(r.json.total_cases === 4, JSON.stringify(r.json));
  assert(r.json.rerun.join() === 'TC-order-list-01,TC-order-list-02,TC-order-list-03', JSON.stringify(r.json));
  assert(r.json.update.join() === 'TC-order-list-02,TC-order-list-03', JSON.stringify(r.json));
  assert(r.json.uncovered_added.join() === 'FR-3', JSON.stringify(r.json));
});

test('usage errors → exit 2', () => {
  assert(run(['validate']).code === 2);
  assert(run(['bogus', '--run-dir', TMP]).code === 2);
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
