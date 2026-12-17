/**
 * Coverage (ADR-006 § 11): which skills, phases, agents and plugin promises have a specific
 * check, and which have real runs to check. Informational — never changes the exit code.
 *
 *   feature_checks = checks from ordinary cards that target it
 *   basic_checks   = checks from template cards (applies_to) that reach it
 *   runs / dispatches = evidence in the evaluated runs
 *   unrecorded_runs  = run dirs of the skill that no check can read (no checkpoints / run_start)
 * Gaps: "no feature check" (feature_checks = 0), "no run data" (runs / dispatches = 0) and
 * "runs not recorded" (unrecorded_runs > 0 — the skill runs but leaves nothing to evaluate).
 * Computed over ALL cards, whatever --only selected.
 */

const fs = require('fs');
const path = require('path');
const { TARGETS } = require('./targets');
const { subagentsFor } = require('./transcripts');

const PROMISES = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'schemas', 'card.schema.json'), 'utf8')).$defs.check.properties.promise.enum;

/** Phase ids from a skill's phases/phase-{id}-*.md files ("1", "4", "5.5", …). */
function phasesOf(pluginDir, skill) {
  let files = [];
  try { files = fs.readdirSync(path.join(pluginDir, 'skills', skill, 'phases')); } catch { return []; }
  const ids = files.map(f => (f.match(/^phase-([0-9]+(?:\.[0-9]+)*)-.*\.md$/) || [])[1]).filter(Boolean);
  return [...new Set(ids)].sort((a, b) => Number(a) - Number(b) || a.localeCompare(b));
}

/**
 * Pure core.
 * cards: loaded (unexpanded) cards. skills/agents: target names. phases: { skill: [ids] }.
 * runsBySkill: { skill: n }. dispatchesByAgent: { agent: n }.
 */
function computeCoverage({ cards, skills, agents, phases = {}, runsBySkill = {}, dispatchesByAgent = {}, unrecordedBySkill = {} }) {
  const plain = cards.filter(c => !c.applies_to).flatMap(c => c.checks);
  const basicFor = kind => name => cards
    .filter(c => c.applies_to === kind && !(c.exclude || []).includes(name))
    .reduce((n, c) => n + c.checks.length, 0);
  const basicSkill = basicFor('skills');
  const basicAgent = basicFor('agents');

  const skillRows = skills.map(name => {
    const own = plain.filter(k => k.level === 'skill' && k.skill === name);
    const row = {
      name,
      feature_checks: own.length,
      basic_checks: basicSkill(name),
      runs: runsBySkill[name] || 0,
      unrecorded_runs: unrecordedBySkill[name] || 0,
      phases: (phases[name] || []).map(p => ({ phase: p, feature_checks: own.filter(k => k.phase === p).length })),
    };
    row.gaps = gaps(row.feature_checks, row.runs);
    if (row.unrecorded_runs) row.gaps.push('runs not recorded');
    return row;
  });
  const agentRows = agents.map(name => {
    const row = {
      name,
      feature_checks: plain.filter(k => k.level === 'agent' && k.agent === name).length,
      basic_checks: basicAgent(name),
      dispatches: dispatchesByAgent[name] || 0,
    };
    row.gaps = gaps(row.feature_checks, row.dispatches);
    return row;
  });
  const promiseRows = PROMISES.map(name => {
    const row = { name, feature_checks: plain.filter(k => k.level === 'plugin' && k.promise === name).length };
    row.gaps = row.feature_checks ? [] : ['no feature check'];
    return row;
  });
  const unknown = [
    ...plain.filter(k => k.level === 'skill' && !skills.includes(k.skill)).map(k => `skill ${k.skill}`),
    ...plain.filter(k => k.level === 'agent' && !agents.includes(k.agent)).map(k => `agent ${k.agent}`),
  ];
  return { skills: skillRows, agents: agentRows, promises: promiseRows, unknown_targets: [...new Set(unknown)] };
}

function gaps(feature, evidence) {
  const g = [];
  if (!feature) g.push('no feature check');
  if (!evidence) g.push('no run data');
  return g;
}

/** Gather the inputs from the plugin and the evaluated runs, then compute. */
function buildCoverage({ cards, pluginDir, runs, unrecorded = {}, claudeHome }) {
  const skills = TARGETS.skills(pluginDir).map(t => t.name);
  const agents = TARGETS.agents(pluginDir).map(t => t.name);
  const phases = Object.fromEntries(skills.map(s => [s, phasesOf(pluginDir, s)]));
  const runsBySkill = {};
  const dispatchesByAgent = {};
  for (const r of runs) {
    runsBySkill[r.skill] = (runsBySkill[r.skill] || 0) + 1;
    for (const d of subagentsFor(r, { claudeHome, allRuns: runs })) dispatchesByAgent[d.name] = (dispatchesByAgent[d.name] || 0) + 1;
  }
  return computeCoverage({ cards, skills, agents, phases, runsBySkill, dispatchesByAgent, unrecordedBySkill: unrecorded });
}

/** Counts for the summary line: { total, with_feature, no_run_data } per group. */
function summary(cov) {
  const s = rows => ({
    total: rows.length,
    with_feature: rows.filter(r => r.feature_checks > 0).length,
    no_run_data: rows.filter(r => r.gaps.includes('no run data')).length,
  });
  return { skills: s(cov.skills), agents: s(cov.agents), promises: { total: cov.promises.length, with_feature: cov.promises.filter(p => p.feature_checks).length } };
}

module.exports = { computeCoverage, buildCoverage, summary, phasesOf };
