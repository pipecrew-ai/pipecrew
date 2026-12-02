#!/usr/bin/env node
// Tests for memory-numbers.js — real temp git repos (bare origin + clone + PR branches).
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const mn = require('./memory-numbers');

const SCRIPT = path.join(__dirname, 'memory-numbers.js');
let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.message}`); }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'memnum-'));
function sh(cwd, args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}
function write(dir, rel, text) {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
}
const platform = (items) => `# Platform\n\n## Overview\n\n1. **Not a pattern** — overview list.\n\n## Established Patterns (all agents must know these)\n\n${items.map((t, i) => `${i + 1}. **${t}** — detail.`).join('\n')}\n\n## Other\n\n9. **Not a pattern either**\n`;
const checklist = (items) => `# Cross-repo checklist\n\n${items.map((t, i) => `${i + 1}. **${t}.**\n   detail`).join('\n')}\n`;

// origin: ADR-001, ADR-002; patterns 1-2; gaps 1-2
const origin = path.join(tmp, 'origin.git');
sh(tmp, ['init', '-q', '--bare', '-b', 'main', origin]);
const seed = path.join(tmp, 'seed');
sh(tmp, ['clone', '-q', origin, seed]);
sh(seed, ['config', 'user.email', 't@t']); sh(seed, ['config', 'user.name', 't']);
write(seed, 'context/adrs/ADR-001-alpha.md', '# a');
write(seed, 'context/adrs/ADR-002-beta.md', '# b');
write(seed, 'context/adrs/INDEX.md', '- ADR-001\n');
write(seed, 'context/platform.md', platform(['Pattern A', 'Pattern B']));
write(seed, 'context/cross-repo-checklist.md', checklist(['Gap A', 'Gap B']));
sh(seed, ['add', '-A']); sh(seed, ['commit', '-q', '-m', 'base']); sh(seed, ['push', '-q', 'origin', 'main']);

// open PR #7 claims ADR-003, pattern 3, gap 3
sh(seed, ['checkout', '-q', '-b', 'memory/learn-aaa']);
write(seed, 'context/adrs/ADR-003-gamma.md', '# c');
write(seed, 'context/platform.md', platform(['Pattern A', 'Pattern B', 'Pattern from PR']));
write(seed, 'context/cross-repo-checklist.md', checklist(['Gap A', 'Gap B', 'Gap from PR']));
sh(seed, ['add', '-A']); sh(seed, ['commit', '-q', '-m', 'pr7']); sh(seed, ['push', '-q', 'origin', 'memory/learn-aaa']);
sh(seed, ['checkout', '-q', 'main']);
const prsFile = path.join(tmp, 'prs.json');
fs.writeFileSync(prsFile, JSON.stringify([{ number: 7, headRefName: 'memory/learn-aaa', url: 'u7' }]));

// the workspace clone (local main == origin/main, like after a PR-mode sync)
const ws = path.join(tmp, 'ws');
sh(tmp, ['clone', '-q', origin, ws]);

console.log('memory-numbers.js');

test('parsers: only Established Patterns items count; ADR filenames; checklist items', () => {
  const x = mn.extract({ adrNames: ['ADR-004-x.md', 'INDEX.md', 'notes.md'], platform: platform(['P1', 'P2']), checklist: checklist(['G1']) });
  assert.deepStrictEqual(x.adr, [{ num: 4, key: 'x' }]);
  assert.deepStrictEqual(x.pattern.map((p) => p.num), [1, 2]);
  assert.strictEqual(x.pattern[0].key, 'p1');
  assert.deepStrictEqual(x.gap.map((g) => g.num), [1]);
  assert.deepStrictEqual(mn.extract({ adrNames: [], platform: '# no section', checklist: '' }).pattern, []);
});

test('next numbers skip what open PRs already claim (EC-1)', () => {
  const r = mn.collect(ws, { prsFile });
  assert.strictEqual(r.main.adr, 2);
  assert.deepStrictEqual(r.open_prs[0].claims.adr.map((c) => c.num), [3]);
  assert.strictEqual(r.next.adr, 4);
  assert.strictEqual(r.next.adr_id, 'ADR-004');
  assert.strictEqual(r.next.pattern, 4);
  assert.strictEqual(r.next.gap, 4);
  assert.strictEqual(r.collisions.length, 0);
  assert.strictEqual(r.degraded, false);
});

test('local additions colliding with an open PR are reported; --check exits 3 (EC-2)', () => {
  write(ws, 'context/adrs/ADR-003-delta.md', '# d');
  write(ws, 'context/platform.md', platform(['Pattern A', 'Pattern B', 'Pattern from this run']));
  const r = mn.collect(ws, { prsFile });
  const kinds = r.collisions.map((c) => `${c.kind}:${c.num}:${c.with}`).sort();
  assert.deepStrictEqual(kinds, ['adr:3:PR #7', 'pattern:3:PR #7']);
  const cli = spawnSync('node', [SCRIPT, ws, '--check', `--prs=${prsFile}`], { encoding: 'utf8' });
  assert.strictEqual(cli.status, 3, cli.stdout + cli.stderr);
  assert.match(cli.stdout, /COLLISION adr 3/);
  fs.rmSync(path.join(ws, 'context/adrs/ADR-003-delta.md'));
  sh(ws, ['checkout', '-q', '--', 'context/platform.md']);
});

test('same-number ADR with a different slug than main is a silent clash (EC-3)', () => {
  write(ws, 'context/adrs/ADR-002-other.md', '# x');
  const r = mn.collect(ws, { prsFile });
  assert.ok(r.collisions.some((c) => c.kind === 'adr' && c.num === 2 && c.with === 'main'), JSON.stringify(r.collisions));
  fs.rmSync(path.join(ws, 'context/adrs/ADR-002-other.md'));
});

test('editing an existing pattern is not a claim; correctly numbered additions pass --check (EC-4)', () => {
  const text = platform(['Pattern A reworded', 'Pattern B']).replace('2. **Pattern B** — detail.', '2. **Pattern B** — detail.\n4. **Pattern from this run** — detail.');
  write(ws, 'context/platform.md', text);
  write(ws, 'context/adrs/ADR-004-epsilon.md', '# e');
  const r = mn.collect(ws, { prsFile });
  assert.strictEqual(r.collisions.length, 0, JSON.stringify(r.collisions));
  assert.deepStrictEqual(r.local_additions.pattern.map((p) => p.num), [4]);
  assert.strictEqual(r.next.pattern, 5);
  assert.strictEqual(r.next.adr, 5);
});

test('gh unavailable / no PR list → degraded, next from main + local only (EC-5)', () => {
  sh(ws, ['checkout', '-q', '--', 'context/platform.md']);
  fs.rmSync(path.join(ws, 'context/adrs/ADR-004-epsilon.md'));
  const r = mn.collect(ws, { fetch: false });
  assert.strictEqual(r.degraded, true);
  assert.strictEqual(r.next.adr, 3);
  const cli = spawnSync('node', [SCRIPT, ws, '--no-fetch', '--json'], { encoding: 'utf8' });
  assert.strictEqual(cli.status, 0);
  assert.strictEqual(JSON.parse(cli.stdout).next.adr_id, 'ADR-003');
});

test('usage errors exit 2', () => {
  assert.strictEqual(spawnSync('node', [SCRIPT], { encoding: 'utf8' }).status, 2);
  const notRepo = path.join(tmp, 'plain'); fs.mkdirSync(notRepo);
  assert.strictEqual(spawnSync('node', [SCRIPT, notRepo], { encoding: 'utf8' }).status, 2);
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
