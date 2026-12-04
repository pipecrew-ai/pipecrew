/**
 * Card task-files-faithful — check enforce-section (skill · deliver · 4.5, script).
 *
 * Each Phase 4.5 task file's "Functional requirements to enforce" section must be
 * faithful to the source:
 *
 *   A. completeness — every id in the task's `requirement_refs` frontmatter appears
 *      in the enforce section (nothing dropped).
 *   B. validity     — every id in the enforce section exists in requirements-index.json
 *      (nothing invented).
 *   C. fidelity     — each id's body from phase-1-requirements.md actually appears in
 *      the task file (not silently reworded).
 *
 * Findings are a warn, not a fail: task files made before the v1.23.0 assembler are
 * expected to drift.
 */

const fs = require('fs');
const path = require('path');

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
}

// Bodies live as bullet lines `- FR-1: <text>` under FUNCTIONAL_REQUIREMENTS / EDGE_CASES.
function phase1BodyIndex(reqMd) {
  const index = {};
  let cur = null;
  for (const line of reqMd.split(/\r?\n/)) {
    const m = line.match(/^\s*[-*]\s*((?:FR|EC)-\d+)\s*:\s*(.*)$/);
    if (m) { cur = m[1]; index[cur] = m[2].trim(); continue; }
    if (cur && /^\s{2,}\S/.test(line)) { index[cur] += ' ' + line.trim(); continue; }
    if (line.trim() === '' || /^#/.test(line) || /^<!--/.test(line)) cur = null;
  }
  return index;
}

const norm = s => s.toLowerCase().replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();

function parseTaskFile(md) {
  const fmMatch = md.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const fm = fmMatch ? fmMatch[1] : '';
  const refsLine = fm.match(/requirement_refs:\s*"?([^"\n]*)"?/);
  const refs = refsLine ? refsLine[1].split(',').map(s => s.trim()).filter(Boolean) : [];
  // the enforce section
  const start = md.indexOf('## Functional requirements to enforce');
  let section = '';
  if (start !== -1) {
    const rest = md.slice(start + 1);
    const next = rest.indexOf('\n## ');
    section = next === -1 ? rest : rest.slice(0, next);
  }
  const idsInSection = [...section.matchAll(/(FR|EC)-\d+/g)].map(m => m[0]);
  return { refs, section, idsInSection: [...new Set(idsInSection)] };
}

function auditRun(runDir) {
  const reqMdPath = path.join(runDir, 'outputs', 'phase-1-requirements.md');
  const reqIndexPath = path.join(runDir, 'outputs', 'blocks', 'requirements-index.json');
  const reqIndex = readJson(reqIndexPath);
  let reqMd;
  try { reqMd = fs.readFileSync(reqMdPath, 'utf8'); } catch { reqMd = null; }
  if (!reqIndex || !reqMd) return null; // can't audit this run

  const knownIds = new Set([
    ...(reqIndex.requirements || []).map(r => r.id),
    ...(reqIndex.edge_cases || []).map(r => r.id),
  ]);
  const bodies = phase1BodyIndex(reqMd);

  const tasksDir = path.join(runDir, 'tasks');
  let files;
  try { files = fs.readdirSync(tasksDir).filter(f => f.endsWith('.md')); } catch { return null; }

  const findings = [];
  let tasksChecked = 0;

  for (const f of files) {
    const md = fs.readFileSync(path.join(tasksDir, f), 'utf8');
    if (!/phase:\s*"?4\.5"?/.test(md.slice(0, 600))) continue; // planner tasks only
    tasksChecked++;
    const { refs, idsInSection } = parseTaskFile(md);
    const taskText = norm(md);

    // A. completeness
    for (const id of refs) {
      if (!idsInSection.includes(id)) findings.push(`${f}: ${id} in requirement_refs but missing from enforce section`);
    }
    // B. validity
    for (const id of idsInSection) {
      if (!knownIds.has(id)) findings.push(`${f}: ${id} in enforce section but not in requirements-index`);
    }
    // C. fidelity — body present (first ~40 normalized chars)
    for (const id of refs) {
      const body = bodies[id];
      if (!body) continue; // nothing to compare against
      const probe = norm(body).slice(0, 40);
      if (probe && !taskText.includes(probe)) findings.push(`${f}: ${id} body differs from phase-1 (possible paraphrase/drift)`);
    }
  }

  return { run: path.basename(runDir), tasksChecked, findings };
}

async function enforceSection(runs) {
  let totalTasks = 0;
  let totalFindings = 0;
  let runsAudited = 0;
  const perRun = [];

  for (const dir of runs.map(r => r.dir)) {
    const r = auditRun(dir);
    if (!r) continue;
    runsAudited++;
    totalTasks += r.tasksChecked;
    totalFindings += r.findings.length;
    if (r.findings.length) perRun.push(`${r.run}: ${r.findings.length} finding(s) / ${r.tasksChecked} tasks`);
  }

  if (!runsAudited) return { verdict: 'skip', summary: 'no runs to audit', reason: 'no runs with requirements-index + phase-1 to audit' };

  const verdict = totalFindings === 0 ? 'pass' : 'warn';
  const summary = totalFindings === 0
    ? `faithful — 0 drift across ${totalTasks} task files (${runsAudited} runs)`
    : `${totalFindings} drift finding(s) across ${totalTasks} task files (${runsAudited} runs)`;
  return { verdict, summary, reason: verdict === 'warn' ? perRun.join('; ') : null, evidence: perRun };
}

module.exports = { enforceSection, auditRun };
