/**
 * Template card skill-basics (applies_to: skills). One copy per skills/x/SKILL.md;
 * each copy reads that skill's runs. Evidence: the runs' checkpoints.jsonl.
 */

const { readEvents } = require('../../lib/runs');

const DAY = 24 * 3600 * 1000;
const MAX_RUNS = 30;

// ---- phases-closed ----

/** events: one run's checkpoint events → phase ids that started but never ended. */
function openPhases(events) {
  const open = new Map();
  for (const e of events) {
    if (e.event === 'phase_start') open.set(String(e.phase), (open.get(String(e.phase)) || 0) + 1);
    if (e.event === 'phase_end') {
      const k = String(e.phase);
      if (open.get(k)) open.set(k, open.get(k) - 1);
    }
  }
  return [...open].filter(([, n]) => n > 0).map(([p]) => p);
}

/** items: [{ id, open: [phase] }] for finished runs. */
function judgePhases(items) {
  if (!items.length) return { verdict: 'skip', summary: 'no finished run', reason: 'needs a finished run (run_end)' };
  const bad = items.filter(i => i.open.length);
  if (bad.length) return { verdict: 'warn', summary: `${bad.length} of ${items.length} finished run(s) left a phase open`, reason: 'phase_start without phase_end', evidence: bad.map(i => `${i.id}: phase ${i.open.join(', ')}`).slice(0, 10) };
  return { verdict: 'pass', summary: `${items.length} finished run(s), every phase closed`, evidence: items.map(i => i.id).slice(0, 5) };
}

// ---- gates-answered ----

/** events → number of gate_open with no gate_close after it (closes match the latest open). */
function openGates(events) {
  let open = 0;
  for (const e of events) {
    if (e.event === 'gate_open') open++;
    if (e.event === 'gate_close' && open > 0) open--;
  }
  return open;
}

function judgeGates(items) {
  if (!items.length) return { verdict: 'skip', summary: 'no finished run', reason: 'needs a finished run (run_end)' };
  const withGates = items.filter(i => i.gates > 0);
  const bad = items.filter(i => i.open > 0);
  if (bad.length) return { verdict: 'warn', summary: `${bad.length} of ${items.length} finished run(s) left a gate unanswered`, reason: 'gate_open without gate_close', evidence: bad.map(i => `${i.id}: ${i.open} open gate(s)`).slice(0, 10) };
  if (!withGates.length) return { verdict: 'info', summary: `${items.length} finished run(s), no gates recorded`, evidence: items.map(i => i.id).slice(0, 5) };
  return { verdict: 'pass', summary: `${withGates.length} run(s) with gates, all answered`, evidence: withGates.map(i => `${i.id}: ${i.gates} gate(s)`).slice(0, 5) };
}

// ---- run-ended ----

/** items: [{ id, finished, last (ms) }], now (ms). */
function judgeEnded(items, now) {
  if (!items.length) return { verdict: 'skip', summary: 'no runs', reason: 'no runs of this skill' };
  const abandoned = items.filter(i => !i.finished && i.last !== null && now - i.last > 2 * DAY);
  const open = items.filter(i => !i.finished && !abandoned.includes(i));
  if (abandoned.length) return { verdict: 'warn', summary: `${abandoned.length} of ${items.length} run(s) never ended`, reason: 'no run_end and no event for more than 2 days', evidence: abandoned.map(i => i.id).slice(0, 10) };
  if (open.length) return { verdict: 'info', summary: `${open.length} run(s) still open`, evidence: open.map(i => i.id).slice(0, 5) };
  return { verdict: 'pass', summary: `${items.length} run(s), all ended`, evidence: items.map(i => i.id).slice(0, 5) };
}

// ---- wrappers ----

const latest = runs => runs.slice(0, MAX_RUNS);

async function phasesClosed(runs) {
  return judgePhases(latest(runs).filter(r => r.finished).map(r => ({ id: r.id, open: openPhases(readEvents(r)) })));
}

async function gatesAnswered(runs) {
  return judgeGates(latest(runs).filter(r => r.finished).map(r => {
    const ev = readEvents(r);
    return { id: r.id, gates: ev.filter(e => e.event === 'gate_open').length, open: openGates(ev) };
  }));
}

async function runEnded(runs) {
  return judgeEnded(latest(runs).map(r => {
    const ts = readEvents(r).map(e => Date.parse(e.ts)).filter(n => !Number.isNaN(n));
    return { id: r.id, finished: r.finished, last: ts.length ? Math.max(...ts) : null };
  }), Date.now());
}

module.exports = { phasesClosed, gatesAnswered, runEnded, openPhases, openGates, judgePhases, judgeGates, judgeEnded };
