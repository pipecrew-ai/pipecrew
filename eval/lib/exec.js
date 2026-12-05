/**
 * Run a plugin script for a check. No shell (paths with spaces are safe).
 * Returns { missing, code, stdout, stderr, json } — json is the parsed stdout or null.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

// Scripts run by the current check (set by the runner) — they join the check's related set.
let recorder = null;
const recordScripts = set => { recorder = set; };

function runScript(pluginDir, name, args, { timeoutMs = 120000 } = {}) {
  if (recorder) recorder.add(name);
  const file = path.join(pluginDir, 'scripts', `${name}.js`);
  if (!fs.existsSync(file)) return { missing: true, code: null, stdout: '', stderr: '', json: null };
  const r = spawnSync(process.execPath, [file, ...args], { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* not JSON */ }
  return { missing: false, code: r.status, stdout: r.stdout || '', stderr: r.stderr || '', json };
}

/** Result for a check whose script isn't in this checkout. */
const scriptMissing = name => ({ verdict: 'skip', summary: `${name}.js not found`, reason: 'script not found' });

module.exports = { runScript, scriptMissing, recordScripts };
