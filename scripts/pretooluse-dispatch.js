#!/usr/bin/env node
'use strict';
/**
 * pretooluse-dispatch.js — the SINGLE PreToolUse hook the PipeCrew plugin
 * registers (see .claude-plugin/hooks/hooks.json).
 *
 * WHY: PipeCrew has two PreToolUse concerns — the /troubleshoot read-only guard
 * (DENY) and the /deliver --auto-approve helper (ALLOW). Registering them as two
 * separate hooks meant every Bash dispatch spawned TWO node processes even when
 * idle. This dispatcher reads the hook payload ONCE and routes to the right
 * module, so a Bash call now costs ONE node process instead of two, and Edit/
 * Write still cost one.
 *
 * The two concerns are gated on mutually-exclusive markers (a /troubleshoot run
 * vs a /deliver --auto-approve run), so at most one branch ever acts. When
 * neither marker is active — the overwhelmingly common case — this is a fast
 * no-op that exits 0 and leaves normal permission flow untouched.
 *
 * The actual logic lives in the two modules (each still standalone + unit-tested);
 * this file is only the read-once + route shim.
 *
 *   troubleshoot guard  → DENY via {permissionDecision:"deny"} on stdout, exit 0 (Bash only)
 *   requirements guard   → DENY via {permissionDecision:"deny"}, always on — edits to agreed
 *                          requirements outside an amend window (requirements-edit-guard.js)
 *   explain cache calls  → ALLOW, always on, only PipeCrew's own explain-cache.js
 *                          (explain-cache-autoapprove.js)
 *   deliver auto-approve → ALLOW via {permissionDecision:"allow"} on stdout
 *   otherwise            → exit 0, no output (normal permission prompt)
 *
 * Zero dependencies — pure Node stdlib.
 */

const fs = require('fs');
const guard = require('./troubleshooter-bash-guard.js');
const autoapprove = require('./deliver-autoapprove-hook.js');
const explainCache = require('./explain-cache-autoapprove.js');
const reqGuard = require('./requirements-edit-guard.js');

// ── Read the PreToolUse payload from stdin, once ────────────────────────────
let payload;
try {
  const raw = fs.readFileSync(0, 'utf8').trim();
  if (!raw.startsWith('{')) process.exit(0);
  payload = JSON.parse(raw);
} catch (_) { process.exit(0); }

if (!payload || payload.hook_event_name !== 'PreToolUse' || typeof payload.tool_name !== 'string') process.exit(0);

// ── 1) /troubleshoot read-only guard (DENY) — Bash only, when a run is live ──
if (payload.tool_name === 'Bash' && guard.markerActive()) {
  const command = payload.tool_input && typeof payload.tool_input.command === 'string'
    ? payload.tool_input.command : '';
  const { allow, reason } = guard.classifyCommand(command);
  if (!allow) {
    // JSON deny + exit 0 blocks the call; exit 1 is a non-blocking hook error (#134).
    process.stdout.write(guard.denyOutput(reason, command));
    process.exit(0);
  }
  process.exit(0);
}

// ── 1b) Versioned-requirements guard (DENY) — always on, ADR-007 ────────────
// Runs before every ALLOW branch so auto-approve can never pass a silent edit.
{
  const res = reqGuard.classify(payload);
  if (res && res.deny) {
    process.stdout.write(reqGuard.denyOutput(res.reason));
    process.exit(0);
  }
}

// ── 2) /explain cache calls (ALLOW) — always on, only PipeCrew's own script ──
if (payload.tool_name === 'Bash') {
  const command = payload.tool_input && payload.tool_input.command;
  if (typeof command === 'string' && command.includes('explain-cache.js')) {
    const res = explainCache.classify(command);
    if (res.allow) {
      process.stdout.write(autoapprove.allowOutput(`pipecrew /explain: ${res.reason}`));
      process.exit(0);
    }
  }
}

// ── 3) /deliver --auto-approve helper (ALLOW) — when a run is active ─────────
const marker = autoapprove.activeMarker();
if (marker) {
  const res = autoapprove.classifyToolCall(payload);
  if (res.decision === 'allow') {
    process.stdout.write(autoapprove.allowOutput(
      `pipecrew /deliver auto-approve: ${res.label} (run ${marker.run_id || '?'})`));
    process.exit(0);
  }
}

// ── 4) Nothing matched (or deferred) → normal permission flow ───────────────
process.exit(0);
