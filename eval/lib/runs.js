/**
 * Discover run dirs and read what the runner needs from each run's checkpoints.jsonl.
 *
 * A --runs path may be a run dir (has checkpoints.jsonl), a skill dir
 * ({ws}/runs/deliver) or a runs dir ({ws}/runs).
 */

const fs = require('fs');
const path = require('path');

const hasLog = d => fs.existsSync(path.join(d, 'checkpoints.jsonl'));

function subdirs(d) {
  try {
    return fs.readdirSync(d, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => path.join(d, e.name));
  } catch {
    return [];
  }
}

/** Expand one --runs path into run dirs. Throws when the path can't be read. */
function expand(p) {
  if (!fs.existsSync(p)) throw new Error(`--runs ${p} does not exist`);
  if (hasLog(p)) return [p];
  const level1 = subdirs(p);
  const direct = level1.filter(hasLog);
  if (direct.length) return direct;
  return level1.flatMap(s => subdirs(s).filter(hasLog));
}

/** Read one run. Returns null when it has no readable run_start. */
function readRun(dir) {
  let lines;
  try {
    lines = fs.readFileSync(path.join(dir, 'checkpoints.jsonl'), 'utf8').split(/\r?\n/).filter(Boolean);
  } catch {
    return null;
  }
  let start = null;
  let finished = false;
  const sessions = new Set();
  for (const line of lines) {
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    if (ev.event === 'run_start' && !start) start = ev;
    if (ev.event === 'run_end') finished = true;
    if (ev.session_id) sessions.add(ev.session_id);
  }
  if (!start) return null;
  const parent = path.dirname(dir);
  return {
    id: start.run_id || path.basename(dir),
    skill: start.skill || path.basename(parent),
    dir: dir.replace(/\\/g, '/'),
    workspaceDir: path.dirname(path.dirname(parent)).replace(/\\/g, '/'),
    pluginVersion: start.plugin_version || null,
    ts: start.ts || null,
    finished,
    sessions: sessions.size,
  };
}

/**
 * Discover runs from a list of --runs paths.
 * Returns { runs (newest first), ignored (count) }.
 */
function discoverRuns(paths) {
  const seen = new Set();
  const runs = [];
  let ignored = 0;
  for (const p of paths) {
    for (const dir of expand(p)) {
      const key = path.resolve(dir).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const run = readRun(dir);
      if (run) runs.push(run);
      else ignored++;
    }
  }
  runs.sort((a, b) => (b.ts || '').localeCompare(a.ts || '') || b.id.localeCompare(a.id));
  return { runs, ignored };
}

/** All parsed checkpoint events of a run (non-JSON lines skipped). */
function readEvents(run) {
  let lines;
  try { lines = fs.readFileSync(path.join(run.dir, 'checkpoints.jsonl'), 'utf8').split(/\r?\n/).filter(Boolean); } catch { return []; }
  const out = [];
  for (const l of lines) { try { out.push(JSON.parse(l)); } catch { /* skip */ } }
  return out;
}

/** Compare x.y.z versions: -1, 0, 1. */
function cmpVersion(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) < (pb[i] || 0) ? -1 : 1;
  }
  return 0;
}

module.exports = { discoverRuns, readRun, readEvents, cmpVersion };
