---
name: discover
description: "Discover a new project for the PipeCrew. Inspects repos, interrogates the domain, generates workspace config + platform.md + CLAUDE.md files + domain-specific agents. Run once per project, then use /deliver to ship features."
---

**Agent dispatches:** every prompt you send to an agent includes a line `plugin_dir: <this plugin's folder, absolute path>`, placed after any leading directive lines the agent requires first (`MODE:`, `AGENT SKILL:`, `PERSPECTIVE:`, `DEPTH:`).

## Description

One-time workspace initialization. Scans parent directories for repos, detects tech stacks, asks domain questions, generates all workspace-layer files that the `/deliver` pipeline needs.

After `/discover` completes, you have:
- `{workspace_root}/{slug}/config.json` — workspace config
- `{workspace_root}/{slug}/context/platform.md` — domain architecture context
- `{workspace_root}/{slug}/agents/` — domain-specific agents (product-owner, assessor, troubleshooter; the UX consultant uses the base `pipecrew:ux-consultant`)
- `CLAUDE.md` in each repo (generated or pre-existing)
- Optional `agent-context/` in repos where complexity warrants it

## Usage
```
/discover [parent_dir] [parent_dir2] ...
/discover --resume [--workspace=<slug>]
```

### Arguments
- `parent_dir`: one or more directories containing repos to discover (default: current working directory)

### Flags
| Flag | Effect |
|------|--------|
| `--resume` | Resume an interrupted onboarding from the scratchpad. Uses the per-repo profile cache (`runs/discover/state.json`) — skips `repo-discoverer` dispatches for any repo whose `HEAD` SHA + branch + REPO_PROFILE `schema_version` haven't moved since the last run. First-run benefit is zero; second-run benefit scales with how many repos are stable. |
| `--workspace=<slug>` | Required with `--resume` and `--refresh-observability` if multiple workspaces exist |
| `--refresh-cache` | Force a fresh scan of every repo in Phase B2.0 *and* update the saved cache with the new results. Treats every prior cache entry as a miss; on completion, writes the new profiles back to `state.json`. Use when you've made repo changes the cache can't detect (e.g., test fixture edits that don't move `HEAD`, schema-internal changes). |
| `--greenfield` | Skip repo scan, start with brainstorm + scaffold (see Phase Greenfield) |
| `--full` | Force a full re-discovery when re-running against an already-onboarded workspace, bypassing the incremental auto-detect gate (Phase A Step 1.5). Re-profiles ALL repos and rebuilds `config.json` + `platform.md` from scratch. Without this flag, a re-run that finds new repos defaults to **incremental** (onboard + merge only the new repos). See `{plugin_dir}/rules/incremental-discovery.md`. |
| `--memory-remote=<url>` | Enable GitHub-backed workspace memory and use `<url>` as the private remote. Sets `config.workspace.memory = { enabled: true, remote: <url>, visibility: "private", sync_mode: "hybrid" }` (the repo is meant to be shared across the team, so `hybrid` is the default — structural canon changes open a PR, bookkeeping commits directly; override with `--memory-sync-mode`); Phase D Step 8 bootstraps + syncs. Omit the value (`--memory-remote`) to have bootstrap create `{slug}-memory` via `gh repo create --private`. Memory is OFF by default; when this flag is absent, Phase D Step 8 still **offers** an opt-in prompt (default no) so the user can enable it without re-running. |
| `--memory-sync-mode=<commit\|pr\|hybrid>` | Sets `config.workspace.memory.sync_mode` (only meaningful with memory enabled). `commit` = push straight to `main` (solo). `pr` = every sync opens a `memory/*` PR. `hybrid` (default for a shared repo) = PR for `platform.md`/ADR changes, direct commit for bookkeeping. |
| `--refresh-observability` | Run only Phase B2.6 against an existing workspace — refreshes (or first-time backfills) the observability routing table at `context/observability.json` (and ensures `platform.md § Observability` points at it). Re-runs the IaC extractor across CDK / Terraform / k8s / docker-compose / Ansible, presents the draft for user curation (trace correlation header, dashboards, runbooks), validates, and writes the sidecar. If the workspace predates the routing table (no `observability.json` and no inline block), this flag performs a first-time backfill; if it has a **legacy inline OBSERVABILITY block** in platform.md, the refresh migrates it out to the sidecar. Requires `--workspace=<slug>` if more than one workspace exists. Skips Phase A/B1/B2.0/B2/B3/C/D. |
| `--auto-agents` | In Phase C Step 3.25, skip the interactive gate and automatically generate workspace-local implementers for every unsupported type — the non-interactive / CI path. Equivalent to choosing **Generate** for every type without prompting. Also auto-generates paired reviewers only if `--auto-reviewers` is also passed (reviewer generation is always opt-in). Default (no flag) = interactive gate. |

### Examples
```
/discover C:/work/shop
/discover /home/dev/projects/my-saas /home/dev/projects/my-saas-infra
/discover --resume
/discover --resume --workspace=my-saas
/discover --refresh-observability --workspace=my-saas
/discover C:/work/shop       # re-run after adding repos → auto-detects + offers incremental
/discover C:/work/shop --full # force a full re-discovery instead of incremental
```

## Instructions

### CRITICAL RULES

1. **Never overwrite existing CLAUDE.md files** without asking. If a repo already has one, read it and skip generation. The user may have hand-curated it.
2. **Never overwrite an existing workspace config.** If `{workspace_root}/{slug}/config.json` exists, you are re-running against an onboarded workspace — do NOT rebuild it from scratch. Phase A Step 1.5 auto-detects this: it diffs the scan against the config and, if repos were **added**, offers **incremental** onboarding (the default — onboard only the new repos and MERGE them into config.json / platform.md / diagrams) vs a full re-discovery vs abort. See `{plugin_dir}/rules/incremental-discovery.md`. The only time the whole config is rewritten is when the user explicitly chooses "full" (or passes `--full`).
3. **CLAUDE.md is required for every repo** that will participate in the pipeline. Agents read it first. No exceptions.
4. **Agent-context is optional.** Recommend it for complex repos. Skip for simple ones.
5. **Domain agents are templates.** The plugin ships template files; `/discover` fills in placeholders and writes finished agents to the workspace's `agents/` directory.
6. **The solution-architect does the heavy lifting in Phase B2.** It reads actual code, not just filenames. This produces a high-quality platform.md that all coordinating agents rely on.
7. **Track progress in a scratchpad.** Onboarding has 6 phases — any of them can fail (context limit, network error, user interruption). The scratchpad at `{workspace_root}/{slug}/runs/discover/{run_id}/scratchpad.md` tracks which phases completed and stores intermediate results so `/discover --resume` can pick up where it left off.
8. **Update the scratchpad after every phase completes** — before starting the next phase. Write the phase status AND any outputs produced (discovered repos, domain answers, etc.).
9. **Emit a one-line phase-done status in chat** — immediately after updating the scratchpad at the end of each phase, print exactly one line to the user in the format:

    ```
    [phase {CODE} ✔] {what-was-produced} ({metrics})
    ```

    Examples:
    - `[phase A ✔] 7 repos discovered, 3 api-services, 1 frontend (0:42)`
    - `[phase B2.0 ✔] 7 repo profiles written, 12 audit findings collected (1:08, 22k tokens — Sonnet, parallel)`
    - `[phase B2 ✔] platform.md generated — 11 entities, 7 patterns (2:14, 38k tokens — Opus, synthesis from profiles)`
    - `[phase C ✔] 2 CLAUDE.md + 2 agent-context generated, 3 domain agents written (6:12, 186k tokens)`

    This gives users a consistent, greppable progress signal without forcing them to open the scratchpad. Keep it to one line per phase — no trailing commentary. After the line, proceed to the next phase without waiting for acknowledgement.

    If a phase ends in partial failure (one agent failed after retry), the line gains a `⚠` suffix and one extra line listing what was deferred:
    ```
    [phase C ✔⚠] 1 CLAUDE.md generated, 1 deferred, 2 agent-context generated (6:45, 165k tokens)
      Deferred: order-service (529 after retry) — re-run /discover --resume
    ```

### OBSERVABILITY — unified run directory + event schema

**Authoritative spec**: `{plugin_dir}/rules/observability.md`. The event schema, enum values, and field semantics below are a summary — on any conflict, the observability doc wins.

**Run directory** — every onboarding run gets its own dir under the workspace:

```
{workspace_root}/{slug}/runs/discover/{run_id}/
├── scratchpad.md          human-readable phase state (used by --resume)
├── checkpoints.jsonl      machine event log (this section)
├── outputs/               phase artifacts (platform-draft.md, divergences.md, etc.)
└── report.md              final Phase D summary
```

**`run_id`** format: `{YYYY-MM-DD-HHMMSS}-{workspace-slug}`. Compute at the very start of the run, before any file write. If the resulting directory already exists (same-second collision), append `-2`, `-3`, ….

Stable workspace-level outputs (`config.json`, `context/platform.md`, `agents/`, `agent-memory/`) stay at workspace root — they're the enduring product of onboarding, not per-run artifacts.

**Event emission** — every event is one JSON object on its own line in `checkpoints.jsonl`. Append-only. Emit with `Write` (read + append) or shell `echo >> …`.

**Common fields** (every event): `ts` (ISO8601 UTC), `event`, `skill: "discover"`, `run_id`. Phase-scoped events also include `phase` and `stage`.

**Event types** — /discover emits the following (full schema in `rules/observability.md`):

| Event | When | Notable extras |
|---|---|---|
| `run_start` | First event, before Phase A | `workspace_slug`, `args`, `plugin_version` |
| `run_end` | Last event, after Phase D | `status`, `duration_ms` |
| `phase_start` | Entering any phase | `phase`, `stage` |
| `phase_end` | Phase complete, scratchpad updated | `phase`, `stage`, `duration_ms` |
| `agent_start` | **Immediately before** every `Agent` tool call (incl. the inline solution-architect in B2 and ux-consultant in B3) | `agent_type`, `description` (encode the repo for per-repo agents) |
| `agent_end` | Every `Agent` tool call returns | `agent_type`, `description`, token fields, `status`, optional `audit_findings_count` |
| `orch_checkpoint` | **At every phase boundary** (mandatory — see "Orchestrator overhead tracking" below) | `jsonl_offset`, `orch_since_last.{input,output,cache_read}_tokens` |
| `bash_slow` | Bash call > 5000 ms | `duration_ms`, `cmd_summary` (first 60 chars) |
| `retry` | Between a failed `agent_end` and its retry | `agent_type`, `description`, `retry_reason` |

Fields not in the source data → omit the key. Do not fabricate zero values.

**Parsing the `<usage>` block from Agent tool results:**

Every Agent tool response ends with a footer like:

```
agentId: a692490f10491aee9 (use SendMessage with to: 'a692490f10491aee9' to continue this agent)
<usage>total_tokens: 77922
tool_uses: 28
duration_ms: 242835</usage>
```

Parse with `/<usage>([\s\S]*?)<\/usage>/`, split the body by newlines, parse each `key: value` pair, coerce numeric values to integers. Copy the keys into the `agent_end` event (normalize to snake_case). Newer Claude Code versions also include `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens`.

If `<usage>` is absent (tool error before usage was reported), emit `agent_end` with `status: "failed"` and no token fields.

**Retry interaction**:
1. Emit `agent_end` with `status: "failed"` and whatever usage was returned (often none).
2. Emit `retry` with `retry_reason` (e.g., `"529 overloaded"`).
3. Wait per the Phase C rules (30 s / 60 s / `retry-after`).
4. Re-dispatch. Emit a fresh `agent_end` with `status: "ok"` on success, `status: "deferred"` if the retry also failed.

**Orchestrator overhead tracking (mandatory)** — the orchestrator itself consumes tokens (loading skills, reading repo source during discovery, approval gates, scratchpad + diagram writes). Capture this with the `orch_checkpoint` event at **every phase boundary** (A → B1 → B2.0 → B2 → B2.6 → B3 → C → D) so the end-of-run report can split orchestrator vs agent cost — this is what makes "tokens used by the orchestrator" visible. Procedure (identical to `/deliver` `dispatch-rules.md`):

1. **Record the session JSONL byte-offset** at the boundary (current size of the session transcript file).
2. **Compute `orch_since_last`** — the orchestrator-only delta since the previous `orch_checkpoint`: read the session JSONL from `previous_offset` to `current_offset`, sum the per-line `"usage"` fields (`input_tokens`, `output_tokens`, `cache_read_input_tokens`), then subtract any `agent_end` tokens already recorded in that range (they're attributed to the agent, not the orchestrator).
3. **Emit** the `orch_checkpoint` event with `jsonl_offset` and `orch_since_last.{input,output,cache_read}_tokens` (full schema in `rules/observability.md`).

**First `orch_checkpoint`** of the run: emit at the end of PRE-PHASE 0 (before Phase A) with `previous_offset = 0` — the baseline before any agents run. Update the `## Phase Status` table in the scratchpad with an `Orch Tokens` column alongside each checkpoint so humans see the overhead too; `checkpoints.jsonl` is the authoritative source the `reporter` reads at Phase D. Orchestrator overhead is typically 20–40% of total run cost (discovery reads a lot of repo code), so it is invisible without these events.

**Validation**: run `node {plugin_dir}/scripts/validate-checkpoints.js {run_dir}/checkpoints.jsonl` at the end of Phase D. Exit code 1 = schema violation (fix before archival). Exit code 2 = soft warning (record and continue).

**Phase D Step 7** reads this JSONL to produce the execution summary — see `phases/phase-d-verification.md`.

**Scratchpad vs checkpoints — two different files, two different jobs**:
- `scratchpad.md` — human-readable run state, used for `--resume`.
- `checkpoints.jsonl` — machine-readable event log, used for the summary, trending, and debugging failed runs.

Both are kept; neither replaces the other.

---

### SCRATCHPAD

**Created at the very start of onboarding** (before Phase A, after asking the workspace name AND after computing `run_id`). Lives at `{workspace_root}/{slug}/runs/discover/{run_id}/scratchpad.md`.

**Before writing the scratchpad**, the orchestrator MUST:
1. Compute `run_id` = `{YYYY-MM-DD-HHMMSS}-{slug}` from current UTC time. If `runs/discover/{run_id}/` already exists, append `-2`, `-3`, etc.
2. Create the directory: `mkdir -p {workspace_root}/{slug}/runs/discover/{run_id}/outputs`
3. Emit the first `run_start` event to `checkpoints.jsonl` in that dir.
4. Then write the scratchpad below.

```markdown
# Onboarding Scratchpad

## Run Info
- **Skill**: discover
- **Run ID**: {run_id}
- **Workspace**: {name} ({slug})
- **Parent dirs**: {parent_dir list}
- **Flags**: {flags used}
- **Discover mode**: full | incremental  (set by Phase A Step 1.5)
- **Started**: {date}
- **Current Phase**: {phase name}
- **Status**: IN_PROGRESS | INTERRUPTED | COMPLETED | FAILED

## Phase Status
| Phase | Status | Notes |
|-------|--------|-------|
| Greenfield | SKIPPED | (runs only if --greenfield or zero repos found) |
| A. Repo Discovery | PENDING | |
| B1. Domain Questions | PENDING | |
| B2.0. Per-repo Discovery | PENDING | |
| B2. Architect Synthesis | PENDING | |
| B3. Design System | PENDING | |
| C. Generation | PENDING | |
| D. Verification | PENDING | |

## Discovered Repos (filled by Phase A)
| # | Repo | Path | Type | Role | Spec | CLAUDE.md | Agent-Context |
|---|------|------|------|------|------|-----------|---------------|

## Domain Answers (filled by Phase B1)
- **Project name**: 
- **Domain sentence**: 
- **User roles**: 
- **Languages + RTL**: 

## Generation Status (filled by Phase C)
| Item | Status |
|------|--------|
| Workspace config | PENDING |
| Platform context | PENDING |
| Domain agents | PENDING |
| CLAUDE.md per repo | (per-repo rows added dynamically) |
| Agent-context per repo | (per-repo rows added dynamically) |
```

### RESUME FLOW (`--resume`)

Apply the shared resume rules at `{plugin_dir}/rules/interruption-and-resume.md` — how to find interrupted runs, pick a target, confirm with the user, and re-enter without creating a new run dir.

`/discover`-specific state to restore from scratchpad: the `## Discovered Repos` table (Phase A output) and the `## Domain Answers` block (Phase B1 output). Both must already be populated before Phase C can resume cleanly.

If `Discover mode: incremental`, also restore the `## Incremental` block (mode, existing config path, `new_repos` list). A resumed incremental run MUST continue with that same working set — do not fall back to full mode. If the block is missing (older run), treat the run as `full`. See `{plugin_dir}/rules/incremental-discovery.md` § "Resume interaction".

### PRE-PHASE 0: Workspace name + usage gate

**Step 0.0: Determine the workspace anchor (the project directory).**

The workspace is created **in the project directory, next to the repos being
discovered** — not under a machine-global storage root. Resolve the anchor:

1. `$PIPECREW_WORKSPACE_ROOT` set → `{workspace_root}` = its value (escape hatch, unchanged).
2. Exactly **one** `parent_dir` argument given → `{workspace_root}` = that directory
   (absolute) — the workspace stays with the repos even when discovering a directory
   other than the cwd.
3. Otherwise (no args, or several `parent_dir`s) → `{workspace_root}` = the session's
   current working directory.

Do NOT prompt "Where should PipeCrew store workspaces?" and do NOT call
`workspace-root.js --set` — there is no global root to configure. (Placement is
confirmed per-project in Step 0.1; the registry tracks the workspace by absolute path,
and cwd inference resolves it for every later session in the project tree.)

**Step 0.1: Ask workspace name + confirm placement.**

Before Phase A, the orchestrator must know the workspace name to create the scratchpad directory. Ask:

```
What's the project/platform name?
(e.g., "Online Shop", "Acme SaaS", "HealthTrack")
```

From the answer, derive the slug (kebab-case, ≤20 chars) and compute `run_id` = `{YYYY-MM-DD-HHMMSS}-{slug}`.

Then confirm placement in one line:

```
Workspace will be created at {workspace_root}/{slug}
(Press Enter to accept, or paste a different parent directory.)
```

If the user supplies a path, set `{workspace_root}` to it. If `{workspace_root}/{slug}`
already exists and is not an interrupted run of this same workspace (no `config.json`
from a prior onboarding — e.g. it's a code repo that happens to share the slug), STOP
and ask for a different name or parent. Use `{workspace_root}` everywhere the remaining
steps and phase files reference it.

**Step 0.2: Pre-flight usage gate** (same gate `/deliver` runs before Phase 1).

Read `~/.claude/stats-cache.json`. Find today's date in `dailyModelTokens`. Sum tokens per model. Compare against the observed daily ceiling (max daily value for each model in the history).

If any model exceeds **80%** of its observed ceiling:

```
⚠️ Today's {model} usage is at {N}% of your observed daily budget.
A full onboarding typically consumes {estimate} Opus tokens
(architect discovery + stack discovery + design system + docs generation).
You may hit rate limits mid-run.

Continue anyway? (yes / no)
```

Behavior: **warn and continue.** Do not hard-block. The user decides. If `stats-cache.json` doesn't exist or has no data for today, skip the gate silently.

**Step 0.3: Create the run directory.**

```bash
mkdir -p {workspace_root}/{slug}/runs/discover/{run_id}/outputs
```

If `runs/discover/{run_id}/` already exists (same-second collision), append `-2`, `-3`, … to `{run_id}` until unique.

Emit the first `run_start` event to `{run_dir}/checkpoints.jsonl` (see `rules/observability.md`). Then write the initial scratchpad from the template below. Then proceed to Phase A.

### PIPELINE

```
Phase Greenfield: Brainstorm + Scaffold ─ (only if --greenfield OR zero repos found)
Phase A:  Repo Discovery ─────── scan dirs, detect tech stacks, confirm with user
Phase B:  Domain Questions ────── 4 questions to the user
Phase B2.0: Per-repo Discovery ── repo-discoverer × N (Sonnet, parallel) → REPO_PROFILE JSON per repo
Phase B2: Architect Synthesis ── solution-architect (Opus, MODE: discovery) reads profiles, writes platform.md + diagrams, elevates critical audit findings to platform.md, then builds config.json
Phase B2.6: Observability ─────── extract IaC log destinations (reads config.json) + curate trace/dashboards/runbooks
Phase B3: Design System ────────── (only if frontend) discover components, tokens, patterns
Phase C:  Generation ──────────── CLAUDE.md + platform.md + agents + agent-context (config.json built in B2; validated here)
Phase D:  Verification ────────── validate paths, check git status, summary
```

**Incremental re-runs**: when `/discover` runs against an already-onboarded workspace and finds added repos, Phase A Step 1.5 switches the run to `incremental` mode (the default — `--full` forces full). The same phases run, but scoped to the new repos and **merging** into the existing config / platform.md / diagrams instead of rewriting: B1 is skipped (domain reused), B2.0 profiles only new repos, B2 merges, B3 runs only for new frontends, C generates docs only for new repos and skips domain-agent regeneration. Authoritative spec: `{plugin_dir}/rules/incremental-discovery.md`.

### PHASE FILES

Each phase lives in its own file. Load only the active phase.

| Phase | File |
|-------|------|
| Greenfield (brainstorm + scaffold) | `phases/phase-greenfield-brainstorm.md` |
| A. Repo Discovery | `phases/phase-a-repo-discovery.md` |
| B1. Domain Questions | `phases/phase-b1-domain-questions.md` |
| B2.0. Per-repo Discovery | `phases/phase-b2-0-repo-discovery.md` |
| B2. Architect Synthesis | `phases/phase-b2-architect-synthesis.md` |
| B2.6. Observability Extraction | `phases/phase-b2-6-observability.md` |
| B3. Design System Discovery | `phases/phase-b3-design-system.md` |
| C. Generation | `phases/phase-c-generation.md` |
| D. Verification | `phases/phase-d-verification.md` |

**When entering a phase**: Read the phase file and follow its instructions.
