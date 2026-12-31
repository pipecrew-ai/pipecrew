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
 * items         — a feedback batch (bullets, numbered lines or paragraphs) → outputs/feedback-items.json.
 *   node lite-design.js items    --run-dir <d> --input <file>
 * baseline      — the in-flight run a feedback batch applies to, its branch and existing worktrees,
 *                 and whether the feature's test cases come from that run's lineage.
 *   node lite-design.js baseline --ws <workspace dir> --config <config.json> (--from-run <id> | --branch <name>) [--no-worktrees]
 * seed          — copy the baseline's agreed requirements (+ history) into the new run, version them,
 *                 open the edit window (ADR-007), record lineage.
 *   node lite-design.js seed     --run-dir <d> --from <baseline run dir>
 * cases         — acceptance cases to re-run (cover a built or changed FR/EC), to update (cover a
 *                 changed or removed one), and added FR/EC no case covers.
 *   node lite-design.js cases    --run-dir <d> --cases-file <ws>/testcases/<feature>.md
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

// ---------- items (feedback batch → numbered items) ----------

/** Bullets (-, *, •), numbered lines (1. / 1)) or blank-line paragraphs → [{ id, text }]. */
function parseItems(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const marker = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/;
  const hasMarkers = lines.some(l => marker.test(l));
  const items = [];
  if (hasMarkers) {
    let cur = null;
    for (const l of lines) {
      const m = l.match(marker);
      if (m) { cur = m[1].trim(); items.push(cur); continue; }
      if (cur !== null && l.trim() && /^\s+/.test(l)) { items[items.length - 1] += ' ' + l.trim(); continue; }
      if (!l.trim()) cur = null;
    }
  } else {
    for (const p of String(text || '').replace(/\r\n/g, '\n').split(/\n\s*\n/)) if (p.trim()) items.push(p.trim().replace(/\s*\n\s*/g, ' '));
  }
  return items.filter(Boolean).map((t, i) => ({ id: `I-${i + 1}`, text: t }));
}

function itemsCmd(runDir, input) {
  if (!input || input === true) fail(2, '--input <file> is required');
  let text;
  try { text = fs.readFileSync(input, 'utf8'); } catch { fail(1, `cannot read ${input}`); }
  const items = parseItems(text);
  if (!items.length) fail(1, 'no feedback items found');
  const file = path.join(runDir, 'outputs', 'feedback-items.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(items, null, 2) + '\n');
  return { command: 'items', file, count: items.length, items };
}

// ---------- baseline (an in-flight run + its worktrees) ----------

const slugFromRunId = (runId) => String(runId).replace(/^\d{4}-\d{2}-\d{2}-\d{6}-/, '').replace(/-feedback$/, '');
const VALID_SLUG = /^[a-z0-9][a-z0-9-]*$/;

function safeRealpath(p) {
  try { return fs.realpathSync(p); } catch { return path.resolve(p); }
}

function inspectGitWorktrees(config) {
  const { execFileSync } = require('child_process');
  const byPath = new Map();
  const byBranch = new Map();
  for (const [key, repo] of Object.entries((config && config.repos) || {})) {
    if (!repo.path) continue;
    let list;
    try { list = execFileSync('git', ['-C', repo.path, 'worktree', 'list', '--porcelain'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { continue; }
    let wt = null;
    for (const line of list.split(/\r?\n/)) {
      if (line.startsWith('worktree ')) wt = line.slice(9).trim();
      else if (line.startsWith('branch refs/heads/') && wt) {
        const br = line.slice('branch refs/heads/'.length).trim();
        byPath.set(safeRealpath(wt), { repoKey: key, path: wt, branch: br });
        if (!byBranch.has(br)) byBranch.set(br, {});
        if (!byBranch.get(br)[key]) byBranch.get(br)[key] = wt;
        wt = null;
      } else if (!line.trim()) {
        wt = null;
      }
    }
  }
  return {
    byPath,
    forBranch: (br) => ({ ...(byBranch.get(br) || {}) }),
  };
}

function branchOfWorktreePath(wtPath, gitWt) {
  const norm = safeRealpath(wtPath);
  const hit = gitWt.byPath.get(norm);
  if (hit) return hit.branch;
  if (!fs.existsSync(wtPath)) return null;
  const { execFileSync } = require('child_process');
  try {
    const br = execFileSync('git', ['-C', wtPath, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return br && br !== 'HEAD' ? br : null;
  } catch { return null; }
}

function readRunMetadata(runDir, gitWt) {
  let featureSlug = null;
  const worktreePaths = new Set();
  const recordedBranches = new Set();
  const addSlug = (s) => {
    if (!featureSlug && typeof s === 'string') {
      const clean = s.trim().replace(/^"|"$/g, '');
      if (VALID_SLUG.test(clean)) featureSlug = clean;
    }
  };
  const addWt = (p) => {
    if (typeof p !== 'string') return;
    const clean = p.trim().replace(/^`|`$/g, '');
    if (!clean || clean === '—' || clean === '-' || /^tbd\b/i.test(clean) || clean === 'none') return;
    worktreePaths.add(clean);
  };

  try { addSlug(readJson(path.join(runDir, 'outputs', 'blocks', 'lite-triage.json'), 'lite-triage').feature_slug); } catch { /* none */ }
  try {
    const lin = readJson(path.join(runDir, 'outputs', 'lineage.json'), 'lineage');
    addSlug(lin.feature_slug);
    if (typeof lin.branch === 'string' && lin.branch.trim()) recordedBranches.add(lin.branch.trim());
  } catch { /* none */ }
  try {
    const wtMap = readJson(path.join(runDir, 'outputs', 'worktrees.json'), 'worktrees');
    if (wtMap && typeof wtMap === 'object') for (const p of Object.values(wtMap)) addWt(p);
  } catch { /* none */ }
  try {
    const ds = readJson(path.join(runDir, 'outputs', 'task-descriptors.json'), 'task-descriptors');
    if (Array.isArray(ds)) {
      for (const d of ds) {
        if (d && typeof d === 'object') {
          addSlug(d.feature_slug);
          addWt(d.worktree_path);
        }
      }
    }
  } catch { /* none */ }

  const tasksDir = path.join(runDir, 'tasks');
  if (fs.existsSync(tasksDir)) {
    let files = [];
    try { files = fs.readdirSync(tasksDir).filter(f => f.endsWith('.md')).sort(); } catch { /* none */ }
    for (const f of files) {
      try {
        const text = fs.readFileSync(path.join(tasksDir, f), 'utf8');
        addSlug(lib.getField(text, 'feature'));
        const wtField = lib.getField(text, 'worktree');
        if (wtField) addWt(wtField.replace(/^"|"$/g, ''));
        const wtSection = text.match(/^##\s+Worktree\s*\n([^\n#]+)/m);
        if (wtSection) addWt(wtSection[1].replace(/^[-*]\s*/, ''));
      } catch { /* ignore */ }
    }
  }

  const scratchpadPath = path.join(runDir, 'scratchpad.md');
  if (fs.existsSync(scratchpadPath)) {
    try {
      const sp = fs.readFileSync(scratchpadPath, 'utf8');
      const baselineLine = sp.match(/^\s*-\s*\*\*Baseline\*\*:\s*(.+)$/m);
      if (baselineLine && !/\bnone\b/i.test(baselineLine[1])) {
        const parts = baselineLine[1].split('·').map(s => s.trim());
        if (parts[1] && !/\s/.test(parts[1])) recordedBranches.add(parts[1]);
      }
      const branchLine = sp.match(/^\s*-\s*\*\*Branch\*\*:\s*`?([^\s`]+)`?/m);
      if (branchLine) recordedBranches.add(branchLine[1]);
      const lines = sp.split(/\r?\n/);
      let wtCol = -1;
      for (const line of lines) {
        if (!line.trim().startsWith('|')) { wtCol = -1; continue; }
        const cells = line.split('|').slice(1, -1).map(c => c.trim());
        if (wtCol === -1) {
          const idx = cells.findIndex(c => /^worktree$/i.test(c));
          if (idx !== -1) wtCol = idx;
          continue;
        }
        if (cells.every(c => /^[-:\s]*$/.test(c))) continue;
        if (cells[wtCol]) addWt(cells[wtCol]);
      }
    } catch { /* ignore */ }
  }

  const branches = new Set(recordedBranches);
  for (const p of worktreePaths) {
    const br = branchOfWorktreePath(p, gitWt);
    if (br) branches.add(br);
  }
  return { featureSlug, worktreePaths, branches };
}

function baseline(ws, config, fromRun, branch, noWorktrees = false) {
  if (!ws || ws === true) fail(2, '--ws <workspace dir> is required');
  const runsDir = path.join(ws, 'runs', 'deliver');
  const gitWt = inspectGitWorktrees(config);
  let runId = null;
  if (fromRun && fromRun !== true) {
    if (!fs.existsSync(path.join(runsDir, fromRun))) fail(1, `no run ${fromRun} under ${runsDir}`);
    runId = fromRun;
  } else {
    if (!branch || branch === true) fail(2, 'give --from-run <run_id> or --branch <name>');
    const slug = String(branch).replace(/^feature\//, '');
    let dirs = [];
    try { dirs = fs.readdirSync(runsDir).sort().reverse(); } catch { /* none */ }
    const candidates = dirs
      .filter(d => fs.existsSync(path.join(runsDir, d, 'outputs', 'phase-1-requirements.md')))
      .map(d => ({ id: d, meta: readRunMetadata(path.join(runsDir, d), gitWt) }));
    // Primary: match the branch against each run's recorded worktree branches.
    const byWorktree = candidates.find(c => c.meta.branches.has(branch));
    // Legacy fallback: runs with no recorded worktrees/branches matched by exact slug (preserving trailing digits).
    const byExactSlug = byWorktree || candidates.find(c =>
      !c.id.endsWith('-feedback')
      && c.meta.branches.size === 0
      && c.meta.worktreePaths.size === 0
      && (c.meta.featureSlug || slugFromRunId(c.id)) === slug
    );
    runId = byExactSlug ? byExactSlug.id : null;
    if (!runId) fail(1, `no /deliver run found for branch ${branch} — pass --from-run <run_id>`);
  }
  const runDir = path.join(runsDir, runId);
  const req = path.join(runDir, 'outputs', 'phase-1-requirements.md');
  if (!fs.existsSync(req)) fail(1, `${runId} has no outputs/phase-1-requirements.md`);
  let lineage = [];
  let lineageMeta = {};
  try {
    lineageMeta = readJson(path.join(runDir, 'outputs', 'lineage.json'), 'lineage') || {};
    lineage = lineageMeta.lineage || [];
  } catch { /* first generation */ }
  const runMeta = readRunMetadata(runDir, gitWt);
  const rootMeta = lineage.length ? readRunMetadata(path.join(runsDir, lineage[0]), gitWt) : null;
  const featureSlug = runMeta.featureSlug
    || (rootMeta && rootMeta.featureSlug)
    || (typeof lineageMeta.feature_slug === 'string' && VALID_SLUG.test(lineageMeta.feature_slug) ? lineageMeta.feature_slug : null)
    || (lineage.length ? slugFromRunId(lineage[0]) : slugFromRunId(runId));
  const br = branch && branch !== true
    ? branch
    : (runMeta.branches.size === 1 ? [...runMeta.branches][0] : `feature/${featureSlug}`);
  const worktrees = gitWt.forBranch(br);
  if (!noWorktrees && Object.keys(worktrees).length === 0) {
    fail(1, `no worktrees found for branch ${br} (baseline ${runId}, slug ${featureSlug}) — verify the branch/worktrees, pass --branch <name> or --from-run <run_id>, or pass --no-worktrees to work in place`);
  }
  const casesFile = path.join(ws, 'testcases', `${featureSlug}.md`);
  let casesRun = null;
  if (fs.existsSync(casesFile)) casesRun = lib.getField(fs.readFileSync(casesFile, 'utf8'), 'run_id');
  const chain = [...lineage, runId];
  return {
    command: 'baseline',
    run_id: runId,
    run_dir: runDir,
    feature_slug: featureSlug,
    branch: br,
    requirements_version: lib.requirementsVersion(fs.readFileSync(req, 'utf8')) || 1,
    worktrees,
    lineage: chain,
    cases_file: fs.existsSync(casesFile) ? casesFile : null,
    cases_lineage_ok: casesRun !== null && chain.includes(casesRun),
  };
}

// ---------- seed (decision C: new run starts from the baseline's agreed requirements) ----------

function seed(runDir, from) {
  if (!from || from === true) fail(2, '--from <baseline run dir> is required');
  const { spawnSync } = require('child_process');
  const src = path.join(from, 'outputs');
  const dst = path.join(runDir, 'outputs');
  fs.mkdirSync(dst, { recursive: true });
  fs.copyFileSync(path.join(src, 'phase-1-requirements.md'), path.join(dst, 'phase-1-requirements.md'));
  const hist = path.join(src, 'requirements-history');
  if (fs.existsSync(hist)) {
    fs.mkdirSync(path.join(dst, 'requirements-history'), { recursive: true });
    for (const f of fs.readdirSync(hist)) fs.copyFileSync(path.join(hist, f), path.join(dst, 'requirements-history', f));
  }
  const amend = path.join(__dirname, 'amend-requirements.js');
  for (const sub of ['init', 'begin']) {
    const r = spawnSync(process.execPath, [amend, sub, '--run-dir', runDir], { encoding: 'utf8' });
    if (r.status !== 0) fail(1, `amend-requirements.js ${sub} failed: ${(r.stderr || '').trim()}`);
  }
  const split = spawnSync(process.execPath, [path.join(__dirname, 'split-design.js'), path.join(dst, 'phase-1-requirements.md')], { encoding: 'utf8' });
  if (split.status !== 0) fail(1, `split-design.js failed: ${(split.stderr || '').trim()}`);
  let lineage = [];
  let prevFeatureSlug = null;
  try {
    const lin = readJson(path.join(src, 'lineage.json'), 'lineage');
    lineage = lin.lineage || [];
    if (typeof lin.feature_slug === 'string' && VALID_SLUG.test(lin.feature_slug)) prevFeatureSlug = lin.feature_slug;
  } catch { /* none */ }
  const baseId = path.basename(path.resolve(from));
  const emptyGit = { byPath: new Map(), forBranch: () => ({}) };
  const baseMeta = readRunMetadata(from, emptyGit);
  const featureSlug = baseMeta.featureSlug || prevFeatureSlug || (lineage.length ? slugFromRunId(lineage[0]) : slugFromRunId(baseId));
  fs.writeFileSync(path.join(dst, 'lineage.json'), JSON.stringify({ baseline_run_id: baseId, feature_slug: featureSlug, lineage: [...lineage, baseId] }, null, 2) + '\n');
  return { command: 'seed', from: baseId, version: lib.requirementsVersion(fs.readFileSync(path.join(dst, 'phase-1-requirements.md'), 'utf8')), edit_window_open: true };
}

// ---------- cases (which acceptance cases a lite run touches) ----------

function parseCases(md) {
  const text = String(md).replace(/\r\n/g, '\n');
  const retired = text.search(/^## Retired\s*$/m);
  const active = retired === -1 ? text : text.slice(0, retired);
  const out = [];
  const re = /^###\s+(TC-[A-Za-z0-9-]+-\d+)\b[^\n]*\n([\s\S]*?)(?=^###\s|$(?![\s\S]))/gm;
  let m;
  while ((m = re.exec(active)) !== null) {
    const cov = (m[2].match(/^\s*-\s*\*\*Covers\*\*:\s*(.+)$/m) || [])[1] || '';
    out.push({ id: m[1], covers: (cov.replace(/<!--.*?-->/g, '').match(/\b(?:FR|EC)-\d+\b/g) || []) });
  }
  return out;
}

function casesCmd(runDir, casesFile) {
  if (!casesFile || casesFile === true) fail(2, '--cases-file <file> is required');
  let md;
  try { md = fs.readFileSync(casesFile, 'utf8'); } catch { fail(1, `cannot read ${casesFile}`); }
  const cases = parseCases(md);
  const req = fs.readFileSync(path.join(runDir, 'outputs', 'phase-1-requirements.md'), 'utf8');
  const version = lib.requirementsVersion(req);
  const change = lib.parseChanges(req).find(c => c.version === version) || { changed: [], added: [], removed: [] };
  const triage = block(runDir, 'lite-triage', 'LITE_TRIAGE (blocks/lite-triage.json)');
  const built = new Set((triage.items || []).filter(i => BUILD.has(i.class)).flatMap(i => i.fr_refs || []));
  const changed = new Set([...change.changed, ...change.removed]);
  const touched = new Set([...built, ...changed]);
  const rerun = cases.filter(c => c.covers.some(f => touched.has(f))).map(c => c.id);
  const update = cases.filter(c => c.covers.some(f => changed.has(f))).map(c => c.id);
  const covered = new Set(cases.flatMap(c => c.covers));
  const uncoveredAdded = change.added.filter(f => !covered.has(f));
  return { command: 'cases', total_cases: cases.length, rerun, update, uncovered_added: uncoveredAdded, requirements_version: version };
}

// ---------- main ----------

function main(argv) {
  const args = parseArgs(argv);
  const cmd = args._[0];
  const runDir = args['run-dir'];
  const config = readConfig(args.config);
  if (cmd === 'baseline') return baseline(args.ws, config, args['from-run'], args.branch, Boolean(args['no-worktrees']));
  if (!cmd || !runDir || runDir === true) fail(2, 'Usage: lite-design.js validate|descriptors|dispatch-list|items|seed|cases --run-dir <d> [...]  ·  baseline --ws <d> --config <p> (--from-run <id> | --branch <name>)');
  switch (cmd) {
    case 'items': return itemsCmd(runDir, args.input);
    case 'seed': return seed(runDir, args.from);
    case 'cases': return casesCmd(runDir, args['cases-file']);
    case 'validate': return validate(runDir, config);
    case 'descriptors': return descriptors(runDir, config, args.worktrees && args.worktrees !== true ? readJson(args.worktrees, 'worktrees map') : null);
    case 'dispatch-list': return dispatchList(runDir);
    default: return fail(2, `unknown command '${cmd}' — use validate | descriptors | dispatch-list | items | baseline | seed | cases`);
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
