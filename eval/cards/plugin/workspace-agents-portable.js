/**
 * Card workspace-agents-portable (plugin · handoff, reads the workspaces of the evaluated runs).
 * Workspace agents keep the {workspace_root} / {plugin_dir} tokens (rules/workspace-agents.md).
 * scripts/workspace-agents.js check --workspace-dir runs over each workspace's agents/*.md, their
 * published {slug}-{role}.md copies (<claude home>/agents; without a claude home also
 * ~/.cursor/agents), and (memory on) the committed HEAD agents/*.md. A published file whose
 * `name:` belongs to another agent is skipped. Only machine-path and plugin-install-path
 * findings count. One in an agent without a "## Runtime paths" section (generated before the
 * contract) warns; in any other agent it fails.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { runScript, scriptMissing } = require('../../lib/exec');
const { hasMemory } = require('./memory-redacted');

const LEAK_KINDS = new Set(['machine-path', 'plugin-install-path']);
const norm = p => String(p).replace(/\\/g, '/');
const mdIn = d => { try { return fs.readdirSync(d).filter(f => f.endsWith('.md')).sort().map(f => path.join(d, f)); } catch { return []; } };
const nameOf = f => {
  try {
    const m = /^---\r?\n[\s\S]*?^name:\s*["']?([^"'\r\n]+?)["']?\s*$/m.exec(fs.readFileSync(f, 'utf8').replace(/^﻿/, ''));
    return m ? m[1] : null;
  } catch { return null; }
};

function slugOf(wsDir) {
  for (const f of ['config.json', 'config.portable.json']) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(wsDir, f), 'utf8').replace(/^﻿/, ''));
      if (j.workspace && j.workspace.slug) return String(j.workspace.slug);
    } catch { /* try the next file */ }
  }
  return path.basename(wsDir);
}

/** HEAD's committed agents/*.md copied into a fresh temp dir; returns { dir, files }. */
function exportHeadAgents(wsDir) {
  const git = args => spawnSync('git', ['-C', wsDir, ...args], { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });
  const names = String(git(['ls-tree', '-r', '-z', '--name-only', 'HEAD', '--', 'agents']).stdout || '')
    .split('\0').filter(n => n.endsWith('.md'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-eval-agents-'));
  const files = [];
  for (const n of names) {
    const blob = git(['show', `HEAD:${n}`]);
    if (blob.status !== 0) continue;
    const out = path.join(dir, path.basename(n));
    fs.writeFileSync(out, blob.stdout);
    files.push(out);
  }
  return { dir, files };
}

/** items: [{ ws, files, leaks: [{ where, line, kind, legacy }], error? }] */
function judgeAgents(items) {
  if (!items.length) return { verdict: 'skip', summary: 'no workspace with generated agents', reason: 'no evaluated workspace has an agents/ dir' };
  const fmt = (i, l) => `${i.ws}: ${l.where}:${l.line}: ${l.kind}`;
  const fails = items.flatMap(i => (i.leaks || []).filter(l => !l.legacy).map(l => fmt(i, l)));
  const legacy = items.flatMap(i => (i.leaks || []).filter(l => l.legacy).map(l => fmt(i, l)));
  const errs = items.filter(i => i.error);
  if (fails.length) return { verdict: 'fail', summary: `${fails.length} machine path(s) in workspace agents`, reason: 'an agent written under the runtime-paths contract holds a machine path', evidence: fails.slice(0, 10) };
  if (errs.length) return { verdict: 'error', summary: 'workspace-agents.js check failed to run', reason: errs[0].error, evidence: errs.map(i => i.ws) };
  if (legacy.length) return { verdict: 'warn', summary: `${legacy.length} machine path(s) in agents generated before the runtime-paths contract`, reason: 'run workspace-agents.js tokenize on agents/, then publish', evidence: legacy.slice(0, 10) };
  return { verdict: 'pass', summary: `${items.length} workspace(s), ${items.reduce((n, i) => n + i.files, 0)} agent file(s), no machine path`, evidence: items.map(i => i.ws).slice(0, 5) };
}

/** Workspace dirs → verdict (sync; spawns git and workspace-agents.js). */
function checkWorkspaces(wss, pluginDir, claudeHome) {
  const agentsHomes = claudeHome
    ? [['claude', path.join(claudeHome, 'agents')]]
    : [['claude', path.join(os.homedir(), '.claude', 'agents')], ['cursor', path.join(os.homedir(), '.cursor', 'agents')]];
  const items = [];
  for (const ws of wss) {
    const canonical = mdIn(path.join(ws, 'agents'));
    if (!canonical.length) continue;
    const slug = slugOf(ws);
    const published = agentsHomes.flatMap(([harness, home]) => canonical
      .map(f => ({ harness, file: path.join(home, `${slug}-${path.basename(f)}`), name: `${slug}-${path.basename(f, '.md')}` }))
      .filter(p => fs.existsSync(p.file) && nameOf(p.file) === p.name));
    const head = hasMemory(ws) ? exportHeadAgents(ws) : null;
    const where = new Map([
      ...canonical.map(f => [norm(f), `agents/${path.basename(f)}`]),
      ...published.map(p => [norm(p.file), `published(${p.harness})/${path.basename(p.file)}`]),
      ...(head ? head.files.map(f => [norm(f), `HEAD:agents/${path.basename(f)}`]) : []),
    ]);
    try {
      const out = runScript(pluginDir, 'workspace-agents', ['check', ...where.keys(), `--workspace-dir=${ws}`, '--json']);
      if (out.missing) return scriptMissing('workspace-agents');
      const name = path.basename(ws);
      if ((out.code !== 0 && out.code !== 3) || !out.json) { items.push({ ws: name, files: where.size, leaks: [], error: `exit ${out.code}: ${out.stderr.trim().split('\n').pop()}` }); continue; }
      const legacy = new Map();
      const isLegacy = f => {
        if (!legacy.has(f)) legacy.set(f, !fs.readFileSync(f, 'utf8').includes('## Runtime paths'));
        return legacy.get(f);
      };
      const leaks = out.json.findings.filter(f => LEAK_KINDS.has(f.kind))
        .map(f => ({ where: where.get(norm(f.file)) || path.basename(f.file), line: f.line, kind: f.kind, legacy: isLegacy(f.file) }));
      items.push({ ws: name, files: where.size, leaks });
    } finally {
      if (head) fs.rmSync(head.dir, { recursive: true, force: true });
    }
  }
  return judgeAgents(items);
}

async function agentsHoldNoMachinePath(runs, ctx) {
  const wss = [...new Set((ctx.allRuns || []).map(r => r.workspaceDir).filter(Boolean))].sort();
  return checkWorkspaces(wss, ctx.pluginDir, ctx.claudeHome);
}

module.exports = { agentsHoldNoMachinePath, checkWorkspaces, judgeAgents, slugOf };
