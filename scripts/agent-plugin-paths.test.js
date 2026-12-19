#!/usr/bin/env node
/**
 * agent-plugin-paths.test.js — how agents find plugin files, in any coding tool (#142).
 *  - Agent files (agents/, and the workspace-agent templates in templates/agents/) cite plugin
 *    files as `{plugin_dir}/…` — never a harness-specific variable such as ${CLAUDE_PLUGIN_ROOT} —
 *    and each one that does starts with the "Plugin paths" line right after its frontmatter
 *    (use the dispatch prompt's `plugin_dir:`, else search, else ask).
 *  - The split solution-architect core resolves the same way in its "Agent skills" rule 3.
 *  - Every skill that dispatches agents tells the orchestrator to pass `plugin_dir:` in each
 *    prompt, in prose (not inside a code block).
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const EXEMPT_LINE = new Set(['solution-architect.md']);
const HARNESS_VAR = /\$\{(?:CLAUDE|CURSOR)_PLUGIN_ROOT\}/;
const LINE_AFTER_FM = /^---\r?\n[\s\S]*?\r?\n---\r?\n(?:<!--[^\n]*-->\r?\n)?(?:\r?\n)*\*\*Plugin paths:\*\* .*`plugin_dir:`.*ask the caller/;

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ok - ${name}`); }
  catch (e) { failed++; console.log(`  FAIL - ${name}\n    ${e.message}`); }
}

function files(dir, ext) {
  const out = [];
  (function walk(p) {
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      const q = path.join(p, e.name);
      if (e.isDirectory()) walk(q); else if (e.name.endsWith(ext)) out.push(q);
    }
  })(dir);
  return out;
}

/** True when `index` in `text` sits inside a ``` fenced block. */
function insideFence(text, index) {
  return ((text.slice(0, index).match(/^\s*```/gm) || []).length % 2) === 1;
}

const agentFiles = [
  ...files(path.join(ROOT, 'agents'), '.md'),
  ...files(path.join(ROOT, 'agent-skills'), '.md'),
  ...files(path.join(ROOT, 'templates', 'agents'), '.template'),
];
for (const f of agentFiles) {
  const rel = path.relative(ROOT, f).replace(/\\/g, '/');
  const text = fs.readFileSync(f, 'utf8');
  test(`${rel}: no harness-specific plugin variable`, () => {
    assert(!HARNESS_VAR.test(text), 'uses ${CLAUDE_PLUGIN_ROOT}/${CURSOR_PLUGIN_ROOT} — write {plugin_dir} (works in every coding tool)');
  });
  const isAgentBody = rel.startsWith('agents/') || rel.startsWith('templates/agents/');
  if (isAgentBody && text.includes('{plugin_dir}') && !EXEMPT_LINE.has(path.basename(f))) {
    test(`${rel}: "Plugin paths" line is the first line after the frontmatter`, () => {
      assert(LINE_AFTER_FM.test(text), 'missing the "**Plugin paths:**" line (plugin_dir:, else search, else ask) right after the frontmatter');
    });
  }
}

test('agents/solution-architect.md: rule 3 resolves {plugin_dir} from the prompt\'s plugin_dir: line', () => {
  const t = fs.readFileSync(path.join(ROOT, 'agents', 'solution-architect.md'), 'utf8');
  assert(/^3\. \*\*Finding the file\.\*\*[\s\S]*?`\{plugin_dir\}` replaced by the prompt's `plugin_dir:` path/m.test(t), 'rule 3 no longer takes {plugin_dir} from the plugin_dir: line');
});

const skillsDir = path.join(ROOT, 'skills');
for (const d of fs.readdirSync(skillsDir)) {
  const dir = path.join(skillsDir, d);
  if (!fs.statSync(dir).isDirectory() || !fs.existsSync(path.join(dir, 'SKILL.md'))) continue;
  if (!files(dir, '.md').some(f => /subagent_type/.test(fs.readFileSync(f, 'utf8')))) continue;
  test(`skills/${d}/SKILL.md: tells the orchestrator to pass plugin_dir: to agents, outside code blocks`, () => {
    const t = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8');
    const m = /^\*\*Agent dispatches:\*\* .*`plugin_dir: /m.exec(t);
    assert(m, 'dispatches agents but has no "**Agent dispatches:**" plugin_dir line');
    assert(!insideFence(t, m.index), 'the "**Agent dispatches:**" line sits inside a ``` code block — move it into the prose');
  });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
