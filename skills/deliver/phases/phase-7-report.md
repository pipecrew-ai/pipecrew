### Phase 7: Summary + Archive

Phase 7 has four sub-steps that run sequentially.

---

#### Step 7.1: Reporter agent — execution report

Dispatch the `reporter` agent (Haiku) to compile the execution report. The reporter reads the scratchpad, checkpoints.jsonl, stats-cache.json, and historical runs to produce a detailed report with waterfall timeline, token breakdown, daily budget status, trend comparison, and narrative insights.

**Tool**: `Agent`
**subagent_type**: `reporter`
**model**: `haiku`
**description**: `"Run report — {run_id}"`
**prompt**:

```
Generate the execution report for this run.

Run dir:     {run_dir}
Scratchpad:  {run_dir}/scratchpad.md
Checkpoints: {run_dir}/checkpoints.jsonl   (timings/structure only — NOT tokens)
Stats cache: ~/.claude/stats-cache.json
Prior runs:  {workspace_root}/{slug}/runs/deliver/         (sibling run_id dirs — use for trend comparison)

Validate the checkpoints log first:
  node {plugin_dir}/scripts/validate-checkpoints.js {run_dir}/checkpoints.jsonl
On exit 1, surface the schema violation in the report header. On exit 2, note warnings but continue.

Tokens and cost come ONLY from:
  node {plugin_dir}/scripts/orch-tokens.js --run-dir={run_dir}
Parse its JSON per your system prompt's Token & Cost Breakdown section. Include the
orchestrator-vs-agents cost split and the cache-read share. Render null costUSD as
"unmeasured" — never estimate.

Requirements versions:
  node {plugin_dir}/scripts/amend-requirements.js status --run-dir {run_dir}
Add a "Requirements" line: the final version, each requirements_amended event (version,
ids, reason), and every task still listed in stale_tasks (task id + ids) as a next step.

Write the report to: {run_dir}/report.md
```

**The reporter owns `report.md`. The orchestrator does NOT write it.** After the reporter returns, verify its output landed — check that `{run_dir}/report.md` exists and is more than a stub (e.g. `node -e "process.exit(require('fs').statSync('{run_dir}/report.md').size > 400 ? 0 : 1)"`, or just read the first lines).

- **Reporter succeeded** (`report.md` exists and is non-trivial — more than just a header) → you are done with the report. Do NOT re-write it, do NOT append the fallback table. Go straight to "Present the report to the user" below. The reporter's output is the report.
- **Reporter failed** (agent errored, returned empty, or `report.md` is missing/near-empty) → only THEN fall back to Step 7.3 and author the template yourself. Note in the report header that it was orchestrator-generated because the reporter failed.

This guard exists because the reporter is a Haiku agent dispatched precisely so the orchestrator's context isn't spent compiling tables. If the orchestrator writes the report whenever the reporter *also* ran, the reporter dispatch was wasted and the richer report is overwritten. Write the fallback ONLY on genuine reporter failure.

---

#### Step 7.2: Context-manager refresh (unless `--no-context-update`)

If `--no-context-update` was NOT passed, derive the refresh set — never curate it by hand:

```bash
node {plugin_dir}/scripts/changed-repos.js --run-dir={run_dir}
```

It lists every repo from the scratchpad's Implementation Tasks with an `action`. Dispatch the `context-manager` in refresh mode for **every** repo with `action: "refresh"`, passing its `changed_files`. Repos with `skip:no-changes`, `skip:no-agent-context`, or `skip:worktree-missing` are not dispatched; list each with its reason in the Phase 7 scratchpad notes. Wait for every refresh dispatch to return before leaving Step 7.2.

**Tool**: `Agent` (one per repo, dispatched in parallel)
**subagent_type**: `context-manager`
**description**: `"Context refresh — {repo-name}"`
**prompt**:

```
Mode: refresh
Repo: {repo_worktree_path}
Files changed: {changed_files for this repo from changed-repos.js}
Feature name: {feature name}

Update agent-context docs to reflect the new feature per your refresh-mode instructions. Only modify docs if the feature genuinely changed the architecture or conventions.

If the feature added or removed any file under agent-context/common/ (topic files), you MUST also update CLAUDE.md's `## Deep context` table to stay in sync, then run:
  node {plugin_dir}/scripts/validate-claude-md.js {repo_worktree_path}/CLAUDE.md

On validator exit 1 (hard-fail), fix the flagged issues and re-validate.

CRITICAL FOR THIS DISPATCH (do not skip):
- **Default to NOT modifying.** Only modify docs if the feature genuinely changed architecture, naming conventions, file organization, or established patterns. Routine feature work that follows existing patterns = no doc changes needed. When in doubt, leave alone.
- **Never touch CLAUDE.md's stable sections.** `## Agent guidelines`, `## Quick facts`, `## Build & run`, and `## Must-know guidelines` are repo-level invariants that features must not mutate. Touch only `## Deep context` (the index of agent-context/) and matching `agent-context/` files.
- **Validator must pass.** If `validate-claude-md.js` exits 1, the change is broken — fix or revert before reporting done.

Now: refresh agent-context for `{repo_worktree_path}` per refresh mode.
```

If a repo has no agent-context directory, skip it silently (this repo was onboarded in `claude-only` mode; there is nothing to refresh).

**Advance the context-refresh baseline** for each repo whose docs were just refreshed (the feature docs are now current as of the feature HEAD). Run in the worktree so the baseline commits with the feature and merges to `main` alongside the doc edits:

```bash
node {plugin_dir}/scripts/refresh-state.js advance --repo={repo_worktree_path} --mode=full --by=deliver
```

This keeps `agent-context/.refresh-state.json` in step, so the next `/context-refresh` diffs from the delivered commit instead of re-scanning. Skip for claude-only repos (the script no-ops without `agent-context/`).

**Verify the fan-out** once all refreshes returned:

```bash
node {plugin_dir}/scripts/changed-repos.js --run-dir={run_dir} --check
```

Exit 0 → every changed repo was refreshed. Exit 3 → the repos named on stderr were not (refresh failed, or its baseline was not advanced). Re-dispatch each once; if still missing, append to `{run_dir}/report.md` (Edit, never overwrite the reporter's content):

```markdown
## Deferred: context refresh not done
| Repo | Reason | Follow-up |
|---|---|---|
| {repo} | {refresh failed / baseline not advanced / user stopped} | `/pipecrew:context-refresh --repo={repo}` |
```

and name those repos in the Phase 7 chat summary.

---

#### Step 7.3: Execution report template (FALLBACK ONLY — reporter failed)

> **Do not run this step if the reporter succeeded.** This template is what the orchestrator writes *only* when Step 7.1's reporter agent failed to produce a usable `report.md`. In the normal path the reporter already wrote the report and this step is skipped entirely. If you are here, prepend a one-line note to the report: `> ⚠ Orchestrator-generated fallback — the reporter agent failed to produce report.md.`

Read the scratchpad Phase Status table to compile durations and token counts.

```markdown
# DAL Feature Pipeline — Execution Report

## Feature: {name}
## Service(s): {affected services}
## Date: {date}

---

## Phase Execution Report

| Phase | Status | Duration | Tokens | Notes |
|-------|--------|----------|--------|-------|
| Pre-flight | Done | {Xs} | — | All repos verified |
| Requirements | Done | {Xm Xs} | {N}K | {revision count, key decisions} |
| Architecture | Done | {Xm Xs} | {N}K | {revision count, key decisions} |
| Spec Edit | Done/Skipped | {Xm Xs} | — | {endpoints added/modified} |
| Spec Sync | Done | {Xs} | — | Synced to frontend + mock |
| Implementation Plan | Done | {Xm Xs} | — | {N} tasks, {N} sub-tasks |
| UX Consultant | Done | {Xm Xs} | {N}K | {key UX decisions} |
| Backend: {service} | Done/Skipped | {Xm Xs} | {N}K | {files changed} |
| Frontend | Done/Skipped | {Xm Xs} | {N}K | {files changed} |
| Mock Server | Done/Skipped | {Xm Xs} | {N}K | {handlers updated} |
| Infra | Done/Skipped | {Xm Xs} | {N}K | {resources added} |
| Code Review (per repo) | Done/Skipped | {Xm Xs} | {N}K | {critical/non-critical/suggestions counts, fix round yes/no} |
| Assessment | Done | {Xm Xs} | {N}K | Score: {PASS/PARTIAL/FAIL} |
| Browser verify | {VERIFIED/ISSUES-FOUND/NOT RUN/n/a} | — | — | {from scratchpad `browser_verify`; on --from-mock runs: mock fidelity {N} match / {N} diverge / {N} not checked; when NOT RUN: the reason + "score capped at PARTIAL" + the `--browser-verify` re-run command} |
| Fix Round(s) | Done/N/A | {Xm Xs} | {N}K | {N} rounds, {summary} |
| **Total** | — | **{Xm Xs}** | **{N}K** | — |

---

## Per-Task Breakdown

Compiled from each task file's cumulative frontmatter metrics. Lists every task created during this pipeline run.

| Task ID | Repo | Phase | Status | Invocations | Duration | Tokens | Last Agent |
|---------|------|-------|--------|-------------|----------|--------|------------|
| {id} | {repo} | 4.5 | done | 1 | {Xm Xs} | {N}K | spring-boot-implementer |
| {id} | {repo} | 4.5 | done | 2 | {Xm Xs} | {N}K | react-implementer (fix round) |
| {id} | {repo} | 5.5 | done | 1 | {Xm Xs} | {N}K | spring-boot-reviewer |
| ... | ... | ... | ... | ... | ... | ... | ... |
| **Total** | — | — | — | **{N}** | **{Xm Xs}** | **{N}K** | — |

## Per-Agent Breakdown

Compiled from the Agent Dispatch Log. Shows how much each subagent type spent in total across the run, useful for identifying which agent is the most expensive and for tuning prompts.

| Agent | Dispatches | Total Duration | Total Tokens | Avg Duration | Avg Tokens |
|-------|------------|----------------|--------------|--------------|------------|
| dal-product-owner | 1 | {Xm Xs} | {N}K | {Xm Xs} | {N}K |
| solution-architect | 1 | {Xm Xs} | {N}K | {Xm Xs} | {N}K |
| openapi-spec-editor | {N} | {Xm Xs} | {N}K | {Xm Xs} | {N}K |
| ux-consultant | 1 | {Xm Xs} | {N}K | {Xm Xs} | {N}K |
| spring-boot-implementer | {N} | {Xm Xs} | {N}K | {Xm Xs} | {N}K |
| react-implementer | 1 | {Xm Xs} | {N}K | {Xm Xs} | {N}K |
| mock-implementer | 1 | {Xm Xs} | {N}K | {Xm Xs} | {N}K |
| cdk-stack-implementer | 1 | {Xm Xs} | {N}K | {Xm Xs} | {N}K |
| spring-boot-reviewer | {N} | {Xm Xs} | {N}K | {Xm Xs} | {N}K |
| react-reviewer | 1 | {Xm Xs} | {N}K | {Xm Xs} | {N}K |
| dal-assessor | 1 | {Xm Xs} | {N}K | {Xm Xs} | {N}K |
| **Total** | **{N}** | **{Xm Xs}** | **{N}K** | — | — |

**Conditional rows:**
- **`--skip-spec-edit`** was passed → omit the `openapi-spec-editor` row entirely. The spec editor was never dispatched this run, so a "0 dispatches" row is misleading clutter.
- **`--no-review`** was passed → omit the `spring-boot-reviewer` and `react-reviewer` rows.
- **`--no-mock`** was passed → omit the `mock-implementer` row.
- **`--backend-only`** → omit frontend + mock + ux-consultant + react-reviewer rows.
- **`--frontend-only`** → omit backend + mock + infra + spring-boot-reviewer rows.

---

## Repos Modified

### {repo-name}
- {summary of changes per repo — files, migrations, endpoints, tests}
- **Worktree**: {worktree path} on branch `feature/{feature-slug}`

---

## Next Steps
- [ ] {run tests}
- [ ] {register roles}
- [ ] {deploy order}
- [ ] {publish PRs — Phase 8 will handle this if `--with-pr` was passed; otherwise create them manually or re-run with `--with-pr`}
```

---

#### Step 7.3b: Present the report to the user

Regardless of which path produced `report.md` (reporter in the normal case, or the Step 7.3 fallback on reporter failure), surface it to the user — show the report's key tables, repos modified, and next steps. Read `{run_dir}/report.md` and present it; do not re-derive or re-author the content here. If `--with-pr` was passed, Phase 8 will append a `## Pull Requests` section to this same `report.md` after PRs are created — no PR creation happens in Phase 7.

#### Step 7.4: Archive scratchpad + history

Set Status to COMPLETED. Archive the run to history for trend comparison by future reporter runs:

**Pre-check**: verify the feature branch was merged to main in each worktree. If not, remind the user:
```
⚠ Worktrees still exist and may not be merged:
  - {repo}: feature/{slug} on worktree at {path}
  Run `git log main..feature/{slug}` to check unmerged commits.
Archive anyway? (yes / no)
```

No move, no copy — archival is implicit.

`{run_dir}` = `{workspace_root}/{slug}/runs/deliver/{run_id}/` already sits in the permanent location. The timestamp prefix of `{run_id}` makes it chronologically sortable. Listing `runs/deliver/` in reverse-sort gives the history view for free.

**Note**: Phase 7 does NOT emit `run_end` — that fires at the end of Phase 8 (Step 8.7) once PR publish + feedback offering complete. Phase 7 sets the scratchpad Status to `IN_PROGRESS` (still — Phase 8 has work to do); the COMPLETED transition happens in Phase 8.7.

That's the archival step. Cleanup (e.g., deleting old runs after N months) is a separate user-initiated maintenance action — not this skill's job.

#### Step 7.5: Mark deferred follow-up file as consumed (only if this run was a deferred resume)

If pre-flight Step 1.7 loaded a deferred follow-up file as the feature input (the scratchpad's Run Info section will have a `deferred_source_file: {path}` field — set by pre-flight when `--from-deferred` was used or the interactive picker chose one), flip that file's frontmatter from `status: pending` to `status: consumed`.

Read the path from the scratchpad. Open the file. Edit only the `status` line in the frontmatter:

```yaml
# before
status: pending

# after
status: consumed
```

Also append a `consumed_at: {UTC ISO-8601 timestamp}` and `consumed_by_run_id: {this run's run_id}` line to the frontmatter — useful when the user later wants to know which run actually shipped the deferred work.

If the scratchpad has no `deferred_source_file` field, this step is a no-op — skip silently.

If the file is missing on disk (someone deleted it mid-run), log a warning and continue: `"⚠ Deferred source file {path} not found at consume time. Continuing — the slice was already implemented in this run."`

`consumed` files are NOT surfaced by pre-flight Step 1.7 on future runs — the user can delete them by hand for cleanup, or keep them as audit trail.

---

### INTERRUPTION HANDLING

Apply the shared rules at `{plugin_dir}/rules/interruption-and-resume.md` — the user commands (`skip`, `stop`, `restart from phase X`), automatic interruption triggers (parallel fail, context limit, non-retryable error), scratchpad `Status` vocabulary (IN_PROGRESS / INTERRUPTED / COMPLETED / FAILED), and the required `checkpoints.jsonl` events (`run_end` / `phase_end`) are all defined there.

`/deliver` specifics: if a parallel Phase 5 agent defers after retry, the pipeline blocks on advancing to Phase 5.5 until the user resumes or explicitly approves continuing without the deferred agent.

---

### FLAG BEHAVIOR SUMMARY

| Flag | Skips | Starts From |
|------|-------|-------------|
| (none) | — | Phase 1 — architect decides frontend/mock |
| `--skip-spec-edit` | Phase 3 | Phase 1 → 2 → 4 → 5 |
| `--skip-backend` | Phase 3 + 5a | Phase 1 → 2 → 4 → 5b,5c,5d |
| `--frontend-only` | Phase 3 + 5a + 5c + 5d | Phase 1 → 2 → 4 → 5b |
| `--backend-only` | Phase 5b + 5c + 5d | Phase 1 → 2 → 3 → 4 → 5a |
| `--with-infra` | — | Forces Phase 5d even if architect didn't flag it |
| `--no-mock` | Phase 5c | — |
| `--no-review` | Phase 5.5 | Phase 5 → 6 directly |
| `--with-pr` | — | Phase 8 publishes draft PRs (one per repo) with cross-repo linking; otherwise Phase 8 only runs the feedback offering |
| `--publish-despite-blockers` | — | Phase 8 PR publish ignores Phase 6 blocker gate (use only after manual review) |
| `--no-feedback-prompt` | Phase 8 Step 8.6 | Skip the end-of-run feedback prompt (CI-friendly) |
| `--resume` | Completed phases | Reads scratchpad, continues from current phase |

**Architect auto-detection** (when no conflicting flag is set):
- `Frontend Changes Required: No` → Phase 5b skipped automatically
- `Mock Server Update Required: No` → Phase 5c skipped automatically
- Affected Services list → Phase 5a loops only for listed services
