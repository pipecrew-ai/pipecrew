/**
 * Card memory-redacted (plugin · privacy, reads the workspaces of the evaluated runs).
 * A workspace with shared memory (a git repo with a remote) must have no credential value
 * in what it committed: the HEAD versions of context/ agents/ history/ testcases/ pass
 * scripts/redact-secrets.js --check (the same redaction sync-memory.js runs before committing).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { runScript, scriptMissing } = require('../../lib/exec');

const DIRS = ['context', 'agents', 'history', 'testcases'];

const git = (dir, args, opts = {}) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });

// Real path: git prints long names, os.tmpdir() can hold an 8.3 short name on Windows.
const real = p => { try { return fs.realpathSync.native(path.resolve(p)).toLowerCase(); } catch { return path.resolve(p).toLowerCase(); } };

/** Memory on = a git repo (at its own root) with a remote and a HEAD. */
function hasMemory(wsDir) {
  const top = git(wsDir, ['rev-parse', '--show-toplevel']);
  if (top.status !== 0 || real(top.stdout.trim()) !== real(wsDir)) return false;
  return git(wsDir, ['remote']).stdout.trim().length > 0 && git(wsDir, ['rev-parse', '--verify', 'HEAD']).status === 0;
}

/** Copy HEAD's committed memory files into a fresh temp dir; returns { dir, count }. */
function exportHead(wsDir) {
  const ls = git(wsDir, ['ls-tree', '-r', '-z', '--name-only', 'HEAD', '--', ...DIRS]);
  const files = (ls.stdout || '').split('\0').filter(Boolean);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-eval-memory-'));
  for (const f of files) {
    const blob = git(wsDir, ['show', `HEAD:${f}`], { encoding: 'buffer' });
    if (blob.status !== 0) continue;
    const out = path.join(dir, f);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, blob.stdout);
  }
  return { dir, count: files.length };
}

/** redact-secrets --check stderr → files it named, relative to the temp dir. */
function foundFiles(stderr, tmp) {
  const t = norm(tmp);
  return [...String(stderr).matchAll(/^FOUND (\d+) in (.+)$/gm)].map(m => `${norm(m[2]).replace(t + '/', '')} (${m[1]})`);
}
const norm = p => String(p).trim().replace(/\\/g, '/');

/** items: [{ ws, files, hits: [string] | null, error? }] */
function judgeMemory(items) {
  if (!items.length) return { verdict: 'skip', summary: 'no workspace with shared memory', reason: 'no evaluated workspace is a git repo with a remote' };
  const leaky = items.filter(i => i.hits && i.hits.length);
  const errs = items.filter(i => i.error);
  if (leaky.length) return { verdict: 'fail', summary: `${leaky.length} of ${items.length} memory repo(s) committed a credential value`, reason: 'redact-secrets.js --check found values in committed memory files', evidence: leaky.flatMap(i => i.hits.map(h => `${i.ws}: ${h}`)).slice(0, 10) };
  if (errs.length) return { verdict: 'error', summary: 'redaction check failed to run', reason: errs[0].error, evidence: errs.map(i => i.ws) };
  return { verdict: 'pass', summary: `${items.length} memory repo(s), ${items.reduce((n, i) => n + i.files, 0)} committed file(s), no credential values`, evidence: items.map(i => i.ws).slice(0, 5) };
}

/** Workspace dirs → verdict (sync; spawns git and redact-secrets.js). */
function checkWorkspaces(wss, pluginDir) {
  const items = [];
  for (const ws of wss) {
    if (!hasMemory(ws)) continue;
    const { dir, count } = exportHead(ws);
    try {
      const out = runScript(pluginDir, 'redact-secrets', [dir, '--check']);
      if (out.missing) return scriptMissing('redact-secrets');
      const name = path.basename(ws);
      if (out.code === 0) items.push({ ws: name, files: count, hits: [] });
      else if (out.code === 1) { const f = foundFiles(out.stderr, dir); items.push({ ws: name, files: count, hits: f.length ? f : ['(values found)'] }); }
      else items.push({ ws: name, files: count, hits: null, error: `exit ${out.code}: ${out.stderr.trim().split('\n').pop()}` });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  return judgeMemory(items);
}

async function committedMemoryClean(runs, ctx) {
  const wss = [...new Set((ctx.allRuns || []).map(r => r.workspaceDir).filter(Boolean))].sort();
  return checkWorkspaces(wss, ctx.pluginDir);
}

module.exports = { committedMemoryClean, checkWorkspaces, judgeMemory, foundFiles, hasMemory };
