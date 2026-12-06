#!/usr/bin/env node
/**
 * workspace-agents.js — keep generated workspace agents machine-independent.
 *
 * Workspace agents ({workspace_root}/{slug}/agents/*.md, published to the harness
 * user-level agents dir as {slug}-*.md) name the workspace and the plugin only
 * through the runtime tokens {workspace_root} and {plugin_dir}. Every dispatch
 * passes their values (`workspace_root:` / `plugin_dir:` lines, see
 * rules/workspace-agents.md). The files are committed to the shared memory repo
 * and copied between machines, so they must never hold a machine path.
 *
 * Commands:
 *   check <file|dir>... [--workspace-dir=<ws>] [--json]
 *       Report machine paths (drive-letter, home-dir, Git Bash / WSL mount and
 *       plugin install paths; with --workspace-dir also this machine's workspace,
 *       plugin and repo dirs), backslash paths after a token, unfilled
 *       {{PLACEHOLDER}}s and leftover {slug} tokens. Dirs: their *.md files.
 *   tokenize <file|dir>... [--workspace-dir=<ws>] [--plugin-dir=<dir>] [--dry-run]
 *       Rewrite known machine paths back to tokens, in place, with / separators:
 *         this machine's workspace dir, and another machine's
 *         <home, drive or mount>/<slug>/{context/,config.json,agents/,...} once
 *         one of that root's files exists in <ws>                -> {workspace_root}/<slug>/...
 *         this plugin's dir, any .../plugins/cache/pipecrew/pipecrew/<version>,
 *         .../plugins/marketplaces/pipecrew, and any dir whose scripts/ or
 *         templates/ file exists in this plugin                  -> {plugin_dir}
 *       Repo paths are reported, never rewritten. Then checks the result like
 *       `check --workspace-dir`. <slug> comes from --workspace-dir.
 *   publish --workspace-dir=<ws> [--agents-dir=<dir>] [--force] [--dry-run]
 *       Copy each <ws>/agents/*.md agent to <agents-dir>/{slug}-<name>.md
 *       (default agents dir: the harness user-level dir, ~/.claude/agents or
 *       ~/.cursor/agents). Each copy is tokenized in memory and checked first;
 *       the canonical file is not modified. A file whose machine path cannot be
 *       tokenized is not published. A target file that belongs to another agent
 *       (different `name:`) is not overwritten unless --force.
 *
 * Exit codes:
 *   0 — clean / done
 *   2 — usage or IO error
 *   3 — a machine path, unfilled placeholder or bad agent name is left
 *   4 — publish: a target file belongs to another agent (nothing else wrong)
 *
 * Zero dependencies — pure Node stdlib. Also usable as a module (sync-memory.js).
 */

'use strict';

const fs = require('fs');
const path = require('path');

const PLUGIN_ROOT = path.resolve(__dirname, '..');

// Workspace entries a generated agent can point at, right after {workspace_root}/<slug>/.
const WS_ENTRIES = 'context[\\\\/]|config(?:\\.portable)?\\.json|config\\.local\\.json|agents[\\\\/]|history[\\\\/]|testcases[\\\\/]|runs[\\\\/]|mocks[\\\\/]|deferred[\\\\/]';

// A path starts at a drive letter, ~/, or a slash, right after a delimiter.
const LEAD = '(?<![^\\s`\'"(\\[<=,;|*])';
// A dir ends at a separator, the end of the line, a delimiter, or sentence punctuation.
const AFTER_DIR = '(?=[\\\\/]|$|[\\s`\'")\\]>,;|]|[.:!?](?:\\s|$))';
// One separator: a slash, a backslash, or a JSON-escaped backslash pair.
const SEP = '(?:\\\\\\\\|[\\\\/])';
// The rest of a path after a rewritten dir: segments joined by the dir's own last separator (`rsep`).
const TAIL = '(?<tail>(?:\\k<rsep>[\\w.-]+)*)';
// The unknown middle of another machine's path. It holds no whitespace, quote, brace or
// list punctuation, so it never runs into prose or a token. A quoted or backticked drive
// path may hold spaces, and so may the user name (up to three words) in an unquoted
// <drive>:/Users/<user>/.
const MID = '[^\\s`\'"<>|*?:{},;]*?';
const MID_QUOTED = '[^\\n\\r`\'"<>|*?:{},;]*?';
const DRIVE = '[A-Za-z]:' + SEP;
const WORD = '[^\\s\\\\/`\'"<>|*?:{},;~]+';
const USER_SEG = '(?:Users' + SEP + WORD + '(?: ' + WORD + '){0,2}' + SEP + ')?';
const DRIVE_ROOT = '(?:(?<=[`\'"])' + DRIVE + MID_QUOTED + '|' + LEAD + DRIVE + USER_SEG + MID + ')';
// Any absolute path, or only one under a machine root: a drive, a home dir, a Git Bash or WSL mount.
const ANY_ROOT = '(?:' + DRIVE_ROOT + '|' + LEAD + '~?[\\\\/]' + MID + ')';
const MACHINE_ROOT = '(?:' + DRIVE_ROOT + '|' + LEAD
  + '(?:~|\\/(?:home|Users)\\/[^\\s\\\\/`\'"{},;]+|\\/root|\\/mnt\\/[A-Za-z]|\\/[A-Za-z])(?=[\\\\/])' + MID + ')';

const SCAN_RULES = [
  // Drive-letter path, also JSON-escaped (C:\\Users); a regex escape such as \d:\d is not one.
  { kind: 'machine-path', re: /(?<![A-Za-z0-9_\\])[A-Za-z]:(?:\\\\|[\\/])(?=[^\s\\/])/g },
  // Home dir of a user, only right after a delimiter: C:/Users/… (reported once, above) and
  // app/(home)/home/… do not match; route shapes such as /Users/{id}, /home/settings and /Users/42/… pass.
  { kind: 'machine-path', re: /(?<![^\s`'"(\[<=,;|*])\/(?:home|Users|root)\/(?!\d+\/)[\w.-]+\/(?=[^\s/])/g },
  // Git Bash / WSL: a user's home on a drive, or any WSL drive mount.
  { kind: 'machine-path', re: /(?<![\w.~:-])\/(?:mnt\/[A-Za-z]\/(?=[^\s/])|[A-Za-z]\/(?:Users|home)\/)/g },
  // Home-relative path into a non-dot dir (~/work/…); ~/.claude/… and other dot dirs pass.
  { kind: 'machine-path', re: /(?<![^\s`'"(\[<=,;|*])(?:~|\$HOME|\$\{HOME\}|%USERPROFILE%)[\\/](?=[\w-])/g },
  // A harness install (.claude/plugins/cache/…); a repo's src/plugins/cache/ is not one.
  { kind: 'plugin-install-path', re: /\.[\w-]+(?:\\\\|[\\/])plugins(?:\\\\|[\\/])(?:cache|marketplaces)(?:\\\\|[\\/])/g },
  // Backslash separators after a token do not resolve on macOS or Linux.
  { kind: 'backslash-path', re: /\{(?:workspace_root|plugin_dir)\}[\w.\/-]*\\[\w-][\w.-]+[\\/.]/g },
  { kind: 'unfilled-placeholder', re: /\{\{[A-Z][A-Z0-9_]*\}\}/g },
  // A leftover {slug}; a route parameter (/articles/{slug}) is not one, an agent name ({slug}-assessor) is.
  { kind: 'slug-token', re: /(?<![\w-]\/)\{slug\}|\{slug\}(?=-[a-z])/g },
];

function norm(p) {
  return String(p).replace(/\\/g, '/').replace(/\/+$/, '');
}

function normTail(t) {
  return (t || '').replace(/\\\\|\\/g, '/');
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Regex source matching an absolute dir in any slash style, a drive path also in its Git Bash and
// WSL forms; its last separator is captured as `rsep`. Null for a dir with fewer than two segments below its root.
function dirSource(dir) {
  const segs = norm(dir).split('/');
  if (segs.length < 3) return null;
  const parts = segs.map(escapeRe);
  const drive = /^([A-Za-z]):$/.exec(segs[0]);
  if (drive) parts[0] = `(?:${drive[1]}:|/(?:mnt/)?${drive[1]})`;
  const last = parts.pop();
  return parts.join(SEP) + '(?<rsep>' + SEP + ')' + last;
}

// Regex source for a known absolute dir in any slash style; a drive path also in its Git Bash
// and WSL forms (/c/…, /mnt/c/…), a UNC path (\\host\share\…) in either slash style. Null for a relative or shallow path.
function knownSource(dir) {
  const segs = norm(dir).split('/');
  const drive = /^([A-Za-z]):$/.exec(segs[0]);
  if (segs[0] === '' && segs[1] === '' && segs.length > 4 && segs.slice(2).every(Boolean)) {
    return SEP + SEP + segs.slice(2).map(escapeRe).join(SEP);
  }
  if (segs.length < 3 || (segs[0] !== '' && !drive) || segs.slice(1).some((s) => !s)) return null;
  const rest = segs.slice(1).map(escapeRe).join(SEP);
  return (drive ? `(?:${drive[1]}:${SEP}|/(?:mnt/)?${drive[1]}/)` : SEP) + rest;
}

function realpathOr(p) {
  try { return fs.realpathSync.native(p); } catch { return p; }
}

function uniq(list) {
  const seen = new Set();
  return list.filter((x) => {
    const k = norm(x).toLowerCase();
    if (!x || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function lineOf(text, index) {
  return text.slice(0, index).split('\n').length;
}

function excerpt(text, index) {
  const end = text.indexOf('\n', index);
  const line = text.slice(index, end === -1 ? undefined : end).replace(/\r$/, '');
  return line.length > 100 ? line.slice(0, 100) + '…' : line;
}

/**
 * Findings for one text: [{line, kind, match}].
 * knownPaths: this machine's absolute dirs (workspace, plugin, repos), reported wherever they appear.
 */
function scanText(text, { kinds, knownPaths = [] } = {}) {
  const out = [];
  const seen = new Set();
  const add = (kind, index) => {
    if (seen.has(`${kind}@${index}`)) return;
    seen.add(`${kind}@${index}`);
    out.push({ line: lineOf(text, index), kind, match: excerpt(text, index) });
  };
  for (const { kind, re } of SCAN_RULES) {
    if (kinds && !kinds.includes(kind)) continue;
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) add(kind, m.index);
  }
  if (!kinds || kinds.includes('machine-path')) {
    for (const src of knownPaths.map(knownSource).filter(Boolean)) {
      const re = new RegExp(LEAD + src + AFTER_DIR, 'gim');
      let m;
      while ((m = re.exec(text))) add('machine-path', m.index);
    }
  }
  return out.sort((a, b) => a.line - b.line);
}

/**
 * Rewrite known machine paths to tokens.
 * opts: { slug, workspaceDir, workspaceDirs: [abs], pluginDirs: [abs], pluginRoot }
 * With workspaceDir, another machine's workspace root is rewritten only once one of its files exists there.
 * Returns { text, count }.
 */
function tokenizeText(text, opts = {}) {
  const slug = opts.slug || null;
  const pluginRoot = opts.pluginRoot || PLUGIN_ROOT;
  const pluginDirs = uniq(opts.pluginDirs || [PLUGIN_ROOT, realpathOr(PLUGIN_ROOT)]);
  const workspaceDirs = uniq(opts.workspaceDirs || []);
  let count = 0;
  const sub = (re, fn) => {
    text = text.replace(re, (...args) => {
      const r = fn(...args);
      if (r !== args[0]) count++;
      return r;
    });
  };
  const tailOf = (args) => normTail(args[args.length - 1].tail);

  // 1. This machine's own plugin and workspace dirs (exact), longest first so a
  //    workspace inside a plugin clone keeps {workspace_root}.
  const exact = [
    ...pluginDirs.map((d) => ({ d, token: '{plugin_dir}' })),
    ...workspaceDirs.map((d) => ({ d, token: `{workspace_root}/${slug || path.basename(norm(d))}` })),
  ].sort((a, b) => norm(b.d).length - norm(a.d).length);
  for (const { d, token } of exact) {
    const src = dirSource(d);
    if (src) sub(new RegExp(LEAD + src + AFTER_DIR + TAIL, 'gim'), (...a) => token + tailOf(a));
  }

  // 2. Any machine's pipecrew plugin install: cache (version-pinned) or marketplace clone.
  const PLUGIN_TAIL = '(?<rsep>' + SEP + ')plugins' + SEP + '(?:cache' + SEP + 'pipecrew' + SEP + 'pipecrew' + SEP
    + '[\\w.+-]*[\\w+]|marketplaces' + SEP + 'pipecrew)' + AFTER_DIR + TAIL;
  sub(new RegExp(ANY_ROOT + PLUGIN_TAIL, 'gm'), (...a) => '{plugin_dir}' + tailOf(a));

  // 3. Another machine's workspace root under a machine root, recognized by /<slug>/<workspace entry>.
  //    A repo can share the slug's name, so with a known workspace dir a root is confirmed once one
  //    of its paths names a file that exists there; its other paths (optional files too) follow it.
  if (slug) {
    const WS_TAIL = '(?<rsep>' + SEP + ')' + escapeRe(slug) + '(?=' + SEP + '(?:' + WS_ENTRIES + '))' + TAIL;
    const re = new RegExp(MACHINE_ROOT + WS_TAIL, 'gm');
    const rootOf = (m, g) => norm(m.slice(0, m.length - g.rsep.length - slug.length - g.tail.length)).toLowerCase();
    const confirmed = new Set();
    for (const m of opts.workspaceDir ? text.matchAll(re) : []) {
      if (fs.existsSync(path.join(opts.workspaceDir, normTail(m.groups.tail)))) confirmed.add(rootOf(m[0], m.groups));
    }
    sub(re, (...a) => {
      const g = a[a.length - 1];
      const tail = normTail(g.tail);
      if (opts.workspaceDir && !confirmed.has(rootOf(a[0], g)) && !fs.existsSync(path.join(opts.workspaceDir, tail))) return a[0];
      return `{workspace_root}/${slug}${tail}`;
    });
  }

  // 4. Another machine's plugin dir (e.g. a dev clone) under a machine root, recognized by a
  //    scripts/ or templates/ file this plugin has.
  const DEV_TAIL = '([\\\\/](?:scripts|templates)[\\\\/][A-Za-z0-9._\\\\/-]*[A-Za-z0-9_-])';
  sub(new RegExp(MACHINE_ROOT + DEV_TAIL, 'gm'), (whole, tail) => {
    const rel = norm(tail).replace(/^\//, '');
    return fs.existsSync(path.join(pluginRoot, rel)) ? '{plugin_dir}/' + rel : whole;
  });

  return { text, count };
}

/** *.md files of the given files/dirs (dirs: non-recursive). */
function agentFiles(paths) {
  const out = [];
  for (const p of paths) {
    let st;
    try { st = fs.statSync(p); } catch { throw new Error(`not found: ${p}`); }
    if (st.isDirectory()) {
      for (const f of fs.readdirSync(p).sort()) if (f.endsWith('.md')) out.push(path.join(p, f));
    } else {
      out.push(p);
    }
  }
  return out;
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch { return null; }
}

/** Workspace slug: config.json, else config.portable.json, else the dir name. */
function readSlug(wsDir) {
  for (const f of ['config.json', 'config.portable.json']) {
    const j = readJson(path.join(wsDir, f));
    if (j && j.workspace && j.workspace.slug) return String(j.workspace.slug);
  }
  return path.basename(norm(path.resolve(wsDir)));
}

/** `name:` from the leading YAML frontmatter, or null. */
function frontmatterName(text) {
  const t = text.replace(/^﻿/, '');
  if (!/^---\r?\n/.test(t)) return null;
  const end = t.search(/\r?\n---\s*(?:\r?\n|$)/);
  if (end === -1) return null;
  const m = /^name:\s*["']?([^"'\r\n]+?)["']?\s*$/m.exec(t.slice(0, end));
  return m ? m[1] : null;
}

/**
 * Tokenize options for a workspace dir (null: plugin dirs only). knownPaths: this machine's
 * plugin dirs, workspace dir, workspace root and config.json repo paths, for scanText.
 */
function wsOpts(wsDir, extraPluginDirs = []) {
  const opts = { pluginDirs: uniq([PLUGIN_ROOT, realpathOr(PLUGIN_ROOT), ...extraPluginDirs]) };
  const known = [...opts.pluginDirs];
  if (wsDir) {
    const abs = path.resolve(wsDir);
    if (!fs.existsSync(abs)) throw new Error(`workspace dir not found: ${wsDir}`);
    opts.slug = readSlug(abs);
    opts.workspaceDir = abs;
    opts.workspaceDirs = uniq([abs, realpathOr(abs)]);
    known.push(...opts.workspaceDirs, ...opts.workspaceDirs.map((d) => path.dirname(d)));
    const cfg = readJson(path.join(abs, 'config.json'));
    for (const r of Object.values((cfg && cfg.repos) || {})) {
      if (r && typeof r.path === 'string' && path.isAbsolute(r.path)) known.push(r.path, realpathOr(r.path));
    }
  }
  opts.knownPaths = uniq(known);
  return opts;
}

/** Tokenize files in place. Returns [{file, count, findings}]. */
function tokenizeFiles(files, opts, { dryRun = false } = {}) {
  return files.map((file) => {
    const before = fs.readFileSync(file, 'utf8');
    const { text, count } = tokenizeText(before, opts);
    if (count && !dryRun && text !== before) fs.writeFileSync(file, text);
    return { file, count, findings: scanText(text, { knownPaths: opts.knownPaths }) };
  });
}

/** Publish <ws>/agents/*.md to the agents dir. Returns [{file, status, target?, detail?, findings?}]. */
function publish({ wsDir, agentsDir, force = false, dryRun = false, pluginDirs = [] }) {
  const abs = path.resolve(wsDir);
  const opts = wsOpts(abs, pluginDirs);
  const src = path.join(abs, 'agents');
  if (!fs.existsSync(src)) throw new Error(`no agents dir: ${src}`);
  const results = [];
  for (const file of agentFiles([src])) {
    const base = path.basename(file, '.md');
    const raw = fs.readFileSync(file, 'utf8');
    const name = frontmatterName(raw);
    if (!name) { results.push({ file, status: 'skipped', detail: 'no agent frontmatter' }); continue; }
    const expected = `${opts.slug}-${base}`;
    if (name !== expected) { results.push({ file, status: 'bad-name', detail: `name: ${name} (expected ${expected})` }); continue; }
    const { text } = tokenizeText(raw, opts);
    const findings = scanText(text, { knownPaths: opts.knownPaths });
    if (findings.length) { results.push({ file, status: 'not-portable', findings }); continue; }
    const target = path.join(agentsDir, `${expected}.md`);
    if (fs.existsSync(target)) {
      const cur = fs.readFileSync(target, 'utf8');
      const curName = frontmatterName(cur);
      if (curName !== expected && !force) {
        results.push({ file, status: 'conflict', target, detail: `existing name: ${curName || '(none)'}` });
        continue;
      }
      if (cur === text) { results.push({ file, status: 'unchanged', target }); continue; }
    }
    if (!dryRun) {
      fs.mkdirSync(agentsDir, { recursive: true });
      fs.writeFileSync(target, text);
    }
    results.push({ file, status: dryRun ? 'would-publish' : 'published', target });
  }
  return results;
}

function defaultAgentsDir() {
  return require('./workspace-root').USER_AGENTS_DIR;
}

function printFindings(file, findings) {
  for (const f of findings) console.log(`${norm(file)}:${f.line}: ${f.kind}: ${f.match}`);
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const flags = {};
  const paths = [];
  for (const a of rest) {
    if (a.startsWith('--')) {
      const i = a.indexOf('=');
      flags[i === -1 ? a.slice(2) : a.slice(2, i)] = i === -1 ? true : a.slice(i + 1);
    } else {
      paths.push(a);
    }
  }
  const usage = 'Usage: workspace-agents.js check <file|dir>... [--workspace-dir=<ws>] [--json]\n'
    + '       workspace-agents.js tokenize <file|dir>... [--workspace-dir=<ws>] [--plugin-dir=<dir>] [--dry-run]\n'
    + '       workspace-agents.js publish --workspace-dir=<ws> [--agents-dir=<dir>] [--force] [--dry-run]';
  const fail = (msg) => { console.error(msg); return 2; };

  try {
    if (cmd === 'check') {
      if (!paths.length) return fail(usage);
      const files = agentFiles(paths);
      const knownPaths = flags['workspace-dir'] ? wsOpts(flags['workspace-dir']).knownPaths : [];
      const all = files.map((file) => ({ file, findings: scanText(fs.readFileSync(file, 'utf8'), { knownPaths }) }));
      const bad = all.filter((r) => r.findings.length);
      if (flags.json) {
        console.log(JSON.stringify({ ok: !bad.length, files: files.length, findings: bad.flatMap((r) => r.findings.map((f) => ({ file: norm(r.file), ...f }))) }));
      } else {
        for (const r of bad) printFindings(r.file, r.findings);
        console.log(bad.length ? `${bad.reduce((n, r) => n + r.findings.length, 0)} finding(s) in ${bad.length} of ${files.length} file(s)` : `clean: ${files.length} file(s)`);
      }
      return bad.length ? 3 : 0;
    }

    if (cmd === 'tokenize') {
      if (!paths.length) return fail(usage);
      const opts = wsOpts(flags['workspace-dir'] || null, flags['plugin-dir'] ? [path.resolve(flags['plugin-dir'])] : []);
      const results = tokenizeFiles(agentFiles(paths), opts, { dryRun: !!flags['dry-run'] });
      const verb = flags['dry-run'] ? 'would tokenize' : 'tokenized';
      for (const r of results) if (r.count) console.log(`${verb} ${norm(r.file)} (${r.count} path(s))`);
      const bad = results.filter((r) => r.findings.length);
      for (const r of bad) printFindings(r.file, r.findings);
      const changed = results.filter((r) => r.count).length;
      console.log(`${changed} of ${results.length} file(s) ${flags['dry-run'] ? 'would change' : 'changed'}; ${bad.length ? `${bad.length} still need a fix` : 'all portable'}`);
      return bad.length ? 3 : 0;
    }

    if (cmd === 'publish') {
      if (!flags['workspace-dir'] || paths.length) return fail(usage);
      const agentsDir = flags['agents-dir'] ? path.resolve(flags['agents-dir']) : defaultAgentsDir();
      const results = publish({
        wsDir: flags['workspace-dir'],
        agentsDir,
        force: !!flags.force,
        dryRun: !!flags['dry-run'],
        pluginDirs: flags['plugin-dir'] ? [path.resolve(flags['plugin-dir'])] : [],
      });
      for (const r of results) {
        const where = r.target ? ` -> ${norm(r.target)}` : '';
        console.log(`${r.status}: ${norm(r.file)}${where}${r.detail ? ` (${r.detail})` : ''}`);
        if (r.findings) printFindings(r.file, r.findings);
      }
      if (results.some((r) => r.status === 'not-portable' || r.status === 'bad-name')) return 3;
      if (results.some((r) => r.status === 'conflict')) return 4;
      return 0;
    }
  } catch (e) {
    return fail(`workspace-agents: ${e.message}`);
  }
  return fail(usage);
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { scanText, tokenizeText, tokenizeFiles, publish, agentFiles, readSlug, frontmatterName, wsOpts, main };
