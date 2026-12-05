/**
 * Card token-report-per-run. Re-runs today's scripts/orch-tokens.js over real runs.
 * Each check = a pure judge function (unit-tested offline) + a thin shell-out wrapper.
 */

const { runScript, scriptMissing } = require('../../lib/exec');

const sameInstant = (a, b) => !!a && !!b && Date.parse(a) === Date.parse(b);

function tokens(ctx, run) {
  const r = runScript(ctx.pluginDir, 'orch-tokens', [`--run-dir=${run.dir}`]);
  if (r.missing) return { missing: true };
  if (!r.json) throw new Error(`orch-tokens.js gave no JSON for ${run.id} (exit ${r.code}): ${r.stderr.trim().split('\n').pop()}`);
  return { json: r.json };
}

// ---- totals-differ (A1) ----

/** items: [{ id, total, windowStart, runTs }] */
function judgeTotals(items) {
  const evidence = items.map(i => `${i.id}: orchestrator total ${i.total}, window start ${i.windowStart}`);
  const badWindow = items.filter(i => !sameInstant(i.windowStart, i.runTs));
  if (badWindow.length) {
    return { verdict: 'fail', summary: 'window does not start at run_start', reason: `window start ≠ run_start.ts for ${badWindow.map(i => i.id).join(', ')}`, evidence };
  }
  const distinct = new Set(items.map(i => i.total)).size;
  if (distinct === 1) {
    return { verdict: 'fail', summary: `all ${items.length} runs report ${items[0].total}`, reason: 'every run shows the same total — the session is not clipped to the run', evidence };
  }
  return { verdict: 'pass', summary: `${items.length} runs, ${distinct} different totals`, evidence };
}

async function totalsDiffer(runs, ctx) {
  const pick = runs.filter(r => r.finished).slice(0, 3);
  if (pick.length < 2) return { verdict: 'skip', summary: `${pick.length} finished run(s)`, reason: 'needs 2 finished runs to compare' };
  const items = [];
  for (const run of pick) {
    const t = tokens(ctx, run);
    if (t.missing) return scriptMissing('orch-tokens');
    items.push({ id: run.id, total: t.json.orchestrator && t.json.orchestrator.total, windowStart: t.json.window && t.json.window.start, runTs: run.ts });
  }
  return judgeTotals(items);
}

// ---- resumed-sessions (A3) ----

function judgeSessions(id, expected, reported) {
  const evidence = [`${id}: ${expected} session ids in checkpoints, orch-tokens sessions[] = ${reported}`];
  if (reported === expected) return { verdict: 'pass', summary: `resumed run counts all ${expected} sessions`, evidence };
  return { verdict: 'fail', summary: `${reported} of ${expected} sessions counted`, reason: `resumed run ${id}: sessions[] has ${reported}, checkpoints have ${expected}`, evidence };
}

async function resumedSessions(runs, ctx) {
  const run = runs.find(r => r.sessions > 1);
  if (!run) return { verdict: 'skip', summary: 'no resumed run', reason: 'no run with more than one session id' };
  const t = tokens(ctx, run);
  if (t.missing) return scriptMissing('orch-tokens');
  return judgeSessions(run.id, run.sessions, (t.json.sessions || []).length);
}

// ---- stale-cache-flagged (A2) ----

function judgeStale(id, runTs, statsCache) {
  if (!statsCache || !statsCache.lastComputedDate) {
    return { verdict: 'skip', summary: 'no stats cache', reason: 'stats-cache.json not found on this machine' };
  }
  const old = statsCache.lastComputedDate < String(runTs || '').slice(0, 10);
  const evidence = [`${id}: lastComputedDate ${statsCache.lastComputedDate}, run ${String(runTs).slice(0, 10)}, stale=${statsCache.stale}`];
  if (old === !!statsCache.stale) {
    return { verdict: 'pass', summary: old ? 'stale cache flagged' : 'cache is current, not flagged', evidence };
  }
  return { verdict: 'fail', summary: old ? 'stale cache NOT flagged' : 'current cache flagged as stale', reason: `stale=${statsCache.stale} but lastComputedDate ${statsCache.lastComputedDate} vs run ${String(runTs).slice(0, 10)}`, evidence };
}

async function staleCacheFlagged(runs, ctx) {
  const run = runs[0];
  const t = tokens(ctx, run);
  if (t.missing) return scriptMissing('orch-tokens');
  return judgeStale(run.id, run.ts, t.json.statsCache);
}

module.exports = { totalsDiffer, resumedSessions, staleCacheFlagged, judgeTotals, judgeSessions, judgeStale };
