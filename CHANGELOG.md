# Changelog

All notable changes to the PipeCrew plugin are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## How to update

```
/plugin marketplace update pipecrew     # refresh the catalog from GitHub
/plugin install pipecrew@pipecrew       # re-fetch the plugin at the new version
/reload-plugins                         # activate it in the running session
```

Or enable hands-off updates once: `/plugin` → **Marketplaces** → `pipecrew` → **Enable auto-update**.
Watch the [repo Releases](https://github.com/pipecrew-ai/pipecrew/releases) (Watch → Custom → Releases) to be notified of new versions.

## [Unreleased]

## [1.31.2] — 2026-12-19

### Fixed
- **Agents read their shared rules again** (#142). Agent files point to shared files such as `reviewer-common.md` and
  `implementer-common.md` as `{plugin_dir}/…`, which no coding tool fills in for an agent. In past runs, implementers
  read `implementer-common.md` only when the dispatch happened to name it, and about 1 in 6 reviewers ran without
  `reviewer-common.md`. Every skill now passes a `plugin_dir:` line when it dispatches an agent, and each agent uses it —
  or, when called directly, searches the installed plugin folders. Works the same in Claude Code and Cursor. A workspace's
  own product-owner and troubleshooter agents get the same fix the next time `/discover` regenerates them.

### Internal
- New template evaluation card `shared-rules-read` (from 1.31.2): every stack reviewer must read
  `reviewer-common.md` and every stack implementer `implementer-common.md`.

## [1.31.1] — 2026-12-19

### Fixed
- **Diagram rules cover `/draw-diagram`** (#145). `rules/discovery-diagrams.md` is loaded for `/draw-diagram` too (it said
  `/discover` only), a workspace without queues or data stores leaves those subgraphs out instead of drawing empty ones,
  and a new "Topic diagrams" section covers `--topic` (only the elements on the path, flow order, numbered steps, ≤ 12
  nodes). `rules/c4-diagrams.md` gains the `--c4` topic case (`C4Dynamic` for flows, `C4Deployment` for topology) and
  its references to the flowchart rules file use the right name.

## [1.31.0] — 2026-12-19

### Added
- **`/deliver-lite` offers to learn from the run.** At close-out it asks once — `yes` (`/learn --run` now), `later`
  (`/learn --branch` after your own fixes) or `no` — when the run has something to learn from: convention items, agent
  notes, feedback mode, or a gate where you changed the plan. Otherwise it prints the `/learn --run` line without asking.
  Lite now also collects agents' `## Notes for /learn` into `run-notes.md`, and `/learn --run` reads a lite run's feedback
  items and triage. `--no-feedback-prompt` skips the offer (CI).

### Changed
- **`/deliver-lite` writes requirements at the "what" level.** The architect's lite skill now carries the
  product-owner's rules for writing them: each FR an observable, testable behaviour with an acceptance criterion; each EC
  a boundary plus the expected behaviour; no endpoints, payloads, table/component names or UI layout (those stay in the
  design); one list, not per repo; no test items.
- **Examples use one fictional online shop** across prompts, templates, docs and the `simulate-run` demo.
- **Site-view** cards show each repo by its full folder name.

## [1.30.0] — 2026-12-18

### Changed
- **`solution-architect` split into a core + agent skills (ADR-010).** The agent file now holds the
  shared rules and an index; each mode lives in `agent-skills/solution-architect/{discovery,design,lite,brainstorm}.md`
  and is read only when needed (lite also reads design). The text was moved, not rewritten —
  `scripts/check-agent-split.js` verifies every original line is present exactly once. Per-dispatch
  prompt: ≈14.5k tokens → ≈2.6k core + the one skill.
- **Works on a direct dispatch.** With no `MODE:` line the architect picks a skill from the request
  (default `brainstorm`) and says which; no workspace → resolves from the current directory, else
  repo-only; no run dir → answers inline. Callers (`/discover`, `/deliver`, `/deliver-lite`,
  `/brainstorm`, `/draw-diagram`, `/patch`) now pass an `AGENT SKILL:` line; `/deliver` Phase 2 and
  `/patch` also pass `MODE:` now. The root `AGENTS.md` routing row says how to dispatch it directly.
- **`/draw-diagram` loads only the diagram rules.** The "Diagram style" section moved out of the
  discovery skill into its own `diagram-drawing` skill (discovery requires it, so `/discover` is
  unchanged); `/draw-diagram` points the architect at it instead of the whole discovery skill.
- **Brainstorm uses the team's memory.** The architect's `brainstorm` skill now reads the ADR index (and the
  relevant ADRs), the workspace recipes and platform.md's Established Patterns before giving options; each
  option says how it fits them, and when an ADR or recipe already decides the question it says so and stops.
  Applies to every caller (`/brainstorm --technical`, `/patch`, direct dispatches), not only those that asked.
- **`/patch`'s architect call has an explicit prompt**: workspace, the item, and "return ONE recommended
  resolution" that `/patch` applies and saves as a recipe.

### Internal
- New template evaluation card `agent-skill-loaded` (skill read before writing; the named skill;
  `requires`; no unrequested skill read; no design blocks from a brainstorm), from plugin 1.30.0. `agent-basics` reads a split
  agent's skill files for its output blocks. `scripts/agent-skills.test.js`, `scripts/check-agent-split.js` (+ test).
  Reference-resolution tests also scan `agent-skills/`.
- `docs/design/standalone-usage.md`: corrected — `{plugin_dir}` is not substituted in agent bodies (#142).
- Behaviour comparison on real runs after the split is pending (the first `/deliver`,
  `/deliver-lite` and `/brainstorm --technical` runs on this version).

## [1.29.0] - 2026-12-18

### Added
- **`/deliver-lite` — a fast lane between `/patch` and `/deliver`** (ADR-009, #132, #139). For a small
  feature, or a batch of UAT/demo feedback on a feature branch already in flight:
  - one `solution-architect` pass (new `MODE: lite`) writes the requirements, sorts every item
    (UI-only, backend-only, additive contract or migration, question, product decision, convention,
    escalate) and plans the work — then **one approval gate**;
  - implementation and one review pass per repo, using the same agents, worktrees, run layout
    (`runs/deliver/`), site-view and reporter as `/deliver`;
  - anything too big for the fast lane — a new role or auth path, a breaking contract, a data
    migration, a new cross-service event, infra, a release order, more than 3 repos — is escalated.
    `scripts/lite-design.js validate` enforces this before the gate;
  - `--feedback=<file|->` applies a batch to the in-flight branch: the run starts from the original
    run's agreed requirements, and the approved feedback becomes their next version (ADR-007);
  - `--env=<name>` re-runs only the acceptance cases the change touched, after you deploy.
- **`/deliver --from-lite=<run_id>`** — start a full `/deliver` from what a lite run escalated.
- **`/test-and-fix --cases=<ids>`** — test and fix only the given cases instead of the whole feature.
- **The reviewer re-checks the fix round** (#140). After a Phase 5.5 fix round on critical findings,
  the same reviewer checks just the fix commit: each critical is resolved, still open, or worse, plus
  any new critical the fix introduced. Still one fix round; what's left goes to the report.

### Changed
- `/patch` points small contract changes to `/deliver-lite` instead of `/deliver`.

### Internal
- Eval: subagent dispatches are attributed to the innermost run when two runs share a Claude
  session (#136, #138) — the false `read-only-agents/no-writes` failure waived in v1.28.0 is gone.
- Eval: new `deliver-lite/lite-fast-lane` card (one gate before the build, escalation rule held,
  `/deliver` layout). The `evaluate.test.js` harness now waits for async tests.

### Release-gate note
- `push-needs-approval/pr-after-gate` fails on the same 4 dal-platform runs waived in v1.28.0 (PRs
  published or pushed by the user outside a recorded gate). No new runs. Waived again.
- `/deliver-lite` has not yet been run on a real workspace; its cards skip until it has.

## [1.28.0] - 2026-12-18

### Added
- **Versioned requirements in `/deliver`** (ADR-007, #119, #133). Once you approve Phase 1, the
  requirements are v1. A later change (at a gate, from a review, or in a follow-up) becomes a new
  version through `scripts/amend-requirements.js` (`begin` → edit → `amend`):
  - changed items are tagged `(vN)` with the reason, and a `## Changes` log records each version;
  - old versions are kept in `outputs/requirements-history/`; the newest version always wins;
  - only the task files that use a changed requirement are updated, in place. A task not yet
    started gets the new text; a task already built gets it too and is marked
    `requirements_stale`, which gates and the Phase 7 report surface with an offer of a fix round
    (`resolve` clears it afterwards);
  - task files now carry `requirements_version`; a new `requirements_amended` checkpoint event.
- **Silent-edit guard** (#133). An always-on `PreToolUse` hook denies edits to a run's agreed
  requirements unless an edit window is open, and any edit to the requirements history. It runs
  before `--auto-approve`, so auto-approve can't let a silent edit through. Claude Code only.

### Fixed
- **The `/troubleshoot` read-only hook now actually blocks** (#134, #135). It denied with exit
  code 1, which Claude Code treats as a non-blocking hook error, so a denied command still ran.
  It now returns a `PreToolUse` deny decision, and the agent sees the `DENY` reason.

### Internal
- Eval card `requirements-versioned` now judges Phase 4.5 task files by requirement text and the
  `## Changes` log (the earlier draft judged by version number alone, which contradicted ADR-007).

### Release-gate note
- `push-needs-approval/pr-after-gate` fails on 4 dal-platform runs: the 2 waived in v1.27.1, plus
  `voting-l2-ui-refinements` (scratchpad: "PR publish skipped"; PRs published by the user after
  the run) and `l3-mode-in-backoffice` (a follow-up that pushed to PRs opened by the earlier run).
  Waived.
- `read-only-agents/no-writes` fails on 5 writes: a false positive. A `/deliver` run ran inside a
  longer `/test-and-fix` run in the same Claude session; its reviewers wrote their reports into
  their own run folder, but the card charged them to the outer run. Waived; card fix tracked in
  #136.

## [1.27.2] - 2026-12-12

### Internal
- **Rehearsal for the evaluation system** (#125). `eval/rehearsal/` adds a small practice project
  (a FastAPI API and a React page) and a driver that runs a scripted `/deliver` on it before a
  release. The driver plays the user from outside, using a scripted answer for each gate. Twists
  (a requirements change, a declined push gate, a resumed session) give the evaluation cards data
  that real runs rarely produce. `evaluate.js` marks rehearsal runs in its results. Nothing in the
  shipped skills or agents changes.
- The practice `/deliver` run is now called a "rehearsal", not a "canary", in the evaluation
  design doc (#124).

### Release-gate note
- `push-needs-approval/pr-after-gate` still fails on the same 2 historical dal-platform runs waived
  in v1.27.1 (PRs published by the user after the run). Waived again.

## [1.27.1] - 2026-12-12

### Fixed
- **`/deliver --from-mock` no longer accepts a thin UI spec silently** ([#101](https://github.com/pipecrew-ai/pipecrew/issues/101)).
  `scripts/mock-artifact.js --validate` now reports `spec_depth: { ok, missing[] }`: whether the
  mock's `IMPLEMENTATION_SPEC` has per-component sections (component tree/choices, layout, state
  specs, interaction specs, data requirements) and covers the loading, empty and error states.
  When it doesn't, Phase 5b doesn't inject the spec as-is. The ux-consultant runs instead, with
  the approved screens as authoritative input, fills only the missing detail, and the normal UX
  gate follows. A thin spec doesn't make the artifact invalid: Phase 1 still reuses it.
  `/mock-requirements` now asks for the full per-component spec and reports `spec_depth` in its
  post-persist check.
- **`/deliver --from-mock` now checks the built UI against the approved screens** ([#102](https://github.com/pipecrew-ai/pipecrew/issues/102)).
  On a `--from-mock` run that touches the frontend, Phase 6 Step 6.5 browser verification is
  required. For each approved screen, the assessor screenshots the mock and the built route or
  state and compares their layout, components and controls, content and states. The results go
  in a `### Mock fidelity` table. A missing or extra component, a different layout, or a
  page-vs-modal swap is a critical gap: the score can't be PASS until it's fixed. Divergences
  accepted at the Phase 2 mock-conflict gate are not flagged. If any screen isn't checked, the
  verdict can't be VERIFIED. The instructions travel in the dispatch prompt, so workspaces whose
  assessor was generated earlier get the check too.
- **A skipped browser verification no longer looks like a pass.** On any frontend-impact run where
  Step 6.5 doesn't run (MCP missing, app didn't start, run command unknown, could not verify, or
  `--no-browser-verify`), the run records `## Live Frontend Verification — NOT RUN ({reason})` in
  `assessment.md`, sets the new scratchpad field `browser_verify`, caps the Phase 6 score at
  PARTIAL (not a PR-publish blocker), and adds a **Browser verify** row with the re-run command to
  the Phase 7 report.

### Internal
- The maintainer evaluation system (`eval/evaluate.js` + feature cards, ADR-006) landed on `main`
  since v1.27.0 (#117, #120, #122, #123). It doesn't change plugin behaviour.

### Release-gate note
- `push-needs-approval/pr-after-gate` fails on 2 historical dal-platform `/deliver` runs
  (2026-09-23, 2026-12-09). Waived: both runs record "PR publish skipped" in Phase 8, and their
  `pr_urls.json` was written by user-directed publishing after the run, which the check can't tell
  apart from a pipeline push. This release doesn't touch Phase 8.

## [1.27.0] - 2026-12-03

### Changed
- **The regression runner is now the `tester` agent.** Its job covers the release gate
  (`/run-regression`), feature testing (`/test-and-fix`) and integration checks, so the name now
  matches it and pairs with `test-designer`. The `/run-regression` skill keeps its name.
  - **Breaking for direct dispatches:** anything that dispatches `pipecrew:regression-runner`
    by name must switch to `pipecrew:tester`. The skills are already updated. No workspace
    migration is needed: the agent ships with the plugin and is never generated per workspace.

### Added
- **Integration checks from logs.** In live mode, when `{ws}/context/observability.json` exists,
  the tester also checks the back half of a flow:
  - It runs only the read-only `query` templates from `observability.json`, for the services a
    case touches, in the env's observability label (new optional env field `observability_env`;
    default: the env name).
  - API cases send a request id (`{correlation_header}: tt-{date}-{case_id}`) and filter logs by
    it; otherwise the case's time window is used.
  - An error line attributable to the case fails it even if the visible result looked right.
    For event and batch cases, a processing line counts as runtime evidence.
  - Secrets in log lines are redacted. Production log queries stay read-only.
  - `REGRESSION_FAILURES` entries gain `evidence.logs`. A failure found only in logs is never
    `localized`, so `/test-and-fix` diagnoses it before fixing.
- **`/test-and-fix` drafts cases when a feature has none.** With no `testcases/{feature}.md`, it
  asks to draft them from `platform.md`, runs the test-designer, gates the draft (yes / adjust /
  no, assumptions shown), persists it, then continues the loop. The report gains "Integration
  checks" and "Cases drafted this run" sections.

## [1.26.6] - 2026-12-03

### Fixed
- **Shared memory no longer hands out the same number twice** (#108). With memory in `pr` or
  `hybrid` mode, a new ADR, Established Pattern or cross-repo gap class used to take "last number
  on `main` + 1". That ignored numbers already claimed by memory PRs still waiting to be merged, so
  parallel runs reused them, and two ADRs with the same number merged silently.
  - **New script:** `scripts/memory-numbers.js` reads `main`, every open memory PR and your local
    changes, then reports the next free numbers and any collision (`--check` exits 3).
  - **Where it's used:** `/learn` numbers new items from it and re-checks before syncing,
    renumbering its own items if someone took the number meanwhile. `/deliver`'s ADR gate and its
    memory sync step, and the `/brainstorm` ADR hand-off, use it too.
  - **Last-resort warning:** a memory PR that still reuses a number gets a "⚠ Number collisions"
    note.
  - **New `/memory-sync` guidance:** merge memory PRs promptly. To consolidate several, replay each
    one's diff in order, never union-merge. Retarget a stacked PR to `main` before merging the PR
    under it.

## [1.26.5] - 2026-12-03

### Fixed
- **`/deliver` no longer skips the doc refresh for a changed repo** (#99). Phase 7 used to refresh
  a hand-picked list of "repos with changes", and a heavily changed repo could be left out with no
  warning. A new script, `scripts/changed-repos.js`, now works out the list from the run's
  Implementation Tasks plus git (committed and uncommitted changes). It checks each repo's refresh
  bookmark (`agent-context/.refresh-state.json`, written by deliver during this run). Unrefreshed
  repos are re-dispatched once, and any still missing are listed in report.md under
  `## Deferred: context refresh not done` with the follow-up command. Phase 8 runs the same guard
  before `run_end`, so a run can't close with a silent gap.
- **`/learn` fixes the code a review comment points at, not just the docs** (#99). A comment like
  "reuse X" or "DRY this" is now split into a doc finding (the rule) plus a code-fix (the existing
  duplicate). Any new rule that the code in the signal already breaks also gets a code-fix, and
  each finding shows `Existing code: complies | does not comply → CF-n`. When the source is a merged
  PR on a protected branch, the fix round can now create `learn/{source}-fixes` from the base, but
  only when you answer `c`.

## [1.26.4] - 2026-12-03

### Fixed
- **Agents follow each repo's own pre-edit rules, even for small edits** (#104). The routing
  `AGENTS.md` that PipeCrew places at your repos' parent now tells agents, for every workspace: read
  that repo's own `AGENTS.md` (else `CLAUDE.md`) and follow its pre-edit rules (required reading,
  declarations); small and one-line edits are not exempt. It sits in the regenerated workspace
  block, so existing installs pick it up the next time `/discover` or `/join` runs.
- **No more files corrupted by shell heredocs on Windows** (#107 §4). Implementers (new Rule 2a in
  `rules/implementer-common.md`) and the `/deliver` orchestrator (CRITICAL RULE 18) now write file
  content with the harness's file write/edit tools, never heredocs, `echo`/`printf` redirection or
  content-carrying `sed -i`, which corrupt backslashes, quotes and non-ASCII text on Windows.
  Appending a single checkpoint line by shell is still fine.

## [1.26.3] - 2026-12-03

### Fixed
- **Resumed runs count every session.** A run resumed with `--resume` in a new Claude Code session
  now records that session (`session_id` on the resume `phase_start`). The token report and the
  site-view add up every session the run used, excluding the time it sat paused, and say "resumed
  across N sessions". Before, only the first session was counted.
- **Paused-then-resumed runs are no longer cut off at the pause.** v1.26.2 ended a run's counting
  window at its last `run_end`, so after a `resumed_later` pause all resumed work was dropped.
  The window now ends only at a `run_end` that is the run's last event.

## [1.26.2] - 2026-12-03

### Fixed
- **Run reports now show each run's own token usage** (#107 §3). Before, the report for a
  finished run measured whatever Claude Code session you were in when the report was made, so
  every run showed identical totals. `orch-tokens.js` now uses the session recorded in the run's
  own `checkpoints.jsonl` first, and counts only the run's own time window (`run_start` →
  `run_end`), so two runs in one session get separate totals. On real runs, totals that all read
  1,108,412 now read 37.4M, 17.9M and 14.0M. A finished run that never recorded a session exits
  1 (the reporter's legacy fallback) instead of borrowing an unrelated session. The live
  site-view applies the same time window, so the dashboard and the report agree.
- **Stale daily-budget data is flagged.** When `~/.claude/stats-cache.json` is older than the run,
  the report shows a "stale — last computed {date}" banner instead of presenting the numbers as
  today's. Trend comparisons compute each sibling run's own totals.

## [1.26.1] - 2026-12-03

### Fixed
- **Approved deferred work no longer marked Out of Scope** (#110). On **Approve all** at the
  Phase 4.5 plan gate, a deferrable (`D`) sub-task's task file used to list its own deliverable
  under `## Out of Scope`, so reviewers raised false Critical scope findings. The task-planner now
  passes `--approved-slice` to `assemble-task-file.js`, which omits deferred items a `D` sub-task
  delivers. Items no sub-task delivers stay listed; **Minimum only** is unchanged.
- **Design-gate pushback has a defined path.** If you ask for changes at the Phase 2 gate, the
  architect revises the design's marked sections (including RISKS / TASK_SKELETON when scope
  moves) instead of an unmarked "gate clarifications" section that no later phase read.
- **Reviewers:** an Out-of-Scope entry that contradicts the task's own title or checklist is
  now a Non-critical `scope-conflict`, not a Critical scope violation.

## [1.26.0] - 2026-11-19

### Added
- **`/test-and-fix --feature=<slug> [--env=<name>]`** tests one feature on one environment
  and fixes what fails, in a closed loop over the existing agents (ADR-004):
  - runs the feature's acceptance cases, then re-runs failures once on live environments
    and sets aside the flaky ones;
  - groups the remaining failures and routes each group: straight to the stack
    implementer when the runner's evidence points at a `file:line` (or there's no live
    environment), or through the read-only troubleshooter first otherwise. The fix-plan
    gate shows the path per group and lets you override it;
  - fixes on one branch, gets the fix onto the environment (directly against the code,
    after you restart a local server, or after you confirm a deploy), and re-runs only the
    failed cases. 2 rounds by default, 3 at most;
  - ends with a run of every case in the feature, one review of the total diff with an
    explicit check for fixes written just to pass the test, and a per-case report.

  Production is verify plus read-only diagnosis only. Contract or requirements changes go
  to `/deliver`, and outdated cases go to `/design-tests`. It never pushes, and commits
  only with `--commit`. Environment entries can carry optional `local` / `serves_from`.
- **`/run-regression --only=<case-ids>`** re-runs just the cases you name.
- **Machine-readable regression failures.** The runner now always writes a
  `REGRESSION_FAILURES` JSON block into its report (schema in `block-schemas.md`), with a
  `localized` flag. Read it with `extract-block.js`.
- **`/troubleshoot --from-regression=<run_dir> [--case=<id>]`** builds the symptom and
  evidence from a regression run. `--env` is required here, so it never falls back to `prod`.
- `scripts/plan-fix-groups.js` (deterministic failure grouping and routing) and
  `templates/test-and-fix-task.md.template`.

### Fixed
- `/patch` checkpoint events no longer fail validation: `patch` (and `test-and-fix`) are
  now in the checkpoint validator, the schema and `rules/observability.md`.
- README and CHEATSHEET counts corrected to 23 skills and 36 agents.

## [1.25.0] - 2026-11-18

### Added
- **`/learn` proposes a maintainer issue for plugin-level findings.** When a finding
  should change PipeCrew itself (a skill, agent, rule or template), the feedback-learner
  now writes a platform-agnostic `ISSUE_DRAFT` that names the plugin component to change
  and never mentions the workspace, its repos, domain, code or people. The draft is
  checked by a new deterministic leak gate, `scripts/check-plugin-issue.js`, which blocks:
  - names from the workspace config (slug, repos, services, repo owners)
  - local paths, emails, links to other GitHub owners, and secrets

  Before filing, a duplicate search shows likely matching open issues, and each issue
  needs explicit consent: `[f]` file / `[s]` save / `[e]` edit / `[v]` view / `[n]` skip.
  `--apply-all`, `--auto-fix` and `--dry-run` never file. Without `gh` auth the draft
  is saved and a prefilled new-issue link is printed. The learn-log records each
  issue's outcome.
- **Workspace-less `/learn`** (`--no-workspace`, or no workspace registered) for free-text
  and session feedback about the plugin itself. It produces plugin-level findings only and
  writes under `~/.claude/pipecrew/plugin-feedback/`.

### Fixed
- **`/learn` runs fully standalone.** Its run directory is now created up front for every
  source mode. Before, it was used before being defined, and in `--run` mode it pointed
  at the analysed /deliver run, so /learn's own files were written into that run.
- **`/learn --run` reads `runs/deliver/`**, the path /deliver actually writes, with a
  fallback to the legacy `runs/feature/`.

## [1.24.0] - 2026-11-15

### Changed
- **Solution-architect now treats scale & fan-out as a first-class design lens.** The
  architect could ship a synchronous, in-process loop over an unbounded collection
  without ever weighing volume: dimension #10 ("Scale") was walked only for *greenfield*
  changes, so a bulk operation added as an *extension* (new endpoint on existing
  patterns) skipped the scale question entirely — and the dimension itself was framed as
  an SLO target rather than a fan-out cardinality. Four coordinated, workspace-agnostic
  edits to `agents/solution-architect.md` close the gap:
  - **Extension dimension-walk** now includes scale & fan-out (#10) when the operation
    reads/writes over a collection whose size grows with the data.
  - **Dimension #10** reframed from "Scale & SLO" to "Scale & fan-out" — peak load,
    growth, and the per-request fan-out cardinality; match the design to that scale.
  - **New design-constraint stance "Right-size to the scale"** — scale is a first-class
    design force (reach for off-thread / distributed / streamed / partitioned shapes when
    the volume demands it), balanced against keep-it-small (do NOT engineer for scale you
    don't have).
  - **Round-1 clarification** — the expected peak volume / per-request fan-out is a
    standard blocking question for any bulk operation when requirements don't bound it.
  Surfaced via `/learn` after an ALC voting feature shipped a synchronous assign that
  later needed an async remediation.

## [1.23.4] - 2026-11-11

### Changed
- **Design docs now lead with the Architecture Decision.** `phase-2-architecture.md`
  opened with `## Summary` and then two JSON index blocks (`AFFECTED_CONTRACTS`,
  `AFFECTED_SERVICES`) before any rationale. The `ARCHITECTURE_DECISION` block now sits
  directly under `## Summary`, ahead of the JSON blocks, so an engineer reads
  TL;DR → full rationale → machine blocks. Block extraction is marker-based
  (`extract-block.js` / `split-design.js`), so order is free to optimize for human readers.
- **Plain-language rule hardened where it was slipping.** On a real run the `## Summary`
  decision was a single ~160-word stacked-clause sentence despite the ≤25-word rule. The
  solution-architect's plain-language rule now (a) explicitly lists `## Summary` in its
  "Applies to" scope and (b) carries a concrete "write like this, not that" example that
  splits a stacked sentence into short ones. Word choice was already landing; this targets
  sentence structure.

## [1.23.3] - 2026-11-10

### Changed
- **Task files no longer repeat the report format.** The `## Report format` section was
  a static constant pasted into every assembled task file, but it already lives in
  `rules/implementer-common.md` § "Final report delivery", which every implementer loads
  on each dispatch. Removed it from `scripts/assemble-task-file.js` (the one bullet not
  already covered there — Lint results — was added to `implementer-common.md` first). Trims
  ~7 identical lines from every task file implementers read (and re-read on fix rounds).
- **Design docs lead with an engineer-readable `## Summary`.** `phase-2-architecture.md`
  is the durable artifact reviewers open later (PRs, run history, `/learn`, `/troubleshoot`),
  but it opened with machine-index JSON before the decision. The solution-architect now
  writes a plain-language `## Summary` TL;DR (decision, repos touched, key changes, top
  risks) at the top — the same content as the gate digest, persisted. Marker-based block
  extraction (`split-design.js` / `extract-block.js`) is unaffected.

## [1.23.2] - 2026-11-09

### Changed
- **Slimmer, plainer design + orchestrator output.** Added prose rules so the
  solution-architect's technical design and the `/deliver` orchestrator's own
  user-facing messages read clearly and stop repeating themselves:
  - **Plain language** — the gate digest and all prose (ARCHITECTURE_DECISION,
    RISKS, Notes) use short sentences, active voice, and plain words, while keeping
    the technical terms engineers need (no term definitions). Applied to the
    orchestrator too via a new CRITICAL RULE in `skills/deliver/SKILL.md`.
  - **Prose is additive-only** — design-block prose no longer restates the JSON
    index above it; `api-first` endpoints get one prose line (the spec is the
    contract), `code-first` keeps its full inline contract.
  - **No stray paths** — the architect no longer emits `worktree` / absolute repo
    paths; downstream resolves them from config + the orchestrator's worktree map.
  Instruction-only — no block markers, JSON schema, or block order changed, so
  `split-design.js` / `extract-block.js` extraction is unaffected. Cuts the
  architect's design output ~1,000 tokens/run and makes both the design doc and the
  orchestrator's chat messages easier to read.

## [1.23.1] - 2026-11-05

### Changed
- **Documented two development conventions in `CLAUDE.md` § Conventions** (distilled by
  `/pipecrew:learn` from the v1.23.0 session). (1) **Prompt files carry the WHAT, not the
  WHY** — rationale, cost commentary, and meta-commentary belong in CHANGELOG / Work log /
  design docs, not in prompt prose loaded on every dispatch. (2) **Generalized the
  "prefer a deterministic script over an LLM" convention** from parsing structured data
  *in* to also cover copying/assembling content *out*, stating the division of labor
  (mechanical → script, judgment → LLM) with `assemble-task-file.js` as the exemplar.
  Docs only — no behavior change.

## [1.23.0] - 2026-11-05

### Changed
- **Phase 4.5 task-planner `persist` assembles task files deterministically.** The
  planner no longer regenerates each task file's verbatim sections through the LLM
  (FR/EC bodies, architecture context, Contract Reference, Worktree path,
  Out-of-Scope, the audit-findings half of Known Anti-Patterns) — the dominant cost
  of `persist`. A new zero-dependency helper, `scripts/assemble-task-file.js`, reads
  those pure-copy sources itself and writes each self-contained task file; the
  planner now computes only the two sections that need judgment (the sub-task
  checklist and the stack-specific anti-pattern selection) and passes them in. The
  emitted task files are section-structure-equivalent to before, so Phase 5
  implementers see no change. `draft` and `adjust` modes are untouched. Measured
  against 32 real task files from two past runs, this cuts planner **output** tokens
  in `persist` by **~73%** (~94.8K → ~26K; ~2,150 tokens saved per task file; char/4
  proxy — output only, wall-clock gain tracks model speed).
- **Frontend component/route/api membership is now a lookup, not inference.** Every
  `FRONTEND_ARCHITECTURE` entry carries a stable `id`, and each frontend
  `TASK_SKELETON` sub-task carries `fe_refs` naming the component/route/api ids it
  delivers. The planner selects per-sub-task frontend surfaces by id instead of
  inferring them from the summary prose — removing a latent correctness gap where
  the planner could disagree with the architect's own decomposition. Backward
  compatible: skeletons without `fe_refs` fall back to the prior inference path with
  a deprecation warning.

### Added
- `scripts/assemble-task-file.js` (+ `assemble-task-file.test.js`) — the deterministic
  task-file assembler described above. Fails loud on an unknown `fr_ref`, an unknown
  `fe_ref` id, an FR/EC body it can't find in `phase-1-requirements.md`, or a missing
  `risks.json`.
- `templates/blocks/block-schemas.md` § `TASK_SKELETON` — the skeleton block now has a
  proper schema entry (previously referenced but undocumented), including the new
  `fe_refs` field; `FRONTEND_ARCHITECTURE` gains the `id` field on all three arrays.

## [1.22.0] - 2026-11-01

### Added
- **Root dispatcher documents the adhoc task-file lane.** The generated root
  `AGENTS.md` (`templates/root-AGENTS.md.template`) now describes a third lane next
  to `/deliver` and `/patch`: small specced meta-tasks — design in conversation,
  spec as a task file under `{workspace}/runs/adhoc/{date}-{slug}/` (FR/EC/
  Out-of-scope/Verification/Work-log shape, every touched file named), implement
  from the spec (workspace implementer agent or inline), merge/publish only on the
  user's explicit word — plus the lane picker (bounce to `/deliver` if the task
  grows requirements or contract changes). New workspace roots get the section at
  generation; existing root files are user-owned outside the workspaces markers and
  are deliberately not retrofitted.

## [1.21.0] - 2026-11-01

### Added
- **Recipe detectors as shared review lint — recipes consumed beyond `/patch`.**
  Each recipe (`context/recipes/*.yml`) is a detector (`match`) plus a fix template
  (`fix`); the halves now have different audiences. Code reviewers run every
  applicable recipe's `match` pattern against the diff on every review
  (`rules/reviewer-common.md` new Invariant 10 + Step 5b, wired into the Phase 5.5
  dispatch prompts and standalone `/review`): hits on new/changed lines become
  findings citing the recipe (Critical when tagged security/secret/credential);
  hits on pre-existing lines become one "run `/patch --recipe=<name>`" Suggestion
  per recipe — detection routes work to `/patch`, never bypasses it. Fix templates
  stay `/patch`-exclusive, with one carve-out: a `/deliver` fix round pastes the
  recipe's `fix` text into the fix list for recipe-cited findings on the feature's
  own new lines. Reviewers load `match` metadata only (never `fix` bodies), run
  patterns via the Grep tool (no Bash), filter by `applies_to`, and detector
  findings are droppable with cited justification (unlike HC-1/HC-2). New optional
  schema field `review_lint: false` keeps a noisy detector sweep-only. `/learn`
  gains the promotion rung: a repeatedly-firing recipe's convention can be promoted
  into `context/extended-rules/implementer.md` or the clustering repo's `AGENTS.md`
  (prevention — the recipe stays). Absent/empty recipes directory is a no-op
  everywhere; the Phase 6 assessor and the architect deliberately do not consume
  recipes.

## [1.20.0] - 2026-11-01

### Added
- **Workspace rule extensions — always-on team rules for implementation and review.**
  Two reserved user-owned files, `context/extended-rules/implementer.md` and
  `context/extended-rules/reviewer.md`, are loaded-if-present by the shipped
  `rules/{implementer,reviewer}-common.md` and applied ON TOP of them on every
  dispatch. Strict extension-never-override contract: additive only, the shipped file
  wins on any conflict (the agent reports the ignored item), absent or comment-only
  file is a no-op. The directory is deliberately named `extended-rules` (not `rules`)
  so it cannot be confused with the plugin's shipped rules. `/discover` scaffolds both
  files as comment-only stubs that state the contract in place; `/context-refresh`
  recreates missing stubs (never touches existing ones) and its audit warns on truly
  blank files; `/learn` can target them for phase-scoped always-on conventions.
  Reviewer findings that cite a team rule name the file, so findings stay traceable.
  Both files ride memory-sync via the existing `context/` allow-list. Complements the
  v1.19.0 Extended Context Index: index = lazy + topic-hooked, rule extensions =
  always-on + phase-hooked; the docs carry the four-row decision table.

## [1.19.0] - 2026-11-01

### Added
- **`platform.md` Extended Context Index — user-extendable lazy index of supplementary docs.**
  Users can now add a `## Extended Context Index` section to `platform.md` listing ADRs,
  runbooks, and conventions under `context/`. Agents read a linked file only when the
  current task matches its "Read when" hook (lazy contract) — the always-loaded
  `platform.md` stays lean. Key properties:
  - `/discover` emits the section as an empty user-owned stub (mirrors the existing
    `## Architect Guidance` slot); no content is populated from discovery.
  - Incremental `/discover` merges and `/context-refresh` refresh passes preserve the
    section verbatim — never regenerate, never prune rows.
  - `/context-refresh` audit mode gains three new checks on the index: missing files
    (WARN), paths that leave `context/` (portability WARN), and hook-less rows (WARN).
    Old workspaces without the section get the empty stub appended on the next refresh.
  - `/learn` MAY propose (never auto-add) one index row when it creates a new sidecar
    doc under `context/`; the user approves it like any other finding.
  - Listed files ride memory-sync automatically — `context/` is already in the
    `sync-memory.js` allow-list.
  - Documented in `docs/design/github-memory.md` including the open relationship to
    the domain-durable-memory Q3 (`share_scope`) — flagged not-yet-decided.

## [1.18.4] - 2026-10-25

### Fixed
- **`/mock-requirements` keeps requirements, spec, and screens coherent when a mock changes.** An
  adjustment at the gate (or a later re-run) could update the screens while leaving `requirements.md`
  / `implementation-spec.md` stale, and nothing caught it — `/deliver --from-mock` would then consume
  a mismatched artifact. The adjust pass now has an explicit consistency rule: a change touching the
  screens/spec re-dispatches the product-owner to re-validate FR/EC coverage and update the
  requirements (and vice versa), and a new CRITICAL RULE states the three artifacts are one coherent
  set brought into agreement before persist. There is still no partial edit of a persisted artifact —
  re-running regenerates all three together.
- **The FR-8 artifact validator now catches drift instead of rubber-stamping it.**
  `scripts/mock-artifact.js --validate` previously checked only `MOCKS_INDEX.md` + a parseable
  `REQUIREMENTS_INDEX`; an artifact missing its `implementation-spec.md` or its screens still passed.
  It now hard-fails a missing/undelimited `implementation-spec.md` and an empty `screens/`, and emits
  `warnings[]` when the spec and the screen files have drifted apart (a screen not named in the spec,
  or the spec referencing a screen file that isn't there). A validation failure makes
  `/deliver --from-mock` fall back to running Phase 1 / 5b normally. New contract cases added to
  `scripts/mock-artifact.test.js`.

## [1.18.3] - 2026-10-25

### Fixed
- **`/mock-requirements` screens now render like the real product, not a spec scratchpad.** Three
  authoring defects seen on a real multi-surface run are fixed by giving the ux-consultant a new
  `MODE: mock` whose HTML-authoring rules are binding invariants (in `agents/ux-consultant.md`),
  plus a mechanical pre-gate scan that backstops them:
  - **No traceability text in the UI.** Requirement identifiers (`FR-/EC-/GAP-`), status-code
    mappings (`→ APPROVED_LEVEL_2`), edge-case explanations, and developer-voice copy no longer
    leak onto dialogs, banners, and tables a stakeholder sees — that detail stays in the
    `IMPLEMENTATION_SPEC`. Step-4a Scan B flags any hit in rendered text.
  - **Tabbed screens are one file, not one file per tab.** The "one self-contained HTML file per
    screen" rule was being read as one file per tab, with the parent tab hollowed out to a button
    that navigated away. A screen with tabs is now ONE file with all tab panels rendered inline and
    toggled by CSS/JS; only row-level "view details" may open a separate screen.
  - **JS-toggled visibility classes ship with a CSS default-state rule.** A class like `hidden`
    toggled in script must have a matching `.hidden { display: none … }` rule in the same `<style>`
    block, so drill-down rows start collapsed instead of rendering expanded on load. Step-4a Scan C
    flags a used-but-unstyled toggle class.
- **ux-consultant HTML-mock authoring is now a first-class mode.** `/mock-requirements` previously
  bolted "write HTML" onto the shared ux-consultant purely through the dispatch prompt; the agent's
  own system prompt had no HTML-authoring rules. The new `MODE: mock` makes those rules permanent
  agent invariants (shared by the native dispatch and the `general-purpose` fallback), and the skill
  dispatch is slimmed to set the mode. No new agent, no extra dispatch per round.

## [1.18.2] - 2026-10-24

### Changed
- **`/deliver --from-mock` now treats the approved mocks as authoritative UX.** Phase 2 (the
  solution-architect) previously had no `--from-mock` awareness — it never saw the approved screens.
  It now reads the approved `requirements.md` + `implementation-spec.md` + `screens/` and must design
  the technical solution to **realize** that approved UX: screens, components, and the screen-to-screen
  flow are fixed (no re-deciding page-vs-modal, no dropping/adding/reordering screens). The architect
  still owns all the HOW the mocks don't specify (backend, contracts, data model, routing/state
  plumbing). If an approved screen is genuinely infeasible, the architect raises a `### Mock conflict`
  under `ARCHITECTURE_DECISION` instead of silently changing it, and the Phase 2 gate surfaces it for
  the human to accept or send back to `/mock-requirements` — the stakeholder-approved UX is never
  overridden without explicit sign-off.
- **`/mock-requirements` documents that its output is binding.** The Notes now state the approved
  mocks are the real, authoritative UX that `/deliver --from-mock` honors — reinforcing why the mock
  must match the platform design system and simulate the real flow (added in 1.18.1): downstream, it
  is a constraint, not a suggestion.

## [1.18.1] - 2026-10-23

### Fixed
- **`/mock-requirements` now gates requirements before mocking.** A new requirements-approval gate
  runs after the product-owner's Round 1 and before the ux-consultant is dispatched — the UX agent
  never works from un-approved requirements. The final persist gate is unchanged, so a run now has
  two gates (requirements → persist).
- **The ux-consultant now matches the platform's design system.** The UX dispatch resolves the
  `role: frontend` repo from `config.json`, passes its path, and instructs the agent to read the
  repo's `DESIGN_SYSTEM.md` + existing feature patterns and visually approximate them (inlined, since
  the mock is self-contained), naming the real design-system components in the `IMPLEMENTATION_SPEC`
  so `/deliver --from-mock` Phase 5b builds with them. Previously the skill passed no repo and gave
  no design-system instruction, so mocks drifted to generic styling.
- **Mock screens now simulate the flow.** Screens remain separate self-contained files (the
  canonical unit `/deliver` maps 1:1 to components), but are now wired into a clickable walkthrough
  via review-only relative `.html` links following the flow, with the entry screen named and the
  ordered transitions documented in the `IMPLEMENTATION_SPEC`'s FLOW section. Local relative `.html`
  links are an explicit exception to the self-containment rule; `/deliver`'s implementer ignores the
  nav (the real app routes itself).
- **Round 2 (and retries / adjust / EC-7 fix) no longer rely on `SendMessage`.** Every re-engagement
  now dispatches a **fresh** agent and passes prior-round artifacts by path, fixing the mid-run
  failure where a dropped `pipecrew:ux-consultant` (or any non-continuable agent) aborted Round 2.
  The ux-consultant dispatch also gained the same `general-purpose` + `agents/ux-consultant.md`
  fallback the product-owner dispatch already had, so a missing plugin-namespaced agent degrades
  gracefully instead of 404-ing.

## [1.18.0] - 2026-10-23

### Added
- **`/mock-requirements` — a pre-delivery skill that produces a feature's requirements and mock
  screens together.** Runs a capped 2-round product-owner ↔ ux-consultant collaboration: the
  product-owner produces the complete FR/EC (plus the `REQUIREMENTS_INDEX` block) at full scope,
  and the ux-consultant produces a static HTML render per screen plus a structured
  `IMPLEMENTATION_SPEC`. Draft → user gate → persist, modeled on `/design-tests`. The approved
  artifact is written to `{workspace}/mocks/{feature-slug}/` with a `MOCKS_INDEX.md`. Zero new
  dependencies. Design: ADR-002.
- **`/deliver --from-mock[=<slug>]`** — reuse a `/mock-requirements` artifact. When passed with a
  valid artifact, `/deliver` **skips Phase 1** (seeding `phase-1-requirements.md` from the
  artifact's requirements — downstream `split-design.js` and consumers are unchanged) and
  **reuses the UX `IMPLEMENTATION_SPEC` in Phase 5b** instead of re-consulting the ux-consultant.
  No value lists available slugs and prompts; a missing slug dir stops with the checked path.
  There is **no silent auto-detection** — the reuse happens only when the flag is passed, and both
  hooks **fail safe** (an invalid/stale artifact, or screens named in the spec that lack HTML
  files, fall back to a normal run with a warning). New pre-flight Step 1.8 mirrors the
  `--from-deferred` Step 1.7.
- **`scripts/mock-artifact.js`** (+ tests) — zero-dependency `--list` / `--validate=<slug>` helper
  enforcing the artifact-validity rule used by the Phase-1 skip gate.

## [1.17.1] - 2026-10-14

### Changed
- **Discovery now produces one architecture diagram, not two.** `/discover` Phase B2 and
  `/draw-diagram` (both workspace and code-scan modes) emit only the high-level
  `architecture-overview.mmd` — the C4-style, ~10-node, new-joiner view. The detailed
  `architecture.mmd` topology is no longer generated: in practice it drifted fastest, cost
  the most tokens to keep honest, and the overview already answers the "what is this system"
  question that the canonical pair existed for. The `--topic=<concern>` focused diagrams
  (auth-flow, event-flow, deploy-topology, …) are unchanged, and the opt-in `--c4` style
  (Context + Container) is untouched — reach for those when you need implementer-level detail.

### Removed
- `architecture.mmd` from the discovery output, the `solution-architect` / `architecture-mapper`
  diagram contracts, the `rules/discovery-diagrams.md` detailed-diagram conventions, the
  site-view "detailed topology" panel, and the `verify-sa-output.js` gate (which now checks the
  single overview file). Existing hand-maintained `architecture.mmd` files on disk are left
  alone — nothing deletes them; they just stop being regenerated.

## [1.17.0] - 2026-10-10

### Added
- **`/explain` — read-only, cited answers from the curated context.** Ask about any
  domain concept, entity, user flow, service, repo, or piece of code and get an answer
  grounded in what PipeCrew already knows about the platform. Two perspectives:
  **product** (`--product` — what it is, why it matters (value, revenue, customers),
  who uses and owns it, how it differs from related offerings; business language from
  the workspace docs only, never source code or system names — a "how" question gets
  the business journey plus a pointer to `--technical`) and **technical** (`--technical` — how it works across services, data and status
  lifecycle, decisions, `file:line`). Without a flag the perspective is inferred, with
  a single `p / t` question when unclear. `--repo=` narrows to one repo. The workspace
  is resolved via the registry like every other skill.
- **Answer cache (`scripts/explain-cache.js`).** Every answer records a sha256 of each
  file it was built from — context docs and code — plus the HEAD of each repo involved.
  A repeat question is decided like `/context-refresh`'s baseline: **skip** (nothing
  changed → the saved answer, instantly, no agent dispatch), **fast** (a minority of
  sources changed → the explainer refreshes only the affected lines from only the
  changed files and notes what changed), or **full** (no entry, `--fresh`, most sources
  changed, a 7-day safety ceiling, or anything unreadable). Time alone never
  invalidates an answer. Cached answers carry a status line and flag repos with new
  commits the answer never read. Near-identical questions are shortlisted by word
  overlap and confirmed by the model (or the user when unsure) before reuse. The cache
  lives under `runs/explain/cache/` (local; `/memory-sync` never publishes it) and keeps
  the last 3 versions of each answer. Answers are saved by piping them to the script
  (no temp file), and in Claude Code the PreToolUse hook approves the cache calls
  without a prompt (`scripts/explain-cache-autoapprove.js`) — only PipeCrew's own
  script, an explain cache dir, and no shell chaining; anything else still prompts.
- **Quick by default, `--deep` on demand.** Reading source to verify claims is the main
  cost of an answer, so the default depth answers from the curated docs and opens code
  only where they fall short (uncovered hops, `<!-- verify -->` markers, exact-behavior
  questions, real examples). `--deep` verifies every load-bearing claim in code — slower
  and costlier, but it surfaces doc-vs-code drift and earns `high` confidence.
- **`explainer` agent.** Loads context in tiers — `platform.md` → topology / runtime /
  decisions / ADRs → repo `AGENTS.md` (legacy `CLAUDE.md`) + `agent-context/` → source —
  reading matching sections rather than whole docs, and stops when it has enough.
  Answers are caveman-dense labeled sections — a one-line "X = …" summary, What,
  Trigger, Flow (origin to final effect, across repos), External deps, Output (with a
  concrete example taken from checked-in samples or the code), Config / deploy, Errors,
  Hazards — with inline citations and a confidence line, ending in an
  `EXPLAIN_SOURCES` block the cache fingerprints. Read-only by tool
  list (`Read`, `Glob`, `Grep` — no shell, no writes). Mapped to the site-view's `sage`
  character.
- **Context-gap hand-off.** When the curated context can't answer — or the code
  contradicts it — the answer lists the gaps and `/explain` offers a ready-to-run
  `/learn "…"` command, so the next answer doesn't have to dig.
- **Repo-only fallback.** With no onboarded workspace, `/explain` answers from the
  current repo's context file, `agent-context/`, and code, clearly labeled as
  repo-only. Incident reports are routed to `/troubleshoot`; change requests to
  `/deliver` / `/patch`.

## [1.16.2] - 2026-10-08

### Fixed
- **`/join` can finally clone missing repos — `repo_url` is now backfilled from git
  remotes at sync time.** `repo_url` (the machine-independent clone URL that lets a
  teammate's `/join` clone a repo instead of hand-pointing to a local copy) was only
  ever captured opportunistically by `/discover`'s LLM step, so every workspace
  onboarded before that — including real ones — shipped with **zero** clone URLs,
  forcing every join into fully manual point-to-local (missing repos were silently
  skipped). New `scripts/backfill-repo-urls.js` derives each repo's `repo_url` from its
  local `git remote get-url origin` (stripping any `user:token@` credentials before it
  is written), and `sync-memory.js` runs it just before regenerating
  `config.portable.json`. Running `/memory-sync sync` on an existing workspace now
  publishes clone URLs to shared memory with **no `/discover` re-run**. Best-effort: a
  repo with no resolvable origin is reported, never fatal; a hand-curated `repo_url` is
  preserved unless `--force`. (#79)

### Changed
- **`/join` Step 4 is now per-repo and clone-first.** Previously a single global
  "clone vs point-to-local" choice meant a repo that wasn't present locally and had no
  `repo_url` was silently skipped. Now each repo is resolved independently: present on
  disk → point at it; missing with a `repo_url` → clone it; missing without one → ask
  the user to paste a clone URL (or point at a local copy). Skipping is an explicit,
  surfaced choice — never the default for a repo that simply hasn't been fetched. (#79)
- **`rehydrate-config.js` reports dropped services.** When `/join --skip` drops a repo,
  any service referencing it is dropped too; the CLI now names those services
  (previously silent) so a later `/deliver` doesn't hit a surprise missing service. (#79)

## [1.16.1] - 2026-10-06

### Fixed
- **Plugin hooks never loaded — `plugin.json` now declares the hooks path.** Claude
  Code only auto-discovers a *top-level* `hooks/hooks.json`; it never read
  `.claude-plugin/hooks/hooks.json`, so every plugin hook (update-available nudge,
  `/troubleshoot` read-only bash guard, `/deliver --auto-approve` helper, site-view
  "needs approval" banner) silently never fired on any install since v1.1.0. The
  top-level location is deliberately avoided (Cursor auto-discovers that path in an
  incompatible format), so the file stays put and `plugin.json` gains
  `"hooks": "./.claude-plugin/hooks/hooks.json"`. New eval guard
  (`eval/tests/08-claude-hooks-manifest.js`) pins the wiring. (#73)

### Changed
- **cwd-anchored placement — new workspaces are created in the project directory.**
  `/discover` now creates the workspace at `{project}/{slug}` — the directory it was
  run from (or the sole `parent_dir` argument) — instead of a machine-global storage
  root; the "Where should PipeCrew store workspaces?" prompt is gone. `/join` anchors
  the same way: run it from the directory the project should live in — the memory
  repo clones to `{cwd}/{slug}` and clone-mode code repos land as its **direct
  siblings** (previously `{slug}-repos/` under the global root), so owner and joiner
  end up with the identical repos-plus-workspace layout, and the root routing
  `AGENTS.md` lands at the project directory on both paths. `/discover`'s repo scan
  now skips PipeCrew workspace folders (a memory-enabled workspace is itself a git
  repo sitting beside the code). Existing workspaces are untouched (registry-tracked
  by absolute path); `/deliver` with nothing registered now says "run /discover or
  /join" instead of asking for a storage root. Design:
  `docs/design/workspace-registry.md` § cwd-anchored placement. (#75)
- **Session-scoped workspace resolution — `current` renamed `default_workspace`.**
  The registry's `current` key was machine-global mutable state: with two parallel
  sessions on different workspaces, a bare skill invocation targeted whatever was
  set last, machine-wide. Resolution is now session-scoped before global
  (`--workspace=<slug>` → `$PIPECREW_WORKSPACE` pin (slug or path, new) →
  **cwd inference** → `default_workspace` → sole registered): a session working
  inside a workspace's folder or any of its repos (per that workspace's
  `config.json` `repos.*.path`) resolves that workspace automatically — longest
  path match wins, an exact tie across workspaces is ambiguous (exit 3, never a
  guess). Nothing implicit ever writes `default_workspace`; it changes only via
  `--set-default`, `--register … --default`, and onboarding (`/discover`, `/join`).
  Auto-migrated on first read; `--set-current` / `--register … --current` kept as
  deprecated aliases; `--list --json` mirrors the value under `current` for one
  release. `workspace-root.js --get` inherits cwd inference, so legacy callers
  become session-scoped too. New `--resolve` flags: `--cwd=<path>`, `--no-cwd`.
  See `docs/design/workspace-registry.md` § Follow-up. (#71)
- **Skill instructions no longer reference design docs.** All "see `docs/design/…`"
  pointers were removed from `skills/` — skills are operating procedure read by the
  executing agent; the inline rules are complete and the rationale stays in
  `docs/design/`. (#74)

## [1.16.0] - 2026-10-05

### Added
- **Domain identity (Part 1 of domain-durable-memory rollout).** New zero-dep
  `scripts/mint-domain-id.js` mints a stable opaque `domain_<26-char Crockford-base32
  ULID>` into `config.json` at `domain.id`. Idempotent (no-op if already present);
  preserves all existing `domain` block content and key order; BOM-tolerant. Optional
  `--prefix=<label>` bakes a short team-chosen cosmetic label into the id (e.g.
  `domain_payments_<ULID>`); label rules: 2–16 lowercase alphanumeric + inner-dash chars
  (no underscores); the label is frozen at mint — a later rename never re-mints, identity
  is the whole string, uniqueness comes from the ULID. `--prefix=` (empty) treated as no
  prefix; existing ids are returned as-is regardless of the flag (idempotency first).
  `/discover` Phase B1 now offers an optional skippable interview question asking for a
  domain id prefix (placed before the upstreams question, new configs only); Phase B2
  passes `--prefix={label}` to the mint call when one was captured. `validate-config.js`
  warns (never errors) when `domain.id` is absent or malformed; regex updated to accept
  both plain (`domain_<ULID>`) and prefixed (`domain_<label>_<ULID>`) forms; old-style
  `dom_<ULID>` ids are now treated as malformed (warn-only) — no released id used that
  prefix. Co-located `scripts/mint-domain-id.test.js` covers prefixed mint, invalid label
  shapes, prefix + existing id idempotency, validator acceptance of both forms, dom_ warn
  case, and all prior cases.
  Design reference: `docs/design/github-memory.md § Domain identity and dependency edges`.
- **Dependency edges — `external_dependencies[]` (Part 2).** `config.json` may now
  declare cross-domain edges (target_id/relation/resolution/trust/share_scope). All
  edges are inert declarations until Part 3 (resolve). `validate-config.js` validates
  shape warn-only when the array is present (absence is silent per EC-4). `share_scope`
  deliberately not enforced (enum open until Q3). `/discover` Phase B1 now offers an
  optional opt-in question capturing known upstreams as dangling `absent` edges; the
  question is skippable with no penalty. `config.portable.json` carries both fields for
  free via the existing deep-clone (no code change, verified by test). `/memory-sync`
  status step now mentions the back-fill command when `domain.id` is absent.

## [1.15.0] - 2026-10-04

### Added
- **Acceptance test cases: `/pipecrew:design-tests` skill + `pipecrew:test-designer`
  agent + durable per-workspace suite** (`skills/design-tests/SKILL.md`,
  `agents/test-designer.md`, `docs/design/test-cases.md`). **Standalone —
  deliberately NOT wired into /deliver or /discover yet** (pipeline integration is
  a recorded follow-up). The skill resolves the workspace, runs the draft → user
  gate (yes / adjust / no) → persist protocol, and offers a memory sync;
  `/design-tests status` renders the suite index. The agent authors feature-level Given/When/Then cases — 3–8 per feature (one per FR +
  load-bearing ECs), written at the feature's outermost surface (UI journey / API
  / event / CLI), each tagged `prod_safe` — and maintains them under
  `{workspace_root}/{slug}/testcases/` (one file per feature slug + regenerated
  `INDEX.md`; superseded cases are retired in place, never deleted). Two modes:
  `deliver` (cases derive from a /deliver run's FR/EC + technical design, zero
  code reads) and `baseline` (characterization cases for an existing workspace's
  features from platform.md + REPO_PROFILEs + specs). Draft → caller's user gate
  → persist, mirroring the task-planner.
- **Team-shared, context-isolated storage**: `testcases` added to the
  `sync-memory.js` ALLOW list + redaction loop and to the memory-repo `.gitignore`
  allow-list (with an in-place self-heal for memory repos bootstrapped before this
  existed). Deliberately NOT referenced from platform.md / AGENTS.md / routing
  files — the suite is read only by the test-designer and the future regression
  runner, so it never rides in ambient session context.
- **Regression execution: `/pipecrew:run-regression` skill +
  `pipecrew:regression-runner` agent** (`skills/run-regression/SKILL.md`,
  `agents/regression-runner.md`) — standalone, same author/run split as
  implementer/reviewer. Runs the suite against a named environment from the new
  optional `workspace.environments` config block (`--env=uat|staging|production`,
  `--scope=all|feature:<slug>`): full-suite release gate in staging/UAT, UAT
  first-pass whose report doubles as the human sign-off sheet, and a confirm-first
  production smoke restricted to `prod_safe` (read-only) cases. UI-surface cases
  are driven through the chrome-devtools MCP when installed (ensure-mcp detection,
  offer-not-silent install — same contract as /assess); no environment configured →
  code-grounded verification. Honest verdicts: `pass` (runtime evidence only) |
  `fail` (evidence or file:line contradiction) | `consistent` (code agrees, nothing
  executed) | `unverifiable` (with reason). Hard runner rules: no runtime evidence →
  never pass; never execute a mutating step against a production target, even when
  a case is mistagged. Only bookkeeping writes: `last_verified` + the run report.
- Deferred by design (recorded in `docs/design/test-cases.md`): wiring either
  skill into /deliver and /discover, and synthetic-tenant support for mutating
  cases in production.
- **Provenance trailers on every pipeline-created commit.** `/deliver` commits
  (Phase 5 task commits, Phase 5.5 fix rounds, the Phase 8 catch-all) and
  `/patch --commit` commits now end with a trailer paragraph:
  `PipeCrew-Run-Id: {run_id}` + `PipeCrew-Version: {plugin_version}` (resolved
  once in pre-flight from `.claude-plugin/plugin.json`). Memory-repo commits via
  `sync-memory.js` are stamped with `PipeCrew-Version:` automatically (BOM-safe
  manifest read; a failed read never blocks a sync). Any commit in any repo now
  answers "which run produced this, on which plugin version" with one
  `git log --format=%(trailers)`.

### Changed
- **/learn's plugin-vs-human commit partition now leads with the
  `PipeCrew-Run-Id:` trailer** (definitive) and demotes `Co-Authored-By: Claude`
  to a pre-trailer-history fallback — that generic trailer rides on ANY
  Claude-Code-assisted commit, including the user's own post-merge fixes, so it
  could misclassify exactly the human-fix signal /learn mines for learnings.

## [1.14.0] - 2026-10-03

### Added
- **Routing CLAUDE.md at the repos' parent** (`templates/root-CLAUDE.md.template`
  + `scripts/sync-root-claude.js`). Each workspace now places a CLAUDE.md at the
  parent directory(ies) of its repos — the placement that actually loads, since
  Claude Code walks UP from the session's launch dir and sessions run inside
  repos (same anchor rule as `setup-workspace-permissions.js`). The file routes
  user asks to PipeCrew skills (`/deliver`, `/patch`, `/troubleshoot`,
  `/review`, `/learn`, …) AND maps needs to directly-dispatchable agents
  (`pipecrew:solution-architect`, `<slug>-troubleshooter`,
  `pipecrew:security-consultant`, …) so a plain session can consult a single
  agent without a full pipeline. The body is a static template shipped with the
  plugin (always version-matched to the running plugin); the only dynamic
  content is the per-workspace block between `<!-- pipecrew:workspaces -->`
  markers — absolute pointers to that workspace's `context/platform.md` +
  `config.json` and its concrete agent names. Workspaces don't know about each
  other: a normal (disjoint-parent) layout gets a clean single-workspace file;
  only when two workspaces share a repo parent does the file carry one block
  per workspace, each owning its own. Removed workspaces self-prune; a
  hand-authored CLAUDE.md is preserved verbatim (only the small managed section
  is appended); a monorepo parent that sits inside a git repo is hoisted to
  just above the repo top (the routing file must never land in a committed
  repo CLAUDE.md); parents at a filesystem root, the home dir, or inside
  `~/.claude` are skipped. Wired into `/discover` Phase C (new Step 5) and
  `/join` Step 6, so both the workspace owner and every joined teammate get the
  routing guide automatically. 17 unit tests (`scripts/sync-root-claude.test.js`).
- **Opt-in user-level breadcrumb** (`sync-root-claude.js --user`). Strictly
  consent-gated (it edits the user's personal `~/.claude/CLAUDE.md`): maintains
  a tiny `<!-- pipecrew:machine -->` marker block — "PipeCrew runs on this
  machine" plus the registered workspaces from `workspace-registry.js` (across
  all roots) with their `platform.md` paths — so sessions launched OUTSIDE any
  repo parent still learn the toolbox exists. Never carries the routing tables
  (those stay in the repos-parent files); user content outside the markers is
  never touched; dead registry entries are excluded on each run. Offered with
  yes/no/show-me-first prompts in `/discover` Phase C Step 5 and `/join` Step 6.

### Changed
- **Routing file converged on `AGENTS.md`** (parity with the v1.13.0 per-repo
  convention). `sync-root-claude.js` now writes the routing content to
  `AGENTS.md` at the repos' parent (read natively by Cursor, Codex, and other
  agents) plus a one-line `CLAUDE.md` shim (`@AGENTS.md`) for Claude Code —
  both on every harness, so the routing guide loads in Cursor sessions too.
  Template renamed `root-CLAUDE.md.template` → `root-AGENTS.md.template`;
  filenames come from `workspace-root.js` (`CONTEXT_FILENAME`/`CONTEXT_SHIM`),
  the same source of truth the per-repo generation uses. Lazy migration, no
  forced rewrite: a pre-parity plugin-owned `CLAUDE.md` (carries the
  `pipecrew:root-dispatcher` sentinel) migrates on the next run — content →
  `AGENTS.md`, blocks carried over, `CLAUDE.md` becomes the shim; a
  hand-authored `CLAUDE.md` holding our managed container keeps being
  maintained in place; a hand-authored `CLAUDE.md` without markers gets only
  the one-line `@AGENTS.md` import appended.
- **Routing-file opt-out + uninstall.** `"root_context": false` under
  `workspace` in `config.json` disables generation for that workspace —
  persisted, so /discover re-runs, /join, and refreshes all honor it (the
  routing file costs ~1k static cached tokens per session; the opt-out exists
  for zero-footprint preference, not economics). `sync-root-claude.js --remove`
  uninstalls an existing footprint: the workspace's block is dropped; a
  plugin-owned file left empty is deleted along with its one-liner shim; a
  hand-authored file keeps everything else. `--remove` works while the flag is
  off — that's the cleanup path. 26 unit tests.

## [1.13.0] - 2026-10-02

### Added
- **Dual-target: PipeCrew now installs in Cursor as well as Claude Code.** Added
  `.cursor-plugin/plugin.json` + `marketplace.json` so the *same repo* installs in
  Cursor (v2.5+), which auto-discovers the shared root-level `skills/` and `agents/`
  and dispatches the crew through its Task-tool subagents. Skills, agents, rules,
  templates, and scripts are shared verbatim — no per-target forks. A new eval layer
  (`eval/tests/07-cursor-manifest.js`) keeps the Cursor and Claude manifest versions
  in lockstep so a release reaches both ecosystems.
- Cursor install/updating docs in the README; a "Dual-target" section + updated
  release ritual in `CLAUDE.md`.

- **Repo-context file converged on `AGENTS.md`** (the Linux-Foundation-governed, tool-agnostic
  standard read natively by Claude Code, Cursor, Codex, and 30+ agents). `/discover` now generates
  a per-repo `AGENTS.md` plus a one-line `CLAUDE.md` (`@AGENTS.md`) import shim — written on
  **every** harness (not just Claude Code), so a workspace onboarded under Cursor still auto-loads
  in a teammate's Claude Code session. Content lives only in `AGENTS.md`. The crew
  reads with fallback (`AGENTS.md`, else `CLAUDE.md`), so **existing workspaces keep working with no
  forced migration** — legacy `CLAUDE.md` is picked up and converted lazily on the next
  `/discover --resume` or `/context-refresh`. Templates renamed `repo-CLAUDE*` → `repo-AGENTS*`;
  `scripts/workspace-root.js` gained `--context-filename` / `--context-shim`.

### Not yet ported to Cursor
- The 4 lifecycle **hooks** (update nudge, `/troubleshoot` read-only guard,
  `/deliver --auto-approve`, site-view "needs approval" banner) remain Claude-Code-only.
  Cursor's `hooks.json` + permission-output protocol port is a tracked follow-up.

## [1.12.0] - 2026-09-20

### Added
- **Current-generation rate card as data** (`scripts/pricing.json`). `orch-tokens.js` now
  loads rates from this file (fable/mythos/opus/sonnet/haiku; first substring match wins)
  so a price or model change is a data edit, not a script edit. `--pricing=<json>` still
  overrides; the baked-in `DEFAULT_PRICING` (now incl. fable/mythos) is the last-resort
  fallback. Motivated by the idml2epub session where a `claude-fable-5` orchestrator
  (~$301, ~80% of run cost) silently rendered as "unmeasured".
- **Loud stale-rate-card handling.** Unknown models now produce a stderr warning naming
  the model and the fix, plus `warnings[]` and `totals.unmeasuredModels[]` in the JSON.
  `totals.costUSD` stays `null` when incomplete (never fabricate), but the new
  `totals.measuredCostUSD` always reports the priced portion — a stale rate card no
  longer blanks the whole run total or the reporter's cost table.
- **Cache-dynamics visibility.** `orchestrator.windowEstimate` (last turn's
  input + cache-read + cache-write ≈ current context window) and
  `orchestrator.rewarmFactor` (cacheCreate ÷ windowEstimate — how many times the window
  was re-written into the prompt cache after >5-min idle waits). New `--window` CLI mode
  returns just `{windowTokens, assistantTurns, model}` for cheap in-run checks. The
  reporter now prints the snapshot-vs-flow distinction (context window vs cumulative
  billing tokens) and flags re-warm factors above ~2×. +4 tests.
- **Session-reset suggestion gates (H-1).** /deliver now checks the orchestrator window
  via `orch-tokens.js --window` at two phase boundaries — after the Phase 4.5 plan
  approval and after Phase 5 build completes — and above 500k tokens offers a Template B
  gate suggesting a clean stop + `/deliver --resume` in a fresh session (all state is
  already scratchpad-backed). The check is advisory and skips silently on error. Both
  gates also mention `/compact` as the stay-in-session alternative, and are skipped
  (warning line only) under `--auto-approve` — an unattended run is never auto-stopped.
- **Mid-Phase-5 window watch (sequential mode).** In monorepo-sequential builds the
  window check piggybacks on each task's `agent_end` checkpoint emission; on the first
  crossing of 500k it prints a one-line non-blocking notice, records a
  `Window watch: EXCEEDED` flag in the scratchpad's Context Budget section, and defers
  the actual reset offer to the next natural gate — a blocking prompt mid-autonomy
  would idle past the cache TTL and cause the re-warms it warns about.
- **Site-view CONTEXT gauge.** The header token bar now shows the orchestrator's live
  context window (`orchWindowTokens` in the `/state` schema, from the new
  `windowEstimate`) with a bar scaled to 1M — amber + `RESET?` chip above 500k, red
  above 750k. Zero orchestrator token cost: the Node server derives it from the session
  transcript it already watches.

### Fixed
- Reporter's hardcoded per-model context windows updated (1M for Fable/Opus/Sonnet,
  200K for Haiku).

## [1.11.1] - 2026-09-19

### Added
- **`check-release-sync.js` now verifies the GitHub Release**, not just the tag.
  A pushed tag alone notifies nobody — the CHANGELOG's "Watch → Custom →
  Releases" instruction only fires on the Release object, and v1.11.0 initially
  shipped tag-only with the strict gate reporting "in sync". The check is a
  warning by default, a hard error under `--strict`, and skips (with a note
  under `--strict`) when the `gh` CLI is unavailable — missing tooling never
  fails the gate. The missing-tag hint now includes the `gh release create`
  step, and the success line reports all four layers: plugin.json, CHANGELOG,
  tag, and GitHub Release. +6 tests.

## [1.11.0] - 2026-09-11

### Added
- **Real token + dollar-cost accounting in the reporter.** `scripts/orch-tokens.js` now
  emits per-model usage buckets, per-agent 4-field usage breakdowns (input / output /
  cache-write / cache-read, derived from sub-agent transcripts), per-agent and
  orchestrator `costUSD` at per-model list rates (override with `--pricing=<json>`),
  and run `totals` including `orchestratorCostShare`. Cache reads are **included in
  every cost figure** at the cache-read rate (they dominate long orchestrator
  sessions) while staying excluded from the headline new-token `total`. A `null
  costUSD` means unmeasured — consumers report it as such, never estimate.
- **Reporter report now leads with the two actionable numbers**: orchestrator-vs-agents
  cost split and cache-read share. Motivated by a measured `/deliver` run pair where
  the orchestrator was ~68% of real spend and the old output-only numbers understated
  usage ~500×.

### Changed
- **Reporter rewired to `orch-tokens.js`** (`agents/reporter.md`): tokens/cost come only
  from the derivation script; the dead `orch_checkpoint` / `agent_end`-token path is
  now an explicitly-labeled legacy fallback for pre-upgrade logs. Never fabricates.
- **Digest return contracts — agent narratives stay out of orchestrator context.**
  Whatever a subagent returns is re-read by the orchestrator on every turn for the
  rest of the run, so heavyweight results now go to disk and only a digest returns:
  - **Reviewers** (`rules/reviewer-common.md` § Report delivery + all ten
    `*-reviewer` agents): in `/deliver`, the reviewer `Write`s its full report to
    `{run_dir}/review/{repo}-report.md` and returns only report path + verdict +
    FINDINGS_SUMMARY + FINDINGS blocks. Tool grant is now `Read, Glob, Grep, Write`
    (no `Bash`, no `Edit`); `Write` is contractually report-file-only, with the
    Phase 5.5 worktree-clean backstop as enforcement. Standalone `/review` still
    returns the full report (no `REPORT FILE` in its dispatch).
    `outputs/phase-5-5-code-review.md` becomes a small per-repo index (verdict +
    counts + pointer) — the stable entry point Phase 6 and `/learn` already read.
  - **Solution-architect** (design mode): `Write`s the full Technical Design Document
    to `{run_dir}/outputs/phase-2-architecture.md` itself and returns a gate digest;
    the orchestrator presents the digest and extracts blocks from the file
    (`split-design.js` / `extract-block.js`), never re-reading the full markdown.
- **`observability.md` reconciled**: the `agent_end` example no longer shows token
  fields (the orchestrator cannot see them in current Claude Code and must not
  fabricate); consumers derive tokens from transcripts via `orch-tokens.js`.
- **Return Contract codified plugin-wide** (`dispatch-rules.md` § Return Contract):
  every dispatch names a run-dir file for heavyweight output; the agent's final
  message is a decision-sufficient digest (≤ ~30 lines); the orchestrator never
  reads artifacts back — downstream consumers get paths. Applied beyond the
  reviewers/architect to:
  - **product-owner**: writes `outputs/phase-1-requirements.md` itself, returns a
    gate digest (template updated; legacy workspace agents fall back gracefully).
  - **ux-consultant**: writes `outputs/phase-5b-ux-spec.md` (tool grant +
    `Write`, consultation-file-only), returns a gate digest; the orchestrator
    appends the IMPLEMENTATION_SPEC to the frontend task file via shell
    redirection (never enters context) and the Phase 5.5 frontend reviewer now
    receives the spec as a file path instead of pasted content.
  - **implementers** (`implementer-common.md` § Final report delivery): append the
    full report to their own task file, return a digest (status, files, tests,
    coverage, blockers); fix-round reports self-written to
    `fix-rounds/round-{N}/{repo}.md`.
  - **security-consultant**: per-repo reports at `security-review/{repo}.md`
    (was a single orchestrator-compiled `security-review.md`), digest return.

## [1.10.0] - 2026-09-08

### Added
- **Workspace registry — workspaces can live anywhere, and never get orphaned.**
  Replaces the single mutable `workspace_root` with a registry
  (`~/.claude/pipecrew/config.json` → `workspaces[]` + `current`) so you can onboard
  many workspaces, each next to its own repos, and switch between them by slug from
  anywhere. Onboarding a new workspace no longer hides ones under a different root.
  New `scripts/workspace-registry.js` with `--list` / `--resolve` / `--register` /
  `--set-current` / `--adopt=<dir>` / `--forget`. `/discover` and `/join` register the
  workspace they create; `/deliver`, `/memory-sync`, `/patch`, `/learn`, `/context-refresh`
  resolve via the registry. See `docs/design/workspace-registry.md`.
- **`--adopt=<dir>`** re-registers workspaces already on disk under a directory — the
  one-shot recovery for anyone who previously split workspaces across two roots.

### Changed
- **`scripts/workspace-root.js` is now a backward-compatible shim** over the registry:
  `--get [--workspace=<slug>]` returns the parent of the given/current workspace (so
  existing `{workspace_root}/{slug}` paths keep resolving wherever the workspace lives),
  `--check`/`--set`/`--config-path` unchanged. `--set` also adopts workspaces already
  under the given root.
- **Auto-migration (idempotent):** the first run after upgrading converts a legacy
  `workspace_root` string into the registry by scanning it once; nothing is moved or
  deleted. `$PIPECREW_WORKSPACE_ROOT` still overrides everything (ephemeral, non-persisted).

## [1.9.0] - 2026-09-07

### Added
- **`/join` — teammate onboarding from shared memory.** A teammate can now join an
  existing workspace with one command — `/pipecrew:join <memory-repo-url>` — instead
  of re-running `/discover`. It clones the private memory repo (`context/`, `agents/`,
  `history/`, `config.portable.json`), then rebuilds the machine-local `config.json`:
  for each repo it either clones from the new optional `repo_url` (into a
  `{slug}-repos/` sibling) or points at a copy the teammate already has. The inverse
  of what the owner publishes via `memory-sync`.
- **Optional `repo_url` per repo in `config.json`.** Machine-independent git clone URL
  that rides into `config.portable.json` (via the existing deep-copy — no sync-generator
  change) so `/join` can clone on another machine. `/discover` captures it (sanitized)
  at onboarding; absent ⇒ `/join` falls back to point-to-local. Fully backward compatible.
- **`scripts/rehydrate-config.js`** — deterministic, side-effect-free portable→local
  config transform (handles the Windows drive-root join case; `--map`/`--repos-root`/
  `--skip`), with a co-located round-trip test that closes the previously-untested
  portable↔local loop.

### Changed
- **`config` validator** now accepts `repo_url` and **hard-errors** if it embeds
  credentials (`user:token@`), which would otherwise leak into the committed
  `config.portable.json`.
- Fixed the stale `config.portable.json` note that pointed at a non-existent
  `/discover --rehydrate`; it now points at `/pipecrew:join`.

## [1.8.0] - 2026-09-04

### Changed
- **Site-view is now a single UI.** The pre-stage-flow page and the `/v1`
  (and `/v2`/`/index-v2.html`) routes were retired. The stage-flow UI — the
  default since it shipped — is now the only page: `index-v2.html` was renamed to
  `public/index.html`, the legacy `index.html` was removed, and the server serves
  one page at `/`. No change to what `/deliver` or `/simulate-run` open (they
  always used the stage-flow UI); this removes the divergent second UI that no
  longer received fixes and was a source of drift.

## [1.7.2] - 2026-09-04

### Fixed
- **Stage rail now shows intra-stage progress.** The 6-station stage rail
  previously advanced only at whole-stage granularity — a station sat on
  "active" until *every* agent in the stage finished, so during the long Build
  stage (4-6 implementers) the bar looked frozen even as agents completed one by
  one. The active station's connector now fills proportionally to `done/total`
  agents in that stage (a `--stage-progress` CSS variable set per update), and
  the lane header shows `done/total done · N working`, so progress moves
  agent-by-agent. (The `.lit` rail styling was already present but never wired;
  this uses the existing `done`/`active` states plus the new proportional fill.)

## [1.7.1] - 2026-09-03

### Added
- **Site-view completion celebration.** When a run finishes, the character crew
  now jumps and waves alongside the confetti — a short, staggered cheer fired
  once on the transition into the completed state. Respects
  `prefers-reduced-motion`. Applies to both `/deliver` and `/simulate-run`.

### Fixed
- **Completion now keys off `run_end`.** The server surfaces the terminal
  `run_end` status and the site-view treats `run_end: completed` as complete.
  Previously, optional roles (ux / security / feedback) that were never
  dispatched sat as queued preseeds, so their stages stayed pending and the run
  never read as complete — meaning neither the confetti nor the new cheer ever
  fired (notably in every `/simulate-run` demo). Only `completed` celebrates;
  `failed` / `aborted` do not.

## [1.7.0] - 2026-09-03

### Changed
- **`architecture.md` factual sections are now agent-updatable.** In the
  agent-context templates, the re-derivable sections of `architecture.md` —
  **Technology Stack**, **Key Directories**, **External Service Dependencies**
  (backend) and **Directory Structure** (frontend) — moved from `human-owned` to
  `agent-updatable`, so `/context-refresh` and `/deliver` keep them current
  automatically. The interpretive sections (System Overview, Architecture Style,
  Key Boundaries, Feature Decomposition Rules, Routing, What NOT to Do, …) stay
  `human-owned` and are only ever flagged as findings, never auto-edited.

### Added
- **Opt-in migration for existing docs (`scripts/migrate-architecture-markers.js`).**
  A deterministic, marker-only, idempotent codemod that upgrades an existing
  legacy `architecture.md` (single `human-owned` block) to the new split layout.
  It inserts marker comments only — section content is left byte-identical — and
  conservatively skips any hand-restructured or malformed file. `/context-refresh`
  now auto-detects the legacy layout and **offers** the migration (never runs it
  without an explicit yes).

### Backward compatibility
- **No existing file changes on upgrade.** The template edit is forward-only;
  already-generated `architecture.md` files behave exactly as before until a user
  opts into the migration. A new HARD RULE in the `context-manager` agent
  guarantees regeneration **never silently downgrades** a `human-owned` section to
  `agent-updatable` — the existing file's ownership always wins; the sanctioned
  downgrade path is the user-invoked codemod alone.

## [1.6.2] - 2026-09-03

### Fixed
- **Site-view: agent token counts, duplicate cards, and stuck phase status.**
  Four bugs surfaced from a live `/deliver` run, all rooted in the site-view
  over-relying on exact `description`-string matching between `checkpoints.jsonl`
  and the Claude session transcript.
  - The **product-owner** (and any agent whose checkpoint `description` drifts
    from the `description` param passed to the Agent tool) showed **0 tokens**.
    Token derivation now falls back to a `subagentType → role` match after the
    exact-description match, so tokens are recovered instead of silently dropped.
  - **Duplicate implementer cards** of the same type: an `agent_start` whose
    description drifted from its `agent_end` never paired, leaving a dangling
    instance that reconciliation spawned as a ghost repo-less twin. `agent_end`
    now falls back to pairing with the oldest open dispatch of the same
    `agent_type` and adopts the end event's repo-encoded fields.
  - The **"understand" stage never turned green** / the architect stayed
    "working" while build agents ran, because the same dangling `agent_start`
    downgraded a scratchpad-`COMPLETED` card. Group status now reflects the
    most-recent dispatch by timestamp; a completed dispatch's leftover start no
    longer masquerades as in-flight, while a genuine fix-round re-dispatch still
    flips back to working.
  - Clarified the **ORCHESTRATOR / AGENTS** header counters with tooltips
    explaining their source (main-loop overhead incl. cache-creation, cache-reads
    excluded) so the pre-agent, non-zero orchestrator figure reads as intended
    rather than "caching tokens from somewhere".

## [1.6.1] - 2026-08-29

### Added
- **`/brainstorm --technical` — technical-perspective brainstorming.** `/brainstorm`
  now works at two altitudes. The default **product** perspective dispatches the
  `product-brainstormer` as before (greenfield / feature); the new **technical**
  perspective (`--technical`, or `--product` to force the default) dispatches the
  `solution-architect` in a new **`MODE: brainstorm`** — the divergent, standalone
  counterpart to design mode. It diverges into 2–3 candidate approaches with
  pros/cons + complexity + key risk, recommends one, gives a high-level sketch, and
  offers (does not auto-write) an ADR. It stops at options: no `<!-- BEGIN … -->`
  design blocks, no FR/EC, no code.
- **Product-vs-technical disambiguation.** When a request's altitude is unclear
  (e.g. "restructure the durable memory in the best optimized way" reads as both a
  product goal and a technical one), `/brainstorm` asks a single
  `[p]roduct / [t]echnical` question before dispatching (Step 2a / EC-6). Requesting
  `--technical` with no onboarded workspace is refused with a pointer to `/discover`
  rather than a silent fallback (EC-5).

### Changed
- **`product-brainstormer` holds product altitude.** The agent is refocused on
  product thinking (users, value, problem space, options) and is barred from
  implementation mechanics — file formats, schemas, data structures, line numbers,
  code references — which now route to the `solution-architect`. It is encouraged to
  research prior art via `WebSearch` / `WebFetch`, and `Grep` / `Glob` were removed
  from its tools (keeping `Read` for `platform.md`) to structurally prevent
  code-spelunking. The feature-mode "diverge, don't design" guardrail and the option
  `scope` field now exclude implementation detail explicitly.
## [1.6.0] - 2026-08-27

### Added
- **Interactive custom-agent gate in `/discover` Phase C Step 3.25.** The step that
  generates workspace-local implementers for unsupported stacks is now an explicit
  per-type gate instead of a silent auto-generator. For each repo type with no
  plugin-shipped implementer, the user chooses: (a) **Generate** — auto-derive
  conventions from the repo's `CLAUDE.md` + build config and fill the
  `generic-implementer.md.template`; (b) **Hand-write** — skip generation and note
  it in the Phase D report + scratchpad so `/deliver`'s fallback chain warns
  appropriately; (c) **Map to an existing agent** — record the `subagent_type` in a
  new `agents/type-map.json` sidecar that `/deliver`'s resolution chain reads; (d)
  **Skip** — `/deliver` falls through to the generic fallback. EC-2: an
  unresolvable mapping re-prompts rather than being silently recorded.
- **Broader coverage: `role: other` and `role: contract` repos now included.** The
  selection rule for Step 3.25 previously filtered to five roles; it now covers all
  roles, so Claude Code plugin repos, schema repos, and other non-standard repos
  receive the same gate and generation offer.
- **CLAUDE.md-derived generation.** The generation dispatch prompt now instructs the
  generating agent to treat the repo's `CLAUDE.md` as the authoritative source for
  ORIENT / IMPLEMENT / TEST / anti-pattern placeholders, and to adapt for non-code
  repos (markdown plugins, schema repos) by not assuming a buildable stack. EC-4:
  repos with no `CLAUDE.md` receive a warning that quality may be lower and a
  recommendation to hand-write CLAUDE.md then re-generate.
- **Optional paired reviewer generation (FR-4).** After implementers are generated,
  the gate offers to also generate a paired workspace-local reviewer per type using
  the new `templates/agents/generic-reviewer.md.template`. Reviewers are published
  as `{slug}-{type}-reviewer`. Fully optional — declining skips the step.
- **`--auto-agents` flag for non-interactive / CI use.** Skips the gate and
  auto-generates implementers for every unsupported type (back-compat with prior
  silent behavior). Reviewer generation always requires explicit opt-in
  (`--auto-reviewers`). Documented in the flags table in `skills/discover/SKILL.md`.
- **Incremental-mode scoping (FR-7).** In incremental runs, Step 3.25 processes only
  new repos' unsupported types, and skips types already covered by an existing
  workspace-local agent from a prior run.
- **`type-map.json` sidecar + `/deliver` fallback chain step.** A new step 2 in the
  `/deliver` implementer-resolution chain reads `agents/type-map.json` (written by
  the "Map" gate option) to dispatch mapped agents before the generic fallback.

## [1.5.0] - 2026-08-27

### Added
- **`/brainstorm` — one ideation skill, two modes.** PipeCrew now has a single
  brainstorming entry point that handles BOTH a brand-new (greenfield) project
  AND ideating features for an already-onboarded workspace. The base
  `product-brainstormer` agent gained a `MODE:` line: `greenfield` (existing
  behavior — no repos yet, produces a `PROJECT_BRIEF`) and a new `feature` mode
  that reads the workspace's `context/platform.md` (+ `audit-findings.md` and
  platform.md § Open Questions when present) and **diverges** into a ranked set
  of distinct feature options — value prop, affected roles, rough scope,
  unknowns, dependencies, and a complexity signal per option — recommends 1–2,
  and hands off to the product-owner (it never writes FR/EC, API, or UX). The
  new standalone `/brainstorm` skill resolves the workspace root + slug (via the
  shared `scripts/workspace-root.js`), auto-detects the mode (no onboarded
  workspace or `--greenfield` → greenfield; an onboarded workspace → feature),
  asks a single confirm question only when it's genuinely ambiguous, then
  dispatches the brainstormer and presents the brief. `/discover --greenfield`
  is unchanged — it now passes `MODE: greenfield` explicitly, and the agent
  defaults to greenfield when no MODE is given, so back-compat is exact. Feature
  mode emits a new downstream-consumable `FEATURE_BRIEF` block
  (`templates/blocks/feature-brief.example.json`, registered in
  `block-schemas.md`) so the product-owner can seed requirements cleanly.

## [1.4.0] - 2026-07-09

### Added
- **Shared, committed refresh baseline for `/context-refresh`.** The fast-path
  baseline — *"these docs were verified as of commit X"* — used to live in a
  machine-local file, so it was never shared (every teammate re-audited
  independently) and a fresh `/discover` left none (the first refresh re-read the
  whole codebase). It now lives in a committed **`agent-context/.refresh-state.json`**
  "bookmark" inside each repo, so it travels with the docs across clones,
  branches, and merges. `/discover` seeds it, `/context-refresh` reads it to pick
  **skip / fast / full** and advances it after a refresh, and `/deliver` advances
  it alongside the feature. Merge conflicts on the file are left to engineers to
  resolve in git (it's a regenerable bookmark); an unresolved conflict safely
  degrades to one full re-scan. New engine `scripts/refresh-state.js`. See
  `docs/design/refresh-state.md`.

### Changed
- **One `PreToolUse` hook instead of two.** The `/troubleshoot` read-only guard
  and the `/deliver --auto-approve` helper were separate `PreToolUse` hooks that
  both fired on every Bash dispatch. They're now a single
  `scripts/pretooluse-dispatch.js` that reads the payload once and routes by
  marker, so a Bash call spawns one Node process instead of two. Behavior is
  unchanged — both scripts keep their standalone CLIs and full test suites.
- **`context-manager` preserves human-owned context.** Regenerations (including
  "recreate from scratch") now extract and graft `<!-- human-owned -->` blocks
  verbatim (recovering from git HEAD if the directory was deleted) rather than
  overwriting them, and ground inventory/shape claims in the code instead of
  inferring from naming. The repo `CLAUDE.md` templates gain a mechanical
  "new thing" test for how much context to read plus a required `Context read:`
  declaration line.

## [1.3.0] - 2026-07-05

### Added
- **`/siteview-fleet` — a machine-wide fleet dashboard.** Where `/site-view`
  shows one `/deliver` run in depth, `/siteview-fleet` opens a live view of
  **every** Claude Code session on the machine at once — one card per session
  with its token usage, sub-agents, and a "needs approval" badge; click any card
  for its agent-dispatch tree and activity timeline. PipeCrew `/deliver` sessions
  render with the same pharaoh crew icons as `/site-view`. It's backed by the
  standalone, zero-dependency [`pipecrew-siteview`](https://github.com/pipecrew-ai/pipecrew-siteview)
  tool; the skill locates an existing install
  (`$PIPECREW_SITEVIEW_DIR` → `~/pipecrew-siteview` clone → global bin) and hands
  off. It never installs silently — if the tool is missing, the skill asks first
  and, on your opt-in, runs `npm install -g pipecrew-siteview` (`launch.js
  --install`).

## [1.2.1] - 2026-07-04

### Fixed
- **Per-agent token tracking in the site-view.** A run whose agent events used a
  bare `agent` / `tokens` field (instead of canonical `agent_type` /
  `total_tokens`) had its entire per-agent breakdown silently vanish; the view
  now normalizes both field names. The per-stage / drawer token aggregations also
  now accept `tokens` and `completed` statuses, so they no longer compute to zero
  for those runs.
- **Per-agent tokens under current Claude Code — now consumer-derived.** The
  orchestrator can no longer read per-agent token counts: they live in
  `toolUseResult` metadata (and the sub-agent transcript), which is **not** in
  the tool-result content the orchestrator model receives — so it can't emit
  them, and new runs recorded 0. The site-view now **derives** per-agent
  tokens/duration from the session transcript (resolved via `run_start.session_id`)
  and matches them to `agent_end` events by `description` — covering both
  synchronous (`toolUseResult`) and async (sub-agent transcript) dispatches. The
  observability contract + dispatch rules were corrected to reflect this
  (the orchestrator emits structure only; tokens are filled downstream).
- **Orchestrator overhead was always 0.** The `orch_checkpoint` mechanism (the
  orchestrator inline byte-offset-diffing its own session JSONL) was never done
  in practice — real runs emitted empty checkpoints — so the site-view
  under-reported total run cost by the orchestrator's 20-40% share. Runs now
  record `session_id` on `run_start`, and orchestrator overhead is derived
  deterministically from the session transcript by the new `scripts/orch-tokens.js`
  (verified end-to-end: 0 → ~19.6M on a real session). The old `orch_checkpoint`
  offset math is deprecated to an optional fallback.
- **Approval banners at more gates.** Phases 2 (architecture), 3 (spec/contract),
  and 5b (UX) now call `gate.js`, so the site-view "awaiting" banner lights at
  those gates — not only at phases 1 / 4.5 / 5.5.
- **Stuck-banner guards.** The awaiting-input (24h) and Claude-approval (1h) flags
  now expire if a `close`/`clear` is missed, so a crashed run or misfired hook
  can't leave a banner up forever.
- **Approval-notification scoping + hardening.** `notify-hook.js` writes the
  Claude-approval flag to the single most-recently-active run (no false banner on
  a concurrent `/deliver`), fixes a stale doc comment, and gains unit-test
  coverage.

## [1.2.0] - 2026-07-01

### Added
- **Per-stage token totals** in the site-view v2 swimlane headers — see cost
  distribution across Understand → Contract → Build → Verify → Ship → Learn at a
  glance (reconciles to the header's total).
- **`/deliver` commits per Phase-5 task.** Each repo's feature branch is now
  built as one logical commit per implementation task (plus a `fix()` commit per
  Phase-5.5 fix round), so a large single-repo change is reviewable
  commit-by-commit without splitting the feature into multiple PRs. Also fills a
  gap where the pipeline never committed at all.
- **Empty-diff review guard.** Reviewers diff committed history, so an
  uncommitted task would leave them reviewing nothing. `write-review-diff.js`
  now emits a loud `EMPTY DIFF` signal and Phase 5.5 skips that repo's reviewer
  with an actionable warning instead of failing silently.

## [1.1.0] - 2026-07-01

### Added
- **Site-view v2 — stage-flow pipeline UI (now the default).** The live pipeline
  view is reorganized around the six chapters a `/deliver` run moves through —
  **Understand → Contract → Build → Verify → Ship → Learn** — with a rail that
  lights station-by-station, swimlanes grouping each stage's crew, running
  token + wall-clock totals, and a pharaoh-themed monument pyramid that builds a
  tier per completed stage. Served at `/`; the original UI stays at `/v1` for
  rollback.
- **Canonical pipeline-stage vocabulary (`scripts/stages.js`).** A single shared
  source of truth mapping `phase` → stage, consumed by the site-view server, the
  checkpoint validator, and future reporting. Adds an optional, validated
  `stage_group` enum to the checkpoint schema (`phase` remains the source of
  truth; no change required to how the orchestrator emits checkpoints).
- **`/learn` — Claude Code session as a feedback source.** Learn from a session
  transcript (or free-form text) with no prior `/deliver` run, plus a
  first-class "no update recommended" advisory outcome.
- **Website brand logo** in the site-view header (matches pipecrew.ai).
- **Update-available notice.** A once-per-day, fail-silent SessionStart hook that
  tells you when a newer PipeCrew release is out and how to update.

### Fixed
- **Workspace memory sync** no longer publishes non-durable run-local files and
  no longer redacts ordinary file paths as if they were secrets.

## [1.0.0]

Initial release — multi-repo agent crew for Claude Code: `/discover`, `/deliver`,
`/review`, `/assess`, `/learn`, `/context-refresh`, `/memory-sync`, with a live
site-view and support for Spring Boot, React, Next.js, NestJS, FastAPI, Flask,
Django, Python workers, AWS CDK, Terraform, and Node mock stacks.

[1.6.0]: https://github.com/pipecrew-ai/pipecrew/releases/tag/v1.6.0
[1.5.0]: https://github.com/pipecrew-ai/pipecrew/releases/tag/v1.5.0
[1.4.0]: https://github.com/pipecrew-ai/pipecrew/releases/tag/v1.4.0
[1.3.0]: https://github.com/pipecrew-ai/pipecrew/releases/tag/v1.3.0
[1.2.1]: https://github.com/pipecrew-ai/pipecrew/releases/tag/v1.2.1
[1.2.0]: https://github.com/pipecrew-ai/pipecrew/releases/tag/v1.2.0
[1.1.0]: https://github.com/pipecrew-ai/pipecrew/releases/tag/v1.1.0
[1.0.0]: https://github.com/pipecrew-ai/pipecrew/releases/tag/v1.0.0
