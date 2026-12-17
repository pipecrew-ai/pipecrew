---
name: deliver-lite
description: "Fast lane for small features: one architect pass (MODE: lite) writes the requirements, a small design and the plan, then ONE approval gate, then parallel implementation and one review pass per repo. Between /patch (mechanical, recipe-driven) and /deliver (full design). Small additive contract changes are allowed; anything bigger — a new role or auth path, a breaking contract, a data migration, a new cross-service event, infra, a release order, more than 3 repos — is escalated to /deliver. Same agents, worktrees, run layout (runs/deliver/), observability and site-view as /deliver. Commits locally on its own feature branch (worktree mode); never pushes or opens a PR. Usage: /deliver-lite \"<feature description>\""
---

# /deliver-lite

## Usage
```
/deliver-lite "<feature description>" [--no-review] [--commit] [--no-worktrees] [--workspace=<slug>]
```

| Flag | Default | Effect |
|------|---------|--------|
| `--no-review` | review ON | Skip the per-repo review pass |
| `--commit` | OFF | Only with `--no-worktrees`: commit each task on your current branch (without it, nothing is committed and the review pass is skipped). In worktree mode every task is committed on `feature/{slug}` anyway, as in `/deliver` |
| `--no-worktrees` | worktrees ON | Work in place on each repo's current branch |
| `--workspace` | auto-detect | Workspace slug, resolved via the registry |

### Examples
```
/deliver-lite "add an export-to-CSV button on the books list"
/deliver-lite "filter publishers by country" --no-worktrees --commit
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
4. **Requirements are versioned from the gate on** (ADR-007, `/deliver` CRITICAL RULE 19): after approval, `amend-requirements.js init`; any later change goes `begin` → edit → `amend`.
5. **Dispatch from task files.** Task files are written by `scripts/assemble-task-file.js` from descriptors made by `scripts/lite-design.js descriptors`. The implementer dispatch list comes from `scripts/lite-design.js dispatch-list` (task-file frontmatter) — never from an LLM result.
6. **Never push, open a PR, or merge.** Worktree mode: one local commit per task on `feature/{feature-slug}` with the `/deliver` provenance trailers (the review diff needs commits). `--no-worktrees`: commit on the current branch only with `--commit`.
7. **Shared rules apply** as in `/deliver`: checkpoints per `rules/observability.md` (`agent_start`/`agent_end` around every dispatch), gates via `scripts/gate.js open/close`, retries per `rules/transient-failures.md`, `subagent_type` via the TYPE_TO_AGENT table in `skills/deliver/phases/dispatch-rules.md`, write files with file tools (not heredocs), plain direct language in chat (`/deliver` CRITICAL RULES 16–18).

## PHASES

| Phase | File |
|-------|------|
| Pre-flight: workspace, run dir, site-view | `phases/pre-flight.md` |
| 2 · Lite design + the gate | `phases/phase-design.md` |
| 3 · Contract delta, 4.5 · task files, 5 · implementation | `phases/phase-build.md` |
| 5.5 · review, 5.75 · security, 6 · assessment | `phases/phase-review.md` |
| 7 · report + commit | `phases/phase-report.md` |

Load each phase file only when you reach it.

## See also
- `/deliver` — the full pipeline; `--from-mock` when the UI needs design first
- `/patch` — recipe-driven mechanical changes
- `/test-and-fix --feature=<slug> --cases=<ids>` — re-run the acceptance cases a change touched
- ADR-009 (`/deliver-lite`), ADR-007 (versioned requirements)
