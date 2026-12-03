#!/usr/bin/env node
/**
 * Number reservation for shared workspace memory (issue #108).
 *
 * In memory `sync_mode: pr | hybrid`, each run's doc changes sit in an open
 * `memory/*` PR while local `main` resets to `origin/main`. The next run only sees
 * `main`, so it picks the same "next" ADR / Established Pattern / gap-class number
 * that an open PR already claimed. ADR clashes are silent (two different
 * ADR-011-*.md files merge cleanly).
 *
 * This script reads the numbered memory docs from three places:
 *   - origin/<base>   (what is merged)
 *   - every open PR into <base> (what is claimed but not merged)
 *   - the local working tree (what this run is adding)
 * and reports the next free number of each kind, plus any collisions between this
 * run's additions and main / open PRs.
 *
 * Numbered kinds:
 *   adr     — context/adrs/ADR-NNN-<slug>.md filenames
 *   pattern — `N. ` items in context/platform.md § Established Patterns
 *   gap     — `N. ` items in context/cross-repo-checklist.md
 *
 * Usage:
 *   node memory-numbers.js <workspace-dir> [--json] [--check] [--base=main]
 *        [--no-fetch] [--prs=<file.json>]
 *
 *   --check     exit 3 when a local addition collides with main or an open PR
 *   --no-fetch  skip `git fetch` and `gh` (offline; open PRs unknown → degraded)
 *   --prs=FILE  read the open-PR list from FILE ([{number, headRefName, url}])
 *               instead of `gh pr list` (offline test hook)
 *
 * Exit codes: 0 ok · 2 usage / not a git repo · 3 collisions (only with --check).
 * gh / fetch failures warn and set `degraded: true`; they never fail the script.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const KINDS = ['adr', 'pattern', 'gap'];
const ADR_RE = /^ADR-(\d+)-(.+)\.md$/i;
const ITEM_RE = /^(\d+)\.\s+(.*)$/;

function normKey(text) {
  const bold = /\*\*(.+?)\*\*/.exec(text);
  return (bold ? bold[1] : text).replace(/[`*_]/g, '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 80);
}

function adrItems(names) {
  const out = [];
  for (const n of names) {
    const m = ADR_RE.exec(path.basename(n));
    if (m) out.push({ num: Number(m[1]), key: m[2].toLowerCase() });
  }
  return out;
}

function listItems(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = ITEM_RE.exec(line);
    if (m) out.push({ num: Number(m[1]), key: normKey(m[2]) });
  }
  return out;
}

function patternSection(text) {
  const lines = String(text || '').split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+Established Patterns\b/i.test(l));
  if (start < 0) return '';
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) if (/^##\s/.test(lines[i])) { end = i; break; }
  return lines.slice(start + 1, end).join('\n');
}

// docs = { adrNames: [...], platform: string, checklist: string } → { adr, pattern, gap }
function extract(docs) {
  return {
    adr: adrItems(docs.adrNames || []),
    pattern: listItems(patternSection(docs.platform)),
    gap: listItems(docs.checklist),
  };
}

function maxNum(items) {
  return items.reduce((m, i) => Math.max(m, i.num), 0);
}

// Items in `items` that claim a number main does not already hold. For ADRs a
// same-number file with a different slug is also a claim (the silent clash).
function claimsAgainst(kind, items, mainItems) {
  return items.filter((it) => {
    const same = mainItems.filter((m) => m.num === it.num);
    if (!same.length) return true;
    return kind === 'adr' && !same.some((m) => m.key === it.key);
  });
}

function analyze({ main, prs, local }) {
  const result = { main: {}, open_prs: [], local_additions: {}, next: {}, collisions: [] };
  for (const k of KINDS) result.main[k] = maxNum(main[k]);
  for (const pr of prs) {
    const claims = {};
    for (const k of KINDS) claims[k] = claimsAgainst(k, pr.items[k], main[k]);
    result.open_prs.push({ number: pr.number, branch: pr.branch, url: pr.url, claims });
  }
  for (const k of KINDS) {
    const adds = local ? claimsAgainst(k, local[k], main[k]) : [];
    result.local_additions[k] = adds;
    let max = result.main[k];
    for (const pr of result.open_prs) max = Math.max(max, maxNum(pr.claims[k]));
    if (local) max = Math.max(max, maxNum(local[k]));
    result.next[k] = max + 1;

    for (const a of adds) {
      const mainHit = main[k].find((m) => m.num === a.num && m.key !== a.key);
      if (mainHit) result.collisions.push({ kind: k, num: a.num, local_key: a.key, with: 'main', other_key: mainHit.key });
      for (const pr of result.open_prs) {
        const hit = pr.claims[k].find((c) => c.num === a.num && c.key !== a.key);
        if (hit) result.collisions.push({ kind: k, num: a.num, local_key: a.key, with: `PR #${pr.number}`, other_key: hit.key });
      }
      const dup = adds.find((b) => b !== a && b.num === a.num && b.key !== a.key);
      if (dup && a.key < dup.key) result.collisions.push({ kind: k, num: a.num, local_key: a.key, with: 'local', other_key: dup.key });
    }
  }
  result.next.adr_id = `ADR-${String(result.next.adr).padStart(3, '0')}`;
  return result;
}

// ---------- git / gh readers ----------

function gitRunner(dir) {
  return (args) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
}

function readLocal(dir) {
  const rd = (rel) => { try { return fs.readFileSync(path.join(dir, rel), 'utf8'); } catch { return ''; } };
  let adrNames = [];
  try { adrNames = fs.readdirSync(path.join(dir, 'context', 'adrs')); } catch { /* none */ }
  return extract({ adrNames, platform: rd('context/platform.md'), checklist: rd('context/cross-repo-checklist.md') });
}

function readRef(git, ref) {
  const show = (rel) => { const r = git(['show', `${ref}:${rel}`]); return r.status === 0 ? r.stdout : ''; };
  const ls = git(['ls-tree', '--name-only', `${ref}`, 'context/adrs/']);
  const adrNames = ls.status === 0 ? ls.stdout.split(/\r?\n/).filter(Boolean) : [];
  return extract({ adrNames, platform: show('context/platform.md'), checklist: show('context/cross-repo-checklist.md') });
}

function listOpenPrs(dir, base, prsFile, warnings) {
  if (prsFile) {
    try { return JSON.parse(fs.readFileSync(prsFile, 'utf8')); } catch (e) { warnings.push(`could not read --prs file (${e.message})`); return null; }
  }
  const r = spawnSync('gh', ['pr', 'list', '--state', 'open', '--base', base, '--json', 'number,headRefName,url', '--limit', '100'],
    { cwd: dir, encoding: 'utf8' });
  if (r.status !== 0) {
    warnings.push(`gh pr list failed (${(r.stderr || '').trim() || 'gh not available'}) — open memory PRs not checked`);
    return null;
  }
  try { return JSON.parse(r.stdout || '[]'); } catch { warnings.push('gh pr list returned unparseable output'); return null; }
}

function collect(dir, { base = 'main', fetch = true, prsFile = null, includeLocal = true } = {}) {
  const git = gitRunner(dir);
  const warnings = [];
  let degraded = false;
  if (fetch) {
    const f = git(['fetch', '-q', 'origin', base]);
    if (f.status !== 0) { warnings.push(`git fetch origin ${base} failed — using the last fetched origin/${base}`); degraded = true; }
  }
  const mainRef = git(['rev-parse', '--verify', '-q', `origin/${base}`]).status === 0 ? `origin/${base}` : base;
  const main = readRef(git, mainRef);

  const prs = [];
  const list = (fetch || prsFile) ? listOpenPrs(dir, base, prsFile, warnings) : null;
  if (list === null) degraded = true;
  for (const pr of list || []) {
    const head = pr.headRefName;
    if (!head) continue;
    if (fetch) git(['fetch', '-q', 'origin', `+refs/heads/${head}:refs/remotes/origin/${head}`]);
    if (git(['rev-parse', '--verify', '-q', `origin/${head}`]).status !== 0) {
      warnings.push(`PR #${pr.number}: branch ${head} not found locally — skipped`);
      degraded = true;
      continue;
    }
    prs.push({ number: pr.number, branch: head, url: pr.url, items: readRef(git, `origin/${head}`) });
  }
  const res = analyze({ main, prs, local: includeLocal ? readLocal(dir) : null });
  return { base, main_ref: mainRef, degraded, warnings, ...res };
}

function formatText(r) {
  const out = [];
  out.push(`memory-numbers: next ADR ${r.next.adr_id} · next pattern ${r.next.pattern} · next gap class ${r.next.gap}`);
  out.push(`  ${r.main_ref}: ADR ${r.main.adr} · pattern ${r.main.pattern} · gap ${r.main.gap}`);
  for (const pr of r.open_prs) {
    const parts = KINDS.map((k) => pr.claims[k].length ? `${k} ${pr.claims[k].map((c) => c.num).join(',')}` : null).filter(Boolean);
    out.push(`  open PR #${pr.number} (${pr.branch}): ${parts.length ? 'claims ' + parts.join(' · ') : 'no new numbers'}`);
  }
  for (const c of r.collisions) out.push(`  COLLISION ${c.kind} ${c.num}: local "${c.local_key}" vs ${c.with} "${c.other_key}"`);
  for (const w of r.warnings) out.push(`  WARN ${w}`);
  return out.join('\n');
}

module.exports = { extract, analyze, collect, formatText, patternSection, listItems, adrItems };

if (require.main === module) {
  const argv = process.argv.slice(2);
  const val = (n) => { const a = argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : null; };
  const dir = argv.find((a) => !a.startsWith('--'));
  if (!dir || !fs.existsSync(dir)) {
    console.error('Usage: memory-numbers.js <workspace-dir> [--json] [--check] [--base=main] [--no-fetch] [--prs=<file.json>]');
    process.exit(2);
  }
  if (gitRunner(dir)(['rev-parse', '--is-inside-work-tree']).status !== 0) {
    console.error(`memory-numbers: ${dir} is not a git repo (memory not enabled?)`);
    process.exit(2);
  }
  const r = collect(dir, { base: val('base') || 'main', fetch: !argv.includes('--no-fetch'), prsFile: val('prs') });
  console.log(argv.includes('--json') ? JSON.stringify(r, null, 2) : formatText(r));
  process.exit(argv.includes('--check') && r.collisions.length ? 3 : 0);
}
