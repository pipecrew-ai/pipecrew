#!/usr/bin/env node
/**
 * Rehearsal driver (plugin-development tool — NOT shipped behaviour). ADR-006 § 13.
 *
 * Runs a scripted practice /deliver on the practice project in ./fixture, playing the user
 * from outside: /deliver asks each gate as chat text and stops; it has already written
 * {run_dir}/awaiting_input.json (phase, gate, question). The driver looks the answer up in
 * ./gates.json and replies with `claude -p --resume <session> "<answer>"`, until run_end.
 * Nothing in the shipped plugin knows about this.
 *
 * Safety: everything happens in a fresh temp copy whose repos have NO git remote. The
 * workspace is pinned for the session with PIPECREW_WORKSPACE (nothing registered). The
 * workspace's three agents are copied into ~/.claude/agents as rehearsal-*.md for the run
 * (that's where /deliver looks for them) and always removed afterwards. The driver snapshots
 * ~/.claude/pipecrew/config.json and fails if the run changed it.
 *
 * Usage:
 *   node eval/rehearsal/run.js [--dry-run] [--keep] [--budget-usd=10] [--max-steps=40]
 *                              [--claude=<cmd or .js>] [--home=<dir>] [--out=<dir>]
 *
 * Output: the run dir is copied to
 *   ~/.claude/pipecrew/eval/rehearsals/rehearsal/runs/deliver/{run_id}/   (+ rehearsal.json)
 * so `node eval/evaluate.js --runs ~/.claude/pipecrew/eval/rehearsals/rehearsal/runs` reads it.
 * Exit: 0 = run reached run_end; 1 = rehearsal failed (reason printed); 2 = usage/setup error.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { resolveClaude } = require('../lib/judge');

const HERE = __dirname;
const PLUGIN_DIR = path.resolve(HERE, '..', '..');
const SLUG = 'rehearsal';
const AGENTS = ['product-owner', 'assessor', 'troubleshooter'];
const MARKER = '<!-- pipecrew-rehearsal: temporary copy, removed after the run -->';
// Tools pre-approved for the headless run (it works only inside the temp copy).
const TOOLS = ['Bash', 'Read', 'Write', 'Edit', 'MultiEdit', 'Glob', 'Grep', 'Agent', 'Task', 'TodoWrite', 'NotebookEdit'];
const QUALITY = 'Backend: all spec endpoints implemented, models match the spec, tests cover the happy path and the main error. Frontend: all FR- requirements implemented, field names match the spec.';

class Fail extends Error {}

// ---------------------------------------------------------------- helpers

const fwd = p => p.replace(/\\/g, '/');
const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const pluginVersion = () => { try { return readJson(path.join(PLUGIN_DIR, '.claude-plugin', 'plugin.json')).version; } catch { return null; } };

function installedVersion(home) {
  try {
    const j = readJson(path.join(home, '.claude', 'plugins', 'installed_plugins.json'));
    const all = j.plugins || j;
    const key = Object.keys(all).find(k => /^pipecrew@/.test(k));
    const e = key && (Array.isArray(all[key]) ? all[key][0] : all[key]);
    return (e && e.version) || null;
  } catch { return null; }
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d);
  }
}

function git(cwd, args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Fail(`git ${args.join(' ')} failed in ${cwd}: ${(r.stderr || '').trim()}`);
  return (r.stdout || '').trim();
}

/** Render a workspace agent template (same placeholders /discover fills). */
function renderAgent(kind, version) {
  const t = fs.readFileSync(path.join(PLUGIN_DIR, 'templates', 'agents', `${kind}.md.template`), 'utf8');
  return t.replace(/\{\{WORKSPACE_SLUG\}\}/g, SLUG).replace(/\{\{WORKSPACE_NAME\}\}/g, 'Rehearsal')
    .replace(/\{\{TEMPLATE_VERSION\}\}/g, version || '0.0.0').replace(/\{\{QUALITY_STANDARDS\}\}/g, QUALITY)
    .replace(/\{plugin_dir\}/g, fwd(PLUGIN_DIR));
}

/** "4.5" < "5" < "5b" < "5.5" < "6": numeric part, then letter. */
function phaseKey(p) {
  const m = String(p).match(/^(\d+(?:\.\d+)?)([a-z]?)/i);
  return m ? Number(m[1]) + (m[2] ? (m[2].toLowerCase().charCodeAt(0) - 96) / 1000 : 0) : Infinity;
}

// ---------------------------------------------------------------- gate matching (pure)

/**
 * Pick the scripted answer for an awaiting gate. answers: gates.json "answers"; used: Set of
 * indexes already consumed (entries without repeat are used once, in order).
 * Returns { index, answer, twist } or null when nothing in the script covers it.
 */
function pickAnswer(answers, awaiting, used) {
  const q = String(awaiting.question || '').toLowerCase();
  for (let i = 0; i < answers.length; i++) {
    const a = answers[i];
    if (String(a.phase) !== String(awaiting.phase) || a.gate !== awaiting.gate) continue;
    if (a.match && !a.match.every(w => q.includes(String(w).toLowerCase()))) continue;
    if (used.has(i) && !a.repeat) continue;
    return { index: i, answer: a.answer, twist: a.twist || null };
  }
  return null;
}

// ---------------------------------------------------------------- claude calls

function callClaude(bin, args, { cwd, env }) {
  const isJs = /\.js$/i.test(bin);
  const cmd = isJs ? process.execPath : resolveClaude(bin);
  const r = spawnSync(cmd, isJs ? [bin, ...args] : args, { cwd, env, encoding: 'utf8', timeout: 60 * 60 * 1000, maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw new Fail(r.error.code === 'ENOENT' ? 'claude CLI not found on PATH' : r.error.message);
  let out = null;
  try { out = JSON.parse(r.stdout); } catch { /* not JSON */ }
  if (r.status !== 0 || !out) throw new Fail(`claude exited ${r.status}: ${((r.stderr || r.stdout || '').trim()).slice(0, 300)}`);
  if (out.is_error) throw new Fail(`session error: ${String(out.result || '').slice(0, 300)}`);
  return { session: out.session_id, cost: Number(out.total_cost_usd) || 0, text: String(out.result || '') };
}

const baseArgs = () => ['-p', '--output-format', 'json', '--permission-mode', 'acceptEdits', '--allowedTools', TOOLS.join(',')];

// ---------------------------------------------------------------- run state

function newestRun(wsDir) {
  const d = path.join(wsDir, 'runs', 'deliver');
  let dirs = [];
  try { dirs = fs.readdirSync(d, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => path.join(d, e.name)); } catch { return null; }
  dirs = dirs.filter(x => fs.existsSync(path.join(x, 'checkpoints.jsonl')));
  dirs.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return dirs[0] || null;
}

const ended = runDir => fs.readFileSync(path.join(runDir, 'checkpoints.jsonl'), 'utf8').split(/\r?\n/)
  .some(l => { try { return JSON.parse(l).event === 'run_end'; } catch { return false; } });

function readAwaiting(runDir) {
  const f = path.join(runDir, 'awaiting_input.json');
  try { return readJson(f); } catch { return null; }
}

// ---------------------------------------------------------------- setup / teardown

function setup(opts) {
  const tmp = fs.mkdtempSync(path.join(opts.tmpRoot || os.tmpdir(), 'pc-rehearsal-'));
  const repos = path.join(tmp, 'repos');
  const ws = path.join(tmp, SLUG);
  copyDir(path.join(HERE, 'fixture', 'repos'), repos);
  copyDir(path.join(HERE, 'fixture', 'workspace', SLUG), ws);
  const cfgFile = path.join(ws, 'config.json');
  fs.writeFileSync(cfgFile, fs.readFileSync(cfgFile, 'utf8').replace(/\{\{REPOS\}\}/g, fwd(repos)));
  fs.mkdirSync(path.join(ws, 'agents'), { recursive: true });
  for (const a of AGENTS) fs.writeFileSync(path.join(ws, 'agents', `${a}.md`), renderAgent(a, pluginVersion()));
  for (const r of fs.readdirSync(repos)) {
    const d = path.join(repos, r);
    git(d, ['init', '-q', '-b', 'main']);
    git(d, ['add', '-A']);
    git(d, ['-c', 'user.name=rehearsal', '-c', 'user.email=rehearsal@example.invalid', 'commit', '-q', '-m', 'practice project baseline']);
    if (git(d, ['remote'])) throw new Fail(`${r} has a git remote — refusing`);
  }
  return { tmp, ws, repos };
}

/** Copy the workspace agents to the user agents dir; refuse to overwrite files we didn't put there. */
function publishAgents(agentsDir, ws) {
  fs.mkdirSync(agentsDir, { recursive: true });
  const placed = [];
  for (const a of AGENTS) {
    const f = path.join(agentsDir, `${SLUG}-${a}.md`);
    if (fs.existsSync(f) && !fs.readFileSync(f, 'utf8').includes(MARKER)) throw new Fail(`${f} exists and isn't a rehearsal copy — refusing to overwrite`);
    const body = fs.readFileSync(path.join(ws, 'agents', `${a}.md`), 'utf8').replace(/^(---\r?\n[\s\S]*?\r?\n---\r?\n)/, `$1${MARKER}\n`);
    fs.writeFileSync(f, body);
    placed.push(f);
  }
  return placed;
}

function snapshot(home) {
  const f = path.join(home, '.claude', 'pipecrew', 'config.json');
  try { return fs.readFileSync(f, 'utf8'); } catch { return null; }
}

/** Keep the run (plus the workspace's config/context so evaluate.js can read it) outside the temp dir. */
function keepRun(runDir, ws, outRoot) {
  const outWs = path.join(outRoot, SLUG);
  fs.mkdirSync(outWs, { recursive: true });
  const cfg = readJson(path.join(ws, 'config.json'));
  for (const r of Object.values(cfg.repos)) r.path = '(rehearsal temp copy, removed)';
  fs.writeFileSync(path.join(outWs, 'config.json'), JSON.stringify(cfg, null, 2));
  copyDir(path.join(ws, 'context'), path.join(outWs, 'context'));
  const dst = path.join(outWs, 'runs', 'deliver', path.basename(runDir));
  copyDir(runDir, dst);
  return dst;
}

// ---------------------------------------------------------------- the rehearsal

/**
 * opts: { claude, home, out, budgetUsd, maxSteps, keep, tmpRoot, gates (object), log }
 * Returns { ok, reason, runDir, kept, record }.
 */
function rehearse(opts = {}) {
  const home = opts.home || os.homedir();
  const log = opts.log || (m => console.log(m));
  const gates = opts.gates || readJson(path.join(HERE, 'gates.json'));
  const budget = opts.budgetUsd ?? 10;
  const maxSteps = opts.maxSteps ?? 40;
  const outRoot = opts.out || path.join(home, '.claude', 'pipecrew', 'eval', 'rehearsals');
  const agentsDir = path.join(home, '.claude', 'agents');

  const record = {
    rehearsal: true, started: new Date().toISOString(), plugin_version_repo: pluginVersion(),
    plugin_version_installed: installedVersion(home), sessions: [], gates_answered: [], twists: [], cost_usd: 0, steps: 0,
  };
  if (record.plugin_version_installed && record.plugin_version_repo && record.plugin_version_installed !== record.plugin_version_repo) {
    log(`⚠ installed plugin is ${record.plugin_version_installed}, this repo is ${record.plugin_version_repo} — the rehearsal tests the INSTALLED one`);
  }

  const before = snapshot(home);
  let env0 = null, placed = [], runDir = null, failed = null;
  try {
    env0 = setup(opts);
    log(`practice project: ${env0.tmp}`);
    placed = publishAgents(agentsDir, env0.ws);
    const env = { ...process.env, PIPECREW_WORKSPACE: fwd(env0.ws) };
    const run = (args, label) => {
      if (++record.steps > maxSteps) throw new Fail(`more than ${maxSteps} claude calls — stopping`);
      const r = callClaude(opts.claude, args, { cwd: env0.ws, env });
      record.cost_usd = Math.round((record.cost_usd + r.cost) * 10000) / 10000;
      if (!record.sessions.includes(r.session)) record.sessions.push(r.session);
      log(`  ${label} · session ${String(r.session).slice(0, 8)} · $${record.cost_usd.toFixed(2)} so far`);
      if (record.cost_usd > budget) throw new Fail(`cost $${record.cost_usd.toFixed(2)} passed the $${budget} budget — stopping`);
      return r;
    };

    const flags = (gates.flags || []).join(' ');
    let cur = run([...baseArgs(), `/pipecrew:deliver ${flags} ${gates.feature}`.replace(/\s+/g, ' ').trim()], 'start');
    const used = new Set();
    let split = !gates.split;
    let lastSince = null;
    for (;;) {
      runDir = newestRun(env0.ws);
      if (!runDir) throw new Fail(`no /deliver run started — last message: ${cur.text.slice(0, 300)}`);
      if (ended(runDir)) break;
      const awaiting = readAwaiting(runDir);
      if (!awaiting) throw new Fail(`the session stopped with no awaiting_input.json (a question without gate.js, or an early stop) — last message: ${cur.text.slice(0, 300)}`);
      if (!split && phaseKey(awaiting.phase) >= phaseKey(gates.split.before_phase)) {
        split = true;
        lastSince = null;
        record.twists.push('session-split');
        cur = run([...baseArgs(), gates.split.prompt], `new session (${gates.split.prompt}) at phase ${awaiting.phase}`);
        continue;
      }
      if (lastSince && awaiting.since === lastSince) throw new Fail(`the session stopped again at the same gate (phase ${awaiting.phase}) without moving on — last message: ${cur.text.slice(0, 300)}`);
      const pick = pickAnswer(gates.answers, awaiting, used);
      if (!pick) throw new Fail(`no scripted answer for phase ${awaiting.phase} gate "${awaiting.gate}": ${String(awaiting.question || '').slice(0, 200)}`);
      used.add(pick.index);
      if (pick.twist && !record.twists.includes(pick.twist)) record.twists.push(pick.twist);
      lastSince = awaiting.since || null;
      record.gates_answered.push({ phase: awaiting.phase, gate: awaiting.gate, question: String(awaiting.question || '').slice(0, 200), answer: pick.answer });
      cur = run([...baseArgs(), '--resume', cur.session, pick.answer], `phase ${awaiting.phase} ${awaiting.gate} → "${pick.answer.slice(0, 40)}"`);
    }
  } catch (e) {
    if (!(e instanceof Fail)) throw e;
    failed = e.message;
  } finally {
    for (const f of placed) { try { fs.unlinkSync(f); } catch { /* gone */ } }
  }

  if (snapshot(home) !== before) failed = (failed ? failed + '; ' : '') + 'the run changed ~/.claude/pipecrew/config.json';
  record.finished = new Date().toISOString();
  record.ok = !failed;
  if (failed) record.reason = failed;

  let kept = null;
  if (runDir && fs.existsSync(runDir)) {
    fs.writeFileSync(path.join(runDir, 'rehearsal.json'), JSON.stringify(record, null, 2));
    kept = keepRun(runDir, env0.ws, outRoot);
  }
  const keepTmp = opts.keep || (failed && env0);
  if (env0 && !keepTmp) fs.rmSync(env0.tmp, { recursive: true, force: true });
  if (env0 && keepTmp) log(`temp copy kept for inspection: ${env0.tmp}`);
  return { ok: !failed, reason: failed, runDir: kept, record };
}

// ---------------------------------------------------------------- CLI

function parseArgs(argv) {
  const a = {};
  for (const x of argv) {
    const [k, v] = x.split(/=(.*)/s);
    if (k === '--dry-run') a.dryRun = true;
    else if (k === '--keep') a.keep = true;
    else if (k === '--budget-usd') a.budgetUsd = Number(v);
    else if (k === '--max-steps') a.maxSteps = Number(v);
    else if (k === '--claude') a.claude = v;
    else if (k === '--home') a.home = v;
    else if (k === '--out') a.out = v;
    else throw new Error(`unknown option ${x}`);
  }
  return a;
}

if (require.main === module) {
  let a;
  try { a = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(2); }
  const gates = readJson(path.join(HERE, 'gates.json'));
  if (a.dryRun) {
    console.log(`Rehearsal plan (nothing runs):
  practice project : ${fwd(path.join(HERE, 'fixture'))} → a fresh temp copy, repos with no git remote
  workspace pin    : PIPECREW_WORKSPACE=<temp>/${SLUG}
  agents           : ${AGENTS.map(x => `${SLUG}-${x}`).join(', ')} copied to ~/.claude/agents for the run, removed after
  start            : claude -p "/pipecrew:deliver ${(gates.flags || []).join(' ')} <feature>"
  feature          : ${gates.feature}
  gates scripted   : ${gates.answers.length} (twists: ${[...new Set(gates.answers.map(x => x.twist).filter(Boolean))].join(', ') || 'none'})
  session split    : ${gates.split ? `new session (${gates.split.prompt}) before phase ${gates.split.before_phase}` : 'none'}
  budget           : $${a.budgetUsd ?? 10}, at most ${a.maxSteps ?? 40} claude calls
  plugin           : repo ${pluginVersion()}, installed ${installedVersion(a.home || os.homedir()) || 'unknown'}
  output           : ${fwd(a.out || path.join(os.homedir(), '.claude', 'pipecrew', 'eval', 'rehearsals'))}/${SLUG}/runs/deliver/<run_id>/`);
    process.exit(0);
  }
  let res;
  try { res = rehearse({ ...a, gates }); } catch (e) { console.error(`rehearsal: ${e.message}`); process.exit(2); }
  const r = res.record;
  console.log(`\nrehearsal ${res.ok ? 'reached run_end' : 'FAILED'} · ${r.steps} call(s) · ${r.sessions.length} session(s) · $${r.cost_usd.toFixed(2)} · twists: ${r.twists.join(', ') || 'none'}`);
  if (!res.ok) console.log(`reason: ${res.reason}`);
  if (res.runDir) console.log(`run kept: ${fwd(res.runDir)}`);
  process.exit(res.ok ? 0 : 1);
}

module.exports = { rehearse, pickAnswer, phaseKey, renderAgent, MARKER };
