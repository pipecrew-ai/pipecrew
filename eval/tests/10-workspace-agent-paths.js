#!/usr/bin/env node
/**
 * Layer 1 — the workspace-agent path contract (rules/workspace-agents.md) holds in the prompts.
 *
 *   - Every skill file that dispatches a workspace agent ({slug}-…, {workspace_slug}-…) passes
 *     the `workspace_root: {workspace_root}` and `plugin_dir: {plugin_dir}` lines, and each
 *     `**subagent_type**` label for one has them at that site.
 *   - Every skill file with an implementer or reviewer `**subagent_type**` label passes them.
 *   - Every canonical-copy fallback ("Read and behave as the agent defined at …") sits right
 *     under both lines, or names them.
 *   - No skill sends the user to a `/discover` flag that does not exist.
 *   - Every agent template declares its runtime paths and holds no `{slug}` token.
 */

const LAYER = 1;
const fs = require('fs');
const path = require('path');

const PLUGIN_ROOT = path.resolve(__dirname, '..', '..');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  ok  ${name}`); passed++; }
  catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); failed++; }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (e.name.endsWith('.md')) out.push(full);
  }
  return out;
}
const rel = f => path.relative(PLUGIN_ROOT, f).replace(/\\/g, '/');
const skillFiles = walk(path.join(PLUGIN_ROOT, 'skills')).map(f => ({ f, lines: fs.readFileSync(f, 'utf8').split(/\r?\n/) }));

const WS_AGENT = /\{(?:slug|workspace_slug)\}-(?:product-owner|assessor|troubleshooter|\{type\}-(?:implementer|reviewer))/;
const HEADER = ['workspace_root: {workspace_root}', 'plugin_dir: {plugin_dir}'];
const pairAt = (lines, j) => (lines[j] || '').trim() === HEADER[0] && (lines[j + 1] || '').trim() === HEADER[1];
const hasPair = lines => lines.some((_, j) => pairAt(lines, j));
// Prose that tells the dispatcher to send both lines.
const PROSE = /header lines|`workspace_root:(?: \{workspace_root\})?`\s*(?:and|\/)\s*`plugin_dir:(?: \{plugin_dir\})?`/;
const LABEL = /\*\*subagent_type\*\*/;
// A dispatch site: a `subagent_type` line with a workspace-agent name on it or on the next two lines.
const dispatchers = skillFiles.filter(({ lines }) =>
  lines.some((l, i) => /subagent_type/.test(l) && WS_AGENT.test(lines.slice(i, i + 3).join(' '))));

test('the dispatch-site scan finds the known dispatchers', () => {
  const found = dispatchers.map(({ f }) => rel(f));
  for (const f of ['skills/deliver/phases/phase-1-requirements.md', 'skills/deliver/phases/phase-6-assess.md', 'skills/troubleshoot/SKILL.md', 'skills/assess/SKILL.md'])
    assert(found.includes(f), `${f} not detected — the scan pattern drifted from the prompt wording`);
});

test('every skill file that dispatches a workspace agent passes both path lines', () => {
  const bad = dispatchers
    .filter(({ lines }) => !HEADER.every(h => lines.some(l => l.includes(h))))
    .map(({ f }) => rel(f));
  assert(bad.length === 0, `missing a header line: ${bad.join(', ')}`);
});

test('every **subagent_type** label for a workspace agent has both path lines at that site', () => {
  const bad = [];
  let sites = 0;
  for (const { f, lines } of skillFiles) {
    lines.forEach((l, i) => {
      if (!LABEL.test(l) || !WS_AGENT.test(lines.slice(i, i + 3).join(' '))) return;
      sites++;
      const pair = Array.from({ length: 25 }, (_, k) => i + 1 + k).some(j => pairAt(lines, j));
      if (!pair) bad.push(`${rel(f)}:${i + 1}`);
    });
  }
  assert(sites >= 5, `only ${sites} labeled dispatch site(s) found — the scan drifted from the prompt wording`);
  assert(bad.length === 0, `no path lines at: ${bad.join(', ')}`);
});

// Every prompt template that sends the two lines today. A removed pair fails here; a new prompt raises the count.
const MIN_PAIRS = {
  'skills/assess/SKILL.md': 1,
  'skills/deliver/phases/phase-1-requirements.md': 1,
  'skills/deliver/phases/phase-3-spec-edit.md': 1,
  'skills/deliver/phases/phase-4-plan.md': 1,
  'skills/deliver/phases/phase-5.5-code-review.md': 3,
  'skills/deliver/phases/phase-6-assess.md': 3,
  'skills/learn/SKILL.md': 1,
  'skills/mock-requirements/SKILL.md': 2,
  'skills/review/SKILL.md': 1,
  'skills/test-and-fix/phases/phase-fix-loop.md': 1,
  'skills/test-and-fix/phases/phase-review-report.md': 1,
  'skills/troubleshoot/SKILL.md': 1,
};
test('no prompt template lost its path lines', () => {
  const bad = Object.entries(MIN_PAIRS).flatMap(([file, min]) => {
    const found = skillFiles.find(({ f }) => rel(f) === file);
    const n = found ? found.lines.filter((_, j) => pairAt(found.lines, j)).length : 0;
    return n < min ? [`${file}: ${n} of ${min}`] : [];
  });
  assert(bad.length === 0, `path lines missing: ${bad.join(', ')}`);
});

test('every skill file with an implementer or reviewer **subagent_type** label passes both path lines', () => {
  const files = skillFiles.filter(({ lines }) =>
    lines.some((l, i) => LABEL.test(l) && /implementer|reviewer|TYPE_TO_AGENT/.test(lines.slice(i, i + 3).join(' '))));
  const bad = files.filter(({ lines }) => !hasPair(lines) && !lines.some(x => PROSE.test(x))).map(({ f }) => rel(f));
  assert(files.length >= 4, `only ${files.length} file(s) found — the scan drifted from the prompt wording`);
  assert(bad.length === 0, `missing the path lines: ${bad.join(', ')}`);
});

test('every canonical-copy fallback sits right under both path lines, or names them', () => {
  const bad = [];
  let sites = 0;
  for (const { f, lines } of skillFiles) {
    lines.forEach((l, i) => {
      if (!l.includes('Read and behave as the agent defined at')) return;
      sites++;
      let j = i - 1;
      while (j >= 0 && (!lines[j].trim() || /^\s*\{if\b/.test(lines[j]))) j--;
      const above = j >= 1 && pairAt(lines, j - 1);
      const prose = lines.slice(Math.max(0, i - 1), i + 2).some(x => PROSE.test(x));
      if (!above && !prose) bad.push(`${rel(f)}:${i + 1}`);
    });
  }
  assert(sites >= 8, `only ${sites} fallback(s) found — the scan drifted from the fallback wording`);
  assert(bad.length === 0, `fallback without both path lines: ${bad.join(', ')}`);
});

test('no skill points at a /discover flag that does not exist', () => {
  const skill = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'discover', 'SKILL.md'), 'utf8');
  const known = new Set([...skill.matchAll(/--([a-z][a-z-]*)/g)].map(m => m[1]));
  const bad = [];
  for (const { f, lines } of skillFiles) {
    lines.forEach((l, i) => {
      for (const m of l.matchAll(/\/discover\s+--([a-z][a-z-]*)/g)) if (!known.has(m[1])) bad.push(`${rel(f)}:${i + 1} --${m[1]}`);
    });
  }
  assert(bad.length === 0, `unknown /discover flag: ${bad.join(', ')}`);
});

const TEMPLATES = path.join(PLUGIN_ROOT, 'templates', 'agents');
for (const t of fs.readdirSync(TEMPLATES).filter(x => x.endsWith('.md.template'))) {
  test(`templates/agents/${t} declares its runtime paths`, () => {
    const body = fs.readFileSync(path.join(TEMPLATES, t), 'utf8');
    assert(body.includes('## Runtime paths'), 'no "## Runtime paths" section');
    assert(/workspace_root: absolute path/.test(body) && /plugin_dir: absolute path/.test(body), 'description does not list workspace_root and plugin_dir as inputs');
    assert(!body.includes('{slug}'), 'holds a {slug} token — use {{WORKSPACE_SLUG}}');
  });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
