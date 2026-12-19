/**
 * Which plugin files does a check depend on? (ADR-006 § 9)
 *
 * Start from the check's target (an agent or skill prompt file), collect the plugin files it
 * mentions, then what those mention, until nothing new turns up. Between releases an ai check
 * runs only when a changed file is in this set. The same PATTERNS back the structural tests
 * (eval/tests/02, 03, 05), so "every reference resolves" and "what a check depends on" agree.
 *
 * Walk rules:
 *   - Prompt files (agents/, rules/, skills/ markdown) are followed.
 *   - Scripts and templates are leaves: included, not followed — except a script's own
 *     require('./x'), which is followed (scripts only).
 *   - skills/… mentions are followed only inside the mentioning file's own skill; a mention of
 *     another skill is a pointer, not a dependency (use related_extra when it is one).
 *   - A check on one phase doesn't inherit the other phases through SKILL.md.
 * Only literal, path-shaped mentions count. docs/ and eval/ are never followed. Zero deps.
 */

const fs = require('fs');
const path = require('path');

const NB = '(?<![A-Za-z0-9_./-])'; // not preceded by a path character
// The plugin root as prompts write it: {plugin_dir}. ${CLAUDE_PLUGIN_ROOT} is also accepted so a stray
// harness-specific path is still checked; shared files don't use it (scripts/agent-plugin-paths.test.js).
const ROOT = '(?:\\{plugin_dir\\}|\\$\\{CLAUDE_PLUGIN_ROOT\\})';

const PATTERNS = {
  // {plugin_dir}/scripts/foo.js — structural test 02 checks these resolve.
  script: new RegExp(ROOT + '/scripts/([a-zA-Z0-9_.-]+\\.js)', 'g'),
  // scripts/foo.js without {plugin_dir}.
  scriptPath: new RegExp(NB + 'scripts/([a-zA-Z0-9_.-]+\\.js)', 'g'),
  // templates/blocks/x.example.json — structural test 03.
  templateBlock: new RegExp('(?:' + ROOT + '/)?templates/blocks/([a-zA-Z0-9_.-]+\\.example\\.json)', 'g'),
  // templates/<path> naming a file (has an extension).
  templatePath: new RegExp('(?:' + ROOT + '/|' + NB + ')templates/([a-zA-Z0-9_./-]*[a-zA-Z0-9_-]\\.[a-zA-Z0-9.]*[a-zA-Z0-9])', 'g'),
  // {plugin_dir}/skills/x[/...] — structural test 05.
  skillQualified: new RegExp(ROOT + '/skills/([a-zA-Z0-9_-]+)(?:/[a-zA-Z0-9_./-]*)?', 'g'),
  // skills/x/<more>, path-shaped — structural test 05.
  skillPath: /(?<![a-zA-Z0-9_./-])skills\/([a-zA-Z0-9_-]+)\/[a-zA-Z0-9_./-]+/g,
  // rules/x.md, with or without {plugin_dir}.
  rule: new RegExp('(?:' + ROOT + '/|' + NB + ')rules/([a-zA-Z0-9_-]+\\.md)', 'g'),
  // phases/x.md, relative to the skill the file lives in.
  phase: new RegExp(NB + 'phases/([a-zA-Z0-9_.-]+\\.md)', 'g'),
  // pipecrew:x — an agent only when agents/x.md exists.
  agent: /pipecrew:([a-z0-9][a-z0-9-]*)/g,
  // subagent_type: `x`  /  **subagent_type**: `pipecrew:x`
  subagentType: /subagent_type\**\s*[:=]\s*\**\s*[`'"]?(?:pipecrew:)?([a-z0-9][a-z0-9-]*)/g,
  // agents/x.md, with or without {plugin_dir}.
  agentPath: new RegExp('(?:' + ROOT + '/|' + NB + ')agents/([a-z0-9][a-z0-9-]*)\\.md', 'g'),
  // require('./x') in a .js file.
  require: /require\(\s*['"]\.\/([a-zA-Z0-9_.-]+?)(?:\.js)?['"]\s*\)/g,
};

const norm = p => String(p).replace(/\\/g, '/').replace(/^\.\//, '');
const isFile = (root, rel) => {
  try { return fs.statSync(path.join(root, rel)).isFile(); } catch { return false; }
};
const all = (re, text) => [...text.matchAll(new RegExp(re.source, re.flags))];
const trim = s => s.replace(/[.,;:)]+$/, '');
const isPrompt = rel => /^(agents|rules|skills)\/.+\.md$/.test(rel);

/** Seed files for a check: its target's prompt files (existing only). */
function seeds(check, pluginDir) {
  const out = [];
  if (check.level === 'agent' && check.agent) out.push(`agents/${check.agent}.md`);
  if (check.level === 'skill' && check.skill) {
    out.push(`skills/${check.skill}/SKILL.md`);
    if (check.phase) {
      let files = [];
      try { files = fs.readdirSync(path.join(pluginDir, 'skills', check.skill, 'phases')).sort(); } catch { /* none */ }
      const pick = pre => files.filter(f => f.startsWith(pre) && f.endsWith('.md'));
      let hit = pick(`phase-${check.phase}-`);
      if (!hit.length && check.phase.includes('.')) hit = pick(`phase-${check.phase.split('.')[0]}-`);
      for (const f of hit) out.push(`skills/${check.skill}/phases/${f}`);
    }
  }
  return out.filter(f => isFile(pluginDir, f));
}

/**
 * Plugin files a file mentions (existing only), repo-relative with '/'.
 * noPhases: ignore phases/ mentions (SKILL.md when the check targets one phase).
 */
function refsIn(file, pluginDir, { noPhases = false } = {}) {
  const rel = norm(file);
  let text;
  try { text = fs.readFileSync(path.join(pluginDir, rel), 'utf8'); } catch { return []; }
  const found = new Set();
  const add = p => { p = norm(p); if (p !== rel && isFile(pluginDir, p)) found.add(p); };

  if (rel.endsWith('.js')) {
    if (rel.startsWith('scripts/')) {
      const dir = path.posix.dirname(rel);
      for (const m of all(PATTERNS.require, text)) add(path.posix.join(dir, `${m[1]}.js`));
    }
    return [...found];
  }
  if (!isPrompt(rel)) return []; // templates and other files are leaves

  for (const re of [PATTERNS.script, PATTERNS.scriptPath]) for (const m of all(re, text)) add(`scripts/${m[1]}`);
  for (const m of all(PATTERNS.templateBlock, text)) add(`templates/blocks/${m[1]}`);
  for (const m of all(PATTERNS.templatePath, text)) add(`templates/${trim(m[1])}`);
  for (const m of all(PATTERNS.rule, text)) add(`rules/${m[1]}`);
  for (const re of [PATTERNS.agent, PATTERNS.subagentType, PATTERNS.agentPath]) for (const m of all(re, text)) add(`agents/${m[1]}.md`);

  const own = (rel.match(/^skills\/([^/]+)\//) || [])[1];
  if (own) {
    for (const re of [PATTERNS.skillQualified, PATTERNS.skillPath]) {
      for (const m of all(re, text)) {
        if (m[1] !== own) continue;
        const p = trim(m[0].replace(/^(?:\{plugin_dir\}|\$\{CLAUDE_PLUGIN_ROOT\})\//, ''));
        if (noPhases && p.includes('/phases/')) continue;
        if (isFile(pluginDir, p)) add(p);
      }
    }
    if (!noPhases) for (const m of all(PATTERNS.phase, text)) add(`skills/${own}/phases/${m[1]}`);
  }
  return [...found];
}

function globToRegex(g) {
  const esc = norm(g).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*');
  return new RegExp(`^${esc}$`);
}

/**
 * The files a check depends on.
 * Returns Map(file → the file that mentioned it | null for a seed | '(script)' | '(related_extra)'),
 * with .globs = RegExp[] for related_extra globs.
 *   scripts: plugin script names a script check ran (seeded as scripts/{name}.js).
 *   ignore:  repo-relative files never added or followed.
 */
function relatedSet(check, card, { pluginDir, ignore = [], scripts = [] } = {}) {
  const skip = new Set(ignore.map(norm));
  const via = new Map();
  const queue = [];
  const push = (f, from) => {
    f = norm(f);
    if (via.has(f) || skip.has(f)) return;
    via.set(f, from);
    queue.push(f);
  };
  for (const f of seeds(check, pluginDir)) push(f, null);
  for (const s of scripts) if (isFile(pluginDir, `scripts/${s}.js`)) push(`scripts/${s}.js`, '(script)');
  const extra = ((card && card.related_extra) || []).map(norm);
  for (const e of extra) if (!e.includes('*') && isFile(pluginDir, e)) push(e, '(related_extra)');

  const skillMd = check.level === 'skill' && check.phase ? `skills/${check.skill}/SKILL.md` : null;
  while (queue.length) {
    const f = queue.shift();
    for (const r of refsIn(f, pluginDir, { noPhases: f === skillMd })) push(r, f);
  }
  via.globs = extra.filter(e => e.includes('*')).map(globToRegex);
  return via;
}

/** Chain from a file back to what pulled it in: [file, mentioner, …, seed | '(script)' | '(related_extra)']. */
function explain(via, file) {
  const chain = [];
  const seen = new Set();
  let f = norm(file);
  while (f && via.has(f) && !seen.has(f)) {
    seen.add(f);
    chain.push(f);
    const from = via.get(f);
    if (!from) break;
    if (from.startsWith('(')) { chain.push(from); break; }
    f = from;
  }
  return chain;
}

/** Changed files that are in the set (or match a related_extra glob). */
function touches(via, changed) {
  const globs = via.globs || [];
  return changed.map(norm).filter(f => via.has(f) || globs.some(re => re.test(f)));
}

module.exports = { PATTERNS, seeds, refsIn, relatedSet, explain, touches, globToRegex };
