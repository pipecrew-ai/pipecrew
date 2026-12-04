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
 *   node eval/evaluate.js --explain <card>[/<check>]
 *
 *   --runs      a run dir, a skill dir ({ws}/runs/deliver) or a runs dir ({ws}/runs). Repeatable.
 *               --deliver-runs is an alias.
 *   --since     a git tag: changed files = <tag>..HEAD. An ai check runs when one of them is in
 *               its related set (eval/lib/refs.js: the check's target + what it references).
 *   --changed   add a changed file by hand (repeatable).
 *   --release   run every ai check (release gate). --all is an alias.
 *   --only      one card, or one check as card/check.
 *   --markdown  also write the results as a checklist file.
 *   --out       results dir (default ~/.claude/pipecrew/eval/results). Never inside the repo.
 *   --no-write  don't write the results file.
 *   --cutoff    before/after date for the plan-cost card (default 2026-11-05).
 *   --explain   print each check's related set and why each file is in it; needs no runs.
 *   --claude-home  where Claude Code keeps session transcripts (default ~/.claude); agent checks read them.
 *   --no-ai     skip every ai check.
 *   --ai-runs   how many of the newest runs each ai check judges (default 1); verdict = the worst.
 *   --judge-model  override the pinned judge model (eval/lib/judge.js JUDGE_MODEL).
 *   --yes       allow more than 30 judge calls in one evaluation (each call costs tokens).
 *   --judge-runner  (tests) a module exporting (prompt, { model }) → { ok, stdout } instead of `claude -p`.
 *
 *   --only / --explain accept: card · card/check · template · template/target · template/target/check
 *   (template cards such as agent-basics expand to one card per agent: agent-basics/reporter).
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
const refs = require('./lib/refs');
const { expandAll } = require('./lib/targets');
const { buildCoverage } = require('./lib/coverage');
const { judge, combine, JUDGE_MODEL } = require('./lib/judge');

const MAX_CALLS_WITHOUT_YES = 30;
const { recordScripts } = require('./lib/exec');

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
    else if (f === '--explain') a.explain = val(++i, f);
    else if (f === '--claude-home') a.claudeHome = val(++i, f);
    else if (f === '--no-ai') a.noAi = true;
    else if (f === '--ai-runs') { a.aiRuns = Number(val(++i, f)); if (!(a.aiRuns >= 1)) usage('--ai-runs needs a number ≥ 1'); }
    else if (f === '--judge-model') a.judgeModel = val(++i, f);
    else if (f === '--judge-runner') a.judgeRunner = val(++i, f);
    else if (f === '--yes') a.yes = true;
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

function loadIgnore() {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'related-ignore.json'), 'utf8')); } catch { return []; }
}

/** --explain: each check's related set, with the chain that pulled each file in. */
function explainChecks(selected, pluginDir, ignore) {
  const out = [];
  for (const { card, check } of selected) {
    const via = refs.relatedSet(check, card, { pluginDir, ignore });
    out.push(`${card.id}/${check.id}  (${check.level} · ${targetLabel(check)}, ${check.type}) — ${via.size} file(s)`);
    if (!via.size && !via.globs.length) out.push('  (empty: an ai check here runs only with --release; add related_extra if it depends on plugin files)');
    for (const f of via.keys()) out.push(`  ${refs.explain(via, f).join('  ←  ')}`);
    for (const g of (card.related_extra || []).filter(e => e.includes('*'))) out.push(`  ${g}  ←  (related_extra glob)`);
    if (check.type === 'script') out.push('  + the plugin scripts the check runs (added when it runs)');
    out.push('');
  }
  return out.join('\n');
}

/** Runs a check may read, after skill + version gating. null = the check needs no runs. */
function runsFor(check, runs) {
  const skill = check.reads || (check.level === 'skill' ? check.skill : null);
  if (!skill) return null;
  let rs = runs.filter(r => r.skill === skill);
  if (check.since) rs = rs.filter(r => r.pluginVersion && cmpVersion(r.pluginVersion, check.since) >= 0);
  return { skill, runs: rs };
}

/**
 * What an ai check will do: { skip } with a reason, or { runs } to judge (newest --ai-runs).
 * Decided before anything runs so the planned judge calls can be counted (cost guard).
 */
function aiPlan(card, check, ctx) {
  if (ctx.noAi) return { skip: { verdict: 'skip', summary: 'ai checks off', reason: '--no-ai' } };
  const hit = refs.touches(refs.relatedSet(check, card, { pluginDir: ctx.pluginDir, ignore: ctx.ignore }), ctx.changed);
  if (!ctx.release && !hit.length) {
    return { skip: { verdict: 'skip', summary: 'no file behind it changed', reason: 'ai check runs when a file in its related set changed (see --explain), or with --release' } };
  }
  const sel = runsFor(check, ctx.runs);
  if (!sel) return { skip: { verdict: 'skip', summary: 'no runs to judge', reason: 'an ai check reads run files: set "reads" to a skill' } };
  if (!sel.runs.length) {
    const since = check.since ? ` at plugin ≥ ${check.since}` : '';
    return { skip: { verdict: 'skip', summary: `no ${sel.skill} runs${since}`, reason: `no ${sel.skill} runs${since}` } };
  }
  return { runs: sel.runs.slice(0, ctx.aiRuns) };
}

async function evaluateCheck(card, check, ctx) {
  if (check.type === 'ai') {
    const plan = aiPlan(card, check, ctx);
    if (plan.skip) return plan.skip;
    const per = plan.runs.map(run => judge({ card, check, run }, { model: ctx.judgeModel, runner: ctx.judgeRunner }));
    return { ...combine(per), judge_model: ctx.judgeModel };
  }
  const sel = runsFor(check, ctx.runs);
  if (sel && !sel.runs.length) {
    const since = check.since ? ` at plugin ≥ ${check.since}` : '';
    return { verdict: 'skip', summary: `no ${sel.skill} runs${since}`, reason: `no ${sel.skill} runs${since}` };
  }
  return check.fn(sel ? sel.runs : [], { pluginDir: ctx.pluginDir, cutoff: ctx.cutoff, allRuns: ctx.runs, claudeHome: ctx.claudeHome, card, check });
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
  // Template cards (applies_to) become one card per agent / skill: "agent-basics/reporter".
  let selected = expandAll(cards, pluginDir).flatMap(card => card.checks.map(check => ({ card, check })));
  const pick = args.explain || args.only;
  if (pick) {
    // card | card/check | template | template/target | template/target/check
    const parts = pick.split('/');
    selected = selected.filter(({ card, check }) => {
      const id = card.id.split('/');
      if (parts.length === 1) return card.id === parts[0] || card.template === parts[0];
      if (card.template) {
        if (parts[0] !== card.template) return false;
        if (parts.length === 2) return id[1] === parts[1] || (check.id === parts[1]);
        return id[1] === parts[1] && check.id === parts[2];
      }
      return card.id === parts[0] && check.id === parts[1] && parts.length === 2;
    });
    if (!selected.length) usage(`${args.explain ? '--explain' : '--only'} ${pick} matches no card/check`);
  }
  const ignore = loadIgnore();
  if (args.explain) {
    console.log(explainChecks(selected, pluginDir, ignore));
    process.exit(0);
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

  const ctx = {
    runs: discovered.runs, changed, release: args.release, pluginDir, ignore, claudeHome: args.claudeHome, cutoff: args.cutoff || '2026-11-05',
    noAi: args.noAi, aiRuns: args.aiRuns || 1, judgeModel: args.judgeModel || JUDGE_MODEL,
    judgeRunner: args.judgeRunner ? require(path.resolve(args.judgeRunner)) : undefined,
  };

  // Cost guard: count judge calls before making any.
  const calls = selected.filter(s => s.check.type === 'ai').reduce((n, s) => n + ((aiPlan(s.card, s.check, ctx).runs || []).length), 0);
  if (calls) {
    console.error(`evaluate: ${calls} judge call(s) planned (${ctx.judgeModel})`);
    if (calls > MAX_CALLS_WITHOUT_YES && !args.yes) usage(`${calls} judge calls planned (> ${MAX_CALLS_WITHOUT_YES}); re-run with --yes, or narrow with --only / --ai-runs`);
  }

  // Evaluate
  const results = [];
  for (const { card, check } of selected) {
    let r;
    recordScripts(new Set());
    try {
      r = await evaluateCheck(card, check, ctx);
    } catch (e) {
      r = { verdict: 'error', summary: 'check threw', reason: e.message };
    }
    recordScripts(null);
    if (!r || !['pass', 'warn', 'fail', 'info', 'skip'].includes(r.verdict) && r.verdict !== 'error') {
      r = { verdict: 'error', summary: 'check returned no valid verdict', reason: `got ${JSON.stringify(r && r.verdict)}` };
    }
    const needsReason = ['warn', 'fail', 'skip', 'error'].includes(r.verdict);
    results.push({
      card: card.id,
      card_title: card.template ? `${card.title} · ${card.target.name}` : card.title,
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
      ...(check.type === 'ai' && r.judge_model ? { judge_model: r.judge_model, cost_usd: r.cost_usd ?? null } : {}),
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
    // Informational, over ALL cards whatever --only selected; never changes the exit code.
    coverage: buildCoverage({ cards, pluginDir, runs: discovered.runs, unrecorded: discovered.unrecorded, claudeHome: args.claudeHome }),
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
