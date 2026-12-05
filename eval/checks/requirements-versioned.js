/**
 * Card requirements-versioned (skill · deliver · 4.5). ADR-007 / issue #119.
 * When requirements change after agreement they get a new version. Each task file carries
 * `requirements_version: N` in its frontmatter; one built against an older version must list
 * `requirements_stale`. Skips until runs carry versions (#119 not shipped yet).
 */

const fs = require('fs');
const path = require('path');

const field = (text, name) => {
  const fm = (text.match(/^---\r?\n([\s\S]*?)\r?\n---/) || [])[1];
  const src = fm || text.split(/\r?\n/).slice(0, 30).join('\n');
  const m = src.match(new RegExp(`^${name}:\\s*(.+)$`, 'm'));
  return m ? m[1].trim() : null;
};

/** One run: latest = requirements_version of outputs/phase-1-requirements.md; tasks: [{ file, version, stale }] */
function readRun(runDir) {
  let latest = null;
  try { latest = field(fs.readFileSync(path.join(runDir, 'outputs', 'phase-1-requirements.md'), 'utf8'), 'requirements_version'); } catch { /* none */ }
  let files = [];
  try { files = fs.readdirSync(path.join(runDir, 'tasks')).filter(f => f.endsWith('.md')).sort(); } catch { /* none */ }
  const tasks = files.map(f => {
    const t = fs.readFileSync(path.join(runDir, 'tasks', f), 'utf8');
    return { file: f, version: field(t, 'requirements_version'), stale: !!field(t, 'requirements_stale') };
  });
  return { latest: latest === null ? null : Number(latest), tasks };
}

/** items: [{ id, latest, tasks }] */
function judgeVersions(items) {
  const versioned = items.filter(i => i.latest !== null || i.tasks.some(t => t.version !== null));
  if (!versioned.length) return { verdict: 'skip', summary: 'no run carries requirements versions yet', reason: 'requirements versioning (ADR-007, #119) is not in these runs' };
  const bad = [];
  for (const i of versioned) {
    for (const t of i.tasks) {
      const v = t.version === null ? null : Number(t.version);
      if (v === null) bad.push(`${i.id}: tasks/${t.file} has no requirements_version`);
      else if (i.latest !== null && v < i.latest && !t.stale) bad.push(`${i.id}: tasks/${t.file} at v${v}, requirements at v${i.latest}, not marked stale`);
    }
  }
  if (bad.length) return { verdict: 'fail', summary: `${bad.length} task file(s) behind the latest requirements`, reason: 'a task file must carry the latest requirements_version or list requirements_stale', evidence: bad.slice(0, 10) };
  return { verdict: 'pass', summary: `${versioned.length} versioned run(s), task files current or marked stale`, evidence: versioned.map(i => `${i.id}: v${i.latest}`).slice(0, 5) };
}

async function tasksOnLatestVersion(runs) {
  return judgeVersions(runs.map(r => ({ id: r.id, ...readRun(r.dir) })));
}

module.exports = { tasksOnLatestVersion, readRun, judgeVersions };
