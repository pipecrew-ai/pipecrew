#!/usr/bin/env node
'use strict';
/**
 * changed-repos.js — which repos did a /deliver run actually change, and has each
 * one's context been refreshed? The deterministic source for Phase 7's refresh set
 * and Phase 8's "nothing silently skipped" check.
 *
 * Source of repos: the scratchpad's `## Implementation Tasks` table (Repo + Worktree
 * columns). For each distinct worktree, "changed" = files committed on the branch
 * since its merge-base with the base ref, plus uncommitted changes. "Refreshed" =
 * agent-context/.refresh-state.json has baseline.by === "deliver" and
 * baseline.ran_at >= the run's run_start.ts (written by `refresh-state.js advance`).
 *
 * Usage:
 *   node changed-repos.js --run-dir=<dir> [--since=<iso>] [--base=<ref>] [--check]
 *
 * Output (stdout, JSON): { since, repos: [{ repo, worktree, exists, changed_files[],
 *   has_agent_context, refreshed, action }] } where action is one of
 *   refresh | skip:no-changes | skip:no-agent-context | skip:worktree-missing.
 *
 * --check: exit 3 when any repo with action "refresh" is not yet refreshed (prints
 * the list on stderr). Exit 0 otherwise. Exit 1 on usage error / unreadable scratchpad.
 *
 * Zero dependencies. git via execFileSync (no shell).
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

function arg(name) {
  const p = `--${name}=`;
  const a = process.argv.find((x) => x.startsWith(p));
  return a ? a.slice(p.length) : null;
}

// Rows of the scratchpad's "## Implementation Tasks" table → [{repo, worktree}],
// de-duplicated by worktree (several tasks share one repo worktree).
function implementedRepos(scratchpad) {
  const lines = scratchpad.split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+Implementation Tasks\s*$/.test(l));
  if (start === -1) return [];
  let header = null;
  const seen = new Map();
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i].trim();
    if (/^##\s/.test(l)) break;
    if (!l.startsWith('|')) continue;
    const cells = l.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    if (!header) { header = cells.map((c) => c.toLowerCase()); continue; }
    if (cells.every((c) => /^-*$/.test(c))) continue;
    const repo = cells[header.indexOf('repo')];
    const worktree = cells[header.indexOf('worktree')];
    if (!repo || /^[—-]?$/.test(repo)) continue;
    const wt = worktree && !/^[—-]?$/.test(worktree) ? worktree.replace(/^`|`$/g, '') : null;
    const key = wt || `repo:${repo}`;
    if (!seen.has(key)) seen.set(key, { repo, worktree: wt });
  }
  return [...seen.values()];
}

function git(wt, args) {
  return execFileSync('git', ['-C', wt, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

function changedFiles(wt, base) {
  const files = new Set();
  let ref = base;
  if (!ref) {
    for (const c of ['origin/main', 'main', 'origin/dev', 'dev', 'origin/master', 'master']) {
      try { git(wt, ['rev-parse', '--verify', '--quiet', c]); ref = c; break; } catch (_) {}
    }
  }
  if (ref) {
    try {
      const mb = git(wt, ['merge-base', ref, 'HEAD']).trim();
      for (const f of git(wt, ['diff', '--name-only', mb, 'HEAD']).split(/\r?\n/)) if (f) files.add(f);
    } catch (_) {}
  }
  try {
    for (const l of git(wt, ['status', '--porcelain']).split(/\r?\n/)) {
      const f = l.slice(3).trim();
      if (f) files.add(f.includes(' -> ') ? f.split(' -> ')[1] : f);
    }
  } catch (_) {}
  // The refresh bookmark itself is not feature work.
  files.delete('agent-context/.refresh-state.json');
  return [...files].sort();
}

function refreshedSince(wt, since) {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(wt, 'agent-context', '.refresh-state.json'), 'utf8'));
    const b = s && s.baseline;
    if (!b || b.by !== 'deliver' || !b.ran_at) return false;
    return !since || Date.parse(b.ran_at) >= Date.parse(since);
  } catch (_) {
    return false;
  }
}

function runStartTs(runDir) {
  try {
    for (const l of fs.readFileSync(path.join(runDir, 'checkpoints.jsonl'), 'utf8').split(/\r?\n/)) {
      try { const e = JSON.parse(l); if (e.event === 'run_start' && e.ts) return e.ts; } catch (_) {}
    }
  } catch (_) {}
  return null;
}

function analyze(runDir, opts = {}) {
  const scratchpad = fs.readFileSync(path.join(runDir, 'scratchpad.md'), 'utf8');
  const since = opts.since || runStartTs(runDir);
  const repos = implementedRepos(scratchpad).map(({ repo, worktree }) => {
    const exists = !!worktree && fs.existsSync(worktree);
    const r = { repo, worktree, exists, changed_files: [], has_agent_context: false, refreshed: false, action: 'skip:worktree-missing' };
    if (!exists) return r;
    r.changed_files = changedFiles(worktree, opts.base);
    r.has_agent_context = fs.existsSync(path.join(worktree, 'agent-context'));
    r.refreshed = refreshedSince(worktree, since);
    r.action = !r.changed_files.length ? 'skip:no-changes'
      : !r.has_agent_context ? 'skip:no-agent-context'
      : 'refresh';
    return r;
  });
  return { since, repos };
}

module.exports = { implementedRepos, analyze };

if (require.main === module) {
  const runDir = arg('run-dir');
  if (!runDir) { console.error('usage: changed-repos.js --run-dir=<dir> [--since=<iso>] [--base=<ref>] [--check]'); process.exit(1); }
  let out;
  try { out = analyze(runDir, { since: arg('since'), base: arg('base') }); }
  catch (e) { console.error(`changed-repos: cannot read ${path.join(runDir, 'scratchpad.md')} (${e.message})`); process.exit(1); }
  process.stdout.write(JSON.stringify(out, null, 2) + '\n');
  if (process.argv.includes('--check')) {
    const missing = out.repos.filter((r) => r.action === 'refresh' && !r.refreshed);
    if (missing.length) {
      console.error(`changed-repos: ${missing.length} changed repo(s) not refreshed: ${missing.map((r) => r.repo).join(', ')}`);
      process.exit(3);
    }
  }
  process.exit(0);
}
