#!/usr/bin/env node
/**
 * Unit tests for amend-requirements.js + requirements-lib.js (ADR-007).
 * Zero deps: run with `node amend-requirements.test.js`.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const lib = require('./requirements-lib.js');

const SCRIPT = path.join(__dirname, 'amend-requirements.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'amend-req-test-'));

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  ok  ${name}`); passed++; }
  catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); failed++; }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }

function index(ids) {
  const reqs = ids.filter(i => i.startsWith('FR')).map(id => ({ id, summary: id }));
  const ecs = ids.filter(i => i.startsWith('EC')).map(id => ({ id, summary: id }));
  return `<!-- BEGIN REQUIREMENTS_INDEX -->\n\`\`\`json\n${JSON.stringify({ requirements: reqs, edge_cases: ecs }, null, 2)}\n\`\`\`\n<!-- END REQUIREMENTS_INDEX -->\n`;
}

function reqDoc(items, ids) {
  return `# Feature: test\n\n<!-- BEGIN FUNCTIONAL_REQUIREMENTS -->\n## Functional Requirements\n${items}\n<!-- END FUNCTIONAL_REQUIREMENTS -->\n\n${index(ids)}`;
}

const BASE_ITEMS = [
  '- FR-1: Upload a PDF.',
  '- FR-2: Only APPROVED books.',
  '  Continuation of FR-2.',
  '- EC-1: Reject over 50MB.',
].join('\n');
const BASE_IDS = ['FR-1', 'FR-2', 'EC-1'];

function task(id, status, refs, bodies) {
  return [
    '---', `id: ${id}`, `status: ${status}`, 'phase: "4.5"', `requirement_refs: "${refs.join(', ')}"`, 'requirements_version: 1', '---', '',
    '## Summary', 'x', '',
    '## Functional requirements to enforce', '',
    ...refs.map(r => `- **${r}**: ${bodies[r]}`), '',
    '## Worktree path', '', '/tmp/wt', '',
  ].join('\n');
}

let n = 0;
function makeRun({ items = BASE_ITEMS, ids = BASE_IDS, tasks = {} } = {}) {
  const runDir = path.join(TMP, `2026-12-18-000000-run-${n++}`);
  fs.mkdirSync(path.join(runDir, 'outputs'), { recursive: true });
  fs.writeFileSync(path.join(runDir, 'outputs', 'phase-1-requirements.md'), reqDoc(items, ids));
  if (Object.keys(tasks).length) {
    fs.mkdirSync(path.join(runDir, 'tasks'), { recursive: true });
    for (const [f, t] of Object.entries(tasks)) fs.writeFileSync(path.join(runDir, 'tasks', f), t);
  }
  return runDir;
}

function run(args) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* not json */ }
  return { code: r.status, json, err: r.stderr };
}

const reqPath = (d) => path.join(d, 'outputs', 'phase-1-requirements.md');
const readReq = (d) => fs.readFileSync(reqPath(d), 'utf8');
const editReq = (d, items, ids) => {
  const cur = readReq(d);
  const fm = (cur.match(/^---\n[\s\S]*?\n---\n\n?/) || [''])[0];
  fs.writeFileSync(reqPath(d), fm + reqDoc(items, ids));
};
const amendArgs = (d, extra = []) => ['amend', '--run-dir', d, '--reason', 'review fix', '--source', 'review', '--date', '2026-12-18', ...extra];

// ---------- lib ----------

test('lib: parses tagged ids, legacy markers and continuation lines', () => {
  const md = '- FR-1 (v2): a *(v2 2026-12-18: x)*\n- FR-11 *(amended after review 2026-11-30)*: b\n  more b\n- EC-3: c\n';
  const b = lib.bodyIndex(md);
  assert(b['FR-1'] === 'a *(v2 2026-12-18: x)*', JSON.stringify(b));
  assert(b['FR-11'] === 'b\nmore b', JSON.stringify(b));
  assert(b['EC-3'] === 'c');
  assert(lib.normalizeBody(b['FR-1']) === 'a');
});

test('lib: setField creates, replaces and removes frontmatter keys', () => {
  let t = lib.setField('# Doc\n', 'requirements_version', 1);
  assert(lib.getField(t, 'requirements_version') === '1', t);
  t = lib.setField(t, 'requirements_version', 3);
  assert(lib.getField(t, 'requirements_version') === '3', t);
  t = lib.setField(t, 'requirements_stale', '[FR-1]');
  assert(lib.parseIdList(lib.getField(t, 'requirements_stale')).join() === 'FR-1');
  t = lib.setField(t, 'requirements_stale', null);
  assert(lib.getField(t, 'requirements_stale') === null && t.includes('# Doc'), t);
});

// ---------- init ----------

test('init: stamps v1 + snapshot; idempotent', () => {
  const d = makeRun();
  const r = run(['init', '--run-dir', d]);
  assert(r.code === 0 && r.json.version === 1 && r.json.stamped, r.err);
  assert(lib.requirementsVersion(readReq(d)) === 1);
  assert(fs.existsSync(path.join(d, 'outputs', 'requirements-history', 'v1.md')));
  const again = run(['init', '--run-dir', d]);
  assert(again.code === 0 && !again.json.stamped && !again.json.snapshot_written, JSON.stringify(again.json));
});

// ---------- amend ----------

test('amend: not initialised → exit 4 (EC-1)', () => {
  const d = makeRun();
  const r = run(amendArgs(d));
  assert(r.code === 4 && /init/.test(r.err), r.err);
});

test('amend: nothing changed (tags/whitespace only) → exit 3, no files written (EC-2)', () => {
  const d = makeRun();
  run(['init', '--run-dir', d]);
  editReq(d, BASE_ITEMS.replace('- FR-1: Upload a PDF.', '- FR-1 (v1):   Upload a PDF.'), BASE_IDS);
  const r = run(amendArgs(d));
  assert(r.code === 3, `code ${r.code} ${r.err}`);
  assert(!fs.existsSync(path.join(d, 'outputs', 'requirements-history', 'v2.md')));
  assert(!fs.existsSync(path.join(d, 'checkpoints.jsonl')));
});

test('amend: index out of step → exit 5 before writing (FR-2)', () => {
  const d = makeRun();
  run(['init', '--run-dir', d]);
  editReq(d, BASE_ITEMS + '\n- FR-3: New thing.', BASE_IDS);
  const r = run(amendArgs(d));
  assert(r.code === 5 && /FR-3/.test(r.err), r.err);
  assert(lib.requirementsVersion(readReq(d)) === 1);
});

test('amend: usage errors → exit 2', () => {
  const d = makeRun();
  assert(run(['amend', '--run-dir', d, '--source', 'review']).code === 2);
  assert(run(['amend', '--run-dir', d, '--reason', 'x', '--source', 'chat']).code === 2);
  assert(run(['bogus', '--run-dir', d]).code === 2);
});

test('amend: full flow — tags, history, Changes, index, checkpoint, task rules (FR-1, FR-3)', () => {
  const tasks = {
    'todo.md': task('todo', 'todo', ['FR-1', 'FR-2'], { 'FR-1': 'Upload a PDF.', 'FR-2': 'Only APPROVED books.\nContinuation of FR-2.' }),
    'done.md': task('done', 'done', ['FR-2', 'EC-1'], { 'FR-2': 'Only APPROVED books.\nContinuation of FR-2.', 'EC-1': 'Reject over 50MB.' }),
    'other.md': task('other', 'done', ['FR-1'], { 'FR-1': 'Upload a PDF.' }),
    'review.md': '---\nid: review\nstatus: todo\nphase: "5.5"\nrequirement_refs: "FR-2"\n---\n',
  };
  const d = makeRun({ tasks });
  run(['init', '--run-dir', d]);
  const otherBefore = fs.readFileSync(path.join(d, 'tasks', 'other.md'), 'utf8');
  const reviewBefore = fs.readFileSync(path.join(d, 'tasks', 'review.md'), 'utf8');
  const items = [
    '- FR-1: Upload a PDF.',
    '- FR-2: Only APPROVED or PUBLISHED books.',
    '  Continuation of FR-2.',
    '- FR-3: Show upload progress.',
  ].join('\n');
  editReq(d, items, ['FR-1', 'FR-2', 'FR-3']);
  const r = run(amendArgs(d));
  assert(r.code === 0, r.err);
  const j = r.json;
  assert(j.version === 2 && j.changed.join() === 'FR-2' && j.added.join() === 'FR-3' && j.removed.join() === 'EC-1', JSON.stringify(j));
  assert(j.tasks_updated.join() === 'todo', JSON.stringify(j));
  assert(j.stale_tasks.length === 1 && j.stale_tasks[0].task === 'done' && j.stale_tasks[0].ids.join() === 'FR-2,EC-1', JSON.stringify(j));
  assert(j.unassigned_added.join() === 'FR-3', JSON.stringify(j));

  const md = readReq(d);
  assert(lib.requirementsVersion(md) === 2);
  assert(/- FR-2 \(v2\): Only APPROVED or PUBLISHED books\./.test(md), md);
  assert(/Continuation of FR-2\. \*\(v2 2026-12-18: review fix\)\*/.test(md), md);
  assert(/- FR-3 \(v2\): Show upload progress\. \*\(v2 2026-12-18: review fix\)\*/.test(md), md);
  assert(/- FR-1: Upload a PDF\.$/m.test(md), 'unchanged item must not be tagged');
  const ch = lib.parseChanges(md);
  assert(ch.length === 1 && ch[0].version === 2 && ch[0].changed.join() === 'FR-2' && ch[0].removed.join() === 'EC-1', JSON.stringify(ch));
  assert(fs.readFileSync(path.join(d, 'outputs', 'requirements-history', 'v1.md'), 'utf8').includes('Only APPROVED books.'));
  assert(fs.existsSync(path.join(d, 'outputs', 'requirements-history', 'v2.md')));
  const idx = JSON.parse(fs.readFileSync(path.join(d, 'outputs', 'blocks', 'requirements-index.json'), 'utf8'));
  assert(idx.requirements.map(x => x.id).includes('FR-3'), 'split-design must re-run');

  const ev = JSON.parse(fs.readFileSync(path.join(d, 'checkpoints.jsonl'), 'utf8').trim());
  assert(ev.event === 'requirements_amended' && ev.version === 2 && ev.source === 'review' && ev.run_id === path.basename(d), JSON.stringify(ev));
  const { validate } = require('./validate-checkpoints.js');
  const v = validate([JSON.stringify(ev)]);
  assert(v.errors.length === 0, v.errors.join('; '));

  const todo = fs.readFileSync(path.join(d, 'tasks', 'todo.md'), 'utf8');
  assert(lib.getField(todo, 'requirements_version') === '2' && lib.getField(todo, 'requirements_stale') === null, todo);
  assert(todo.includes('- **FR-2**: Only APPROVED or PUBLISHED books.\nContinuation of FR-2. *(v2 2026-12-18: review fix)*'), todo);
  assert(todo.includes('- **FR-1**: Upload a PDF.'), todo);

  const done = fs.readFileSync(path.join(d, 'tasks', 'done.md'), 'utf8');
  assert(lib.parseIdList(lib.getField(done, 'requirements_stale')).join() === 'FR-2,EC-1', done);
  assert(lib.getField(done, 'built_against') === '1', done);
  assert(done.includes('- **EC-1**: ~~Reject over 50MB.~~ *(removed in v2)*'), done);
  assert(done.includes('## Requirements changed after implementation'), done);
  assert(done.includes('- **FR-2** — before: Only APPROVED books. Continuation of FR-2.'), done);

  assert(fs.readFileSync(path.join(d, 'tasks', 'other.md'), 'utf8') === otherBefore, 'unaffected task must not be rewritten');
  assert(fs.readFileSync(path.join(d, 'tasks', 'review.md'), 'utf8') === reviewBefore, 'review tasks are not versioned');

  const card = require('../eval/cards/deliver/requirements-versioned.js');
  const verdict = card.judgeVersions([{ id: 'r', ...card.readRun(d) }]);
  assert(verdict.verdict === 'pass', JSON.stringify(verdict));
});

test('amend twice: one id tag, both markers, stale union, built_against kept (EC-4, EC-5)', () => {
  const tasks = { 'done.md': task('done', 'done', ['FR-1', 'FR-2'], { 'FR-1': 'Upload a PDF.', 'FR-2': 'Only APPROVED books.\nContinuation of FR-2.' }) };
  const d = makeRun({ tasks });
  run(['init', '--run-dir', d]);
  editReq(d, BASE_ITEMS.replace('Only APPROVED books.', 'Only APPROVED books, v2.'), BASE_IDS);
  assert(run(amendArgs(d)).code === 0);
  const after2 = readReq(d);
  fs.writeFileSync(reqPath(d), after2
    .replace('- FR-1: Upload a PDF.', '- FR-1: Upload a PDF or EPUB.')
    .replace('Only APPROVED books, v2.', 'Only APPROVED books, v3.'));
  const r = run(['amend', '--run-dir', d, '--reason', 'second', '--source', 'followup', '--date', '2026-12-19']);
  assert(r.code === 0 && r.json.version === 3 && r.json.changed.join() === 'FR-1,FR-2', r.err + JSON.stringify(r.json));
  const md = readReq(d);
  assert(/- FR-2 \(v3\): /.test(md) && !/\(v2\):/.test(md), md);
  assert(md.includes('*(v2 2026-12-18: review fix)*') && md.includes('*(v3 2026-12-19: second)*'), md);
  assert(lib.parseChanges(md).map(c => c.version).join() === '2,3');
  const done = fs.readFileSync(path.join(d, 'tasks', 'done.md'), 'utf8');
  assert(lib.parseIdList(lib.getField(done, 'requirements_stale')).join() === 'FR-2,FR-1', done);
  assert(lib.getField(done, 'built_against') === '1', done);
  assert((done.match(/^### v/mg) || []).length === 2, done);
  const card = require('../eval/cards/deliver/requirements-versioned.js');
  assert(card.judgeVersions([{ id: 'r', ...card.readRun(d) }]).verdict === 'pass');
});

test('amend before Phase 4.5 (no tasks dir) and with CRLF files (EC-7, EC-8, EC-9)', () => {
  const d = makeRun();
  fs.writeFileSync(reqPath(d), readReq(d).replace(/\n/g, '\r\n'));
  assert(run(['init', '--run-dir', d]).code === 0);
  const cur = readReq(d);
  fs.writeFileSync(reqPath(d), cur.replace('Upload a PDF.', 'Upload a PDF file.'));
  const r = run(amendArgs(d));
  assert(r.code === 0 && r.json.changed.join() === 'FR-1' && r.json.tasks_updated.length === 0, r.err);
  const md = readReq(d);
  assert(md.includes('\r\n') && /- FR-1 \(v2\): Upload a PDF file\./.test(md), md);
  assert(fs.existsSync(path.join(d, 'checkpoints.jsonl')));
});

// ---------- begin (edit window) ----------

test('begin: needs init; opens the window; amend closes it; exit 3 closes it; exit 5 keeps it', () => {
  const d = makeRun();
  const win = path.join(d, 'outputs', '.requirements-edit-open');
  assert(run(['begin', '--run-dir', d]).code === 4, 'begin before init must fail');
  run(['init', '--run-dir', d]);
  const b = run(['begin', '--run-dir', d]);
  assert(b.code === 0 && b.json.window_open && !b.json.already_open && fs.existsSync(win), b.err);
  assert(run(['begin', '--run-dir', d]).json.already_open === true);
  assert(run(['status', '--run-dir', d]).json.edit_window_open === true);

  editReq(d, BASE_ITEMS + '\n- FR-3: New.', BASE_IDS);          // index not updated
  assert(run(amendArgs(d)).code === 5 && fs.existsSync(win), 'exit 5 keeps the window open');
  editReq(d, BASE_ITEMS + '\n- FR-3: New.', [...BASE_IDS, 'FR-3']);
  assert(run(amendArgs(d)).code === 0 && !fs.existsSync(win), 'amend closes the window');

  run(['begin', '--run-dir', d]);
  assert(run(amendArgs(d)).code === 3 && !fs.existsSync(win), 'nothing changed closes the window');
  assert(run(['status', '--run-dir', d]).json.edit_window_open === false);
});

// ---------- status / resolve ----------

test('status lists stale tasks; resolve clears them and bumps the version (D8)', () => {
  const tasks = { 'done.md': task('done', 'done', ['FR-1'], { 'FR-1': 'Upload a PDF.' }) };
  const d = makeRun({ tasks });
  run(['init', '--run-dir', d]);
  editReq(d, BASE_ITEMS.replace('Upload a PDF.', 'Upload a PDF file.'), BASE_IDS);
  assert(run(amendArgs(d)).code === 0);
  const s = run(['status', '--run-dir', d]);
  assert(s.code === 0 && s.json.version === 2 && s.json.stale_tasks.length === 1 && s.json.stale_tasks[0].built_against === 1, JSON.stringify(s.json));
  assert(s.json.unassigned.join() === 'FR-2,EC-1', JSON.stringify(s.json));
  const r = run(['resolve', '--run-dir', d, '--task', 'done']);
  assert(r.code === 0 && r.json.cleared.join() === 'FR-1', r.err);
  const done = fs.readFileSync(path.join(d, 'tasks', 'done.md'), 'utf8');
  assert(lib.getField(done, 'requirements_stale') === null && lib.getField(done, 'built_against') === null, done);
  assert(lib.getField(done, 'requirements_version') === '2', done);
  assert(run(['status', '--run-dir', d]).json.stale_tasks.length === 0);
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
