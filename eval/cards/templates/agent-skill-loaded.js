/**
 * Template card agent-skill-loaded (applies_to: agents; ADR-010).
 * Only agents with an agent-skills/{agent}/ folder are judged; others skip.
 * Evidence: subagent transcripts (eval/lib/transcripts.js), from runs at plugin ≥ check.since.
 */

const fs = require('fs');
const path = require('path');
const { subagentsFor } = require('../../lib/transcripts');

const MAX_DISPATCHES = 20;
const WRITES = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

function cmpVersion(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
}

/** { skillName: [required skill names] } from agent-skills/{agent}/*.md, or null when the agent has none. */
function skillsOf(pluginDir, agent) {
  const dir = path.join(pluginDir, 'agent-skills', agent);
  let files;
  try { files = fs.readdirSync(dir).filter(f => f.endsWith('.md')); } catch { return null; }
  const out = {};
  for (const f of files) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    const req = ((text.match(/^requires:\s*\[(.*)\]\s*$/m) || [])[1] || '').split(',').map(s => s.trim()).filter(Boolean);
    out[f.replace(/\.md$/, '')] = req;
  }
  return out;
}

/** Skill names this dispatch Read before its first write, and the one its prompt named. */
function readsOf(agent, d) {
  const re = new RegExp(`agent-skills[\\\\/]${agent}[\\\\/]([a-z0-9-]+)\\.md$`);
  const before = [];
  let wrote = false;
  for (const t of d.toolCalls) {
    if (WRITES.has(t.name)) { wrote = true; continue; }
    if (t.name !== 'Read') continue;
    const m = String((t.input || {}).file_path || '').match(re);
    if (m && !wrote) before.push(m[1]);
  }
  const named = (String(d.prompt || '').match(new RegExp(`^AGENT SKILL:.*agent-skills[\\\\/]${agent}[\\\\/]([a-z0-9-]+)\\.md`, 'm')) || [])[1] || null;
  return { before: [...new Set(before)], named };
}

const where = d => `${d.run}: ${d.file}`;

/** The named skill plus everything it requires, transitively. */
function closure(skills, name, seen = new Set()) {
  if (seen.has(name)) return seen;
  seen.add(name);
  for (const r of skills[name] || []) closure(skills, r, seen);
  return seen;
}

/** skills: { name: requires[] }. dispatches: parsed transcripts. Pure — unit-tested. */
function judgeSkillRead(agent, skills, dispatches) {
  const bad = [];
  for (const d of dispatches) {
    const { before, named } = readsOf(agent, d);
    if (!before.length) { bad.push(`${where(d)} read no skill before writing`); continue; }
    if (named && !before.includes(named)) bad.push(`${where(d)} was told ${named}, read ${before.join(', ')}`);
    const missingReq = before.flatMap(s => (skills[s] || []).filter(r => !before.includes(r)).map(r => `${s} needs ${r}`));
    if (missingReq.length) bad.push(`${where(d)} skipped required skill(s): ${missingReq.join('; ')}`);
    if (named) {
      const need = closure(skills, named);
      const extra = before.filter(s => !need.has(s));
      if (extra.length) bad.push(`${where(d)} was told ${named}, also read ${extra.join(', ')}`);
    }
  }
  if (bad.length) return { verdict: 'fail', summary: `${bad.length} of ${dispatches.length} dispatch(es) did not load the right skill first`, reason: 'the core must Read the named skill (and its requires) before anything else', evidence: bad.slice(0, 10) };
  return { verdict: 'pass', summary: `${dispatches.length} dispatch(es) loaded their skill first`, evidence: dispatches.map(where).slice(0, 5) };
}

function judgeBleed(agent, dispatches) {
  const brainstorms = dispatches.filter(d => { const r = readsOf(agent, d).before; return r.length === 1 && r[0] === 'brainstorm'; });
  if (!brainstorms.length) return { verdict: 'skip', summary: 'no brainstorm-only dispatch', reason: 'no dispatch loaded only the brainstorm skill' };
  const bled = brainstorms.filter(d => /<!--\s*BEGIN [A-Z]/.test(`${d.final}\n${d.written}`));
  if (bled.length) return { verdict: 'fail', summary: `${bled.length} of ${brainstorms.length} brainstorm dispatch(es) emitted design blocks`, reason: 'brainstorm stops at options', evidence: bled.map(where).slice(0, 10) };
  return { verdict: 'pass', summary: `${brainstorms.length} brainstorm dispatch(es) stayed at options`, evidence: brainstorms.map(where).slice(0, 5) };
}

function dispatches(agent, ctx) {
  const since = ctx.check.since;
  const runs = (ctx.allRuns || []).filter(r => !since || (r.pluginVersion && cmpVersion(r.pluginVersion, since) >= 0));
  const all = [];
  for (const run of runs) for (const d of subagentsFor(run, { claudeHome: ctx.claudeHome, allRuns: ctx.allRuns })) if (d.name === agent) all.push(d);
  all.sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
  return all.slice(0, MAX_DISPATCHES);
}

function setup(ctx) {
  const agent = ctx.check.target.name;
  const skills = skillsOf(ctx.pluginDir, agent);
  if (!skills) return { skip: { verdict: 'skip', summary: 'agent has no agent skills', reason: `no agent-skills/${agent}/` } };
  const ds = dispatches(agent, ctx);
  if (!ds.length) return { skip: { verdict: 'skip', summary: 'no dispatch in the evaluated runs', reason: `no ${agent} transcript in runs at plugin ≥ ${ctx.check.since || 'any'}` } };
  return { agent, skills, ds };
}

async function skillReadFirst(runs, ctx) {
  const s = setup(ctx);
  return s.skip || judgeSkillRead(s.agent, s.skills, s.ds);
}

async function noModeBleed(runs, ctx) {
  const s = setup(ctx);
  return s.skip || judgeBleed(s.agent, s.ds);
}

module.exports = { skillReadFirst, noModeBleed, judgeSkillRead, judgeBleed, readsOf, skillsOf };
