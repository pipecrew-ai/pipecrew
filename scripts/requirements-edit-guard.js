'use strict';
/**
 * requirements-edit-guard.js — PreToolUse guard for versioned requirements (ADR-007).
 *
 * Once a run's requirements are agreed (`outputs/phase-1-requirements.md` carries a
 * `requirements_version` header, stamped by `amend-requirements.js init`), they may only
 * change inside an edit window: `amend-requirements.js begin` opens it (marker file
 * `outputs/.requirements-edit-open`), `amend-requirements.js amend` closes it. Outside a
 * window this guard DENIES file-tool edits and shell writes to the requirements file.
 * `outputs/requirements-history/` is audit-only and is never editable by tool or shell.
 *
 * Not a run-state gate: it needs no marker in ~/.claude and is a fast no-op for any call
 * that does not touch these paths. Called from pretooluse-dispatch.js (before the
 * auto-approve branch, so auto-approve can never let a silent edit through).
 *
 * Zero dependencies — pure Node stdlib.
 */

const fs = require('fs');
const path = require('path');

const REQ_FILE = 'phase-1-requirements.md';
const HISTORY_DIR = 'requirements-history';
const WINDOW_MARKER = '.requirements-edit-open';
const FILE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit']);

const norm = (p) => String(p || '').replace(/\\/g, '/');

/** Where this path sits relative to a run: { kind: 'req'|'history', runDir } or null. */
function locate(p) {
  const n = norm(p);
  const parts = n.split('/');
  const base = parts[parts.length - 1];
  if (base === REQ_FILE && parts[parts.length - 2] === 'outputs') {
    return { kind: 'req', runDir: parts.slice(0, -2).join('/') || '.' };
  }
  const h = parts.lastIndexOf(HISTORY_DIR);
  if (h > 0 && parts[h - 1] === 'outputs') {
    return { kind: 'history', runDir: parts.slice(0, h - 1).join('/') || '.' };
  }
  return null;
}

function isLocked(runDir) {
  try {
    const head = fs.readFileSync(path.join(runDir, 'outputs', REQ_FILE), 'utf8').slice(0, 2000);
    return /^---\r?\n[\s\S]*?^requirements_version:\s*\d+/m.test(head);
  } catch (_) { return false; }
}

function windowOpen(runDir) {
  return fs.existsSync(path.join(runDir, 'outputs', WINDOW_MARKER));
}

function denyReasonFor(loc) {
  if (loc.kind === 'history') {
    return `requirements history is audit-only (ADR-007) — never edit ${HISTORY_DIR}/; amend-requirements.js writes it`;
  }
  if (!isLocked(loc.runDir) || windowOpen(loc.runDir)) return null;
  return 'agreed requirements are versioned (ADR-007, /deliver CRITICAL RULE 19) — open an edit window first: '
    + `node <plugin>/scripts/amend-requirements.js begin --run-dir ${loc.runDir} ; then edit, then run amend-requirements.js amend --reason "..." --source gate|review|followup`;
}

// ---------- Bash: find writes that target the requirements file or history ----------

const PATH_TOKEN = /(["']?)([^\s"'<>|;&]*(?:phase-1-requirements\.md|requirements-history\/[^\s"'<>|;&]*))\1/g;

function bashTargets(command, cwd) {
  const out = [];
  const cmd = String(command || '');
  if (!/phase-1-requirements\.md|requirements-history/.test(cmd)) return out;
  // Only PipeCrew's own scripts may write these paths from the shell.
  if (/amend-requirements\.js|split-design\.js/.test(cmd) && !/[;&|>]/.test(cmd)) return out;
  const segments = cmd.split(/&&|\|\||;|\|/);
  for (const seg of segments) {
    const tokens = [];
    let m;
    PATH_TOKEN.lastIndex = 0;
    while ((m = PATH_TOKEN.exec(seg)) !== null) tokens.push({ raw: m[2], index: m.index });
    if (!tokens.length) continue;
    const s = seg.trim();
    const writes = tokens.filter(t => {
      const before = seg.slice(0, t.index);
      if (/(^|[^0-9&>])>{1,2}\s*$/.test(before)) return true;                       // > file / >> file
      if (/\btee\b/.test(before)) return true;                                          // tee [..] file
      if (/\b(sed|perl)\s+(-\w*i\w*|--in-place)/.test(s)) return true;                 // in-place edit
      if (/\b(writeFileSync|appendFileSync|writeFile|appendFile|rmSync|unlinkSync|renameSync|copyFileSync)\b/.test(s)) return true;
      if (/^(sudo\s+)?(cp|mv|install|truncate|rm)\b/.test(s)) {
        const last = s.split(/\s+/).pop().replace(/^["']|["']$/g, '');
        return /^(sudo\s+)?(rm|truncate)\b/.test(s) || last === t.raw;
      }
      return false;
    });
    for (const t of writes) out.push(path.isAbsolute(t.raw) || /^[A-Za-z]:/.test(t.raw) ? t.raw : path.join(cwd || process.cwd(), t.raw));
  }
  return out;
}

/** payload → { deny: true, reason } or null (no decision). */
function classify(payload) {
  if (!payload || typeof payload.tool_name !== 'string') return null;
  const input = payload.tool_input || {};
  if (FILE_TOOLS.has(payload.tool_name)) {
    const loc = locate(input.file_path);
    if (!loc) return null;
    const reason = denyReasonFor(loc);
    return reason ? { deny: true, reason } : null;
  }
  if (payload.tool_name === 'Bash') {
    for (const target of bashTargets(input.command, payload.cwd)) {
      const loc = locate(target);
      if (!loc) continue;
      const reason = denyReasonFor(loc);
      if (reason) return { deny: true, reason: `${reason} (shell writes to these files are blocked)` };
    }
  }
  return null;
}

function denyOutput(reason) {
  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `pipecrew: ${reason}`,
    },
  });
}

module.exports = { classify, denyOutput, locate, bashTargets, WINDOW_MARKER };
