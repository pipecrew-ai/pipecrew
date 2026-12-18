#!/usr/bin/env node
/**
 * check-agent-split.js — the "move, don't rewrite" check for splitting an agent into a core
 * prompt plus agent skills (ADR-010 §1a).
 *
 * Compares the agent file BEFORE the split (from a git ref) with the core + every skill file
 * AFTER it, as multisets of lines:
 *   - missing:  a line of the original that no longer appears (or appears fewer times)  → FAIL
 *   - skill additions: a line in a skill body (below its frontmatter) not in the original → FAIL
 *   - core additions:  lines in the core not in the original → LISTED (the new loading text;
 *                      a reviewer confirms they are only the allowed sections)
 * Frontmatter of skill files is ignored.
 *
 * Usage:
 *   node scripts/check-agent-split.js --agent=<name> [--base=<git ref, default main>] [--root=<plugin dir>] [--json]
 * Exit: 0 ok · 1 move violated · 2 usage / git error
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

function lines(text) {
  const out = text.split(/\r?\n/);
  if (out.length && out[out.length - 1] === '') out.pop();
  return out;
}

function stripFrontmatter(ls) {
  if (ls[0] !== '---') return ls;
  const end = ls.indexOf('---', 1);
  return end === -1 ? ls : ls.slice(end + 1);
}

function counts(ls) {
  const m = new Map();
  for (const l of ls) m.set(l, (m.get(l) || 0) + 1);
  return m;
}

/** Pure check — exported for tests. */
function checkSplit(originalText, coreText, skillTexts) {
  const orig = counts(lines(originalText));
  const core = lines(coreText);
  const skills = Object.entries(skillTexts).map(([name, t]) => [name, stripFrontmatter(lines(t))]);
  const after = counts([...core, ...skills.flatMap(([, ls]) => ls)]);

  const missing = [];
  for (const [l, n] of orig) {
    const have = after.get(l) || 0;
    if (have < n) missing.push({ line: l, expected: n, found: have });
  }
  // Remaining budget of original lines, consumed by skill bodies first, then by the core.
  const budget = new Map(orig);
  const skillAdditions = [];
  for (const [name, ls] of skills) {
    for (const l of ls) {
      const b = budget.get(l) || 0;
      if (b > 0) budget.set(l, b - 1);
      else if (l.trim() !== '') skillAdditions.push({ skill: name, line: l });
    }
  }
  const coreAdditions = [];
  for (const l of core) {
    const b = budget.get(l) || 0;
    if (b > 0) budget.set(l, b - 1);
    else if (l.trim() !== '') coreAdditions.push(l);
  }
  // Blank lines are layout, not rules: don't fail on them.
  const realMissing = missing.filter((m) => m.line.trim() !== '');
  return { ok: realMissing.length === 0 && skillAdditions.length === 0, missing: realMissing, skillAdditions, coreAdditions };
}

function main(argv) {
  const args = Object.fromEntries(argv.map((a) => { const m = a.match(/^--([^=]+)(?:=(.*))?$/); return m ? [m[1], m[2] ?? true] : [a, true]; }));
  if (!args.agent) { console.error('usage: check-agent-split.js --agent=<name> [--base=main] [--root=<plugin dir>] [--json]'); return 2; }
  const root = args.root || path.resolve(__dirname, '..');
  const base = args.base || 'main';
  let original;
  try {
    original = execFileSync('git', ['-C', root, 'show', `${base}:agents/${args.agent}.md`], { encoding: 'utf8', maxBuffer: 1 << 26 });
  } catch (e) { console.error(`cannot read agents/${args.agent}.md at ${base}`); return 2; }
  const coreText = fs.readFileSync(path.join(root, 'agents', `${args.agent}.md`), 'utf8');
  const dir = path.join(root, 'agent-skills', args.agent);
  if (!fs.existsSync(dir)) { console.error(`no ${dir}`); return 2; }
  const skillTexts = {};
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort()) skillTexts[f] = fs.readFileSync(path.join(dir, f), 'utf8');
  const r = checkSplit(original, coreText, skillTexts);
  if (args.json) { console.log(JSON.stringify(r, null, 2)); return r.ok ? 0 : 1; }
  console.log(`${args.agent}: ${r.ok ? 'MOVE OK' : 'MOVE VIOLATED'} — missing ${r.missing.length}, skill additions ${r.skillAdditions.length}, core additions ${r.coreAdditions.length}`);
  for (const m of r.missing) console.log(`  missing (${m.found}/${m.expected}): ${m.line.slice(0, 120)}`);
  for (const a of r.skillAdditions) console.log(`  added in ${a.skill}: ${a.line.slice(0, 120)}`);
  if (r.coreAdditions.length) {
    console.log('  core additions (must be only the ADR-010 §1a allowed text):');
    for (const l of r.coreAdditions) console.log(`    + ${l.slice(0, 120)}`);
  }
  return r.ok ? 0 : 1;
}

module.exports = { checkSplit };
if (require.main === module) process.exit(main(process.argv.slice(2)));
