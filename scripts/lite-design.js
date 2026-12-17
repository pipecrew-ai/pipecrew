#!/usr/bin/env node
/**
 * /deliver-lite helpers (ADR-009). Deterministic checks and copying around the architect's
 * MODE: lite output — the LLM judges, this script enforces and assembles.
 *
 * Usage:
 *   node lite-design.js validate      --run-dir <d> [--config <config.json>]
 *   node lite-design.js descriptors   --run-dir <d> [--config <config.json>] [--worktrees <map.json>]
 *   node lite-design.js dispatch-list --run-dir <d>
 *
 * validate      — LITE_TRIAGE structure, item ↔ requirements ↔ TASK_SKELETON consistency, and the
 *                 deterministic part of the escalation rule (a breaking contract change, a data
 *                 migration, a new cross-service event, infra, a rollout order or more than 3 repos
 *                 must not be in what lite builds). Prints a JSON summary the skill branches on.
 * descriptors   — TASK_SKELETON → one assemble-task-file.js descriptor per repo (all sub-tasks
 *                 merged into one checklist), written to outputs/task-descriptors.json.
 * dispatch-list — the implementer dispatch list, built from Phase 4.5 task-file frontmatter
 *                 (id, title, repo) — never from an LLM result. Fails on a file/id mismatch.
 *
 * Exit codes: 0 ok · 1 validation failed / missing input · 2 usage
 * Zero dependencies — pure Node stdlib.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const lib = require('./requirements-lib.js');

const CLASSES = ['ui-only', 'backend-only', 'contract-additive', 'migration-additive', 'question', 'product-decision', 'convention', 'escalate'];
const BUILD = new Set(['ui-only', 'backend-only', 'contract-additive', 'migration-additive']);
const REASONS = ['new-domain', 'new-role-or-auth', 'breaking-contract', 'new-cross-service-event', 'data-migration', 'too-many-repos', 'infra', 'rollout-order', 'open-product', 'ux-options'];
const MAX_REPOS = 3;

class Exit extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const fail = (code, msg) => { throw new Exit(code, msg); };

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq !== -1) { out[a.slice(2, eq)] = a.slice(eq + 1); continue; }
      out[a.slice(2)] = argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    } else out._.push(a);
  }
  return out;
}

function readJson(p, label) {
  let t;
  try { t = fs.readFileSync(p, 'utf8'); } catch { fail(1, `${label} missing: ${p}`); }
  try { return JSON.parse(t); } catch (e) { fail(1, `${label} is not valid JSON (${e.message})`); }
}
const block = (runDir, name, label) => readJson(path.join(runDir, 'outputs', 'blocks', `${name}.json`), label || `blocks/${name}.json`);
const readConfig = (p) => (p && p !== true ? readJson(p, 'config.json') : null);

// ---------- validate ----------

function validate(runDir, config) {
  const t = block(runDir, 'lite-triage', 'LITE_TRIAGE (blocks/lite-triage.json)');
  const errors = [];
  const escalation = [];
  const err = (m) => errors.push(m);

  if (!['feature', 'feedback'].includes(t.mode)) err(`mode must be feature | feedback (got ${JSON.stringify(t.mode)})`);
  if (typeof t.feature_slug !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(t.feature_slug)) err('feature_slug must be kebab-case');
  const items = Array.isArray(t.items) ? t.items : (err('items[] missing'), []);
  const delta = t.delta || {};
  const escalateAll = !!(t.escalation && t.escalation.escalate_all);

  let idx = null;
  try { idx = block(runDir, 'requirements-index', 'REQUIREMENTS_INDEX (blocks/requirements-index.json)'); } catch (e) { if (!escalateAll) err(e.message); }
  const known = new Set(idx ? [...(idx.requirements || []), ...(idx.edge_cases || [])].map(r => r.id) : []);
  const repoKeys = config && config.repos ? new Set(Object.keys(config.repos)) : null;

  const seen = new Set();
  const buildRepos = new Set();
  const buildRefs = new Set();
  for (const it of items) {
    const where = `item ${it && it.id ? it.id : '(no id)'}`;
    if (!it || typeof it.id !== 'string' || !/^I-\d+$/.test(it.id)) { err(`${where}: id must be I-N`); continue; }
    if (seen.has(it.id)) err(`${where}: duplicate id`);
    seen.add(it.id);
    if (!CLASSES.includes(it.class)) { err(`${where}: class must be one of ${CLASSES.join(' | ')}`); continue; }
    if (BUILD.has(it.class)) {
      if (!Array.isArray(it.repos) || !it.repos.length) err(`${where}: ${it.class} needs repos[]`);
      if (!Array.isArray(it.fr_refs) || !it.fr_refs.length) err(`${where}: ${it.class} needs fr_refs[]`);
      for (const r of it.repos || []) { buildRepos.add(r); if (repoKeys && !repoKeys.has(r)) err(`${where}: repo '${r}' is not in config.repos`); }
      for (const f of it.fr_refs || []) { buildRefs.add(f); if (idx && !known.has(f)) err(`${where}: fr_ref '${f}' is not in the REQUIREMENTS_INDEX`); }
    } else if (it.class === 'question') {
      if (!it.answer || typeof it.answer !== 'string') err(`${where}: question needs an answer`);
      if (!Array.isArray(it.evidence) || !it.evidence.length) err(`${where}: question needs evidence[] (file:line or doc reference)`);
    } else if (it.class === 'product-decision') {
      if (!it.decision_question) err(`${where}: product-decision needs decision_question`);
    } else if (it.class === 'escalate') {
      const rs = it.escalate_reasons;
      if (!Array.isArray(rs) || !rs.length) err(`${where}: escalate needs escalate_reasons[]`);
      for (const r of rs || []) if (!REASONS.includes(r)) err(`${where}: unknown escalate reason '${r}' (use ${REASONS.join(' | ')})`);
    }
  }

  const decisions = items.filter(i => i && i.class === 'product-decision').map(i => i.id).sort();
  const declared = [...(t.open_decisions || [])].sort();
  if (decisions.join() !== declared.join()) err(`open_decisions [${declared.join(', ')}] must list exactly the product-decision items [${decisions.join(', ')}]`);

  const touched = [...new Set(t.repos_touched || [])].sort();
  if (touched.join() !== [...buildRepos].sort().join()) err(`repos_touched [${touched.join(', ')}] must equal the build items' repos [${[...buildRepos].sort().join(', ')}]`);

  // Escalation rule — what lite builds must not carry any trigger (unless the whole run escalates).
  if (!escalateAll) {
    for (const c of delta.contract || []) {
      if (c.kind !== 'additive') escalation.push(`breaking-contract: ${c.repo_key} — ${c.summary || c.kind} (mark the item escalate and drop it from the delta)`);
    }
    for (const m of delta.migrations || []) {
      if (m.kind !== 'additive') escalation.push(`data-migration: ${m.repo_key} ${m.kind} — ${m.summary || ''} (only additive migrations stay in lite)`);
    }
    if ((delta.new_cross_service_events || []).length) escalation.push(`new-cross-service-event: ${delta.new_cross_service_events.join(', ')}`);
    if (delta.infra === true) escalation.push('infra: the delta changes infrastructure');
    if (delta.rollout_order === true) escalation.push('rollout-order: the delta needs a release order');
    if (buildRepos.size > MAX_REPOS) escalation.push(`too-many-repos: ${buildRepos.size} repos (${[...buildRepos].join(', ')}) — lite builds at most ${MAX_REPOS}`);
  }

  // TASK_SKELETON must cover exactly the build repos, and only build items' requirements.
  const buildCount = items.filter(i => i && BUILD.has(i.class)).length;
  if (!escalateAll && buildCount) {
    let skel = null;
    try { skel = block(runDir, 'task-skeleton', 'TASK_SKELETON (blocks/task-skeleton.json)'); } catch (e) { err(e.message); }
    if (skel) {
      const skelRepos = (skel.tasks || []).map(x => x.repo_key).sort();
      if (skelRepos.join() !== [...buildRepos].sort().join()) err(`TASK_SKELETON repos [${skelRepos.join(', ')}] must equal the build repos [${[...buildRepos].sort().join(', ')}]`);
      for (const task of skel.tasks || []) {
        for (const st of task.sub_tasks || []) {
          if (st.tier && st.tier !== 'M') err(`TASK_SKELETON ${task.repo_key}/${st.id_hint || st.title}: lite has no deferred (D) sub-tasks`);
          for (const f of st.fr_refs || []) if (!buildRefs.has(f)) err(`TASK_SKELETON ${task.repo_key}/${st.id_hint || st.title}: fr_ref '${f}' belongs to no build item`);
        }
      }
    }
    if (!fs.existsSync(path.join(runDir, 'outputs', 'blocks', 'risks.json'))) err('RISKS block missing (blocks/risks.json) — emit it, even with empty arrays');
  }

  const counts = {};
  for (const c of CLASSES) counts[c] = items.filter(i => i && i.class === c).length;
  const allEscalated = escalateAll || (buildCount === 0 && counts.escalate > 0);
  const summary = {
    ok: errors.length === 0 && escalation.length === 0,
    errors,
    escalation_violations: escalation,
    mode: t.mode,
    feature_slug: t.feature_slug,
    counts,
    build_items: buildCount,
    repos_touched: [...buildRepos].sort(),
    contract_changed: !allEscalated && (delta.contract || []).length > 0,
    migration: !allEscalated && (delta.migrations || []).length > 0,
    open_decisions: decisions,
    escalated_items: items.filter(i => i && i.class === 'escalate').map(i => i.id),
    all_escalated: allEscalated,
  };
  if (!summary.ok) { process.stdout.write(JSON.stringify(summary, null, 2) + '\n'); fail(1, `${errors.length} error(s), ${escalation.length} escalation violation(s)`); }
  return summary;
}

// ---------- descriptors ----------

function descriptors(runDir, config, worktrees) {
  const skel = block(runDir, 'task-skeleton', 'TASK_SKELETON (blocks/task-skeleton.json)');
  const triage = block(runDir, 'lite-triage', 'LITE_TRIAGE (blocks/lite-triage.json)');
  const slug = triage.feature_slug;
  const out = [];
  for (const task of skel.tasks || []) {
    const subs = task.sub_tasks || [];
    if (!subs.length) continue;
    const repo = (config && config.repos && config.repos[task.repo_key]) || {};
    const svc = config && config.services && Object.values(config.services).find(s => s.repo === task.repo_key && s.spec_file);
    const refs = [...new Set(subs.flatMap(s => s.fr_refs || []))];
    const fe = { component_ids: [], route_ids: [], api_ids: [] };
    let hasFe = false;
    for (const s of subs) {
      if (!s.fe_refs) continue;
      hasFe = true;
      for (const k of Object.keys(fe)) for (const id of s.fe_refs[k] || []) if (!fe[k].includes(id)) fe[k].push(id);
    }
    const title = subs.length === 1 ? subs[0].title : `${subs.length} changes: ${subs.map(s => s.title).join('; ')}`;
    const d = {
      task_id: `${slug}-${crypto.createHash('sha1').update(`${slug}|${task.repo_key}`).digest('hex').slice(0, 6)}`,
      feature_slug: slug,
      repo_key: task.repo_key,
      repo_role: task.repo_role,
      repo_type: repo.type || '',
      tier: 'M',
      title: title.length > 120 ? `${title.slice(0, 117)}...` : title,
      summary: skel.feature_summary || '',
      fr_refs: refs,
      spec_policy: task.spec_policy,
      worktree_path: (worktrees && worktrees[task.repo_key]) || null,
      checklist_md: subs.map((s, i) => `${i + 1}. **${s.title}** — ${s.summary || ''} (${(s.fr_refs || []).join(', ')})`).join('\n'),
      anti_pattern_bullets: [],
      approved_slice: 'all',
    };
    const specFile = repo.spec_file || (svc && svc.spec_file);
    if (specFile) d.spec_file = specFile;
    if (hasFe) d.fe_refs = fe;
    out.push(d);
  }
  if (!out.length) fail(1, 'TASK_SKELETON has no sub-tasks — nothing to build');
  const file = path.join(runDir, 'outputs', 'task-descriptors.json');
  try { fs.writeFileSync(file, JSON.stringify(out, null, 2) + '\n'); } catch (e) { fail(1, `cannot write ${file} (${e.message})`); }
  return { command: 'descriptors', file, tasks: out.map(d => ({ task_id: d.task_id, repo_key: d.repo_key, title: d.title })) };
}

// ---------- dispatch-list ----------

function dispatchList(runDir) {
  const dir = path.join(runDir, 'tasks');
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => f.endsWith('.md')).sort(); } catch { fail(1, `no tasks/ dir in ${runDir}`); }
  const list = [];
  const problems = [];
  for (const f of files) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    const phase = lib.getField(text, 'phase');
    if (phase !== '"4.5"' && phase !== '4.5') continue;
    const id = lib.getField(text, 'id');
    const repo = (lib.getField(text, 'repo') || '').replace(/^"|"$/g, '');
    const title = (lib.getField(text, 'title') || '').replace(/^"|"$/g, '');
    const status = lib.getField(text, 'status') || 'todo';
    if (!id || `${id}.md` !== f) problems.push(`tasks/${f}: frontmatter id '${id}' does not match the file name`);
    if (!repo) problems.push(`tasks/${f}: no repo in frontmatter`);
    list.push({ id, title, repo, status, file: path.join(dir, f) });
  }
  if (problems.length) fail(1, problems.join('; '));
  if (!list.length) fail(1, 'no Phase 4.5 task files');
  return { command: 'dispatch-list', tasks: list };
}

// ---------- main ----------

function main(argv) {
  const args = parseArgs(argv);
  const cmd = args._[0];
  const runDir = args['run-dir'];
  if (!cmd || !runDir || runDir === true) fail(2, 'Usage: lite-design.js validate|descriptors|dispatch-list --run-dir <d> [--config <p>] [--worktrees <p>]');
  const config = readConfig(args.config);
  switch (cmd) {
    case 'validate': return validate(runDir, config);
    case 'descriptors': return descriptors(runDir, config, args.worktrees && args.worktrees !== true ? readJson(args.worktrees, 'worktrees map') : null);
    case 'dispatch-list': return dispatchList(runDir);
    default: return fail(2, `unknown command '${cmd}' — use validate | descriptors | dispatch-list`);
  }
}

if (require.main === module) {
  try { process.stdout.write(JSON.stringify(main(process.argv.slice(2)), null, 2) + '\n'); }
  catch (e) {
    if (e instanceof Exit) { console.error(`lite-design: ${e.message}`); process.exit(e.code); }
    throw e;
  }
}

module.exports = { main, Exit, CLASSES, REASONS };
