#!/usr/bin/env node
/**
 * Change-evaluation runner (plugin-development tool — NOT a shipped user skill).
 *
 * Answers, for a change to the plugin itself: is it cheaper/faster, is the output
 * still correct, did anything break? It does this by running a folder of
 * "evaluator cards" (eval/evaluators/*.js) and printing a verdict table.
 *
 * Two kinds of card (each declares its own `kind`):
 *   - `script` — pure deterministic check. Run directly here. (cost, faithfulness)
 *   - `agent`  — a quality judgment with no ground truth; the card shells out to
 *                `claude -p` itself. The runner treats it like any other card —
 *                it just calls run(ctx) and collects the result. (none yet)
 *
 * The runner is deliberately dumb: discover cards → decide which apply → run each →
 * collect → print. All real judgment lives INSIDE the cards, never here.
 *
 * Usage:
 *   node eval/evaluate.js --deliver-runs <parentDir> [--deliver-runs <dir> ...] \
 *        [--cutoff YYYY-MM-DD] [--only <cardName>] [--changed <file> ...]
 *
 *   --deliver-runs  a directory that contains run subdirs (e.g. {ws}/{slug}/runs/deliver).
 *                   Repeatable — pass one per workspace.
 *   --cutoff        date that splits "before" from "after" (default: 2026-11-05, the
 *                   v1.23.0 release). Runs dated < cutoff = before, >= cutoff = after.
 *   --only          run just the named card.
 *   --changed       a changed file path (repeatable). When given, only cards whose
 *                   `watches` matches a changed file run (the always-on cards always run).
 *                   When omitted, every card runs.
 *
 * Exit codes: 0 = no card returned `fail` (and none errored) · 1 = a card failed or errored
 *             · 2 = usage error.
 *
 * Zero dependencies — pure Node stdlib.
 */

const fs = require('fs');
const path = require('path');

function parseArgs(argv) {
  const out = { deliverRuns: [], changed: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--deliver-runs') out.deliverRuns.push(argv[++i]);
    else if (a === '--changed') out.changed.push(argv[++i]);
    else if (a === '--cutoff') out.cutoff = argv[++i];
    else if (a === '--only') out.only = argv[++i];
    else if (a === '--evaluators-dir') out.evaluatorsDir = argv[++i];
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const evaluatorsDir = args.evaluatorsDir || path.join(__dirname, 'evaluators');
const cutoff = args.cutoff || '2026-11-05';

// ---- resolve run dirs from the --deliver-runs parents ----
const runDirs = [];
for (const parent of args.deliverRuns) {
  let entries;
  try {
    entries = fs.readdirSync(parent, { withFileTypes: true });
  } catch (e) {
    console.error(`evaluate: cannot read --deliver-runs ${parent} (${e.message})`);
    process.exit(2);
  }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const dir = path.join(parent, e.name);
    if (fs.existsSync(path.join(dir, 'checkpoints.jsonl'))) runDirs.push(dir);
  }
}

// ---- load cards ----
function loadCards() {
  let files;
  try {
    files = fs.readdirSync(evaluatorsDir).filter(f => f.endsWith('.js') && !f.endsWith('.test.js'));
  } catch (e) {
    console.error(`evaluate: cannot read evaluators dir ${evaluatorsDir} (${e.message})`);
    process.exit(2);
  }
  const cards = [];
  for (const f of files) {
    const card = require(path.join(evaluatorsDir, f));
    if (!card || !card.name || !card.kind || typeof card.run !== 'function') {
      console.error(`evaluate: ${f} is not a valid card (needs name, kind, run())`);
      process.exit(2);
    }
    cards.push(card);
  }
  return cards;
}

function applies(card) {
  if (args.only) return card.name === args.only;
  if (!args.changed.length) return true; // no change context → run everything
  const watches = card.watches || [];
  if (watches.includes('**')) return true; // always-on
  return args.changed.some(c => watches.some(w => c.includes(w)));
}

// ---- run ----
(async () => {
  const cards = loadCards().filter(applies);
  const ctx = { runDirs, cutoff, pluginDir: path.join(__dirname, '..'), args };
  const results = [];

  for (const card of cards) {
    try {
      const r = await card.run(ctx);
      results.push({ name: card.name, kind: card.kind, ...r });
    } catch (e) {
      results.push({ name: card.name, kind: card.kind, verdict: 'error', summary: e.message });
    }
  }

  // ---- print ----
  const pad = (s, n) => (s + ' '.repeat(n)).slice(0, n);
  const ICON = { pass: 'ok ', warn: 'warn', fail: 'FAIL', info: 'info', skip: 'skip', error: 'ERR ' };
  console.log('');
  console.log(`Change evaluation — ${cards.length} card(s), ${runDirs.length} run(s), cutoff ${cutoff}`);
  console.log('─'.repeat(72));
  console.log(`${pad('Evaluator', 26)}${pad('Verdict', 8)}Summary`);
  console.log('─'.repeat(72));
  for (const r of results) {
    console.log(`${pad(r.name, 26)}${pad(ICON[r.verdict] || r.verdict, 8)}${r.summary || ''}`);
    if (r.detail) for (const line of String(r.detail).split('\n')) console.log(`${' '.repeat(34)}${line}`);
  }
  console.log('─'.repeat(72));

  const bad = results.some(r => r.verdict === 'fail' || r.verdict === 'error');
  process.exit(bad ? 1 : 0);
})();
