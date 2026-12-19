#!/usr/bin/env node
/**
 * agent-plugin-paths.test.js — how agents find plugin files, in any coding tool (#142).
 *  - Agent files cite plugin files as `{plugin_dir}/…` (never a harness-specific variable such as
 *    ${CLAUDE_PLUGIN_ROOT}), and every agent that does carries the "Plugin paths" line as the first
 *    line after its frontmatter: use the dispatch prompt's `plugin_dir:` path, else search.
 *    The split solution-architect core has its own resolution rules ("Agent skills" § 3–4).
 *  - Every skill that dispatches agents tells the orchestrator to pass `plugin_dir:` in each prompt.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const EXEMPT_LINE = new Set(['solution-architect.md']);
const HARNESS_VAR = /\$\{(?:CLAUDE|CURSOR)_PLUGIN_ROOT\}/;

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ok - ${name}`); }
  catch (e) { failed++; console.log(`  FAIL - ${name}\n    ${e.message}`); }
}

function mdFiles(dir) {
  const out = [];
  (function walk(p) {
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      const q = path.join(p, e.name);
      if (e.isDirectory()) walk(q); else if (e.name.endsWith('.md')) out.push(q);
    }
  })(dir);
  return out;
}

for (const dir of ['agents', 'agent-skills']) {
  for (const f of mdFiles(path.join(ROOT, dir))) {
    const rel = path.relative(ROOT, f).replace(/\\/g, '/');
    const text = fs.readFileSync(f, 'utf8');
    test(`${rel}: no harness-specific plugin variable`, () => {
      assert(!HARNESS_VAR.test(text), 'uses ${CLAUDE_PLUGIN_ROOT}/${CURSOR_PLUGIN_ROOT} — write {plugin_dir} (works in every coding tool)');
    });
    if (dir === 'agents' && text.includes('{plugin_dir}') && !EXEMPT_LINE.has(path.basename(f))) {
      test(`${rel}: "Plugin paths" line is the first line after the frontmatter`, () => {
        assert(/^---\r?\n[\s\S]*?\r?\n---\r?\n(?:\r?\n)*\*\*Plugin paths:\*\* .*`plugin_dir:`/.test(text),
          'missing the "**Plugin paths:**" line (use the prompt\'s plugin_dir:, else search) right after the frontmatter');
      });
    }
  }
}

const skillsDir = path.join(ROOT, 'skills');
for (const d of fs.readdirSync(skillsDir)) {
  const dir = path.join(skillsDir, d);
  if (!fs.statSync(dir).isDirectory() || !fs.existsSync(path.join(dir, 'SKILL.md'))) continue;
  if (!mdFiles(dir).some(f => /subagent_type/.test(fs.readFileSync(f, 'utf8')))) continue;
  test(`skills/${d}/SKILL.md: tells the orchestrator to pass plugin_dir: to agents`, () => {
    const t = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8');
    assert(/^\*\*Agent dispatches:\*\* .*`plugin_dir: /m.test(t), 'dispatches agents but has no "**Agent dispatches:**" plugin_dir line');
  });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
