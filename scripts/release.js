#!/usr/bin/env node
/**
 * release.js — the mechanical half of a plugin release (maintainer tooling; used by the
 * repo-local /release skill in .claude/skills/release/).
 *
 *   node scripts/release.js status [--json]
 *       current version, latest vX.Y.Z tag, what CHANGELOG [Unreleased] holds, the suggested
 *       next version, and the `eval/evaluate.js --release` command over every registered
 *       workspace's runs/ (simulate-run-demo excluded).
 *   node scripts/release.js prepare --version=X.Y.Z [--date=YYYY-MM-DD]
 *       sets "version" in .claude-plugin/plugin.json AND .cursor-plugin/plugin.json and turns
 *       the [Unreleased] content into "## [X.Y.Z] — <date>" (an empty [Unreleased] stays on top).
 *   node scripts/release.js notes --version=X.Y.Z [--since=vA.B.C] [--waive="<card/check>: <why>"]...
 *       prints the GitHub Release notes: that version's CHANGELOG section + a "Release gate" line.
 *
 * Exit: 0 ok · 1 refused (nothing written) · 2 usage.
 * Never runs git push, gh, or any network call — the skill does those after the user's word.
 * Zero dependencies.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const MANIFESTS = ['.claude-plugin/plugin.json', '.cursor-plugin/plugin.json'];
const SKIP_WORKSPACES = new Set(['simulate-run-demo']);

// ---------- pure helpers (unit-tested) ----------

function cmp(a, b) {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

/** Text between "## [Unreleased]" and the next "## [" heading (trimmed), or null when the heading is missing. */
function unreleasedBody(changelog) {
  const t = changelog.replace(/\r\n/g, '\n');
  const m = t.match(/^## \[Unreleased\][^\n]*\n([\s\S]*?)(?=^## \[|(?![\s\S]))/m);
  return m ? m[1].trim() : null;
}

/** "### X" subsection names present in a CHANGELOG body. */
function sectionsOf(body) {
  return [...String(body).matchAll(/^###\s+(.+?)\s*$/gm)].map(m => m[1]);
}

/**
 * Suggested next version from the current one and the [Unreleased] body:
 * "BREAKING" anywhere → major; an Added or Changed section → minor; otherwise (Fixed / Internal / …) → patch.
 */
function suggestVersion(current, body) {
  const [M, m, p] = current.split('.').map(Number);
  if (/\bBREAKING\b/.test(body)) return `${M + 1}.0.0`;
  const s = sectionsOf(body);
  if (s.includes('Added') || s.includes('Changed')) return `${M}.${m + 1}.0`;
  return `${M}.${m}.${p + 1}`;
}

/** CHANGELOG with the [Unreleased] content moved under "## [version] — date". Throws when there is nothing to release. */
function datedChangelog(changelog, version, date) {
  const eol = changelog.includes('\r\n') ? '\r\n' : '\n';
  const t = changelog.replace(/\r\n/g, '\n');
  const body = unreleasedBody(t);
  if (body === null) throw new Error('CHANGELOG.md has no "## [Unreleased]" heading');
  if (!body) throw new Error('CHANGELOG.md [Unreleased] is empty — nothing to release');
  if (new RegExp(`^## \\[${version.replace(/\./g, '\\.')}\\]`, 'm').test(t)) throw new Error(`CHANGELOG.md already has a [${version}] section`);
  const out = t.replace(/^## \[Unreleased\][^\n]*\n/m, `## [Unreleased]\n\n## [${version}] — ${date}\n`);
  return out.replace(/\n/g, eol);
}

/** The body of "## [version]" (without its heading), or null. */
function versionSection(changelog, version) {
  const t = changelog.replace(/\r\n/g, '\n');
  const re = new RegExp(`^## \\[${version.replace(/\./g, '\\.')}\\][^\\n]*\\n([\\s\\S]*?)(?=^## \\[|(?![\\s\\S]))`, 'm');
  const m = t.match(re);
  return m ? m[1].trim() : null;
}

/** Release notes: the version's section + a gate line naming any waived checks. */
function releaseNotes(section, { since, waivers = [] } = {}) {
  const scope = since ? ` since ${since}` : '';
  const gate = waivers.length
    ? `Eval cards on real runs${scope}: no new failures. Waived: ${waivers.map(w => `\`${w.split(':')[0].trim()}\` (${w.split(':').slice(1).join(':').trim() || 'see PR'})`).join('; ')}.`
    : `Eval cards on real runs${scope}: no failures.`;
  return `${section}\n\n### Release gate\n${gate}\n`;
}

/** Runs dirs to evaluate: every registered workspace with a runs/ folder, except the demo. */
function runsDirs(registry, exists = fs.existsSync) {
  return (registry.workspaces || [])
    .filter(w => !SKIP_WORKSPACES.has(w.slug))
    .map(w => path.join(w.path, 'runs').replace(/\\/g, '/'))
    .filter(d => exists(d));
}

// ---------- IO ----------

const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const write = (rel, text) => fs.writeFileSync(path.join(ROOT, rel), text);

function manifestVersions() {
  return MANIFESTS.map(f => ({ file: f, version: JSON.parse(read(f)).version }));
}

function latestTag() {
  try {
    const tags = execSync('git tag --list "v*"', { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split(/\r?\n/).map(s => s.trim()).filter(s => /^v\d+\.\d+\.\d+$/.test(s));
    return tags.sort((a, b) => cmp(a.slice(1), b.slice(1))).pop() || null;
  } catch { return null; }
}

function registry() {
  try {
    return JSON.parse(execSync(`node "${path.join(__dirname, 'workspace-registry.js')}" --list --json`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  } catch { return { workspaces: [] }; }
}

function arg(name) {
  const hit = process.argv.find(a => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
}

function main() {
  const cmd = process.argv[2];
  if (cmd === 'status') {
    const versions = manifestVersions();
    const current = versions[0].version;
    const body = unreleasedBody(read('CHANGELOG.md')) || '';
    const tag = latestTag();
    const dirs = runsDirs(registry());
    const out = {
      current,
      manifests_agree: versions.every(v => v.version === current),
      latest_tag: tag,
      unreleased_sections: sectionsOf(body),
      unreleased_empty: !body,
      suggested: body ? suggestVersion(current, body) : null,
      runs_dirs: dirs,
      eval_command: `node eval/evaluate.js --since ${tag || `v${current}`} ${dirs.map(d => `--runs "${d}"`).join(' ')} --release`,
    };
    if (process.argv.includes('--json')) { console.log(JSON.stringify(out, null, 2)); return 0; }
    console.log(`version ${current}${out.manifests_agree ? '' : '  ⚠ manifests disagree: ' + versions.map(v => `${v.file}=${v.version}`).join(', ')}`);
    console.log(`latest tag ${tag || '(none)'}`);
    console.log(out.unreleased_empty ? '[Unreleased] is empty — nothing to release' : `[Unreleased]: ${out.unreleased_sections.join(', ') || '(no ### sections)'} → suggested ${out.suggested}`);
    console.log(`eval: ${out.eval_command}`);
    return 0;
  }
  if (cmd === 'prepare') {
    const version = arg('version');
    if (!version || !/^\d+\.\d+\.\d+$/.test(version)) { console.error('usage: prepare --version=X.Y.Z [--date=YYYY-MM-DD]'); return 2; }
    const date = arg('date') || new Date().toISOString().slice(0, 10);
    const versions = manifestVersions();
    if (!versions.every(v => v.version === versions[0].version)) { console.error(`refused: manifests disagree (${versions.map(v => `${v.file}=${v.version}`).join(', ')})`); return 1; }
    if (cmp(version, versions[0].version) <= 0) { console.error(`refused: ${version} is not above the current ${versions[0].version}`); return 1; }
    let changelog;
    try { changelog = datedChangelog(read('CHANGELOG.md'), version, date); } catch (e) { console.error(`refused: ${e.message}`); return 1; }
    for (const f of MANIFESTS) {
      const text = read(f);
      write(f, text.replace(/("version"\s*:\s*")\d+\.\d+\.\d+(")/, `$1${version}$2`));
    }
    write('CHANGELOG.md', changelog);
    console.log(`prepared ${version} (${date}): ${MANIFESTS.join(', ')}, CHANGELOG.md`);
    return 0;
  }
  if (cmd === 'notes') {
    const version = arg('version');
    if (!version) { console.error('usage: notes --version=X.Y.Z [--since=vA.B.C] [--waive="card/check: why"]...'); return 2; }
    const section = versionSection(read('CHANGELOG.md'), version);
    if (!section) { console.error(`refused: CHANGELOG.md has no [${version}] section`); return 1; }
    const waivers = process.argv.filter(a => a.startsWith('--waive=')).map(a => a.slice(8));
    process.stdout.write(releaseNotes(section, { since: arg('since'), waivers }));
    return 0;
  }
  console.error('usage: release.js status [--json] | prepare --version=X.Y.Z [--date=] | notes --version=X.Y.Z [--since=] [--waive=]...');
  return 2;
}

if (require.main === module) process.exit(main());

module.exports = { cmp, unreleasedBody, sectionsOf, suggestVersion, datedChangelog, versionSection, releaseNotes, runsDirs };
