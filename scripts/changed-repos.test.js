#!/usr/bin/env node
'use strict';
/** Unit tests for changed-repos.js. Zero deps; builds throwaway git repos. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { implementedRepos, analyze } = require('./changed-repos.js');

let passed = 0;
function ok(name, fn) { fn(); passed++; console.log(`  ✓ ${name}`); }

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'chrepos-'));
const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

// A repo on `main` with one commit, then a feature branch checked out.
function makeRepo(name, { agentContext = true } = {}) {
  const dir = path.join(TMP, name);
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@t');
  git(dir, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(dir, 'README.md'), 'x\n');
  if (agentContext) { fs.mkdirSync(path.join(dir, 'agent-context')); fs.writeFileSync(path.join(dir, 'agent-context', 'a.md'), 'a\n'); }
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  git(dir, 'checkout', '-q', '-b', 'feature');
  return dir;
}
function commitFile(dir, file) {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), 'y\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', `add ${file}`);
}
function markRefreshed(dir, ranAt, by = 'deliver') {
  fs.writeFileSync(path.join(dir, 'agent-context', '.refresh-state.json'),
    JSON.stringify({ schema: 1, repo: path.basename(dir), baseline: { head_sha: 'x', branch: 'feature', ran_at: ranAt, mode: 'full', by } }));
}
function makeRun(rows, runStart = '2026-12-03T10:00:00Z') {
  const runDir = path.join(TMP, `run-${Math.random().toString(36).slice(2, 8)}`);
  fs.mkdirSync(runDir);
  fs.writeFileSync(path.join(runDir, 'checkpoints.jsonl'), JSON.stringify({ event: 'run_start', ts: runStart }) + '\n');
  fs.writeFileSync(path.join(runDir, 'scratchpad.md'), [
    '# Run', '', '## Implementation Tasks', '',
    '| # | Task ID | Repo | Agent | Status | Duration | Tokens | Worktree | Files Changed |',
    '|---|---------|------|-------|--------|----------|--------|----------|---------------|',
    ...rows.map((r, i) => `| ${i + 1} | t${i} | ${r.repo} | impl | COMPLETED | 1m | — | ${r.worktree} | — |`),
    '', '## Agent Dispatch Log', '', '| # | Phase | Agent |', '|---|---|---|', '| 1 | 5 | not-a-task |',
  ].join('\n'));
  return runDir;
}

ok('implementedRepos: parses the table by header, de-dupes by worktree, stops at next section', () => {
  const sp = [
    '## Implementation Tasks', '',
    '| # | Task ID | Repo | Agent | Status | Duration | Tokens | Worktree | Files Changed |',
    '|---|---|---|---|---|---|---|---|---|',
    '| 1 | a | backend | x | DONE | — | — | `/wt/backend` | — |',
    '| 2 | b | backend | x | DONE | — | — | /wt/backend | — |',
    '| 3 | c | frontend | x | DONE | — | — | — | — |',
    '', '## Agent Dispatch Log', '| # | Repo | Worktree |', '|---|---|---|', '| 1 | ghost | /wt/ghost |',
  ].join('\n');
  assert.deepStrictEqual(implementedRepos(sp), [
    { repo: 'backend', worktree: '/wt/backend' },
    { repo: 'frontend', worktree: null },
  ]);
  assert.deepStrictEqual(implementedRepos('# nothing here'), []);
});

ok('analyze: actions per repo — refresh, no-changes, no-agent-context, worktree-missing', () => {
  const be = makeRepo('be'); commitFile(be, 'src/Api.java');
  const fe = makeRepo('fe');                                     // branch with no changes
  const mock = makeRepo('mock', { agentContext: false }); commitFile(mock, 'server.js');
  const runDir = makeRun([
    { repo: 'be', worktree: be }, { repo: 'fe', worktree: fe }, { repo: 'mock', worktree: mock },
    { repo: 'gone', worktree: path.join(TMP, 'does-not-exist') },
  ]);
  const out = analyze(runDir, { base: 'main' });
  const by = Object.fromEntries(out.repos.map((r) => [r.repo, r]));
  assert.strictEqual(out.since, '2026-12-03T10:00:00Z');
  assert.strictEqual(by.be.action, 'refresh');
  assert.deepStrictEqual(by.be.changed_files, ['src/Api.java']);
  assert.strictEqual(by.fe.action, 'skip:no-changes');
  assert.strictEqual(by.mock.action, 'skip:no-agent-context');
  assert.strictEqual(by.gone.action, 'skip:worktree-missing');
});

ok('analyze: uncommitted edits count as changes; the refresh bookmark alone does not', () => {
  const r = makeRepo('dirty');
  fs.writeFileSync(path.join(r, 'pending.ts'), 'z\n');
  const runDir = makeRun([{ repo: 'dirty', worktree: r }]);
  assert.deepStrictEqual(analyze(runDir, { base: 'main' }).repos[0].changed_files, ['pending.ts']);
  const only = makeRepo('bookmark-only');
  markRefreshed(only, '2026-12-03T11:00:00Z');
  const run2 = makeRun([{ repo: 'bookmark-only', worktree: only }]);
  assert.strictEqual(analyze(run2, { base: 'main' }).repos[0].action, 'skip:no-changes');
});

ok('refreshed: only a deliver bookmark written after run_start counts', () => {
  const fresh = makeRepo('fresh'); commitFile(fresh, 'a.py'); markRefreshed(fresh, '2026-12-03T11:00:00Z');
  const stale = makeRepo('stale'); commitFile(stale, 'a.py'); markRefreshed(stale, '2026-12-01T09:00:00Z');
  const other = makeRepo('other'); commitFile(other, 'a.py'); markRefreshed(other, '2026-12-03T11:00:00Z', 'context-refresh');
  const out = analyze(makeRun([{ repo: 'fresh', worktree: fresh }, { repo: 'stale', worktree: stale }, { repo: 'other', worktree: other }]), { base: 'main' });
  assert.deepStrictEqual(out.repos.map((r) => r.refreshed), [true, false, false]);
});

ok('CLI --check: exit 3 naming unrefreshed changed repos; exit 0 once all are refreshed', () => {
  const a = makeRepo('svc-a'); commitFile(a, 'x.go'); markRefreshed(a, '2026-12-03T11:00:00Z');
  const b = makeRepo('svc-b'); commitFile(b, 'y.go');
  const runDir = makeRun([{ repo: 'svc-a', worktree: a }, { repo: 'svc-b', worktree: b }]);
  const cli = () => spawnSync('node', [path.join(__dirname, 'changed-repos.js'), `--run-dir=${runDir}`, '--base=main', '--check'], { encoding: 'utf8' });
  let r = cli();
  assert.strictEqual(r.status, 3, r.stderr);
  assert.ok(r.stderr.includes('svc-b') && !r.stderr.includes('svc-a'));
  assert.strictEqual(JSON.parse(r.stdout).repos.length, 2);
  markRefreshed(b, '2026-12-03T12:00:00Z');
  r = cli();
  assert.strictEqual(r.status, 0, r.stderr);
});

ok('CLI: missing run dir / scratchpad → exit 1', () => {
  assert.strictEqual(spawnSync('node', [path.join(__dirname, 'changed-repos.js')], { encoding: 'utf8' }).status, 1);
  assert.strictEqual(spawnSync('node', [path.join(__dirname, 'changed-repos.js'), `--run-dir=${path.join(TMP, 'nope')}`], { encoding: 'utf8' }).status, 1);
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${passed} tests passed.`);
