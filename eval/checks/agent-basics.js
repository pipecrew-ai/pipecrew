/**
 * Template card agent-basics (applies_to: agents). One copy per agents/*.md.
 * Evidence: the subagent transcripts of the evaluated runs (eval/lib/transcripts.js).
 * Each check = a pure judge function (unit-tested) + a thin wrapper.
 */

const fs = require('fs');
const path = require('path');
const { subagentsFor } = require('../lib/transcripts');

// Harness tools every subagent may use regardless of its frontmatter.
const HARNESS = new Set(['SubagentHandback', 'TodoWrite', 'ToolSearch']);
const MAX_DISPATCHES = 20;

/** What the agent's own file declares: tools (null = all) and output blocks. */
function readAgent(text) {
  const fm = (text.match(/^---\r?\n([\s\S]*?)\r?\n---/) || [])[1] || '';
  const toolsLine = (fm.match(/^tools:\s*(.+)$/m) || [])[1];
  const tools = toolsLine ? toolsLine.split(',').map(t => t.trim().replace(/\(.*\)$/, '').trim()).filter(Boolean) : null;
  // Single letters (<!-- BEGIN X -->) are placeholders in examples, not real blocks.
  const blocks = [...new Set([...text.matchAll(/<!--\s*BEGIN ([A-Z][A-Z0-9_]+)\s*-->/g)].map(m => m[1]))];
  return { tools, blocks };
}

function dispatchesOf(name, ctx) {
  const all = [];
  for (const run of ctx.allRuns || []) for (const d of subagentsFor(run, { claudeHome: ctx.claudeHome })) if (d.name === name) all.push(d);
  all.sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
  return all.slice(0, MAX_DISPATCHES);
}

const agentFile = ctx => fs.readFileSync(path.join(ctx.pluginDir, ctx.check.target.file), 'utf8');
const noDispatch = name => ({ verdict: 'skip', summary: 'no dispatch in the evaluated runs', reason: `no transcript of ${name} in the evaluated runs` });
const where = d => `${d.run}: ${d.file}`;

// ---- tools-respected ----

/** allowed: string[] | null (null = all tools). dispatches: [{ run, file, toolCalls }] */
function judgeTools(allowed, dispatches) {
  if (!allowed) return { verdict: 'pass', summary: `all tools allowed · ${dispatches.length} dispatch(es)`, evidence: dispatches.map(where).slice(0, 5) };
  const ok = new Set([...allowed, ...HARNESS]);
  const bad = [];
  for (const d of dispatches) {
    const extra = [...new Set(d.toolCalls.map(t => t.name))].filter(t => !ok.has(t));
    if (extra.length) bad.push(`${where(d)} used ${extra.join(', ')}`);
  }
  if (bad.length) return { verdict: 'fail', summary: `${bad.length} of ${dispatches.length} dispatch(es) used tools outside its list`, reason: `allowed: ${allowed.join(', ')}`, evidence: bad.slice(0, 10) };
  return { verdict: 'pass', summary: `${dispatches.length} dispatch(es), only allowed tools`, evidence: dispatches.map(where).slice(0, 5) };
}

async function toolsRespected(runs, ctx) {
  const name = ctx.check.target.name;
  const ds = dispatchesOf(name, ctx);
  if (!ds.length) return noDispatch(name);
  return judgeTools(readAgent(agentFile(ctx)).tools, ds);
}

// ---- output-blocks ----

/**
 * blocks: names the prompt defines. required (override): names every dispatch must contain.
 * Without an override, a dispatch passes when it hands back at least one of the blocks —
 * blocks are often per mode (a draft hands back none, a persist hands back one).
 * "Hands back" = the final answer (or SubagentHandback message) or a file it wrote.
 */
function judgeBlocks(blocks, dispatches, required = null) {
  const has = (d, b) => new RegExp(`<!--\\s*BEGIN ${b}\\s*-->`).test(`${d.final}\n${d.written}`);
  if (required) {
    if (!required.length) return { verdict: 'skip', summary: 'override: no blocks required', reason: 'override sets required: []' };
    const bad = dispatches.map(d => ({ d, lost: required.filter(b => !has(d, b)) })).filter(x => x.lost.length);
    if (bad.length) return { verdict: 'warn', summary: `${bad.length} of ${dispatches.length} dispatch(es) miss a required block`, reason: `required: ${required.join(', ')}`, evidence: bad.map(x => `${where(x.d)} missing ${x.lost.join(', ')}`).slice(0, 10) };
    return { verdict: 'pass', summary: `${dispatches.length} dispatch(es) carry ${required.join(', ')}`, evidence: dispatches.map(where).slice(0, 5) };
  }
  if (!blocks.length) return { verdict: 'skip', summary: 'prompt defines no output blocks', reason: 'no <!-- BEGIN X --> in the agent file' };
  const none = dispatches.filter(d => !blocks.some(b => has(d, b)));
  if (none.length) return { verdict: 'warn', summary: `${none.length} of ${dispatches.length} dispatch(es) hand back none of its blocks`, reason: `blocks: ${blocks.join(', ')} — may be a mode that returns none; set overrides.{agent}.output-blocks.required to be strict`, evidence: none.map(where).slice(0, 10) };
  return { verdict: 'pass', summary: `${dispatches.length} dispatch(es) hand back a block`, evidence: dispatches.map(where).slice(0, 5) };
}

async function outputBlocks(runs, ctx) {
  const name = ctx.check.target.name;
  const ds = dispatchesOf(name, ctx);
  if (!ds.length) return noDispatch(name);
  const ov = ctx.check.override || {};
  return judgeBlocks(readAgent(agentFile(ctx)).blocks, ds, Array.isArray(ov.required) ? ov.required : null);
}

module.exports = { toolsRespected, outputBlocks, readAgent, judgeTools, judgeBlocks, HARNESS };
