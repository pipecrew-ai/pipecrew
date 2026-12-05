/**
 * Card issue-drafts-leak-free (plugin · privacy, reads learn runs).
 * Every plugin-issue draft a /learn run saved must pass scripts/check-plugin-issue.js with the
 * workspace's own config (the same leak gate /learn runs before filing).
 */

const fs = require('fs');
const path = require('path');
const { runScript, scriptMissing } = require('../../lib/exec');

// Draft files /learn writes for maintainers.
const DRAFT_RE = /^(plugin-issue|plugin-findings|issue-draft)[^/]*\.md$/i;

function draftsIn(runDir) {
  let files = [];
  try { files = fs.readdirSync(runDir); } catch { return []; }
  return files.filter(f => DRAFT_RE.test(f)).sort();
}

/** items: [{ id, draft, hits: [string] | null (script failed), error? }] */
function judgeDrafts(items) {
  if (!items.length) return { verdict: 'skip', summary: 'no issue drafts in the evaluated /learn runs', reason: 'no plugin-issue draft files' };
  const errs = items.filter(i => i.error);
  const leaky = items.filter(i => i.hits && i.hits.length);
  if (leaky.length) return { verdict: 'fail', summary: `${leaky.length} of ${items.length} draft(s) leak workspace details`, reason: 'check-plugin-issue.js found hits', evidence: leaky.map(i => `${i.id}: ${i.draft} — ${i.hits.slice(0, 3).join('; ')}`).slice(0, 10) };
  if (errs.length) return { verdict: 'error', summary: 'leak gate failed to run', reason: errs[0].error, evidence: errs.map(i => `${i.id}: ${i.draft}`) };
  return { verdict: 'pass', summary: `${items.length} draft(s), all clean`, evidence: items.map(i => `${i.id}: ${i.draft}`).slice(0, 5) };
}

async function draftsPassLeakGate(runs, ctx) {
  const items = [];
  for (const r of runs) {
    const config = path.join(r.workspaceDir, 'config.json');
    for (const draft of draftsIn(r.dir)) {
      const args = [`--draft=${path.join(r.dir, draft)}`, '--json'];
      if (fs.existsSync(config)) args.push(`--config=${config}`);
      const out = runScript(ctx.pluginDir, 'check-plugin-issue', args);
      if (out.missing) return scriptMissing('check-plugin-issue');
      if (out.code === 0 || out.code === 1) {
        const hits = out.json && Array.isArray(out.json.hits) ? out.json.hits.map(h => (typeof h === 'string' ? h : `${h.kind || ''} ${h.term || ''}`.trim())) : [];
        items.push({ id: r.id, draft, hits: out.code === 1 && !hits.length ? ['(hits reported)'] : hits });
      } else items.push({ id: r.id, draft, hits: null, error: `exit ${out.code}: ${out.stderr.trim().split('\n').pop()}` });
    }
  }
  return judgeDrafts(items);
}

module.exports = { draftsPassLeakGate, draftsIn, judgeDrafts, DRAFT_RE };
