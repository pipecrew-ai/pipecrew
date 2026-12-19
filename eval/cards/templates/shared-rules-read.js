/**
 * Template card shared-rules-read (applies_to: agents; #142).
 * Only *-reviewer and *-implementer agents are judged; others skip.
 * Evidence: subagent transcripts (eval/lib/transcripts.js), from runs at plugin ≥ check.since.
 */

const { subagentsFor } = require('../../lib/transcripts');

const MAX_DISPATCHES = 30;

function cmpVersion(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
}

/** The shared rules file an agent must read, or null when the card doesn't apply to it. */
function sharedFileFor(agent) {
  if (/-reviewer$/.test(agent)) return 'reviewer-common.md';
  if (/-implementer$/.test(agent)) return 'implementer-common.md';
  return null;
}

/** True when a dispatch Read rules/<file> (either slash). */
function readIt(d, file) {
  const re = new RegExp(`rules[\\\\/]${file.replace('.', '\\.')}$`);
  return (d.toolCalls || []).some(t => t.name === 'Read' && re.test(String((t.input || {}).file_path || '')));
}

const where = d => `${d.run}: ${d.file}`;

/** Pure — unit-tested. */
function judgeSharedRules(agent, dispatches) {
  const file = sharedFileFor(agent);
  if (!file) return { verdict: 'skip', summary: 'not a reviewer or implementer', reason: `${agent} has no shared rules file` };
  if (!dispatches.length) return { verdict: 'skip', summary: 'no dispatch in the evaluated runs', reason: `no ${agent} transcript in the evaluated runs` };
  const missed = dispatches.filter(d => !readIt(d, file));
  if (missed.length) return { verdict: 'fail', summary: `${missed.length} of ${dispatches.length} dispatch(es) never read ${file}`, reason: `the agent's "Plugin paths" line or the skill's plugin_dir: line isn't working`, evidence: missed.map(where).slice(0, 10) };
  return { verdict: 'pass', summary: `${dispatches.length} dispatch(es) read ${file}`, evidence: dispatches.map(where).slice(0, 5) };
}

async function sharedRulesRead(runs, ctx) {
  const agent = ctx.check.target.name;
  if (!sharedFileFor(agent)) return judgeSharedRules(agent, []);
  const since = ctx.check.since;
  const inScope = (ctx.allRuns || []).filter(r => !since || (r.pluginVersion && cmpVersion(r.pluginVersion, since) >= 0));
  const all = [];
  for (const run of inScope) for (const d of subagentsFor(run, { claudeHome: ctx.claudeHome, allRuns: ctx.allRuns })) if (d.name === agent) all.push(d);
  all.sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
  return judgeSharedRules(agent, all.slice(0, MAX_DISPATCHES));
}

module.exports = { sharedRulesRead, judgeSharedRules, sharedFileFor };
