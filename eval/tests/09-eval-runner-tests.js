#!/usr/bin/env node
/**
 * Layer 2 — the evaluation runner's own tests (eval/evaluate.test.js, eval/lib/*.test.js and
 * eval/rehearsal/run.test.js)
 * pass. Keeps the card runner inside the free pre-push gate (ADR-006).
 */

const LAYER = 2;
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const EVAL = path.resolve(__dirname, '..');
const files = [path.join(EVAL, 'evaluate.test.js'),
  ...fs.readdirSync(path.join(EVAL, 'lib')).filter(f => f.endsWith('.test.js')).sort().map(f => path.join(EVAL, 'lib', f)),
  path.join(EVAL, 'rehearsal', 'run.test.js')];

let passed = 0, failed = 0;
for (const f of files) {
  const r = spawnSync(process.execPath, [f], { encoding: 'utf8', timeout: 300000 });
  const rel = path.relative(EVAL, f).replace(/\\/g, '/');
  const last = (r.stdout || '').trim().split(/\r?\n/).pop();
  if (r.status === 0) { console.log(`  ok  ${rel} — ${last}`); passed++; }
  else { console.error(`  FAIL ${rel} (exit ${r.status})\n       ${last}\n       ${(r.stderr || '').trim().split(/\r?\n/).slice(0, 6).join('\n       ')}`); failed++; }
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
