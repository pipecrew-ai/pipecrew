/**
 * Card memory-numbers. Re-runs today's scripts/memory-numbers.js for every workspace
 * (found from the runs) whose shared memory publishes through PRs.
 */

const fs = require('fs');
const path = require('path');
const { runScript, scriptMissing } = require('../../lib/exec');

const KINDS = ['adr', 'pattern', 'gap'];

function prMode(workspaceDir) {
  try {
    const c = JSON.parse(fs.readFileSync(path.join(workspaceDir, 'config.json'), 'utf8'));
    const m = (c.workspace && c.workspace.memory) || c.memory || {};
    return m.enabled !== false && (m.sync_mode === 'pr' || m.sync_mode === 'hybrid');
  } catch {
    return false;
  }
}

/** Per workspace: is every next number above every open-PR claim? json = memory-numbers --json. */
function judgeWorkspace(name, json) {
  const problems = [];
  const evidence = [];
  for (const kind of KINDS) {
    const claims = (json.open_prs || []).flatMap(pr => ((pr.claims || {})[kind] || []).map(c => ({ num: c.num, pr: pr.number })));
    const top = claims.reduce((m, c) => (c.num > m.num ? c : m), { num: 0, pr: null });
    const next = (json.next || {})[kind];
    evidence.push(`${name}: next ${kind} ${next}` + (top.pr ? ` (open PR #${top.pr} holds up to ${top.num})` : ' (no open-PR claims)'));
    if (top.pr && !(next > top.num)) problems.push(`${name}: next ${kind} ${next} ≤ PR #${top.pr}'s ${top.num}`);
  }
  return { problems, evidence };
}

function judgeAll(perWorkspace) {
  // perWorkspace: [{ name, json }]
  const degraded = perWorkspace.filter(w => w.json.degraded);
  const usable = perWorkspace.filter(w => !w.json.degraded);
  if (!usable.length) {
    return { verdict: 'skip', summary: 'gh unavailable', reason: `open PRs could not be listed for ${degraded.map(w => w.name).join(', ')}` };
  }
  const problems = [];
  const evidence = [];
  for (const w of usable) {
    const r = judgeWorkspace(w.name, w.json);
    problems.push(...r.problems);
    evidence.push(...r.evidence);
  }
  for (const w of degraded) evidence.push(`${w.name}: skipped (gh unavailable)`);
  if (problems.length) return { verdict: 'fail', summary: `${problems.length} number(s) collide with open PRs`, reason: problems.join('; '), evidence };
  return { verdict: 'pass', summary: `${usable.length} workspace(s): next numbers clear of open PRs`, evidence };
}

async function nextAboveOpenPrs(runs, ctx) {
  const dirs = [...new Set(runs.map(r => r.workspaceDir))].filter(prMode);
  if (!dirs.length) return { verdict: 'skip', summary: 'no workspace in pr/hybrid memory mode', reason: 'no workspace among the runs publishes memory through PRs' };
  const per = [];
  for (const dir of dirs) {
    const r = runScript(ctx.pluginDir, 'memory-numbers', [dir, '--json']);
    if (r.missing) return scriptMissing('memory-numbers');
    if (!r.json) throw new Error(`memory-numbers.js gave no JSON for ${path.basename(dir)} (exit ${r.code})`);
    per.push({ name: path.basename(dir), json: r.json });
  }
  return judgeAll(per);
}

module.exports = { nextAboveOpenPrs, judgeAll, judgeWorkspace };
