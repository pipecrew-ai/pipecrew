/**
 * Card requirements-versioned (skill · deliver · 4.5). ADR-007 / issue #119.
 * When requirements change after agreement they get a new version (scripts/amend-requirements.js).
 * For every Phase 4.5 task file: each FR/EC it references carries the latest text (or is struck
 * out when removed), and if the task was implemented before one of those ids changed, the id is
 * listed under `requirements_stale`. Phase 5.5 review tasks are not versioned. Runs without
 * version metadata are skipped.
 */

const fs = require('fs');
const path = require('path');
const lib = require('../../../scripts/requirements-lib.js');

const isImplTask = (t) => ['"4.5"', '4.5'].includes(lib.getField(t, 'phase'));

/** One run: { latest, latestBodies, changes, tasks: [{ file, version, builtAgainst, stale[], refs[], bodies{} }] } */
function readRun(runDir) {
  let md = null;
  try { md = fs.readFileSync(path.join(runDir, 'outputs', 'phase-1-requirements.md'), 'utf8'); } catch { /* none */ }
  let files = [];
  try { files = fs.readdirSync(path.join(runDir, 'tasks')).filter(f => f.endsWith('.md')).sort(); } catch { /* none */ }
  const tasks = [];
  for (const f of files) {
    const t = fs.readFileSync(path.join(runDir, 'tasks', f), 'utf8');
    if (!isImplTask(t)) continue;
    const v = lib.getField(t, 'requirements_version');
    const b = lib.getField(t, 'built_against');
    const bodies = {};
    for (const e of lib.parseTaskRequirements(t).entries) bodies[e.id] = e.body;
    tasks.push({
      file: f,
      version: v === null ? null : Number(v),
      builtAgainst: b === null ? null : Number(b),
      status: lib.getField(t, 'status') || 'todo',
      stale: lib.parseIdList(lib.getField(t, 'requirements_stale')),
      refs: lib.parseIdList(lib.getField(t, 'requirement_refs')),
      bodies,
    });
  }
  return {
    latest: md === null ? null : lib.requirementsVersion(md),
    latestBodies: md === null ? {} : lib.bodyIndex(md),
    changes: md === null ? [] : lib.parseChanges(md),
    tasks,
  };
}

/** items: [{ id, latest, latestBodies, changes, tasks }] */
function judgeVersions(items) {
  const versioned = items.filter(i => i.latest !== null);
  if (!versioned.length) return { verdict: 'skip', summary: 'no run carries requirements versions yet', reason: 'requirements versioning (ADR-007, #119) is not in these runs' };
  const bad = [];
  for (const i of versioned) {
    for (const t of i.tasks) {
      if (t.version === null) { bad.push(`${i.id}: tasks/${t.file} has no requirements_version`); continue; }
      for (const id of t.refs) {
        const have = t.bodies[id];
        if (have === undefined) continue;
        if (id in i.latestBodies) {
          if (lib.normalizeBody(have) !== lib.normalizeBody(i.latestBodies[id])) bad.push(`${i.id}: tasks/${t.file} ${id} text is not the latest (v${i.latest})`);
        } else if (!/removed in v\d+/.test(have)) {
          bad.push(`${i.id}: tasks/${t.file} ${id} was removed but the task still enforces it`);
        }
      }
      if (t.status === 'todo') continue;
      const base = t.builtAgainst !== null ? t.builtAgainst : t.version;
      const changedSince = new Set(i.changes.filter(c => c.version > base).flatMap(c => [...c.changed, ...c.removed]));
      for (const id of t.refs) {
        if (changedSince.has(id) && !t.stale.includes(id)) bad.push(`${i.id}: tasks/${t.file} built against v${base}, ${id} changed later, not marked stale`);
      }
    }
  }
  if (bad.length) return { verdict: 'fail', summary: `${bad.length} task requirement(s) behind the latest version`, reason: 'a task file must carry the latest FR/EC text, and list requirements_stale when built before a change', evidence: bad.slice(0, 10) };
  return { verdict: 'pass', summary: `${versioned.length} versioned run(s), task files current or marked stale`, evidence: versioned.map(i => `${i.id}: v${i.latest}`).slice(0, 5) };
}

async function tasksOnLatestVersion(runs) {
  return judgeVersions(runs.map(r => ({ id: r.id, ...readRun(r.dir) })));
}

module.exports = { tasksOnLatestVersion, readRun, judgeVersions };
