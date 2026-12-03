/**
 * Evaluator card: cost (always-on, script).
 *
 * Reads each run's checkpoints.jsonl for the Phase 4.5 `plan-persist` agent_end
 * event (total_tokens / duration_ms / tool_uses) and divides by the number of
 * task files that run produced — so a big feature and a small one compare fairly
 * ("cost to make one task file"). Splits runs into before/after by the run date
 * vs ctx.cutoff and reports each group's average.
 *
 * This is the reusable brick: cost comes from the run logs for ANY change, so
 * this card is `watches: ['**']` — it runs on every evaluation.
 */

const fs = require('fs');
const path = require('path');

function readPersist(runDir) {
  const file = path.join(runDir, 'checkpoints.jsonl');
  let lines;
  try {
    lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
  } catch {
    return null;
  }
  for (const line of lines) {
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    if (ev.event === 'agent_end' && ev.stage === 'plan-persist' && ev.agent_type === 'task-planner') {
      return { total_tokens: ev.total_tokens, duration_ms: ev.duration_ms, tool_uses: ev.tool_uses };
    }
  }
  return null;
}

function countTaskFiles(runDir) {
  const tasksDir = path.join(runDir, 'tasks');
  let files;
  try {
    files = fs.readdirSync(tasksDir).filter(f => f.endsWith('.md'));
  } catch {
    return 0;
  }
  // Count only planner-produced task files (phase: "4.5"), excluding later
  // review/fix-round tasks that also land in tasks/.
  let n = 0;
  for (const f of files) {
    try {
      const head = fs.readFileSync(path.join(tasksDir, f), 'utf8').slice(0, 600);
      if (/phase:\s*"?4\.5"?/.test(head)) n++;
    } catch { /* skip */ }
  }
  return n;
}

function runDate(runDir) {
  // run dir names are {YYYY-MM-DD-HHMMSS}-{slug}; the date is the first 10 chars.
  return path.basename(runDir).slice(0, 10);
}

module.exports = {
  name: 'cost',
  kind: 'script',
  watches: ['**'], // always-on
  async run(ctx) {
    const before = [];
    const after = [];
    let skipped = 0;

    for (const dir of ctx.runDirs) {
      const persist = readPersist(dir);
      const tasks = countTaskFiles(dir);
      if (!persist || !tasks) { skipped++; continue; }
      const rec = {
        run: path.basename(dir),
        tokPerTask: persist.total_tokens / tasks,
        secPerTask: (persist.duration_ms / 1000) / tasks,
        toolsPerTask: persist.tool_uses / tasks,
        tasks,
      };
      (runDate(dir) < ctx.cutoff ? before : after).push(rec);
    }

    const avg = (arr, k) => arr.length ? Math.round(arr.reduce((s, r) => s + r[k], 0) / arr.length) : null;
    const line = (arr) => arr.length
      ? `${avg(arr, 'tokPerTask')} tok/task · ${avg(arr, 'secPerTask')}s/task · ${avg(arr, 'toolsPerTask')} tools/task  (${arr.length} run${arr.length > 1 ? 's' : ''})`
      : 'no runs';

    const detail = [
      `before (< ${ctx.cutoff}): ${line(before)}`,
      `after  (>=${ctx.cutoff}): ${line(after)}`,
      skipped ? `(${skipped} run(s) skipped — no plan-persist checkpoint or no task files)` : null,
    ].filter(Boolean).join('\n');

    let summary;
    if (before.length && after.length) {
      const drop = Math.round((1 - avg(after, 'tokPerTask') / avg(before, 'tokPerTask')) * 100);
      summary = `${avg(before, 'tokPerTask')} → ${avg(after, 'tokPerTask')} tok/task (${drop >= 0 ? drop + '% cheaper' : (-drop) + '% MORE'})`;
    } else if (before.length) {
      summary = `baseline ${avg(before, 'tokPerTask')} tok/task — no "after" runs yet (run /deliver on the new version)`;
    } else {
      summary = 'no usable runs found';
    }

    return { verdict: 'info', summary, detail };
  },
};
