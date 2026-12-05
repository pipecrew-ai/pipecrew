/**
 * Card context-refresh-coverage. Re-runs today's scripts/changed-repos.js --check
 * over the newest finished /deliver run and cross-checks report.md.
 */

const fs = require('fs');
const path = require('path');
const { runScript, scriptMissing } = require('../../lib/exec');

const DEFERRED = '## Deferred: context refresh not done';

/** Text of the Deferred section of report.md ('' when absent). */
function deferredSection(reportMd) {
  const i = reportMd.indexOf(DEFERRED);
  if (i === -1) return '';
  const rest = reportMd.slice(i + DEFERRED.length);
  const next = rest.search(/\n## /);
  return next === -1 ? rest : rest.slice(0, next);
}

/**
 * code: changed-repos.js exit; json: its stdout; reportMd: report.md text or null.
 */
function judgeCoverage(runId, code, json, reportMd) {
  const repos = (json && json.repos) || [];
  const needs = repos.filter(r => r.action === 'refresh');
  const missing = needs.filter(r => !r.refreshed);
  const evidence = [`${runId}: changed-repos.js --check → exit ${code}; ${needs.length} repo(s) needed a refresh`];
  if (code === 0) {
    return { verdict: 'pass', summary: `${needs.length} changed repo(s), all refreshed`, evidence };
  }
  if (code !== 3) {
    return { verdict: 'error', summary: `changed-repos.js exit ${code}`, reason: `unexpected exit ${code}`, evidence };
  }
  const section = deferredSection(reportMd || '');
  const unlisted = missing.filter(r => !section.includes(r.repo));
  for (const r of missing) evidence.push(`${runId}: ${r.repo} not refreshed — ${section.includes(r.repo) ? 'listed as deferred in report.md' : 'NOT in report.md'}`);
  const note = 'worktrees are read as they are today, not at run end';
  if (!unlisted.length) {
    return { verdict: 'pass', summary: `${missing.length} unrefreshed repo(s), all listed as deferred`, reason: null, evidence };
  }
  return {
    verdict: 'fail',
    summary: `${unlisted.length} changed repo(s) neither refreshed nor listed`,
    reason: `${unlisted.map(r => r.repo).join(', ')} not refreshed and missing from "${DEFERRED.slice(3)}" (${note})`,
    evidence,
  };
}

async function changedReposRefreshed(runs, ctx) {
  const run = runs.find(r => r.finished);
  if (!run) return { verdict: 'skip', summary: 'no finished run', reason: 'no finished deliver run' };
  const r = runScript(ctx.pluginDir, 'changed-repos', [`--run-dir=${run.dir}`, '--check']);
  if (r.missing) return scriptMissing('changed-repos');
  let reportMd = null;
  try { reportMd = fs.readFileSync(path.join(run.dir, 'report.md'), 'utf8'); } catch { /* none */ }
  return judgeCoverage(run.id, r.code, r.json, reportMd);
}

module.exports = { changedReposRefreshed, judgeCoverage, deferredSection };
