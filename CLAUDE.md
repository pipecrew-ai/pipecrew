# CLAUDE.md — working on the PipeCrew plugin

Guidance for any agent editing **this repository**. This repo *is* the PipeCrew Claude Code
plugin (and its marketplace). Editing files here changes the shipped plugin — it is **not** a
user workspace.

> Don't confuse this file with the per-repo **`AGENTS.md`** files PipeCrew *generates* for user
> repos during `/discover` (canonical, tool-agnostic; a one-line `CLAUDE.md` `@AGENTS.md` shim
> sits beside it on every harness). Those are agent-context for someone else's codebase; this
> `CLAUDE.md` is the dev guide for the plugin itself and stays as-is.

## What this repo is

A git-based Claude Code plugin marketplace. Users install it from GitHub and get slash-skills
(`/discover`, `/deliver`, `/review`, `/assess`, `/patch`, `/learn`, `/context-refresh`,
`/memory-sync`, plus the site-view tooling). The plugin manifests live in `.claude-plugin/`
(`marketplace.json`, `plugin.json`, `hooks/hooks.json`) and — for the Cursor target —
`.cursor-plugin/` (`plugin.json`, `marketplace.json`). See "Dual-target" below.

## Layout

| Dir | What's in it |
|-----|--------------|
| `skills/` | One dir per slash-skill; `SKILL.md` is the entry, `phases/` holds the pipeline steps |
| `agents/` | Sub-agent definitions dispatched by the skills |
| `agent-skills/` | Per-mode instructions a split agent Reads on demand (ADR-010) — not harness skills, never auto-loaded |
| `scripts/` | Zero-dependency Node helpers + their co-located `*.test.js` |
| `rules/` | Cross-cutting contracts every skill obeys — **`observability.md` is the checkpoint source of truth** |
| `templates/` | JSON Schemas + block templates (e.g. `checkpoints-event.schema.json`) |
| `eval/` | `run.js` = pre-push regression harness; `evaluate.js` + `cards/` = feature checks on real runs (see `docs/design/evaluation.md`) |
| `docs/` | Deep references (e.g. `docs/site-view.md`) |
| `.claude-plugin/` | Claude Code manifests (`plugin.json`, `marketplace.json`, `hooks/hooks.json`) |
| `.cursor-plugin/` | Cursor manifests (`plugin.json`, `marketplace.json`) — thin; Cursor auto-discovers the shared `skills/` + `agents/` |

## Dual-target: Claude Code **and** Cursor

This one repo installs in both harnesses. `skills/`, `agents/`, `rules/`, `templates/`, and
`scripts/` are shared **verbatim** — Cursor (v2.5+) auto-discovers root-level `skills/` (by
`SKILL.md`) and `agents/`, and its subagents dispatch through the same Task-tool model, so the
crew runs unchanged. Only the manifests differ (`.claude-plugin/` vs `.cursor-plugin/`).

- **Don't fork skills or agents per target.** If a change would only work in one harness, that's a
  smell — keep the shared files harness-agnostic. `SKILL.md` frontmatter (`name` + `description`)
  is a subset of both harnesses' schemas, so it stays portable.
- **Hooks are Claude-Code-only today.** Claude's live at `.claude-plugin/hooks/hooks.json` and are
  loaded ONLY because `.claude-plugin/plugin.json` declares `"hooks": "./.claude-plugin/hooks/hooks.json"` —
  Claude Code auto-discovers only a *top-level* `hooks/hooks.json`, which we intentionally don't ship
  because Cursor auto-discovers the same top-level path (incompatible format), so the two never collide.
  Never remove the plugin.json `hooks` field: without it the hooks silently never fire (this exact bug
  shipped from v1.1.0 to v1.16.0). Porting the 4 hooks to Cursor's `hooks.json` + permission-output
  protocol is a tracked follow-up — see the PR that introduced `.cursor-plugin/`.
- **Generated repo-context file is `AGENTS.md` (canonical), not `CLAUDE.md`.** It's the
  tool-agnostic standard read by Claude Code, Cursor, Codex, and 30+ agents. Generation writes
  `{repo}/AGENTS.md` plus a one-line `CLAUDE.md` = `@AGENTS.md` import shim — on **every** harness,
  so a Cursor-onboarded workspace still auto-loads in a teammate's Claude Code session.
  **Consumers must read with fallback: prefer `AGENTS.md`, else `CLAUDE.md`** (defined once in
  `rules/implementer-common.md` / `reviewer-common.md`; resolve names via
  `scripts/workspace-root.js --context-filename` / `--context-shim`). The `templates/repo-AGENTS*.md.template`
  files render it. This repo's *own* root `CLAUDE.md` (this dev guide) is unrelated — leave it.

## Testing — run before every push

```bash
node eval/run.js            # all layers that need no API key (structural + script behavior)
node scripts/<name>.test.js # a single unit test
```

- Every script in `scripts/` should have a co-located `scripts/<name>.test.js`; the eval's layer 2
  auto-discovers them. Add one when you add a script.
- `node eval/run.js` must be green (exit 0) before you push. It's the same gate every PR passes
  (`.github/workflows/ci.yml`, which also runs `check-release-sync.js`, `--strict` on tag pushes).

## Conventions

- **Scripts are zero-dependency, pure Node stdlib.** Prefer a small deterministic script over
  asking an LLM to do mechanical work — parsing structured data IN *or* copying/assembling
  content OUT. Reserve the LLM for the parts that need judgment; an LLM regenerating verbatim
  content it could copy is pure token cost (see the Phase 4.5 `assemble-task-file.js` split —
  pure-copy sections → script, checklist + anti-pattern selection → the planner). Give each
  script an offline test hook (`--input=<file>`) like `collect-pr-feedback.js`.
- **Prompt files carry the WHAT, not the WHY.** Agent and skill prompt files (in `agents/`,
  `skills/`, `phases/`, `rules/`) should contain instructions — what the agent must do. Rationale,
  cost commentary, methodology notes, and meta-commentary belong in CHANGELOG, Work log, or design
  docs, not in prompt prose. Text that doesn't change behavior is token tax loaded on every dispatch.
- **Checkpoints (`rules/observability.md`) are authoritative.** Anything that reads run state
  (site-view, reporter) consumes `checkpoints.jsonl`; the schema is
  `templates/checkpoints-event.schema.json` and the validator is `scripts/validate-checkpoints.js`
  — keep all three in lockstep.
- **Run-scoped scripts take identity from the run's own artifacts, never ambient state.** Resolve
  the run/session from `checkpoints.jsonl` (`run_start.session_id`) first; use ambient env
  (e.g. `$CLAUDE_CODE_SESSION_ID`, always set inside Claude Code) only as a fallback for a
  still-open run. A finished run with no recorded identity must fail loud (non-zero exit → the
  documented legacy fallback), never borrow an unrelated session. Clip metrics to the run window
  (`run_start.ts` → `run_end.ts`; one session can host several runs), and flag stale cached data
  (e.g. `~/.claude/stats-cache.json` `lastComputedDate`) rather than presenting it as current.
- **`scripts/stages.js` is the single source of truth for the phase→stage mapping** (the six
  chapters: Understand → Contract → Build → Verify → Ship → Learn). The site-view server, the
  checkpoint validator, and any future reporter derive stages from it. `phase` is authoritative;
  `stage_group` is an optional, derived, validated echo.
- **Agent skills (ADR-010).** A multi-mode agent = a core in `agents/{agent}.md` + one file per mode in
  `agent-skills/{agent}/{skill}.md` (frontmatter `name`, `agent`, `description`, `when`, `requires`).
  To add a mode: add a skill file + a row in the core's "Agent skills" table — never a new section in
  the core. Splitting an agent is a pure **move** (no rewording): `node scripts/check-agent-split.js
  --agent=<name>` must say MOVE OK; `scripts/agent-skills.test.js` keeps the index in sync.
- **Plugin paths (#142).** Prompt files write plugin paths as `{plugin_dir}/…` — never `${CLAUDE_PLUGIN_ROOT}` or another
  harness-specific variable. A skill that dispatches agents carries the "Agent dispatches" line (pass `plugin_dir:` in
  every prompt); an agent that cites `{plugin_dir}` starts with the "Plugin paths" line (use it, else search).
  `scripts/agent-plugin-paths.test.js` enforces both.
- **Site-view:** a single stage-flow UI (`skills/site-view/public/index.html`) served at `/`,
  backed by `/state` + `/events`. (The pre-stage-flow page and the `/v1` route were retired in
  v1.8.0 — there is one page to maintain.)

## Previewing site-view / UI changes

```bash
node scripts/simulate-run.js --port=5173               # live demo, animates ~33s
node scripts/simulate-run.js --step-ms=0 --port=5173   # static, completed run
```

Fabricates a demo workspace under `{workspace_root}/simulate-run-demo/` and serves the UI — no
agent tokens spent. Open `http://127.0.0.1:5173/`. See `docs/site-view.md`.

## Releasing — how users actually get updates

**The gate: `plugin.json`'s `version`.** Claude Code offers an update only when that string
changes. If you merge work to `main` without bumping it, **existing users see nothing.** So every
user-facing change ships as a version bump + release.

Release ritual (semver — feature → minor, fix → patch):

1. **Bump `version` in `.claude-plugin/plugin.json` _and_ `.cursor-plugin/plugin.json` (keep them
   equal).** Within each ecosystem keep the version in `plugin.json` **only** — never also in that
   ecosystem's `marketplace.json` (if both are set, `plugin.json` silently wins). The two
   `plugin.json` versions must match across ecosystems, or Cursor users drift behind Claude Code
   ones; `eval/tests/07-cursor-manifest.js` fails the build if they diverge.
2. **Update `CHANGELOG.md`** with the new version's Added/Fixed notes.
   > **Implementer note:** do NOT bump the `version` or touch `CHANGELOG.md` during a `/deliver` run.
   > The bump + CHANGELOG are a dedicated release-prep commit, made only when the user says "release".
3. **Run the evaluation cards on real runs** (ADR-006, `eval/cards/README.md`):
   ```bash
   node eval/evaluate.js --since <last tag> --runs <each workspace>/runs --release
   ```
   Any `fail` blocks the release until it's fixed or waived in the release notes. Results are
   written to `~/.claude/pipecrew/eval/results/` (never into this repo). `--release` also runs the
   `ai` checks: each is one `claude -p` call (Sonnet 5.5, costs tokens) — the runner prints the
   planned count first; more than 30 need `--yes`.
4. **Squash-merge the feature PR, then publish a GitHub Release in one step:**
   ```bash
   gh pr merge <n> --repo pipecrew-ai/pipecrew --squash --delete-branch
   gh release create vX.Y.Z --repo pipecrew-ai/pipecrew --target main --title "vX.Y.Z" --notes "…"
   ```
   `gh release create --target main` creates the git tag at `main`'s HEAD **and** the GitHub Release
   in one step — no separate `git tag` / `git push` is needed. Prior tags v1.13.0…v1.18.0 all follow this.

Once the Release is published,
`releases/latest` returns the new tag, which drives:

- the once-a-day, fail-silent **update-notify hook** (`scripts/update-check-hook.js`, wired as a
  `SessionStart` hook in `.claude-plugin/hooks/hooks.json`) that nudges users when they're behind;
- users with **auto-update** on (off by default for third-party marketplaces) get prompted to
  `/reload-plugins` at startup.

How a user updates: `/plugin marketplace update pipecrew` → `/plugin install pipecrew@pipecrew`
→ `/reload-plugins`. (Documented in the README "Updating" section — keep it current.)

**Guard against silent drift.** The local install is a junction to your working clone, so you
always run HEAD — a *missed tag* is invisible to you while release-consumers stay on the last
published tag (this is how the repo once drifted three versions past `v1.4.0`). After bumping,
run `node scripts/check-release-sync.js`: it hard-fails if `plugin.json` and the newest
`CHANGELOG.md` entry disagree, and warns if no `vX.Y.Z` tag exists yet (`--strict` promotes the
missing tag to a hard error — use it as a release-time gate / in CI). Don't date a CHANGELOG
entry as "released" until its tag is pushed.

## Git / PR conventions

- Branch off `main`; don't commit UI/feature work onto an unrelated branch.
- PRs are **squash-merged** to `main` (one commit per PR, `… (#N)`).
- After pushing, verify the push actually landed before merging — a silent push failure will merge
  a stale branch.
- Commit trailers used in this repo: `Co-Authored-By:` and `Claude-Session:`.
