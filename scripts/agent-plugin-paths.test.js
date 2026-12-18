#!/usr/bin/env node
/**
 * agent-plugin-paths.test.js — agent bodies must cite plugin files through ${CLAUDE_PLUGIN_ROOT}
 * (substituted by the harness when the agent loads), never {plugin_dir} (only skills resolve that),
 * and every agent that cites ${CLAUDE_PLUGIN_ROOT} carries the "Plugin paths" fallback line
 * for harnesses that leave it unsubstituted. The split solution-architect core has its own
 * resolution rules ("Agent skills" § 3–4) and is exempt from the fallback line.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'agents');
const EXEMPT_FALLBACK = new Set(['solution-architect.md']);

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ok - ${name}`); }
  catch (e) { failed++; console.log(`  FAIL - ${name}\n    ${e.message}`); }
}

const files = fs.readdirSync(DIR).filter(f => f.endsWith('.md')).sort();

for (const f of files) {
  const text = fs.readFileSync(path.join(DIR, f), 'utf8');
  test(`${f}: no {plugin_dir}/ paths`, () => {
    const lines = text.split(/\r?\n/).map((l, i) => [i + 1, l]).filter(([, l]) => l.includes('{plugin_dir}/'));
    assert(!lines.length, `line(s) ${lines.map(([n]) => n).join(', ')} cite {plugin_dir}/ — use \${CLAUDE_PLUGIN_ROOT}/`);
  });
  if (text.includes('${CLAUDE_PLUGIN_ROOT}') && !EXEMPT_FALLBACK.has(f)) {
    test(`${f}: has the Plugin paths fallback line`, () => {
      assert(/^---\r?\n[\s\S]*?\r?\n---\r?\n(?:\r?\n)*\*\*Plugin paths:\*\* .*still starts with `\$\{`/.test(text), 'the "**Plugin paths:**" fallback line must be the first line after the frontmatter');
    });
  }
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
