### Scratchpad Template

The scratchpad lives at `{run_dir}/scratchpad.md` where `{run_dir}` = `{workspace_root}/{slug}/runs/deliver/{run_id}/`. Per-run isolation — each feature gets its own directory so two features can run in parallel on the same workspace without token accounting bleeding.

`{run_id}` format: `{YYYY-MM-DD-HHMMSS}-{feature-slug}` (see `{plugin_dir}/rules/observability.md`). The timestamp provides uniqueness; the feature slug provides readability. On same-second collision, append `-2`, `-3`, …

#### Directory Structure
```
{workspace_root}/{slug}/runs/deliver/
└── {run_id}/                          <- THIS run's {run_dir}
    ├── scratchpad.md                  <- lean phase index
    ├── checkpoints.jsonl              <- unified event log (see observability.md)
    ├── run-notes.md                   <- durable observations agents flagged this run (the end-of-run /learn offering reads it)
    ├── outputs/
    │   ├── phase-1-requirements.md
    │   ├── phase-2-architecture.md
    │   ├── phase-3-diffs.md
    │   ├── phase-5-5-code-review.md
    │   └── phase-7-execution-report.md
    ├── tasks/                         <- implementation tasks + review findings
    │   └── *.md
    ├── review/                        <- per-repo code-review reports (Phase 5.5)
    ├── security-review/               <- optional (--force-security-review; per-repo reports)
    ├── assessment.md                  <- Phase 6 output
    ├── fix-rounds/                    <- optional (per fix-round artifacts)
    └── report.md                      <- Phase 7 final report (from reporter)
```

`{run_id}` is the enduring identity of a feature run — used in checkpoints, surfaced in the reporter, and what `--resume` targets. Archival is implicit: old run dirs sort by name (chronological), so listing `runs/deliver/` gives history for free. No separate `active/`, `completed/`, or `history/` subdirs.

#### scratchpad.md Template

```markdown
# Run Scratchpad

## Run Info
- **Skill**: deliver
- **Run ID**: {run_id}
- **Feature**: {feature description}
- **Workspace**: {workspace.name} ({slug})
- **Flags**: {flags used}
- **Started**: {date}
- **Current Phase**: {phase name}
- **Status**: IN_PROGRESS | INTERRUPTED | COMPLETED | FAILED
- **from_mock_source**: {absolute path or "none"}
- **from_mock_valid**: true | false | null
- **from_mock_defect**: {defect string or null}
- **browser_verify**: VERIFIED | ISSUES-FOUND | NOT_RUN: {reason} | n/a   (set by Phase 6 Step 6.5e)

---

## Phase Status

| Phase | Status | Duration | Tokens | Output File |
|-------|--------|----------|--------|-------------|
| 1. Requirements | PENDING/COMPLETED/SKIPPED | — | — | outputs/phase-1-requirements.md |
| 2. Architecture | PENDING/COMPLETED/SKIPPED | — | — | outputs/phase-2-architecture.md |
| 3. Spec Edit | PENDING/COMPLETED/SKIPPED | — | — | outputs/phase-3-diffs.md |
| 4. Spec Sync | PENDING/COMPLETED/SKIPPED | — | — | — |
| 5. Implementation | PENDING/COMPLETED/SKIPPED | — | — | — |
| 5.5. Code Review | PENDING/COMPLETED/SKIPPED | — | — | outputs/phase-5-5-code-review.md |
| 6. Assessment | PENDING/COMPLETED/SKIPPED | — | — | — |
| 7. Summary | PENDING/COMPLETED | — | — | outputs/phase-7-execution-report.md |

## Architecture Flags
- **Affected Services**: {list}
- **Auto-detected phases**: {from rule #2}
- **Skipped phases**: {list with reasons}
- **Frontend Required**: Yes/No
- **Mock Required**: Yes/No
- **Infra Required**: Yes/No

---

## Implementation Tasks

| # | Task ID | Repo | Agent | Status | Duration | Tokens | Worktree | Files Changed |
|---|---------|------|-------|--------|----------|--------|----------|---------------|

---

## Agent Dispatch Log

| # | Phase | Agent | Task ID | Duration | Tokens | Outcome |
|---|-------|-------|---------|----------|--------|---------|

---

## Context Budget
- Avg task file: ~{N} tokens | Max: ~{N} tokens
- Total tasks: {N}
- Per-dispatch input estimate: ~{N} tokens
- **Window watch**: OK   <!-- Phase 5 mid-phase watch sets: EXCEEDED at task {N} ({windowTokens} tokens) -->


## Resume Instructions
To resume: `/deliver --resume --workspace={slug}`
```

---

### Resume Flow (`--resume`)

When `--resume` is passed:

1. Read the workspace config at `{workspace_root}/{workspace}/config.json`
2. List `{runs_dir}/*/` and scan each `scratchpad.md` for `Status: IN_PROGRESS` — get all in-flight runs
3. If none → "No active pipeline found. Start a new one with `/deliver <description>`"
4. If exactly one → use it
5. If multiple AND `--feature=<slug>` passed → use that slug
6. If multiple AND no `--feature` → list them and ask user:
   ```
   Multiple pipelines in-flight:
     1. book-upload-a1f2 — Phase 5a — started 2h ago
     2. contract-types-c3d4 — Phase 2 — started 12m ago
   Which to resume? (1/2)
   ```
7. Read `{run_dir}/scratchpad.md` (where `{run_dir}` = `{runs_dir}/{chosen-run-id}/`)
8. Parse the lean index to determine:
   - Which phases are COMPLETED (skip them)
   - What the current phase is (resume from here)
   - Implementation task statuses (which parallel tasks are done)
   - Do NOT read output files yet — load them lazily when needed for the current phase
9. Present a summary to the user:
   ```
   Resuming pipeline: {feature name}
   Workspace: {workspace.name} ({workspace.slug})
   Feature slug: {slug}

   Completed phases: {list}
   Resuming from: {current phase}

   Implementation tasks:
   - [x] Backend: {service} — 3 endpoints (COMPLETED)
   - [ ] Frontend — UX + implement (IN_PROGRESS — will restart)
   - [x] Mock — 3 endpoints (COMPLETED)

   Continue?
   ```
10. **IN_PROGRESS tasks** restart from the beginning — implementers are idempotent (read existing code before writing).
11. On approval, emit the resume `phase_start` for the current phase to `{run_dir}/checkpoints.jsonl` with `session_id` = `$CLAUDE_CODE_SESSION_ID` (per `rules/observability.md` § Resume semantics), then continue.

---

### Pre-flight: Validate Repos + Create Scratchpad

**Step 0: Resolve the workspace root directory.**

Workspaces are registry-tracked and live in their project directories; `{workspace_root}` here is just the parent of the resolved workspace.

1. Run `node {plugin_dir}/scripts/workspace-root.js --check`. Exit 0 = at least one workspace is registered (or an env override is set), continue to step 3. Exit 2 = nothing registered on this machine — `/deliver` has nothing to run against. Stop with:

   ```
   No PipeCrew workspace found on this machine.
   Onboard one first: /pipecrew:discover (from your project directory),
   or /pipecrew:join <memory-repo-url> if a teammate already shared one.
   ```

2. (Removed — there is no global storage root to configure; placement happens in /discover and /join.)

3. Capture the resolved path: `{workspace_root} = $(node {plugin_dir}/scripts/workspace-root.js --get --workspace={workspace})` — passing the selected slug returns the parent of *that* workspace, so this is correct even when the workspace lives outside the default root (workspaces are registry-tracked and can live anywhere). If the slug isn't known yet, omit `--workspace` to get the session-resolved root (cwd inference — a session inside a workspace's folder or repos resolves that workspace — falling back to the configured default workspace). Use this alias everywhere in the remaining steps — wherever a phase file shows the literal `~/.claude/pipecrew/workspaces/`, substitute `{workspace_root}/`.

**Step 1: Load and validate workspace config.**

Read `{workspace_root}/{workspace}/config.json`. Run the validator:

```bash
node {plugin_dir}/scripts/validate-config.js {workspace_root}/{workspace}/config.json
```

If validation fails (exit code 1), print the errors and stop. If warnings exist, print them and continue.

Extract key references from the config into short aliases used throughout the rest of the pipeline:
- `{runs_dir}` = `{workspace_root}/{slug}/runs/deliver/` — base for all feature runs (replaces the old `config.workspace.pipeline_dir`)
- `{run_dir}` = `{runs_dir}/{run_id}/` — this specific run (computed once in Step 2)
- `{repos.*}` = `config.repos` — iterate for path validation
- `{services.*}` = `config.services` — iterate for service→repo→spec lookups
- `{domain}` = `config.domain` — passed to the product-owner and architect
- `{plugin_version}` = the running plugin's version — resolve once via `node -p "require('{plugin_dir}/.claude-plugin/plugin.json').version"`; stamped (with `{run_id}`) as provenance trailers on every commit this run creates (Phases 5 / 5.5 / 8)

**Step 1.5: Verify discovery artifacts — hard stop if platform.md missing.**

Phase 2 (Architecture) dispatches the solution-architect with `{workspace_root}/{slug}/context/platform.md` as a required input. Check for its existence BEFORE running any phase — a missing `platform.md` produces an ugly Phase 2 failure otherwise.

```bash
test -f {workspace_root}/{slug}/context/platform.md
```

If the file exists, continue. If missing, print the detailed "missing platform.md" block below and stop.

**Missing-platform.md stop message:**

```
✗ Workspace missing context/platform.md — cannot run /deliver.

/deliver Phase 2 (Architecture) requires platform.md to ground the
architect's design. Without it, the architect has no model of your
domain, services, entities, or integration patterns — design-mode
output would be generic and unusable.

The file is generated by /discover Phase B2 when it dispatches the
solution-architect in discovery mode to read your codebase.

Recommended: run /discover (or resume it if onboarding was partial)

  /discover --resume --workspace={slug}

This will pick up from wherever /discover left off. If Phase B2 was
already completed, the file may have been hand-deleted or moved — check
{workspace_root}/{slug}/context/ for any .md files and restore it, then
re-run /deliver.

Alternative (not recommended): hand-write a minimal platform.md with at
least these sections filled:
  ## Domain
  ## Service Map (table: Service | Repo | Type | Spec | Description)
  ## Integration Patterns
  ## Entities & Ownership

Quality caveat: a hand-written platform.md captures only what you
remember, not what /discover's architect synthesizes from actual code.
Expect the architect in Phase 2 to miss cross-service coupling, implicit
contracts, and tech-stack divergences. For production features, running
/discover is cheaper long-term than repeated /deliver fix rounds.
```

**Step 1.6: Warn on missing soft artifacts (do not stop).**

Check and warn — each one degrades quality in a specific way, but none blocks the run.

| Artifact | Check | Warning if missing |
|---|---|---|
| Repo context file (one per repo in `config.repos`) | `test -f {repo.path}/AGENTS.md \|\| test -f {repo.path}/CLAUDE.md` (canonical `AGENTS.md`; legacy workspaces have only `CLAUDE.md`) | "⚠ {repo} missing AGENTS.md — Phase 5 implementer will re-derive conventions from code (3-5× more tokens per dispatch). Run `/discover --resume --workspace={slug}` to generate it." |
| Workspace agents | `node {plugin_dir}/scripts/workspace-agents.js publish --workspace-dir={workspace_root}/{slug} --dry-run` (read-only — pre-flight never publishes), plus `test -f {workspace_root}/{slug}/agents/product-owner.md` and `test -f {workspace_root}/{slug}/agents/assessor.md` | Any `would-publish:` line → "⚠ Workspace agents not published or out of date: {roles}. Unpublished ones run as a fallback (`general-purpose` for the product-owner and assessor). Run `node {plugin_dir}/scripts/workspace-agents.js publish --workspace-dir={workspace_root}/{slug}`, then `node {plugin_dir}/scripts/sync-root-claude.js --config={workspace_root}/{slug}/config.json` — they load in the next session." Each `not-portable:`, `bad-name:` or `conflict:` line → "⚠ {that line}". Exit 2 (no `agents/` dir), or `product-owner.md` / `assessor.md` missing from it → "⚠ Workspace {role} agent not generated — Phase 1 / Phase 6 have no agent definition to run. Generate it per `{plugin_dir}/rules/workspace-agents.md` § 5." |
| `context/audit-findings.md` | `test -f {workspace_root}/{slug}/context/audit-findings.md` | "ℹ audit-findings.md not present — Phase 4.5 `## Known Anti-Patterns` will use plugin stack catalog only. If this workspace was onboarded before audit findings existed, run `/discover --resume` to generate." |

Print all warnings at once as a grouped block so the user sees the full health check, then continue:

```
Pre-flight health check:
  ✓ config.json
  ✓ context/platform.md
  ⚠ abvi-publisher-service/CLAUDE.md — missing (implementer will re-derive conventions)
  ⚠ Workspace agents product-owner, assessor — not published or out of date (unpublished: general-purpose fallback)
  ℹ context/audit-findings.md — not present

{N} soft warnings. /deliver will proceed with degraded quality on those points.
Run `node {plugin_dir}/scripts/workspace-agents.js publish --workspace-dir={workspace_root}/{slug}` to publish the workspace agents (they load in the next session).
Run `/discover --resume --workspace={slug}` to generate the other missing artifacts at any time.
```

Only stop if a HARD artifact (config.json, platform.md) is missing. Soft artifacts produce warnings and proceed.

**Step 1.7: Check for deferred follow-up items.**

Phase 4.5 may have written deferred sub-tasks to `{workspace_root}/{slug}/deferred/<feature-slug>.md` if a previous run's user picked "Minimum only" at the plan gate (see `phases/phase-4-plan.md` — section "When user picks 'Minimum only'"). This step decides whether to load one of those deferred files as the feature input for THIS run.

Scan: `ls {workspace_root}/{slug}/deferred/*.md 2>/dev/null` and parse each file's frontmatter for `status`. Pending files have `status: pending`; consumed files have `status: consumed` and are ignored here.

Branch on the CLI:

| Condition | Action |
|---|---|
| `--from-deferred=<feature-slug>` was passed with a value | **Direct resume.** Read `{workspace_root}/{slug}/deferred/<feature-slug>.md`. If the file is missing or has `status: consumed`, error and stop with the exact path that was checked. If `status: pending`, use the file's body as the feature input — substitute it for any `<feature description>` argument the user typed. Record `deferred_source_file: {path}` in the scratchpad Run Info so Phase 7 can mark it consumed. Log: `"Resuming deferred slice from {path} (source run: {source_run_id})."` |
| `--from-deferred` was passed without a value AND ≥1 pending file exists | **Interactive resume.** List the pending files (slug, source run age, deferred-task count), prompt: `"Pick one to resume (1..N) or `c` to cancel."` On a number: same as direct-resume above using that file. On `c`: stop the run. |
| `--from-deferred` was passed without a value AND zero pending files exist | Error and stop: `"--from-deferred passed but no pending deferred files in {workspace_root}/{slug}/deferred/."` |
| No `--from-deferred` flag AND ≥1 pending file exists | **Heads-up only — do NOT prompt.** Print `"ℹ {N} deferred follow-up items in {workspace_root}/{slug}/deferred/. Use \`/deliver --from-deferred=<feature-slug>\` to resume one."` Continue with the user's typed feature description. |
| No `--from-deferred` flag AND zero pending files | Silent. Continue. |

When a deferred file is loaded (either branch), the new `run_id` is still computed in Step 2 from the deferred file's `feature` field (not a new slug from the user's typed description, which may have been ignored). The new run is a fresh run dir; the source deferred file's `source_run_id` is just a back-reference, not the run identity.

**Step 1.8: Check for `--from-mock` artifact.**

This step decides whether to load a pre-approved `/mock-requirements` artifact to skip Phase 1
(product-owner) and Phase 5b (ux-consultant). It runs immediately after Step 1.7 and before
Step 2 (run_id computation), so an interactive slug-pick can still influence the feature slug.

Branch on the CLI:

| Condition | Action |
|---|---|
| `--from-mock=<slug>` passed with a value AND the dir `{ws}/mocks/<slug>/` does NOT exist | **Hard stop (EC-2).** Print: `"✗ No mock artifact found at {ws}/mocks/<slug>/. Run /mock-requirements <feature> first, or omit --from-mock."` Do NOT silently fall back to Phase 1. |
| `--from-mock=<slug>` passed with a value AND dir exists | Run `node {plugin_dir}/scripts/mock-artifact.js --validate=<slug> --mocks-dir={ws}/mocks`. Exit 0 → record `from_mock_source: {ws}/mocks/<slug>`, `from_mock_valid: true`, `from_mock_defect: null` in scratchpad Run Info. The new `run_id` (Step 2) is computed from this validated `<slug>` (the same slug-derivation rule as `--from-deferred` uses its file's `feature` field) so the mock artifact and the run share the same slug identity. Exit 1 → record `from_mock_source: {ws}/mocks/<slug>`, `from_mock_valid: false`, `from_mock_defect: {defect string from the helper's JSON output}` in scratchpad; print: `"⚠ Mock artifact '<slug>' present but invalid ({defect}). Falling back to normal Phase 1 + Phase 5b."` Continue pipeline. |
| `--from-mock` passed WITHOUT a value AND ≥1 slug exists | Run `node {plugin_dir}/scripts/mock-artifact.js --list --mocks-dir={ws}/mocks`; display the slugs; prompt: `"Pick a slug to use with --from-mock, or 'c' to cancel."` On selection: treat as `--from-mock=<selected>` and re-run the validation branch above. On `c`: stop the pipeline. |
| `--from-mock` passed WITHOUT a value AND zero slugs exist | Stop: `"--from-mock passed but no mock artifacts found under {ws}/mocks/. Run /mock-requirements first."` |
| No `--from-mock` flag | **Silent. No lookup, no warning, no mention of mocks.** (EC-3) Continue. |

Scratchpad fields written by this step (consumed by Phase 1 and Phase 5b guards):
```
from_mock_source: {absolute path} | "none"
from_mock_valid:  true | false | null   (null = --from-mock not passed)
from_mock_defect: {defect string} | null
```

Add these three fields to the scratchpad Run Info section. When `--from-mock` was not passed,
set all three to `null` (or omit them — the Phase guards treat absent as null).

**Step 2: Compute `run_id`.**

Derive a kebab-cased feature slug from the feature description: lowercase, replace any run of non-alphanumeric characters with a single `-`, strip leading/trailing dashes, truncate to 24 chars. Prepend the current UTC timestamp in `YYYY-MM-DD-HHMMSS` format:

```
run_id = "{YYYY-MM-DD-HHMMSS}-{feature-slug}"
```

If `{runs_dir}/{run_id}/` already exists (same-second collision), append `-2`, `-3`, … until unique.

On `--resume`, read the existing `run_id` from the scratchpad — do not generate a new one.

**Step 3: Detect other in-flight runs (parallel run safety).**

Scan `{runs_dir}/*/scratchpad.md` for files with `Status: IN_PROGRESS`. If any exist:
```
{N} run(s) already in-flight on this workspace:
  - 2026-04-15-091234-book-upload (Phase 5a, started 2h ago)
  - 2026-04-15-104502-contract-types (Phase 2, started 12m ago)

Starting a new run for: "{feature description}"
Continue? (yes / no)
```

Proceed on "yes" — multiple runs can execute simultaneously. Each has isolated state (own tasks, outputs, checkpoints) since `{run_dir}` is unique.

**Warn** (don't block) if any in-flight run touches the same service spec this feature will edit — explain merge conflicts may happen at branch merge time.

**Step 4: Create the per-run directory.**

1. `mkdir -p {run_dir}/outputs {run_dir}/tasks {run_dir}/review {run_dir}/fix-rounds`
2. Emit the first `run_start` event to `{run_dir}/checkpoints.jsonl` with `skill: "deliver"`, `workspace_slug`, `args`, ISO8601 `ts`, `plugin_version` (`{plugin_version}`), and **`session_id`** (the value of the `$CLAUDE_CODE_SESSION_ID` env var — `echo "$CLAUDE_CODE_SESSION_ID"`). Recording it lets the site-view / reporter compute orchestrator-overhead tokens accurately from the session transcript (see `rules/observability.md` and `scripts/orch-tokens.js`); without it that overhead can't be attributed and shows as 0.
3. Write `{run_dir}/scratchpad.md` from the template in this phase file.
4. Set: Feature, Run ID, Workspace, Flags, Started date, Current Phase: "Phase 1: Requirements", Status: IN_PROGRESS.
5. **If `--auto-approve` was passed**, turn on the opt-in auto-approve marker so the plugin's hook stops prompting for safe implementer tool calls:
   ```bash
   node {plugin_dir}/scripts/autoapprove-marker.js on --run-dir={run_dir} --run-id={run_id}
   ```
   Print one line in chat: `[auto-approve ON] safe Edit/Write + build/test/git commands won't prompt; dangerous commands still will.` You MUST turn this off at run end (Phase 8 `run_end`) and on any interruption/abort with `node {plugin_dir}/scripts/autoapprove-marker.js off` — the marker also self-expires ~6h after the run goes idle, but turn it off explicitly so a later session is never affected. (If the hook isn't loaded yet — fresh plugin install/upgrade — the marker is harmless; it just won't take effect until the next `claude` restart.)

If `{run_dir}/` somehow already exists after the collision-suffix step, abort with a clear error — it indicates a clock or filesystem anomaly, not a user mistake.

**Step 5: Pre-flight usage gate.**

Read `~/.claude/stats-cache.json`. Find today's date in `dailyModelTokens`. Sum tokens per model. Compare against the observed daily ceiling (the max daily value for each model in the history).

If any model exceeds 80% of its observed ceiling:

```
⚠️ Today's {model} usage is at {N}% of your observed daily budget.
This pipeline typically consumes {estimate}. You may hit rate limits mid-run.
Continue anyway? (yes / no)
```

**Behavior: warn and continue.** Do not hard-block. The user decides.

If `stats-cache.json` doesn't exist or has no data for today, skip the gate silently.

**Step 6: Auto-start the live pipeline view. (MANDATORY — do not skip.)**

This is not optional and not "if you remember". Every `/deliver` run launches the
site-view server during pre-flight, **before Phase 1**, so the user can watch the
crew from the first dispatch. Skipping it is the #1 reported site-view defect
("it didn't start automatically"). Launch it with `Bash` + `run_in_background: true`:

```bash
node {plugin_dir}/skills/site-view/server.js --workspace={workspace_slug} --run-id={run_id}
```

Then, in chat, print exactly one line so the user knows where to look:

```
[site-view ▶] http://127.0.0.1:{port}  (watching {run_id})
```

Read the launch log (the background task's output) to get the actual `{port}` —
it auto-increments from 5173 on `EADDRINUSE`, so it may not be 5173. The server
auto-opens the browser, reads `scratchpad.md` + `checkpoints.jsonl` +
`awaiting_input.json` from `{run_dir}`, and stays up until the terminal closes.

Do not wait for the server process to finish. Continue immediately to Phase 1.

**One-time permission setup (check + tip — print once, then proceed).** Phase 5 implementers each make dozens of `Bash`/`Edit`/`Write` calls, and Claude Code prompts to approve each one that isn't pre-approved — separate from the pipeline's own approval gates, and the usual cause of "why am I being asked so much during implementation?". The same gap is behind two specific failures: a dispatched agent's ADR write under `context/adrs/` being denied, and the backend compile prompting because the implementer lacked build permission. The `setup-workspace-permissions.js` helper fixes all of these at once, but it is currently only offered in `/discover` — so surface it here too.

First run a **non-writing** check to see whether this workspace already has a persistent allowlist (skip the whole step on `--resume`):

```bash
node {plugin_dir}/scripts/setup-workspace-permissions.js --config={workspace_root}/{slug}/config.json --dry-run
```

- If every target reports `+0 dirs, +0 allow rules` (already fully configured), print nothing — the allowlist is in place.
- Otherwise (not set up, or missing rules) print this block once, then continue (do **NOT** block the pipeline on it):

```
[tip] Cut Claude Code's per-tool-call approval prompts during implementation (this is separate from the pipeline's phase-boundary gates):
  • This run: press Shift+Tab → "accept edits", or re-run with --auto-approve.
  • Persistently: run once, then restart claude —
      node {plugin_dir}/scripts/setup-workspace-permissions.js --config={workspace_root}/{slug}/config.json
    It writes a safe-only allowlist (file edits, read-only + local-only git, worktree
    lifecycle, build/test for your stacks, and the Phase-6 chrome-devtools MCP) plus the
    cross-repo additionalDirectories at your repos' shared parent — so cross-repo edits,
    builds, the ADR write, and Phase-6 browser verification stop prompting. Destructive
    commands (push, reset --hard, rm, deploys) still prompt. See {plugin_dir}/docs/permissions.md.
```

Note the settings file loads on the **next** `claude` launch, so it quiets future runs; for the current run, Shift+Tab / `--auto-approve` is the immediate lever. Do not gate the pipeline on any of this; it is informational.

**Why checkpoints discipline matters for the UI:** the site-view derives the
agent lifecycle (which agents ran, per-repo identity, tokens, duration,
fix-round re-dispatches) primarily from `checkpoints.jsonl`, not the scratchpad
tables. Emit `agent_start` / `agent_end` (with `tokens`, `duration_ms`, `phase`,
`description`, `task`) per `rules/observability.md` for **every** dispatch —
including reviewers, the assessor, and fix-round re-dispatches — or those cards
will be missing/under-counted in the UI even though the run itself is fine.
Emit `orch_checkpoint` at phase boundaries so the ORCHESTRATOR token counter is
non-zero.

**Background dispatches must checkpoint per-completion.** When agents are
dispatched with `run_in_background: true` (e.g. Phase 5.5 reviewers, pipelined
fix rounds), emit each agent's `agent_end` **the moment its completion
notification arrives — one at a time, not batched after all of them finish.**
The site-view is what makes staggered completion visible: card A flips to *done*
while B/C are still *working*, the gate banner surfaces repo A's approval before
B finishes, etc. If you hold the `agent_end` events and write them together at
the end of the phase, every card snaps to done at once and the live pipelining
the user is watching for collapses back into a batch on screen — even though the
underlying work really did run concurrently. Emit `agent_start` for the whole
batch when you launch them; emit each `agent_end` as that specific agent reports
back.

---
