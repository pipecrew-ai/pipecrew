#!/usr/bin/env node
/**
 * Evaluation runner (plugin-development tool — NOT a shipped user skill). ADR-006.
 *
 * Runs the feature cards in eval/cards/*.card.json against real run artifacts and
 * writes one results file (eval/schemas/results.schema.json). The terminal table and
 * the --markdown checklist are views of that file. The runner holds no feature
 * knowledge: cards say what to check, eval/checks/{card}.js says how.
 *
 * Usage:
 *   node eval/evaluate.js --runs <dir> [--runs <dir> ...] [--since <tag>] [--release]
 *        [--only <card>[/<check>]] [--markdown <file>] [--out <dir> | --no-write]
 *        [--cutoff YYYY-MM-DD] [--changed <file> ...]
 *
 *   --runs      a run dir, a skill dir ({ws}/runs/deliver) or a runs dir ({ws}/runs). Repeatable.
 *               --deliver-runs is an alias.
 *   --since     a git tag: changed files = <tag>..HEAD (decides which ai checks run).
 *   --changed   add a changed file by hand (repeatable).
 *   --release   run every ai check (release gate). --all is an alias.
 *   --only      one card, or one check as card/check.
 *   --markdown  also write the results as a checklist file.
 *   --out       results dir (default ~/.claude/pipecrew/eval/results). Never inside the repo.
 *   --no-write  don't write the results file.
 *   --cutoff    before/after date for the plan-cost card (default 2026-11-05).
 *
 * Exit: 0 = no fail/error · 1 = a check failed or errored · 2 = usage or card error.
 * Zero dependencies — pure Node stdlib.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { loadCards, targetLabel } = require('./lib/cards');
const { discoverRuns, cmpVersion } = require('./lib/runs');
const render = require('./lib/render');

const REPO = path.join(__dirname, '..');

function usage(msg) {
  console.error(`evaluate: ${msg}`);
  process.exit(2);
}

function parseArgs(argv) {
  const a = { runs: [], changed: [], release: false, write: true };
  const val = (i, flag) => {
    if (i >= argv.length || argv[i].startsWith('--')) usage(`${flag} needs a value`);
    return argv[i];
  };
  for (let i = 0; i < argv.length; i++) {
    const f = argv[i];
    if (f === '--runs' || f === '--deliver-runs') a.runs.push(val(++i, f));
    else if (f === '--changed') a.changed.push(val(++i, f).replace(/\\/g, '/'));
    else if (f === '--since') a.since = val(++i, f);
    else if (f === '--release' || f === '--all') a.release = true;
    else if (f === '--only') a.only = val(++i, f);
    else if (f === '--markdown') a.markdown = val(++i, f);
    else if (f === '--out') a.out = val(++i, f);
    else if (f === '--no-write') a.write = false;
    else if (f === '--cutoff') a.cutoff = val(++i, f);
    else if (f === '--cards-dir') a.cardsDir = val(++i, f);
    else if (f === '--checks-dir') a.checksDir = val(++i, f);
    else if (f === '--plugin-dir') a.pluginDir = val(++i, f);
    else if (f === '--json') a.json = true;
    else usage(`unknown flag ${f}`);
  }
  return a;
}

function git(dir, args) {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
  return { ok: r.status === 0, out: (r.stdout || '').trim() };
}

function insideRepo(p) {
  const rel = path.relative(path.resolve(REPO), path.resolve(p));
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

function globToRegex(g) {
  const esc = g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*');
  return new RegExp(`^${esc}$`);
}

function featureChanged(card, changed) {
  const pats = (card.related || []).map(globToRegex);
  return changed.some(f => pats.some(re => re.test(f)));
}

/** Runs a check may read, after skill + version gating. null = the check needs no runs. */
function runsFor(check, runs) {
  const skill = check.reads || (check.level === 'skill' ? check.skill : null);
  if (!skill) return null;
  let rs = runs.filter(r => r.skill === skill);
  if (check.since) rs = rs.filter(r => r.pluginVersion && cmpVersion(r.pluginVersion, check.since) >= 0);
  return { skill, runs: rs };
}

async function evaluateCheck(card, check, ctx) {
  if (check.type === 'ai') {
    if (!ctx.release && !featureChanged(card, ctx.changed)) {
      return { verdict: 'skip', summary: 'feature unchanged', reason: 'ai check runs when a related file changed, or with --release' };
    }
    return { verdict: 'skip', summary: 'ai checks not built yet', reason: 'ai checks arrive in slice 2' };
  }
  const sel = runsFor(check, ctx.runs);
  if (sel && !sel.runs.length) {
    const since = check.since ? ` at plugin ≥ ${check.since}` : '';
    return { verdict: 'skip', summary: `no ${sel.skill} runs${since}`, reason: `no ${sel.skill} runs${since}` };
  }
  return check.fn(sel ? sel.runs : [], { pluginDir: ctx.pluginDir, cutoff: ctx.cutoff, allRuns: ctx.runs, card, check });
}

(async () => {
  const args = parseArgs(process.argv.slice(2));
  const pluginDir = path.resolve(args.pluginDir || REPO);
  const cardsDir = args.cardsDir || path.join(__dirname, 'cards');
  const checksDir = args.checksDir || path.join(__dirname, 'checks');

  const outDir = args.out || path.join(os.homedir(), '.claude', 'pipecrew', 'eval', 'results');
  if (args.write && insideRepo(outDir)) usage(`--out ${outDir} is inside the plugin repo; results hold local paths — write them elsewhere`);
  if (args.markdown && insideRepo(args.markdown)) usage(`--markdown ${args.markdown} is inside the plugin repo; write it elsewhere`);

  // Cards
  const { cards, errors } = loadCards(cardsDir, checksDir);
  if (errors.length) {
    console.error('evaluate: invalid cards:');
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(2);
  }
  let selected = cards.flatMap(card => card.checks.map(check => ({ card, check })));
  if (args.only) {
    const [cid, chk] = args.only.split('/');
    selected = selected.filter(s => s.card.id === cid && (!chk || s.check.id === chk));
    if (!selected.length) usage(`--only ${args.only} matches no card/check`);
  }

  // Runs
  let discovered;
  try { discovered = discoverRuns(args.runs); } catch (e) { usage(e.message); }

  // Changed files
  const changed = [...args.changed];
  if (args.since) {
    if (!git(pluginDir, ['rev-parse', '--verify', '--quiet', `${args.since}^{commit}`]).ok) usage(`--since ${args.since}: unknown tag or ref`);
    const d = git(pluginDir, ['diff', '--name-only', `${args.since}..HEAD`]);
    if (d.ok && d.out) changed.push(...d.out.split(/\r?\n/));
  }

  const ctx = { runs: discovered.runs, changed, release: args.release, pluginDir, cutoff: args.cutoff || '2026-11-05' };

  // Evaluate
  const results = [];
  for (const { card, check } of selected) {
    let r;
    try {
      r = await evaluateCheck(card, check, ctx);
    } catch (e) {
      r = { verdict: 'error', summary: 'check threw', reason: e.message };
    }
    if (!r || !['pass', 'warn', 'fail', 'info', 'skip'].includes(r.verdict) && r.verdict !== 'error') {
      r = { verdict: 'error', summary: 'check returned no valid verdict', reason: `got ${JSON.stringify(r && r.verdict)}` };
    }
    const needsReason = ['warn', 'fail', 'skip', 'error'].includes(r.verdict);
    results.push({
      card: card.id,
      card_title: card.title,
      promise: card.promise,
      check: check.id,
      level: check.level,
      target: targetLabel(check),
      type: check.type,
      pass_when: check.pass_when,
      verdict: r.verdict,
      summary: r.summary || '',
      reason: needsReason ? (r.reason || r.summary || r.verdict) : (r.reason || null),
      evidence: Array.isArray(r.evidence) ? r.evidence.map(String) : [],
    });
  }

  let pluginVersion = null;
  try { pluginVersion = JSON.parse(fs.readFileSync(path.join(pluginDir, '.claude-plugin', 'plugin.json'), 'utf8')).version; } catch { /* none */ }

  const res = {
    date: new Date().toISOString(),
    plugin_version: pluginVersion,
    since: args.since || null,
    runs: discovered.runs.map(r => ({ id: r.id, skill: r.skill, workspace: path.basename(r.workspaceDir), plugin_version: r.pluginVersion })),
    ignored_runs: discovered.ignored,
    results,
  };

  let file = null;
  if (args.write) {
    fs.mkdirSync(outDir, { recursive: true });
    const stamp = res.date.replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    const name = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}-${stamp.slice(9, 15)}.json`;
    file = path.join(outDir, name);
    fs.writeFileSync(file, JSON.stringify(res, null, 2) + '\n');
  }
  if (args.markdown) fs.writeFileSync(args.markdown, render.markdown(res));

  console.log(args.json ? JSON.stringify(res, null, 2) : render.terminal(res, { file }));
  process.exit(results.some(r => r.verdict === 'fail' || r.verdict === 'error') ? 1 : 0);
})();
