---
name: deliver-lite
description: "Fast lane for small features and for batches of feedback (UAT/demo comments) on a feature branch already in flight: one architect pass (MODE: lite) writes the requirements, a small design and the plan, then ONE approval gate, then parallel implementation and one review pass per repo. Between /patch (mechanical, recipe-driven) and /deliver (full design). Small additive contract changes are allowed; anything bigger — a new role or auth path, a breaking contract, a data migration, a new cross-service event, infra, a release order, more than 3 repos — is escalated to /deliver. Same agents, worktrees, run layout (runs/deliver/), observability and site-view as /deliver. Commits locally on its own feature branch (worktree mode); never pushes or opens a PR. Usage: /deliver-lite \"<feature description>\" | /deliver-lite --feedback=<file|-> [--branch=<name> | --from-run=<run_id>]"
---

# /deliver-lite

**Agent dispatches:** every prompt you send to an agent includes a line `plugin_dir: <this plugin's folder, absolute path>`, placed after any leading directive lines the agent requires first (`MODE:`, `AGENT SKILL:`, `PERSPECTIVE:`, `DEPTH:`).

## Usage
```
/deliver-lite "<feature description>"                     [options]   # small new feature
/deliver-lite --feedback=<file|-> [--branch=<name>]         [options]   # feedback batch on an in-flight branch
/deliver-lite --feedback=<file|-> --from-run=<run_id>       [options]   # baseline = that run
options: [--env=<name>] [--no-review] [--commit] [--no-worktrees] [--workspace=<slug>]
```

| Flag | Default | Effect |
|------|---------|--------|
| `--feedback` | — | Feedback mode. A file with the items (bullets, numbered lines or paragraphs), or `-` to paste them in chat |
| `--branch` | current feature branch | Feedback mode: the in-flight branch. Its `/deliver` (or earlier `/deliver-lite`) run is the baseline, and its worktrees are reused |
| `--from-run` | — | Feedback mode: the baseline run id under `runs/deliver/` (instead of finding it from the branch) |
| `--env` | none | After the build, ask you to deploy to this environment, then re-run only the acceptance cases the change touched (`/test-and-fix --cases`) |
| `--no-review` | review ON | Skip the per-repo review pass |
| `--commit` | OFF | Only with `--no-worktrees`: commit each task on your current branch (without it, nothing is committed and the review pass is skipped). In worktree mode every task is committed on `feature/{slug}` anyway, as in `/deliver` |
| `--no-worktrees` | worktrees ON | Work in place on each repo's current branch |
| `--workspace` | auto-detect | Workspace slug, resolved via the registry |
| `--no-feedback-prompt` | prompt | Skip the end-of-run offer to learn from the run (CI-friendly) |

### Examples
```
/deliver-lite "add an export-to-CSV button on the products list"
/deliver-lite "filter customers by country" --no-worktrees --commit
/deliver-lite --feedback=uat-notes.md --branch=feature/product-list --env=staging
/deliver-lite --feedback=-                                  # paste the items; branch = the one you are on
```

### Which lane?
| The change… | Use |
|---|---|
| is mechanical and a recipe covers it | `/patch` |
| is small: obvious requirements, at most an additive contract change, ≤ 3 repos | `/deliver-lite` |
| needs a new domain, role, breaking contract, data migration, new event, infra, release order, or real product/UX design | `/deliver` |

## Instructions

### CRITICAL RULES

1. **One design dispatch, one gate.** The `solution-architect` in `MODE: lite` writes the requirements and the design in one dispatch. The user answers everything at ONE approval gate before any repo is touched. The only other gate is a review fix round with non-mechanical criticals.
2. **The escalation rule is enforced by a script, not by judgment alone.** `scripts/lite-design.js validate` must pass before the gate. Escalated items never reach the build; if every item escalates, the run stops after the gate with the `/deliver` command to run.
3. **Same layout as `/deliver`.** Run dir `{ws}/runs/deliver/{run_id}/`; outputs `outputs/phase-1-requirements.md` and `outputs/phase-2-architecture.md`; `tasks/`, `review/`, `checkpoints.jsonl`, `report.md`. Use `/deliver`'s phase numbers in checkpoint events (`2` design, `3`/`3a`/`3b` contract, `4.5` tasks, `5a`–`5d` build, `5.5` review, `5.75` security, `6` assessment, `7` report). Every event carries `skill: "deliver-lite"`.
4. **Requirements are versioned** (ADR-007, `/deliver` CRITICAL RULE 19). Feature mode: `amend-requirements.js init` after the gate. Feedback mode: a NEW run seeded from the baseline run (`lite-design.js seed` — the baseline run is never modified); the approved feedback becomes the next version through `amend --source followup`. Any later change: `begin` → edit → `amend`.
5. **Dispatch from task files.** Task files are written by `scripts/assemble-task-file.js` from descriptors made by `scripts/lite-design.js descriptors`. The implementer dispatch list comes from `scripts/lite-design.js dispatch-list` (task-file frontmatter) — never from an LLM result.
6. **Never push, open a PR, or merge.** Worktree mode: one local commit per task on `feature/{feature-slug}` with the `/deliver` provenance trailers (the review diff needs commits). `--no-worktrees`: commit on the current branch only with `--commit`.
7. **Shared rules apply** as in `/deliver`: checkpoints per `rules/observability.md` (`agent_start`/`agent_end` around every dispatch), gates via `scripts/gate.js open/close`, retries per `rules/transient-failures.md`, `subagent_type` via the TYPE_TO_AGENT table in `skills/deliver/phases/dispatch-rules.md`, a returned `## Notes for /learn` section appended to `{run_dir}/run-notes.md` (dispatch-rules.md § "Learning notes capture"), write files with file tools (not heredocs), plain direct language in chat (`/deliver` CRITICAL RULES 16–18).

## PHASES

| Phase | File |
|-------|------|
| Pre-flight: workspace, run dir, site-view | `phases/pre-flight.md` |
| 2 · Lite design + the gate | `phases/phase-design.md` |
| 3 · Contract delta, 4.5 · task files, 5 · implementation | `phases/phase-build.md` |
| 5.5 · review, 5.75 · security, 6 · assessment | `phases/phase-review.md` |
| Tests: case mapping, targeted case update, `--env` re-run | `phases/phase-tests.md` |
| 7 · report + commit | `phases/phase-report.md` |

Load each phase file only when you reach it.

## Escalation hand-off
Escalated items end the lite run's interest in them. The report prints, per escalated scope: `/deliver "<restated scope>" --from-lite={run_id}` — `/deliver` then seeds its Phase 1 from this run's triage and requirements.

## See also
- `/deliver` — the full pipeline; `--from-mock` when the UI needs design first
- `/patch` — recipe-driven mechanical changes
- `/test-and-fix --feature=<slug> --cases=<ids>` — re-run the acceptance cases a change touched
- ADR-009 (`/deliver-lite`), ADR-007 (versioned requirements)
