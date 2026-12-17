/**
 * Shared parsing for outputs/phase-1-requirements.md and Phase 4.5 task files (ADR-007).
 *
 * Used by assemble-task-file.js (FR/EC bodies), amend-requirements.js (versioning) and the
 * eval card requirements-versioned. Zero dependencies — pure Node stdlib.
 *
 * Requirement bullets look like:
 *   - FR-1: text
 *   - FR-14 (v2): text *(v2 2026-12-18: reason)*
 *   - FR-11 *(amended after review 2026-11-30)*: text        (legacy marker)
 * A body may continue on following lines indented by 2+ spaces.
 */

// prefix, id, tags between id and colon, first body line
const ID_LINE = /^(\s*[-*]\s*)((?:FR|EC)-\d+)((?:\s*\*?\([^)]*\)\*?)*)\s*:\s*(.*)$/;
const VERSION_ID_TAG = /\s*\(v\d+\)/g;              // " (v2)" after the id
const VERSION_MARKER = /\s*\*\(v\d+ [^)]*\)\*/g;     // "*(v2 2026-12-18: reason)*" in the body

function splitLines(text) {
  return text.split(/\r?\n/);
}

/**
 * Parse every FR/EC bullet. Returns entries in document order:
 * { id, start, end (exclusive line index), prefix, tags, body }
 * body = first line + continuation lines (trimmed) joined with '\n' — the same text the
 * assembler copies into task files.
 */
function parseRequirements(md) {
  const lines = splitLines(md);
  const entries = [];
  let cur = null;
  const close = (i) => { if (cur) { cur.end = i; entries.push(cur); cur = null; } };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = line.match(ID_LINE);
    if (m) {
      close(i);
      cur = { id: m[2], start: i, end: i + 1, prefix: m[1], tags: m[3] || '', body: m[4].trim() };
      continue;
    }
    if (cur && /^\s{2,}\S/.test(line)) {
      cur.body += '\n' + line.trim();
      continue;
    }
    close(i);
  }
  close(lines.length);
  return { lines, entries };
}

/** id → body (raw, markers kept). */
function bodyIndex(md) {
  const out = {};
  for (const e of parseRequirements(md).entries) out[e.id] = e.body;
  return out;
}

/** Body text without version markers, whitespace collapsed — what "changed" is judged on. */
function normalizeBody(body) {
  return String(body || '').replace(VERSION_MARKER, '').replace(/\s+/g, ' ').trim();
}

function stripVersionIdTag(tags) {
  return String(tags || '').replace(VERSION_ID_TAG, '');
}

// ---------- frontmatter ----------

const FM_RE = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

function getField(text, name) {
  const fm = (text.match(FM_RE) || [])[1];
  if (fm === undefined) return null;
  const m = fm.match(new RegExp(`^${name}:[ \\t]*(.*)$`, 'm'));
  return m ? m[1].trim() : null;
}

/** Set (or with value === null, remove) a frontmatter key. Creates frontmatter when absent. */
function setField(text, name, value) {
  const m = text.match(FM_RE);
  const keyRe = new RegExp(`^${name}:.*$`, 'm');
  if (!m) {
    if (value === null) return text;
    return `---\n${name}: ${value}\n---\n\n${text}`;
  }
  const eol = m[0].includes('\r\n') ? '\r\n' : '\n';
  let fm = m[1];
  if (value === null) {
    fm = fm.split(/\r?\n/).filter(l => !keyRe.test(l)).join(eol);
  } else if (keyRe.test(fm)) {
    fm = fm.replace(keyRe, `${name}: ${value}`);
  } else {
    fm = fm + eol + `${name}: ${value}`;
  }
  return `---${eol}${fm}${eol}---${eol}` + text.slice(m[0].length);
}

/** "[FR-1, EC-2]" or "FR-1, EC-2" → ['FR-1','EC-2'] */
function parseIdList(v) {
  if (!v) return [];
  return String(v).replace(/^["'\[]+|["'\]]+$/g, '').split(',').map(s => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
}

function requirementsVersion(md) {
  const v = getField(md, 'requirements_version');
  return v === null ? null : Number(v);
}

// ---------- REQUIREMENTS_INDEX ----------

function indexIds(md) {
  const m = md.match(/<!--\s*BEGIN REQUIREMENTS_INDEX\s*-->([\s\S]*?)<!--\s*END REQUIREMENTS_INDEX\s*-->/);
  if (!m) return null;
  const fence = m[1].match(/```json\s*\r?\n([\s\S]*?)\r?\n```/);
  if (!fence) return null;
  const j = JSON.parse(fence[1]);
  return [...(j.requirements || []), ...(j.edge_cases || [])].map(r => r.id);
}

// ---------- ## Changes section ----------

/** Parse "## Changes" → [{ version, changed[], added[], removed[] }] */
function parseChanges(md) {
  const out = [];
  const lines = splitLines(md);
  let inChanges = false, cur = null;
  for (const line of lines) {
    if (/^##\s+Changes\s*$/.test(line)) { inChanges = true; continue; }
    if (!inChanges) continue;
    if (/^##\s/.test(line)) break;
    const h = line.match(/^###\s+v(\d+)\b/);
    if (h) { cur = { version: Number(h[1]), changed: [], added: [], removed: [] }; out.push(cur); continue; }
    const f = cur && line.match(/^\s*[-*]\s*(Changed|Added|Removed):\s*(.*)$/);
    if (f) {
      const ids = f[2].trim() === 'none' ? [] : parseIdList(f[2]);
      cur[f[1].toLowerCase()] = ids;
    }
  }
  return out;
}

// ---------- task files ----------

/** Entries under "## Functional requirements to enforce": { id, start, end, body } */
function parseTaskRequirements(text) {
  const lines = splitLines(text);
  const start = lines.findIndex(l => /^##\s+Functional requirements to enforce\s*$/.test(l));
  if (start === -1) return { lines, entries: [] };
  const entries = [];
  let cur = null;
  const close = (i) => { if (cur) { cur.end = i; entries.push(cur); cur = null; } };
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^##\s/.test(line)) { close(i); break; }
    const m = line.match(/^- \*\*((?:FR|EC)-\d+)\*\*:\s?(.*)$/);
    if (m) { close(i); cur = { id: m[1], start: i, end: i + 1, body: m[2] }; continue; }
    if (cur && line.trim() !== '' && !/^- /.test(line)) { cur.body += '\n' + line; continue; }
    close(i);
  }
  close(lines.length);
  return { lines, entries };
}

module.exports = {
  parseRequirements, bodyIndex, normalizeBody, stripVersionIdTag,
  getField, setField, parseIdList, requirementsVersion,
  indexIds, parseChanges, parseTaskRequirements, splitLines,
};
