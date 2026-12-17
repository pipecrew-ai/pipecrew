#!/usr/bin/env node
/** Tests for eval/lib/transcripts.js — subagent transcripts of a run. node eval/lib/transcripts.test.js */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { subagentsFor, parseDispatch } = require('./transcripts');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  ok  ${name}`); passed++; }
  catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); failed++; }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'transcripts-test-'));
const jl = rows => rows.map(r => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n') + '\n';
const user = (ts, text) => ({ type: 'user', timestamp: ts, message: { role: 'user', content: text } });
const tool = (ts, name, input) => ({ type: 'assistant', timestamp: ts, message: { content: [{ type: 'tool_use', name, input }] } });
const say = (ts, text) => ({ type: 'assistant', timestamp: ts, message: { content: [{ type: 'text', text }] } });

test('parseDispatch: prompt, tool calls, written content, final text; handback wins', () => {
  const lines = [
    user('2026-12-01T10:00:00Z', 'mode: draft\nrun_dir: /r'),
    tool('2026-12-01T10:00:01Z', 'Read', { file_path: 'a' }),
    tool('2026-12-01T10:00:02Z', 'Write', { file_path: 'b', content: '<!-- BEGIN X1 -->' }),
    say('2026-12-01T10:00:03Z', 'done'),
  ];
  const d = parseDispatch(lines, { agentType: 'pipecrew:task-planner' }, '/x/agent-1.jsonl');
  assert(d.name === 'task-planner' && d.file === 'agent-1.jsonl' && d.ts === '2026-12-01T10:00:00Z');
  assert(d.prompt.startsWith('mode: draft') && d.toolCalls.map(t => t.name).join() === 'Read,Write');
  assert(d.written.includes('BEGIN X1') && d.final === 'done');
  const h = parseDispatch([...lines, tool('2026-12-01T10:00:04Z', 'SubagentHandback', { message: 'result <!-- BEGIN R -->' })], {});
  assert(h.final === 'result <!-- BEGIN R -->', h.final);
  assert(parseDispatch([], {}).agentType === '', 'empty is fine');
});

test('parseDispatch: a call the harness refused ("No such tool available") is marked refused', () => {
  const use = (id, name) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input: {} }] } });
  const result = (id, text, isError) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content: text }] } });
  const d = parseDispatch([
    use('t1', 'Bash'), result('t1', '<tool_use_error>Error: No such tool available: Bash.</tool_use_error>', true),
    use('t2', 'Bash'), result('t2', 'Exit code 1 failed', true),
    use('t3', 'Read'), result('t3', 'file body', false),
  ], {});
  assert(d.toolCalls.map(t => t.refused).join() === 'true,false,false', JSON.stringify(d.toolCalls));
});

test('subagentsFor: finds the session under projects/, keeps dispatches inside the run window, caches', () => {
  const home = path.join(TMP, 'home');
  const sid = 'sess-1';
  const sessDir = path.join(home, 'projects', 'C--x');
  fs.mkdirSync(path.join(sessDir, sid, 'subagents'), { recursive: true });
  fs.writeFileSync(path.join(sessDir, `${sid}.jsonl`), '');
  const sub = path.join(sessDir, sid, 'subagents');
  fs.writeFileSync(path.join(sub, 'agent-in.jsonl'), jl([user('2026-12-01T10:05:00Z', 'go'), 'not json', tool('2026-12-01T10:05:01Z', 'Bash', {})]));
  fs.writeFileSync(path.join(sub, 'agent-in.meta.json'), JSON.stringify({ agentType: 'pipecrew:reporter' }));
  fs.writeFileSync(path.join(sub, 'agent-before.jsonl'), jl([user('2026-12-01T09:00:00Z', 'earlier run')]));
  fs.writeFileSync(path.join(sub, 'agent-after.jsonl'), jl([user('2026-12-01T12:00:00Z', 'later run')]));
  const runDir = path.join(TMP, 'run');
  fs.mkdirSync(runDir);
  fs.writeFileSync(path.join(runDir, 'checkpoints.jsonl'), jl([
    { ts: '2026-12-01T10:00:00Z', event: 'run_start', session_id: sid },
    { ts: '2026-12-01T11:00:00Z', event: 'run_end' },
  ]));
  const run = { id: 'r1', dir: runDir };
  const ds = subagentsFor(run, { claudeHome: home });
  assert(ds.length === 1 && ds[0].name === 'reporter' && ds[0].run === 'r1', JSON.stringify(ds.map(d => d.file)));
  assert(ds[0].toolCalls.length === 1, 'non-JSON line skipped (EC-5)');
  assert(subagentsFor(run, { claudeHome: home }) === ds, 'cached per run');
  assert(subagentsFor({ id: 'r2', dir: path.join(TMP, 'nope') }, { claudeHome: home }).length === 0, 'missing → []');
});

test('subagentsFor: nested runs in one session — each dispatch belongs to the innermost run (#136)', () => {
  const home = path.join(TMP, 'home-nested');
  const sid = 'sess-n';
  const sessDir = path.join(home, 'projects', 'C--y');
  const sub = path.join(sessDir, sid, 'subagents');
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(sessDir, `${sid}.jsonl`), '');
  fs.writeFileSync(path.join(sub, 'agent-outer.jsonl'), jl([user('2026-12-13T12:00:00Z', 'outer work')]));
  fs.writeFileSync(path.join(sub, 'agent-inner.jsonl'), jl([user('2026-12-13T16:30:00Z', 'inner review')]));
  fs.writeFileSync(path.join(sub, 'agent-after-inner.jsonl'), jl([user('2026-12-14T09:00:00Z', 'outer again')]));
  const mk = (name, rows) => {
    const d = path.join(TMP, name);
    fs.mkdirSync(d);
    fs.writeFileSync(path.join(d, 'checkpoints.jsonl'), jl(rows));
    return { id: name, dir: d };
  };
  const outer = mk('outer-tf', [{ ts: '2026-12-13T11:42:19Z', event: 'run_start', session_id: sid }, { ts: '2026-12-16T17:58:53Z', event: 'run_end' }]);
  const inner = mk('inner-dlv', [{ ts: '2026-12-13T15:55:00Z', event: 'run_start', session_id: sid }, { ts: '2026-12-13T17:42:20Z', event: 'run_end' }]);
  const other = mk('other-session', [{ ts: '2026-12-13T15:00:00Z', event: 'run_start', session_id: 'sess-zzz' }, { ts: '2026-12-13T18:00:00Z', event: 'run_end' }]);
  const all = [outer, inner, other];
  const files = (r, opts) => subagentsFor(r, { claudeHome: home, ...opts }).map(d => d.file).sort().join();
  assert(files(outer, { allRuns: all }) === 'agent-after-inner.jsonl,agent-outer.jsonl', files(outer, { allRuns: all }));
  assert(files(inner, { allRuns: all }) === 'agent-inner.jsonl', files(inner, { allRuns: all }));
  assert(files(outer) === 'agent-after-inner.jsonl,agent-inner.jsonl,agent-outer.jsonl', 'without allRuns: window only (old behaviour)');
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
