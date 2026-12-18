#!/usr/bin/env node
/**
 * agent-skills.test.js — structural checks for agent skills (ADR-010).
 * For every agent-skills/{agent}/ folder:
 *   - agents/{agent}.md exists
 *   - each skill file has frontmatter with name == file name, agent == folder, a description, and a requires list
 *   - every `requires` entry is a skill in the same folder
 *   - the core's "## Agent skills" table lists exactly the skill files, each with the
 *     ${CLAUDE_PLUGIN_ROOT}/agent-skills/{agent}/{skill}.md path
 *   - no skill file contains ${CLAUDE_PLUGIN_ROOT} (a Read is never substituted)
 * (Run as a normal script test; zero dependencies.)
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SKILLS_DIR = path.join(ROOT, 'agent-skills');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ok - ${name}`); }
  catch (e) { failed++; console.log(`  FAIL - ${name}\n    ${e.message}`); }
}

function frontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  if (!m) return null;
  const out = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([a-z_]+):\s*(.*)$/);
    if (kv) out[kv[1]] = kv[2].replace(/^"(.*)"$/, '$1');
  }
  return out;
}

function parseList(v) {
  const m = (v || '').match(/^\[(.*)\]$/);
  if (!m) return null;
  return m[1].split(',').map((s) => s.trim()).filter(Boolean);
}

/** Rows of the core's "## Agent skills" table → [{name, file}] */
function indexRows(coreText) {
  const start = coreText.indexOf('## Agent skills');
  if (start === -1) return null;
  const rest = coreText.slice(start).split(/\r?\n/).slice(1);
  const rows = [];
  for (const line of rest) {
    if (/^## /.test(line)) break;
    const m = line.match(/^\|\s*`([a-z0-9-]+)`\s*\|.*\|\s*`([^`]+)`\s*\|\s*$/);
    if (m) rows.push({ name: m[1], file: m[2] });
  }
  return rows;
}

const agents = fs.existsSync(SKILLS_DIR) ? fs.readdirSync(SKILLS_DIR).filter((d) => fs.statSync(path.join(SKILLS_DIR, d)).isDirectory()) : [];

test('at least one agent has agent skills', () => assert(agents.length > 0, 'agent-skills/ is empty'));

for (const agent of agents) {
  const dir = path.join(SKILLS_DIR, agent);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort();
  const names = files.map((f) => f.replace(/\.md$/, ''));
  const corePath = path.join(ROOT, 'agents', `${agent}.md`);

  test(`${agent}: agents/${agent}.md exists`, () => assert(fs.existsSync(corePath)));

  for (const f of files) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    const fm = frontmatter(text);
    const name = f.replace(/\.md$/, '');
    test(`${agent}/${f}: frontmatter`, () => {
      assert(fm, 'missing frontmatter');
      assert.strictEqual(fm.name, name, 'name must equal the file name');
      assert.strictEqual(fm.agent, agent, 'agent must equal the folder name');
      assert(fm.description && fm.description.length > 10, 'description missing');
      assert(fm.when, 'when missing');
      const req = parseList(fm.requires);
      assert(req, 'requires must be a [list]');
      for (const r of req) assert(names.includes(r), `requires unknown skill: ${r}`);
      assert(!req.includes(name), 'a skill cannot require itself');
    });
    test(`${agent}/${f}: no \${CLAUDE_PLUGIN_ROOT} (skill files are Read, never substituted)`, () => {
      assert(!text.includes('${CLAUDE_PLUGIN_ROOT}'));
    });
  }

  if (fs.existsSync(corePath)) {
    test(`${agent}: core index lists exactly the skill files`, () => {
      const rows = indexRows(fs.readFileSync(corePath, 'utf8'));
      assert(rows, 'core has no "## Agent skills" section');
      assert.deepStrictEqual(rows.map((r) => r.name).sort(), names, 'index rows ≠ skill files');
      for (const r of rows) {
        assert.strictEqual(r.file, `\${CLAUDE_PLUGIN_ROOT}/agent-skills/${agent}/${r.name}.md`, `bad path for ${r.name}`);
      }
    });
  }
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
