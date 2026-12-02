#!/usr/bin/env node
'use strict';
/** Unit tests for orch-tokens.js. Zero deps, plain assert. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { orchFromLines, agentsFromLines, resolveSessionJsonl, readSessionIdFromRunDir, sessionSummaryFromFile, rateFor, costFromByModel, DEFAULT_PRICING, loadPricing } = require('./orch-tokens.js');

let passed = 0;
function ok(name, fn) { fn(); passed++; console.log(`  ✓ ${name}`); }

ok('orchFromLines sums assistant usage; ignores non-assistant + agent transcripts', () => {
  const lines = [
    { type: 'user', message: { role: 'user', content: 'hi' } },              // ignored
    { type: 'assistant', message: { usage: { input_tokens: 1000, output_tokens: 200, cache_creation_input_tokens: 50, cache_read_input_tokens: 9000 } } },
    { type: 'assistant', message: { usage: { input_tokens: 400, output_tokens: 120, cache_creation_input_tokens: 10 } } },
    { type: 'assistant', message: {} },                                       // no usage → skipped
    { type: 'file-history-snapshot' },                                        // ignored
  ];
  const t = orchFromLines(lines);
  assert.strictEqual(t.input, 1400);
  assert.strictEqual(t.output, 320);
  assert.strictEqual(t.cacheCreate, 60);
  assert.strictEqual(t.cacheRead, 9000);
  assert.strictEqual(t.assistantTurns, 2);
  assert.strictEqual(t.total, 1400 + 320 + 60);   // cache-read excluded from headline
});

ok('orchFromLines tolerates junk', () => {
  assert.doesNotThrow(() => orchFromLines(null));
  assert.doesNotThrow(() => orchFromLines([null, 1, 'x', {}]));
  assert.strictEqual(orchFromLines([]).total, 0);
});

ok('resolveSessionJsonl finds {id}.jsonl under projects dir', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-'));
  const proj = path.join(tmp, 'C--demo');
  fs.mkdirSync(proj);
  fs.writeFileSync(path.join(proj, 'sess-123.jsonl'), '{}\n');
  assert.strictEqual(resolveSessionJsonl('sess-123', tmp), path.join(proj, 'sess-123.jsonl'));
  assert.strictEqual(resolveSessionJsonl('missing', tmp), null);
  fs.rmSync(tmp, { recursive: true, force: true });
});

ok('readSessionIdFromRunDir reads run_start.session_id', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orchrun-'));
  fs.writeFileSync(path.join(tmp, 'checkpoints.jsonl'),
    JSON.stringify({ event: 'run_start', session_id: 'abc-999' }) + '\n' +
    JSON.stringify({ event: 'phase_start', phase: '1' }) + '\n');
  assert.strictEqual(readSessionIdFromRunDir(tmp), 'abc-999');
  fs.rmSync(tmp, { recursive: true, force: true });
  assert.strictEqual(readSessionIdFromRunDir('/no/such/dir'), null);
});

ok('agentsFromLines pairs Agent dispatch → toolUseResult tokens/duration', () => {
  const lines = [
    { type: 'assistant', message: { content: [
      { type: 'tool_use', id: 'toolu_1', name: 'Agent', input: { subagent_type: 'spring-boot-implementer', description: 'Backend — publisher-service' } },
    ] } },
    { type: 'user', toolUseResult: { totalTokens: 51234, totalDurationMs: 90000, agentId: 'ag-1' },
      message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'done' }] } },
    // a dispatch with no result yet → excluded (no tokens)
    { type: 'assistant', message: { content: [
      { type: 'tool_use', id: 'toolu_2', name: 'Task', input: { subagent_type: 'Explore', description: 'still running' } },
    ] } },
  ];
  const agents = agentsFromLines(lines);
  assert.strictEqual(agents.length, 1);
  assert.strictEqual(agents[0].description, 'Backend — publisher-service');
  assert.strictEqual(agents[0].tokens, 51234);
  assert.strictEqual(agents[0].durationMs, 90000);
  assert.strictEqual(agents[0].agentId, 'ag-1');
});

ok('orchFromLines buckets usage per model id', () => {
  const lines = [
    { type: 'assistant', message: { model: 'claude-opus-4-6', usage: { input_tokens: 100, output_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 1000 } } },
    { type: 'assistant', message: { model: 'claude-haiku-4-5', usage: { input_tokens: 50, output_tokens: 20 } } },
    { type: 'assistant', message: { usage: { input_tokens: 7 } } },   // no model → 'unknown' bucket
  ];
  const t = orchFromLines(lines);
  assert.strictEqual(t.byModel['claude-opus-4-6'].cacheRead, 1000);
  assert.strictEqual(t.byModel['claude-haiku-4-5'].output, 20);
  assert.strictEqual(t.byModel['unknown'].input, 7);
});

ok('rateFor matches by substring; unknown model → null (unmeasured, not guessed)', () => {
  assert.strictEqual(rateFor('claude-opus-4-6', DEFAULT_PRICING).output, 25);
  assert.strictEqual(rateFor('claude-haiku-4-5-20251001', DEFAULT_PRICING).input, 1);
  assert.strictEqual(rateFor('unknown', DEFAULT_PRICING), null);
  assert.strictEqual(rateFor('', DEFAULT_PRICING), null);
});

ok('costFromByModel includes cache-read at its own rate; flags unknown models unmeasured', () => {
  // 1M of each field on opus: 5 + 25 + 6.25 + 0.5 = 36.75
  const c = costFromByModel({ 'claude-opus-4-6': { input: 1e6, output: 1e6, cacheCreate: 1e6, cacheRead: 1e6 } }, DEFAULT_PRICING);
  assert.strictEqual(c.usd, 36.75);
  assert.strictEqual(c.unmeasured, false);
  const u = costFromByModel({ mystery: { input: 1e6, output: 0, cacheCreate: 0, cacheRead: 0 } }, DEFAULT_PRICING);
  assert.strictEqual(u.unmeasured, true);
  assert.strictEqual(u.usd, 0);
});

ok('sessionSummaryFromFile attaches per-agent usage + costUSD from sub-transcripts, and run totals', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orchsum-'));
  const sess = path.join(tmp, 'sess-1.jsonl');
  const subDir = path.join(tmp, 'sess-1', 'subagents');
  fs.mkdirSync(subDir, { recursive: true });
  const sessionLines = [
    { type: 'assistant', message: { model: 'claude-opus-4-6', usage: { input_tokens: 1e6, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 2e6 } } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Agent', input: { subagent_type: 'x', description: 'measured agent' } }] } },
    { type: 'user', toolUseResult: { agentId: 'ag1' }, message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't2', name: 'Agent', input: { subagent_type: 'y', description: 'unmeasured agent' } }] } },
    { type: 'user', toolUseResult: { totalTokens: 500, agentId: 'ag-gone' }, message: { content: [{ type: 'tool_result', tool_use_id: 't2', content: 'ok' }] } },
  ];
  fs.writeFileSync(sess, sessionLines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  fs.writeFileSync(path.join(subDir, 'agent-ag1.jsonl'),
    JSON.stringify({ type: 'assistant', message: { model: 'claude-haiku-4-5', usage: { input_tokens: 1e6, output_tokens: 1e6, cache_creation_input_tokens: 0, cache_read_input_tokens: 1e6 } } }) + '\n');
  const s = sessionSummaryFromFile(sess);
  // orchestrator: opus 1M input ($5) + 2M cacheRead ($1) = $6; total excludes cacheRead
  assert.strictEqual(s.orch.costUSD, 6);
  assert.strictEqual(s.orch.total, 1e6);
  const measured = s.agents.find((a) => a.description === 'measured agent');
  // haiku 1M in ($1) + 1M out ($5) + 1M cacheRead ($0.1) = $6.1; usage carries cacheRead
  assert.strictEqual(measured.costUSD, 6.1);
  assert.strictEqual(measured.usage.cacheRead, 1e6);
  assert.strictEqual(measured.tokens, 2e6);   // input+output (cacheRead excluded from total)
  const unmeasured = s.agents.find((a) => a.description === 'unmeasured agent');
  assert.strictEqual(unmeasured.costUSD, null);  // sub-transcript absent → unmeasured, not zero
  assert.strictEqual(unmeasured.usage, undefined);
  assert.strictEqual(unmeasured.tokens, 500);    // legacy toolUseResult total still honored
  // totals: newTokens = orch 1M + measured 2M + unmeasured legacy 500
  assert.strictEqual(s.totals.newTokens, 1e6 + 2e6 + 500);
  assert.strictEqual(s.totals.cacheReadTokens, 2e6 + 1e6);
  assert.strictEqual(s.totals.costUSD, 12.1);
  assert.strictEqual(s.totals.agentsWithUsage, 1);
  assert.strictEqual(s.totals.agentsTotal, 2);
  assert.strictEqual(s.totals.orchestratorCostShare, Math.round((6 / 12.1) * 1000) / 1000);
  fs.rmSync(tmp, { recursive: true, force: true });
});

ok('rateFor knows current-generation models (fable/mythos), incl. via pricing.json', () => {
  assert.strictEqual(rateFor('claude-fable-5', DEFAULT_PRICING).input, 10);
  assert.strictEqual(rateFor('claude-mythos-5', DEFAULT_PRICING).cacheWrite, 12.5);
  const loaded = loadPricing();               // scripts/pricing.json (falls back to DEFAULT_PRICING)
  assert.strictEqual(rateFor('claude-fable-5', loaded).output, 50);
  assert.strictEqual(rateFor('claude-opus-4-6', loaded).output, 25);
});

ok('orchFromLines derives windowEstimate + rewarmFactor from the last turn', () => {
  const lines = [
    { type: 'assistant', message: { model: 'm', usage: { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 100, cache_read_input_tokens: 0 } } },
    { type: 'assistant', message: { model: 'm', usage: { input_tokens: 5, output_tokens: 5, cache_creation_input_tokens: 20, cache_read_input_tokens: 100 } } },
  ];
  const t = orchFromLines(lines);
  assert.strictEqual(t.windowEstimate, 5 + 20 + 100);          // last turn's prompt side
  assert.strictEqual(t.lastModel, 'm');
  assert.strictEqual(t.rewarmFactor, Math.round((120 / 125) * 10) / 10);
  const empty = orchFromLines([]);
  assert.strictEqual(empty.windowEstimate, 0);
  assert.strictEqual(empty.rewarmFactor, null);                // no division by zero
});

ok('sessionSummaryFromFile: unknown model → warnings + measured portion survives', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orchwarn-'));
  const sess = path.join(tmp, 'sess-2.jsonl');
  const subDir = path.join(tmp, 'sess-2', 'subagents');
  fs.mkdirSync(subDir, { recursive: true });
  const sessionLines = [
    // orchestrator on a model the rate card doesn't know
    { type: 'assistant', message: { model: 'claude-futuremodel-9', usage: { input_tokens: 1e6, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Agent', input: { subagent_type: 'x', description: 'priced agent' } }] } },
    { type: 'user', toolUseResult: { agentId: 'ag1' }, message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } },
  ];
  fs.writeFileSync(sess, sessionLines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  fs.writeFileSync(path.join(subDir, 'agent-ag1.jsonl'),
    JSON.stringify({ type: 'assistant', message: { model: 'claude-haiku-4-5', usage: { input_tokens: 1e6, output_tokens: 1e6, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } }) + '\n');
  const s = sessionSummaryFromFile(sess);
  assert.strictEqual(s.orch.costUSD, null);                    // unmeasured, never guessed
  assert.strictEqual(s.totals.costUSD, null);                  // full total stays honest
  assert.strictEqual(s.totals.measuredCostUSD, 6);             // haiku agent: $1 + $5 — not blanked
  assert.deepStrictEqual(s.totals.unmeasuredModels, ['claude-futuremodel-9']);
  assert.strictEqual(s.warnings.length, 1);
  assert.ok(s.warnings[0].includes('claude-futuremodel-9'));
  assert.ok(s.warnings[0].includes('pricing.json'));
  fs.rmSync(tmp, { recursive: true, force: true });
});

ok('sessionSummaryFromFile: fully-priced run has empty warnings and matching totals', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orchok-'));
  const sess = path.join(tmp, 'sess-3.jsonl');
  fs.writeFileSync(sess, JSON.stringify(
    { type: 'assistant', message: { model: 'claude-fable-5', usage: { input_tokens: 1e6, output_tokens: 1e6, cache_creation_input_tokens: 1e6, cache_read_input_tokens: 1e6 } } }) + '\n');
  const s = sessionSummaryFromFile(sess);
  // fable: 10 + 50 + 12.5 + 1 = 73.5
  assert.strictEqual(s.orch.costUSD, 73.5);
  assert.strictEqual(s.totals.costUSD, 73.5);
  assert.strictEqual(s.totals.measuredCostUSD, 73.5);
  assert.deepStrictEqual(s.totals.unmeasuredModels, []);
  assert.deepStrictEqual(s.warnings, []);
  assert.strictEqual(s.orch.windowEstimate, 3e6);              // in + cacheWrite + cacheRead of the only turn
  assert.strictEqual(s.orch.rewarmFactor, Math.round((1e6 / 3e6) * 10) / 10);
  fs.rmSync(tmp, { recursive: true, force: true });
});

// -------- per-run scoping + stats-cache staleness (#107 §3) --------
const { readRunWindow, clipLines, statsCacheStaleness } = require('./orch-tokens.js');
const { spawnSync } = require('child_process');

const turn = (ts, input) => ({ type: 'assistant', timestamp: ts, message: { model: 'claude-fable-5', usage: { input_tokens: input, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } });
function writeRun(dir, events) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'checkpoints.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
}

ok('readRunWindow: run_start → run_end; open end when run_end absent (EC-2)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orchwin-'));
  writeRun(path.join(tmp, 'a'), [
    { event: 'run_start', ts: '2026-12-01T10:00:00Z', session_id: 's' },
    { event: 'phase_start', ts: '2026-12-01T10:05:00Z' },
    { event: 'run_end', ts: '2026-12-01T11:00:00Z' },
  ]);
  writeRun(path.join(tmp, 'b'), [{ event: 'run_start', ts: '2026-12-01T12:00:00Z' }]);
  assert.deepStrictEqual(readRunWindow(path.join(tmp, 'a')), { start: '2026-12-01T10:00:00Z', end: '2026-12-01T11:00:00Z' });
  assert.deepStrictEqual(readRunWindow(path.join(tmp, 'b')), { start: '2026-12-01T12:00:00Z', end: null });
  assert.deepStrictEqual(readRunWindow('/no/such'), { start: null, end: null });
  fs.rmSync(tmp, { recursive: true, force: true });
});

ok('clipLines drops out-of-window lines, keeps untimestamped ones (EC-3)', () => {
  const lines = [turn('2026-12-01T09:00:00Z', 1), turn('2026-12-01T10:30:00Z', 2), { type: 'assistant', message: {} }, turn('2026-12-01T12:00:00Z', 4)];
  const r = clipLines(lines, { start: '2026-12-01T10:00:00Z', end: '2026-12-01T11:00:00Z' });
  assert.strictEqual(r.lines.length, 2);
  assert.strictEqual(r.clipped, 2);
  assert.strictEqual(clipLines(lines, null).lines.length, 4);
  assert.strictEqual(clipLines(lines, { start: '2026-12-01T10:00:00Z', end: null }).clipped, 1);
});

ok('statsCacheStaleness: stale when lastComputedDate precedes the run; null when missing (EC-4)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orchsc-'));
  const p = path.join(tmp, 'stats-cache.json');
  fs.writeFileSync(p, JSON.stringify({ lastComputedDate: '2026-11-08' }));
  assert.strictEqual(statsCacheStaleness(p, '2026-12-01T10:00:00Z').stale, true);
  assert.strictEqual(statsCacheStaleness(p, '2026-11-08T10:00:00Z').stale, false);
  assert.strictEqual(statsCacheStaleness(path.join(tmp, 'nope.json'), '2026-12-01T10:00:00Z'), null);
  fs.writeFileSync(p, '{not json');
  assert.strictEqual(statsCacheStaleness(p, '2026-12-01T10:00:00Z'), null);
  fs.rmSync(tmp, { recursive: true, force: true });
});

ok('CLI: --run-dir beats $CLAUDE_CODE_SESSION_ID; two runs in one session differ (FR-1, EC-5)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orchcli-'));
  const proj = path.join(tmp, 'projects', 'C--demo');
  fs.mkdirSync(proj, { recursive: true });
  // The run session: run A at 10:00–11:00 (input 100), run B from 12:00, still open (input 7).
  fs.writeFileSync(path.join(proj, 'run-sess.jsonl'), [turn('2026-12-01T10:30:00Z', 100), turn('2026-12-01T12:30:00Z', 7)].map((l) => JSON.stringify(l)).join('\n') + '\n');
  // The "current" session the env var points at — must NOT be measured.
  fs.writeFileSync(path.join(proj, 'live-sess.jsonl'), JSON.stringify(turn('2026-12-03T08:00:00Z', 999999)) + '\n');
  const runA = path.join(tmp, 'runA');
  const runB = path.join(tmp, 'runB');
  writeRun(runA, [{ event: 'run_start', ts: '2026-12-01T10:00:00Z', session_id: 'run-sess' }, { event: 'run_end', ts: '2026-12-01T11:00:00Z' }]);
  writeRun(runB, [{ event: 'run_start', ts: '2026-12-01T12:00:00Z', session_id: 'run-sess' }]);
  const sc = path.join(tmp, 'stats-cache.json');
  fs.writeFileSync(sc, JSON.stringify({ lastComputedDate: '2026-11-08' }));
  const env = { ...process.env, CLAUDE_CODE_SESSION_ID: 'live-sess' };
  const cli = (extra) => {
    const r = spawnSync('node', [path.join(__dirname, 'orch-tokens.js'), `--projects-dir=${path.join(tmp, 'projects')}`, `--stats-cache=${sc}`, ...extra], { encoding: 'utf8', env });
    assert.strictEqual(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const a = cli([`--run-dir=${runA}`]);
  const b = cli([`--run-dir=${runB}`]);
  assert.strictEqual(a.session, 'run-sess');
  assert.strictEqual(a.orchestrator.input, 100);
  assert.strictEqual(b.orchestrator.input, 7);
  assert.strictEqual(a.window.clipped, 1);
  // Stale stats-cache → statsCache.stale + a warning (FR-5).
  assert.strictEqual(a.statsCache.stale, true);
  assert.ok(a.warnings.some((w) => w.includes('stats-cache.json last computed 2026-11-08')));
  // --no-clip measures the whole run session (FR-4).
  assert.strictEqual(cli([`--run-dir=${runA}`, '--no-clip']).orchestrator.input, 107);
  // Explicit --session wins over the run dir's session; the window still clips (EC-6).
  const e = cli([`--run-dir=${runA}`, '--session=live-sess']);
  assert.strictEqual(e.session, 'live-sess');
  assert.strictEqual(e.orchestrator.input, 0);
  // No session_id in the run dir → falls back to the env var (EC-1).
  const runC = path.join(tmp, 'runC');
  writeRun(runC, [{ event: 'run_start', ts: '2026-12-03T07:00:00Z' }]);
  assert.strictEqual(cli([`--run-dir=${runC}`]).orchestrator.input, 999999);
  // A finished legacy run (no session_id) must exit 1, never measure the live session.
  const runD = path.join(tmp, 'runD');
  writeRun(runD, [{ event: 'run_start', ts: '2026-11-01T07:00:00Z' }, { event: 'run_end', ts: '2026-11-01T08:00:00Z' }]);
  const rd = spawnSync('node', [path.join(__dirname, 'orch-tokens.js'), `--projects-dir=${path.join(tmp, 'projects')}`, `--run-dir=${runD}`], { encoding: 'utf8', env });
  assert.strictEqual(rd.status, 1);
  fs.rmSync(tmp, { recursive: true, force: true });
});

// -------- resumed runs (sessions recorded on the resume phase_start) --------
const { readRunSegments } = require('./orch-tokens.js');

ok('readRunSegments: new session on resume, pause/resume in same session, open tail', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orchseg-'));
  writeRun(path.join(tmp, 'r'), [
    { event: 'run_start', ts: '2026-12-01T10:00:00Z', session_id: 'S1' },
    { event: 'phase_start', ts: '2026-12-01T10:01:00Z' },
    { event: 'run_end', ts: '2026-12-01T11:00:00Z', status: 'resumed_later' },
    { event: 'phase_start', ts: '2026-12-02T09:00:00Z', session_id: 'S2' },   // resumed in a new session
    { event: 'phase_end', ts: '2026-12-02T09:30:00Z' },
    { event: 'run_end', ts: '2026-12-02T10:00:00Z', status: 'resumed_later' },
    { event: 'phase_start', ts: '2026-12-02T15:00:00Z' },                    // resumed again, same session
  ]);
  assert.deepStrictEqual(readRunSegments(path.join(tmp, 'r')), [
    { session: 'S1', start: '2026-12-01T10:00:00Z', end: '2026-12-01T11:00:00Z' },
    { session: 'S2', start: '2026-12-02T09:00:00Z', end: '2026-12-02T10:00:00Z' },
    { session: 'S2', start: '2026-12-02T15:00:00Z', end: null },
  ]);
  // Still running after a resumed_later → overall window stays open.
  assert.deepStrictEqual(readRunWindow(path.join(tmp, 'r')), { start: '2026-12-01T10:00:00Z', end: null });
  // A session switch without a pause still splits the segment.
  writeRun(path.join(tmp, 's'), [
    { event: 'run_start', ts: '2026-12-01T10:00:00Z', session_id: 'S1' },
    { event: 'phase_end', ts: '2026-12-01T10:20:00Z' },
    { event: 'phase_start', ts: '2026-12-01T12:00:00Z', session_id: 'S2' },
    { event: 'run_end', ts: '2026-12-01T13:00:00Z', status: 'completed' },
  ]);
  assert.deepStrictEqual(readRunSegments(path.join(tmp, 's')), [
    { session: 'S1', start: '2026-12-01T10:00:00Z', end: '2026-12-01T10:20:00Z' },
    { session: 'S2', start: '2026-12-01T12:00:00Z', end: '2026-12-01T13:00:00Z' },
  ]);
  fs.rmSync(tmp, { recursive: true, force: true });
});

ok('CLI: a run resumed in a new session counts both sessions; --window reads the current one', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orchres-'));
  const proj = path.join(tmp, 'projects', 'C--demo');
  fs.mkdirSync(proj, { recursive: true });
  const w = (name, lines) => fs.writeFileSync(path.join(proj, name + '.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  // S1: 100 inside the run, 5000 of unrelated work after the pause.
  w('S1', [turn('2026-12-01T10:30:00Z', 100), turn('2026-12-01T18:00:00Z', 5000)]);
  // S2: 3000 of unrelated work before the resume, 20 inside it.
  w('S2', [turn('2026-12-02T08:00:00Z', 3000), turn('2026-12-02T09:10:00Z', 20)]);
  w('LIVE', [turn('2026-12-03T08:00:00Z', 999999)]);
  const run = path.join(tmp, 'run');
  writeRun(run, [
    { event: 'run_start', ts: '2026-12-01T10:00:00Z', session_id: 'S1' },
    { event: 'run_end', ts: '2026-12-01T11:00:00Z', status: 'resumed_later' },
    { event: 'phase_start', ts: '2026-12-02T09:00:00Z', session_id: 'S2' },
    { event: 'run_end', ts: '2026-12-02T10:00:00Z', status: 'completed' },
  ]);
  const env = { ...process.env, CLAUDE_CODE_SESSION_ID: 'LIVE' };
  const cli = (extra) => {
    const r = spawnSync('node', [path.join(__dirname, 'orch-tokens.js'), `--projects-dir=${path.join(tmp, 'projects')}`, ...extra], { encoding: 'utf8', env });
    assert.strictEqual(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const out = cli([`--run-dir=${run}`]);
  assert.strictEqual(out.orchestrator.input, 120);                  // 100 (S1) + 20 (S2), nothing else
  assert.deepStrictEqual(out.sessions.map((s) => s.session), ['S1', 'S2']);
  assert.strictEqual(out.window.clipped, 2);
  assert.strictEqual(cli([`--run-dir=${run}`, '--window']).windowTokens, 20);   // current = S2
  assert.strictEqual(cli([`--run-dir=${run}`, '--no-clip']).orchestrator.input, 8120);

  // Paused, then resumed in the SAME session and still running: the resumed work counts
  // (v1.26.2 cut the window at the resumed_later run_end).
  const same = path.join(tmp, 'same');
  w('S3', [turn('2026-12-01T10:30:00Z', 7), turn('2026-12-01T14:00:00Z', 400), turn('2026-12-01T16:00:00Z', 9)]);
  writeRun(same, [
    { event: 'run_start', ts: '2026-12-01T10:00:00Z', session_id: 'S3' },
    { event: 'run_end', ts: '2026-12-01T11:00:00Z', status: 'resumed_later' },
    { event: 'phase_start', ts: '2026-12-01T15:00:00Z' },
  ]);
  assert.strictEqual(cli([`--run-dir=${same}`]).orchestrator.input, 16);   // 7 + 9; the 400 in the pause is excluded

  // A segment whose session transcript is gone: the rest is measured, with a warning.
  const gone = path.join(tmp, 'gone');
  writeRun(gone, [
    { event: 'run_start', ts: '2026-12-01T10:00:00Z', session_id: 'MISSING' },
    { event: 'run_end', ts: '2026-12-01T11:00:00Z', status: 'resumed_later' },
    { event: 'phase_start', ts: '2026-12-02T09:00:00Z', session_id: 'S2' },
    { event: 'run_end', ts: '2026-12-02T10:00:00Z', status: 'completed' },
  ]);
  const g = cli([`--run-dir=${gone}`]);
  assert.strictEqual(g.orchestrator.input, 20);
  assert.ok(g.warnings.some((x) => x.includes('session MISSING') && x.includes('unmeasured')));
  fs.rmSync(tmp, { recursive: true, force: true });
});

console.log(`\n${passed} tests passed.`);
