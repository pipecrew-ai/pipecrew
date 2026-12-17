#!/usr/bin/env node
/**
 * Versioned requirements for a /deliver run (ADR-007).
 *
 * Agreed requirements are never edited silently: after the Phase 1 gate they are v1, and every
 * later change becomes a new version. The orchestrator edits outputs/phase-1-requirements.md
 * (text + REQUIREMENTS_INDEX), then runs `amend`; this script works out what changed, tags it,
 * keeps the history, and updates only the impacted Phase 4.5 task files.
 *
 * Usage:
 *   node amend-requirements.js init    --run-dir <d>
 *   node amend-requirements.js begin   --run-dir <d>     (opens the edit window; the PreToolUse guard
 *                                                         blocks edits to agreed requirements otherwise)
 *   node amend-requirements.js amend  --run-dir <d> --reason "<why>" --source gate|review|followup [--skill deliver] [--date YYYY-MM-DD]
 *   node amend-requirements.js status  --run-dir <d>
 *   node amend-requirements.js resolve --run-dir <d> --task <task-id>
 *
 * Exit codes:
 *   0 — ok (JSON summary on stdout)
 *   1 — a required file is missing / unreadable / unwritable
 *   2 — usage error
 *   3 — amend: nothing changed since the last version
 *   4 — amend: run not initialised (no version header or history baseline) — run `init` first
 *   5 — amend: REQUIREMENTS_INDEX ids do not match the FR/EC ids in the document
 *
 * Zero dependencies — pure Node stdlib.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const lib = require('./requirements-lib.js');

const SOURCES = ['gate', 'review', 'followup'];

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq !== -1) { out[a.slice(2, eq)] = a.slice(eq + 1); continue; }
      const key = a.slice(2);
      out[key] = argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    } else out._.push(a);
  }
  return out;
}

class Exit extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const fail = (code, msg) => { throw new Exit(code, msg); };

function read(p) {
  try { return fs.readFileSync(p, 'utf8'); } catch (e) { fail(1, `cannot read ${p} (${e.message})`); }
}
function write(p, text) {
  try { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); }
  catch (e) { fail(1, `cannot write ${p} (${e.message})`); }
}

function paths(runDir) {
  return {
    req: path.join(runDir, 'outputs', 'phase-1-requirements.md'),
    window: path.join(runDir, 'outputs', '.requirements-edit-open'),
    hist: path.join(runDir, 'outputs', 'requirements-history'),
    tasks: path.join(runDir, 'tasks'),
    checkpoints: path.join(runDir, 'checkpoints.jsonl'),
  };
}

const histFile = (p, v) => path.join(p.hist, `v${v}.md`);

/** Phase 4.5 implementation task files: [{ file, text }] */
function implTasks(p) {
  let files = [];
  try { files = fs.readdirSync(p.tasks).filter(f => f.endsWith('.md')).sort(); } catch { return []; }
  return files
    .map(f => ({ file: path.join(p.tasks, f), text: read(path.join(p.tasks, f)) }))
    .filter(t => lib.getField(t.text, 'phase') === '"4.5"' || lib.getField(t.text, 'phase') === '4.5');
}

function taskRefs(text) {
  return lib.parseIdList(lib.getField(text, 'requirement_refs'));
}

// ---------- init ----------

function init(runDir) {
  const p = paths(runDir);
  let md = read(p.req);
  let version = lib.requirementsVersion(md);
  const stamped = version === null;
  if (stamped) {
    version = 1;
    md = lib.setField(md, 'requirements_version', 1);
    write(p.req, md);
  }
  const h = histFile(p, version);
  const snapshotted = !fs.existsSync(h);
  if (snapshotted) write(h, md);
  return { command: 'init', version, stamped, snapshot: path.relative(runDir, h).replace(/\\/g, '/'), snapshot_written: snapshotted };
}

// ---------- begin (open the edit window the PreToolUse guard checks) ----------

function begin(runDir) {
  const p = paths(runDir);
  const md = read(p.req);
  const version = lib.requirementsVersion(md);
  if (version === null) fail(4, `run not initialised for versioned requirements — run: node amend-requirements.js init --run-dir ${runDir}`);
  const already = fs.existsSync(p.window);
  if (!already) write(p.window, JSON.stringify({ opened_at: new Date().toISOString(), from_version: version }) + '\n');
  return { command: 'begin', version, window_open: true, already_open: already };
}

function closeWindow(p) {
  try { fs.unlinkSync(p.window); } catch (_) { /* not open */ }
}

// ---------- amend ----------

function retagEntry(lines, entry, version, marker) {
  const first = lines[entry.start];
  const m = first.match(/^(\s*[-*]\s*)((?:FR|EC)-\d+)((?:\s*\*?\([^)]*\)\*?)*)\s*:\s*(.*)$/);
  const tags = lib.stripVersionIdTag(m[3]);
  lines[entry.start] = `${m[1]}${m[2]} (v${version})${tags}: ${m[4]}`;
  const last = entry.end - 1;
  lines[last] = lines[last].replace(/\s+$/, '') + ` ${marker}`;
}

function changesEntry(version, date, source, reason, diff) {
  const list = (a) => (a.length ? a.join(', ') : 'none');
  return [
    `### v${version} — ${date} — ${source}`,
    `- Reason: ${reason}`,
    `- Changed: ${list(diff.changed)}`,
    `- Added: ${list(diff.added)}`,
    `- Removed: ${list(diff.removed)}`,
  ].join('\n');
}

function appendChanges(md, entry) {
  const trimmed = md.replace(/\s+$/, '');
  if (/^##\s+Changes\s*$/m.test(md)) return `${trimmed}\n\n${entry}\n`;
  return `${trimmed}\n\n## Changes\n\n${entry}\n`;
}

function updateTask(task, ctx) {
  const { diff, newBodies, oldBodies, version, prevVersion, date, source, reason } = ctx;
  const refs = taskRefs(task.text);
  const hit = refs.filter(id => diff.changed.includes(id) || diff.removed.includes(id));
  if (!hit.length) return null;

  const status = lib.getField(task.text, 'status') || 'todo';
  const implemented = status !== 'todo';

  const parsed = lib.parseTaskRequirements(task.text);
  const lines = parsed.lines;
  // Replace bottom-up so line indexes stay valid.
  for (const e of [...parsed.entries].reverse()) {
    if (!hit.includes(e.id)) continue;
    const repl = diff.removed.includes(e.id)
      ? `- **${e.id}**: ~~${oldBodies[e.id].replace(/\s*\n\s*/g, ' ')}~~ *(removed in v${version})*`
      : `- **${e.id}**: ${newBodies[e.id]}`;
    lines.splice(e.start, e.end - e.start, ...repl.split('\n'));
  }
  let text = lines.join(task.text.includes('\r\n') ? '\r\n' : '\n');

  const taskVersion = lib.getField(task.text, 'requirements_version');
  text = lib.setField(text, 'requirements_version', version);

  if (implemented) {
    const stale = [...new Set([...lib.parseIdList(lib.getField(text, 'requirements_stale')), ...hit])];
    text = lib.setField(text, 'requirements_stale', `[${stale.join(', ')}]`);
    if (lib.getField(text, 'built_against') === null) {
      text = lib.setField(text, 'built_against', taskVersion !== null ? Number(taskVersion) : prevVersion);
    }
    const block = [`### v${version} — ${date} — ${source}: ${reason}`];
    for (const id of hit) {
      block.push(`- **${id}** — before: ${oldBodies[id].replace(/\s*\n\s*/g, ' ')}`);
      block.push(diff.removed.includes(id) ? `  - now: removed in v${version}` : `  - now (v${version}): ${newBodies[id].replace(/\s*\n\s*/g, ' ')}`);
    }
    text = insertStaleBlock(text, block.join('\n'));
  }

  write(task.file, text);
  return { task: path.basename(task.file, '.md'), ids: hit, implemented };
}

const STALE_HEADING = '## Requirements changed after implementation';

function insertStaleBlock(text, block) {
  const lines = lib.splitLines(text);
  const at = lines.findIndex(l => l.trim() === STALE_HEADING);
  if (at === -1) return `${text.replace(/\s+$/, '')}\n\n${STALE_HEADING}\n\n${block}\n`;
  let end = lines.length;
  for (let i = at + 1; i < lines.length; i++) if (/^##\s/.test(lines[i])) { end = i; break; }
  while (end > at + 1 && lines[end - 1].trim() === '') end--;
  lines.splice(end, 0, '', ...block.split('\n'));
  return lines.join(text.includes('\r\n') ? '\r\n' : '\n');
}

function amend(runDir, args) {
  const reason = args.reason;
  const source = args.source;
  if (!reason || reason === true) fail(2, '--reason "<why>" is required');
  if (!SOURCES.includes(source)) fail(2, `--source must be one of ${SOURCES.join(' | ')}`);
  const skill = typeof args.skill === 'string' ? args.skill : 'deliver';
  const date = typeof args.date === 'string' ? args.date : new Date().toISOString().slice(0, 10);

  const p = paths(runDir);
  const md = read(p.req);
  const prevVersion = lib.requirementsVersion(md);
  if (prevVersion === null || !fs.existsSync(histFile(p, prevVersion))) {
    fail(4, `run not initialised for versioned requirements — run: node amend-requirements.js init --run-dir ${runDir}  (accepts the current text as v1)`);
  }
  const oldMd = read(histFile(p, prevVersion));

  const cur = lib.parseRequirements(md);
  const old = lib.parseRequirements(oldMd);
  const newBodies = {}; for (const e of cur.entries) newBodies[e.id] = e.body;
  const oldBodies = {}; for (const e of old.entries) oldBodies[e.id] = e.body;

  // FR-2: the index must list exactly the body ids, before anything is written.
  let idx;
  try { idx = lib.indexIds(md); } catch (e) { fail(5, `REQUIREMENTS_INDEX is not valid JSON (${e.message})`); }
  if (!idx) fail(5, 'REQUIREMENTS_INDEX block missing');
  const bodyIds = new Set(Object.keys(newBodies));
  const idxSet = new Set(idx);
  const missingInIndex = [...bodyIds].filter(id => !idxSet.has(id));
  const extraInIndex = [...idxSet].filter(id => !bodyIds.has(id));
  if (missingInIndex.length || extraInIndex.length) {
    fail(5, `REQUIREMENTS_INDEX out of step with the document — not in index: [${missingInIndex.join(', ')}], in index only: [${extraInIndex.join(', ')}]. Update the index, then re-run.`);
  }

  const diff = { changed: [], added: [], removed: [] };
  for (const id of Object.keys(newBodies)) {
    if (!(id in oldBodies)) diff.added.push(id);
    else if (lib.normalizeBody(newBodies[id]) !== lib.normalizeBody(oldBodies[id])) diff.changed.push(id);
  }
  for (const id of Object.keys(oldBodies)) if (!(id in newBodies)) diff.removed.push(id);
  if (!diff.changed.length && !diff.added.length && !diff.removed.length) {
    closeWindow(p);
    fail(3, `nothing changed since v${prevVersion} — edit window closed (run begin again to edit)`);
  }

  const version = prevVersion + 1;
  const marker = `*(v${version} ${date}: ${reason})*`;

  // Tag changed / added items in the document (bottom-up keeps indexes valid).
  const lines = cur.lines.slice();
  for (const e of [...cur.entries].reverse()) {
    if (diff.changed.includes(e.id) || diff.added.includes(e.id)) retagEntry(lines, e, version, marker);
  }
  let out = lines.join(md.includes('\r\n') ? '\r\n' : '\n');
  out = lib.setField(out, 'requirements_version', version);
  out = appendChanges(out, changesEntry(version, date, source, reason, diff));
  write(p.req, out);
  write(histFile(p, version), out);

  // Bodies after tagging — what task files receive.
  const tagged = lib.bodyIndex(out);

  const split = spawnSync(process.execPath, [path.join(__dirname, 'split-design.js'), p.req], { encoding: 'utf8' });
  if (split.status !== 0) fail(1, `split-design.js failed (exit ${split.status}): ${(split.stderr || '').trim()}`);

  const tasks = implTasks(p);
  const updated = [];
  for (const t of tasks) {
    const r = updateTask(t, { diff, newBodies: tagged, oldBodies, version, prevVersion, date, source, reason });
    if (r) updated.push(r);
  }
  const assigned = new Set(tasks.flatMap(t => taskRefs(t.text)));
  const unassignedAdded = diff.added.filter(id => !assigned.has(id));

  const ev = {
    ts: new Date().toISOString(),
    event: 'requirements_amended',
    skill,
    run_id: path.basename(path.resolve(runDir)),
    version,
    changed_ids: diff.changed,
    added_ids: diff.added,
    removed_ids: diff.removed,
    reason,
    source,
  };
  try { fs.appendFileSync(p.checkpoints, JSON.stringify(ev) + '\n'); }
  catch (e) { fail(1, `cannot append checkpoint (${e.message})`); }
  closeWindow(p);

  return {
    command: 'amend',
    version,
    previous_version: prevVersion,
    changed: diff.changed,
    added: diff.added,
    removed: diff.removed,
    tasks_updated: updated.filter(u => !u.implemented).map(u => u.task),
    stale_tasks: updated.filter(u => u.implemented).map(u => ({ task: u.task, ids: u.ids })),
    unassigned_added: unassignedAdded,
  };
}

// ---------- status / resolve ----------

function status(runDir) {
  const p = paths(runDir);
  const md = read(p.req);
  const version = lib.requirementsVersion(md);
  const tasks = implTasks(p);
  const stale = tasks
    .map(t => ({ task: path.basename(t.file, '.md'), ids: lib.parseIdList(lib.getField(t.text, 'requirements_stale')), built_against: lib.getField(t.text, 'built_against') }))
    .filter(t => t.ids.length)
    .map(t => ({ ...t, built_against: t.built_against === null ? null : Number(t.built_against) }));
  const assigned = new Set(tasks.flatMap(t => taskRefs(t.text)));
  const unassigned = tasks.length ? Object.keys(lib.bodyIndex(md)).filter(id => !assigned.has(id)) : [];
  return { command: 'status', version: version === null ? 1 : version, versioned: version !== null, edit_window_open: fs.existsSync(p.window), stale_tasks: stale, unassigned };
}

function resolve(runDir, taskId) {
  if (!taskId || taskId === true) fail(2, '--task <task-id> is required');
  const p = paths(runDir);
  const file = path.join(p.tasks, `${taskId}.md`);
  let text = read(file);
  const version = lib.requirementsVersion(read(p.req));
  const was = lib.parseIdList(lib.getField(text, 'requirements_stale'));
  text = lib.setField(text, 'requirements_stale', null);
  text = lib.setField(text, 'built_against', null);
  if (version !== null) text = lib.setField(text, 'requirements_version', version);
  write(file, text);
  return { command: 'resolve', task: taskId, cleared: was, version };
}

// ---------- main ----------

function main(argv) {
  const args = parseArgs(argv);
  const cmd = args._[0];
  const runDir = args['run-dir'];
  if (!cmd || !runDir || runDir === true) fail(2, 'Usage: amend-requirements.js init|begin|amend|status|resolve --run-dir <d> [...]');
  switch (cmd) {
    case 'init': return init(runDir);
    case 'begin': return begin(runDir);
    case 'amend': return amend(runDir, args);
    case 'status': return status(runDir);
    case 'resolve': return resolve(runDir, args.task);
    default: return fail(2, `unknown command '${cmd}' — use init | begin | amend | status | resolve`);
  }
}

if (require.main === module) {
  try {
    process.stdout.write(JSON.stringify(main(process.argv.slice(2)), null, 2) + '\n');
  } catch (e) {
    if (e instanceof Exit) { console.error(`amend-requirements: ${e.message}`); process.exit(e.code); }
    throw e;
  }
}

module.exports = { main, Exit };
