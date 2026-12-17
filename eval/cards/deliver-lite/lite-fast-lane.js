/**
 * Card lite-fast-lane (skill · deliver-lite). ADR-009.
 * One gate before the build, the escalation rule held, and the /deliver run layout.
 */

const fs = require('fs');
const path = require('path');
const { runScript, scriptMissing } = require('../../lib/exec');

const readEvents = dir => {
  let text = '';
  try { text = fs.readFileSync(path.join(dir, 'checkpoints.jsonl'), 'utf8'); } catch { return []; }
  const out = [];
  for (const l of text.split(/\r?\n/)) { if (!l) continue; try { out.push(JSON.parse(l)); } catch { /* skip */ } }
  return out;
};
const isBuild = p => /^(3|3a|3b|4\.5|5[a-d]?)(\b|-|$)/.test(String(p || ''));
const LATE_OK = p => /^5\.5(\b|-|$)/.test(String(p)) || String(p) === '5.75' || String(p) === 'tests';

/** events → problems[] (pure). */
function gateProblems(events) {
  const problems = [];
  let built = false;
  for (const e of events) {
    if (!built && (e.event === 'phase_start' || e.event === 'agent_start') && isBuild(e.phase)) built = true;
    if (e.event !== 'gate_open') continue;
    if (!built && String(e.phase) !== '2') problems.push(`gate before the build in phase ${e.phase}: ${String(e.question || '').slice(0, 60)}`);
    if (built && !LATE_OK(e.phase)) problems.push(`gate after the build in phase ${e.phase}: ${String(e.question || '').slice(0, 60)}`);
  }
  return problems;
}

async function oneGateBeforeBuild(runs) {
  const bad = [];
  for (const r of runs) for (const p of gateProblems(readEvents(r.dir))) bad.push(`${r.id}: ${p}`);
  if (bad.length) return { verdict: 'fail', summary: `${bad.length} extra gate(s)`, reason: 'a lite run asks once (phase 2), then only for architectural fix rounds, security or a deploy', evidence: bad.slice(0, 10) };
  return { verdict: 'pass', summary: `${runs.length} run(s), one gate before the build`, evidence: runs.slice(0, 5).map(r => r.id) };
}

async function escalationHonoured(runs, ctx) {
  const checked = [];
  const bad = [];
  for (const r of runs) {
    if (!fs.existsSync(path.join(r.dir, 'outputs', 'blocks', 'lite-triage.json'))) continue;
    const cfg = path.join(r.workspaceDir || path.dirname(path.dirname(path.dirname(r.dir))), 'config.json');
    const res = runScript(ctx.pluginDir, 'lite-design', ['validate', '--run-dir', r.dir, ...(fs.existsSync(cfg) ? ['--config', cfg] : [])]);
    if (res.missing) return scriptMissing('lite-design');
    checked.push(r.id);
    if (res.code !== 0) {
      const j = res.json || {};
      const why = [...(j.escalation_violations || []), ...(j.errors || [])].slice(0, 3).join('; ') || (res.stderr || '').trim();
      bad.push(`${r.id}: ${why}`);
    }
  }
  if (!checked.length) return { verdict: 'skip', summary: 'no lite run saved a LITE_TRIAGE block', reason: 'nothing to validate' };
  if (bad.length) return { verdict: 'fail', summary: `${bad.length} run(s) built outside the fast lane or with an inconsistent design`, reason: 'lite-design.js validate failed on the saved design', evidence: bad.slice(0, 10) };
  return { verdict: 'pass', summary: `${checked.length} run(s) validated`, evidence: checked.slice(0, 5) };
}

/** One finished run dir → missing items (pure over the file system). */
function layoutProblems(dir) {
  const out = [];
  const has = rel => fs.existsSync(path.join(dir, rel));
  for (const rel of ['outputs/phase-1-requirements.md', 'outputs/phase-2-architecture.md', 'outputs/blocks/lite-triage.json', 'report.md']) if (!has(rel)) out.push(`missing ${rel}`);
  if (has('outputs/phase-1-requirements.md') && has('outputs/blocks/lite-triage.json')) {
    let allEscalated = false;
    try { const t = JSON.parse(fs.readFileSync(path.join(dir, 'outputs', 'blocks', 'lite-triage.json'), 'utf8')); allEscalated = !!(t.escalation && t.escalation.escalate_all); } catch { /* checked elsewhere */ }
    const req = fs.readFileSync(path.join(dir, 'outputs', 'phase-1-requirements.md'), 'utf8');
    if (!allEscalated && !/^---\r?\n[\s\S]*?^requirements_version:\s*\d+/m.test(req)) out.push('requirements not versioned (no requirements_version)');
  }
  return out;
}

async function deliverLayout(runs) {
  const done = runs.filter(r => r.finished);
  if (!done.length) return { verdict: 'skip', summary: 'no finished /deliver-lite run', reason: 'layout is checked on finished runs' };
  const bad = [];
  for (const r of done) for (const p of layoutProblems(r.dir)) bad.push(`${r.id}: ${p}`);
  if (bad.length) return { verdict: 'fail', summary: `${bad.length} layout gap(s)`, reason: '/learn, /design-tests, the reporter and site-view rely on the /deliver layout', evidence: bad.slice(0, 10) };
  return { verdict: 'pass', summary: `${done.length} finished run(s) in the /deliver layout`, evidence: done.slice(0, 5).map(r => r.id) };
}

module.exports = { oneGateBeforeBuild, escalationHonoured, deliverLayout, gateProblems, layoutProblems };
