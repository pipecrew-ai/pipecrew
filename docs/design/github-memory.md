# GitHub-backed workspace memory

Status: **proposed** (implemented behind opt-in config; review before enabling).

## Problem

pipecrew's durable "long-term memory" lives in two tiers:

| Tier | Where it lives | Already on GitHub? |
|---|---|---|
| **Per-repo** — `CLAUDE.md`, `agent-context/`, `DESIGN_SYSTEM.md` | inside each code repo | ✅ yes — versioned with the code |
| **Workspace** — `context/platform.md`, `context/observability.json`, `context/audit-findings.md`, `context/adrs/`, `agents/`, `history/learn-log.md`, `config.json` | `{workspace_root}/{slug}/` (local only) | ❌ **no** — local-only, unversioned |

The workspace tier is the *cross-repo* memory the `/learn` loop and `/discover` build up over time. Today it exists only on one machine: not versioned, not shareable with the team, not recoverable, and its evolution isn't diffable. This feature gives it a GitHub home.

## Design

**One private git repo per workspace, shared across the team.** `{workspace_root}/{slug}/` becomes a git repo whose remote is a **private** GitHub repo (default name `{slug}-memory`). Every teammate clones it, so PipeCrew reads the *same* cross-repo knowledge on every machine. The plugin commits + pushes the durable docs at the points where memory actually changes, and pulls the team's latest at each run's pre-flight.

Four hard problems drive the design:

### 1. Secrets must never reach git history (mandatory)

`audit-findings.md` and `platform.md § Known Constraints` routinely quote **live credentials** verbatim (e.g. a hardcoded API key found at `file:line`). Pushing those to GitHub — even a private repo — writes them into history permanently.

**Rule:** every sync runs `scripts/redact-secrets.js` over the committed files before it commits. Only the `agents/` path check (§4) runs earlier. Findings keep the `file:line` + description (enough to locate and rotate the real secret in the *code* repo) but the **literal secret value is replaced** with `[REDACTED-<kind>]`. The repo is **private** as a second layer. Redaction is **in place** (local copy = committed copy) so the working tree never drifts from the remote and the doc never re-grows the secret.

Redaction is heuristic (see the script). Patterns favor *no false negatives on real credential shapes* over catching every high-entropy string — it deliberately does **not** redact git SHAs, AWS account IDs, or `${ENV_VAR}` references (those aren't credentials, and mangling them would corrupt ADRs/diffs). The private-repo default is the backstop for anything the heuristic misses.

### 2. config.json is machine-specific — keep it out of the committed memory

`config.json` embeds absolute local repo paths (`C:/ABVI/repos/abvi-auth-service`). Committing it breaks on any other machine.

**Approach (zero runtime change):**
- `config.json` stays exactly as today — local, absolute paths — and is **gitignored** from the memory repo.
- The sync routine generates a portable **`config.portable.json`** (the same structure, but each repo's absolute `path` replaced by `dir` = the path *relative to* `repos_root`, with `repos_root` factored out). That portable file **is** committed — it's the durable record of "which repos / services / spec policies / domain this workspace has".
- On a fresh clone, `/join` runs `scripts/rehydrate-config.js` to rebuild the local `config.json` from `config.portable.json`, prompting for / detecting the local `repos_root`.

No existing config reader changes — they keep reading the local absolute `config.json`.

### 3. Concurrent writers — keep every machine in sync (shared repo)

Because the repo is shared, two machines can change memory between syncs. The sync routine handles this on both sides:

- **Read (pre-flight).** `sync-memory.js pull <ws>` runs at the start of each `/discover` / `/deliver` / `/learn` / `/context-refresh` run: `fetch` + `pull --rebase`, so the run starts from the team's latest. It refuses to pull over a dirty local tree (the next sync reconciles instead), except that held-back `agents/` files are fast-forwarded around unless the pull changes them, and warn-skips on any failure — a stale-but-local copy is better than a blocked run.
- **Write (rebase before publish).** Every sync commits first, then `fetch` + `rebase` its fresh commit onto `origin/<branch>` before pushing — so a sibling's push isn't warn-dropped on a non-fast-forward race.
- **Conflict.** A rebase conflict in any mode **aborts and falls back to PR** — the commit is parked on a `memory/<checkpoint>-<sha>` branch and a human resolves it in GitHub. We never auto-resolve canon, and local `main` is reset back to `origin/main` so the next run starts clean.

#### Sync modes (`workspace.memory.sync_mode`)

| Mode | Behavior | For |
|---|---|---|
| `commit` (default) | pull --rebase → commit straight to `main` | solo / single-machine workspace |
| `pr` | always push a `memory/<checkpoint>-<sha>` branch + `gh pr create` | teams that want every memory change reviewed |
| `hybrid` (recommended for shared repos) | **structural** changes (`context/platform.md` or `context/adrs/**` — the shared mental model + durable decisions) open a PR; **bookkeeping** (audit-findings, observability, learn-log, `config.portable.json`) commits directly | teams that want review on canon but frictionless propagation for the rest |

In all modes a rebase conflict forces PR. `gh` absence/auth-failure degrades gracefully: the branch is still pushed; the warning tells the user to open the PR manually.

### 4. Version durable memory, ignore run noise

Committed: `context/` (platform.md, diagrams/, observability.json, audit-findings.md, adrs/), `agents/`, `history/learn-log.md`, `config.portable.json`, the `.gitignore` itself. `agents/` must stay machine-independent: its files keep the `{workspace_root}` and `{plugin_dir}` tokens. Every sync rewrites known machine paths in `agents/` to those tokens. A file that still holds a machine path is held back: the sync leaves it unchanged, does not commit it, and prints its `file:line` findings as `WARN … not synced` lines. Everything else is committed. Fix the listed lines, then sync again (`{plugin_dir}/rules/workspace-agents.md` § 4).

Ignored (`templates/workspace-memory.gitignore`): `runs/` (scratchpads, checkpoints.jsonl, outputs, reports — large & churny; token trends stay local), `config.json`, `config.local.json`, `.observability-draft.json`, `.in_use/`, `awaiting_input.json`, autoapprove markers, `settings.local.json`, OS cruft.

## Components

| File | Role |
|---|---|
| `scripts/redact-secrets.js` | Redact credential values in text files. `--check` mode (report only, exit 1 on hit) for pre-commit/CI; default redacts in place. Reused by the sync routine. |
| `scripts/workspace-agents.js` | Keeps workspace agents machine-independent. `check` reports machine paths, unfilled `{{…}}` placeholders and leftover `{slug}` tokens; `tokenize` rewrites known workspace and plugin paths to `{workspace_root}` / `{plugin_dir}`; `publish` copies `agents/*.md` to the harness agents dir as `{slug}-{role}.md`. The sync routine reuses its tokenize + check. |
| `scripts/sync-memory.js` | The end-to-end sync: tokenize + check `agents/` (a file that still holds a machine path is held back and reported as `WARN … not synced`; the rest is committed) → redact → regenerate `config.portable.json` → commit → `rebase` onto `origin` → publish per `sync_mode` (commit / PR). Plus read-only `pull` (pre-flight fetch+rebase) and `status` (freshness / ahead-behind / unpushed, `--json` for tooling) subcommands. Idempotent; no-ops cleanly when nothing changed; warns (never fails the skill) on no-remote/auth/conflict. |
| `skills/memory-sync/SKILL.md` | The `/pipecrew:memory-sync` skill — manual control surface over the script: `status`, `pull`, `sync` (retry a failed push / publish hand edits), `enable` (turn memory on for an already-onboarded workspace without re-running `/discover`). Named `memory-sync` (not `memory`) to avoid Claude Code's built-in `/memory`. The automatic syncs are unaffected. |
| `templates/workspace-memory.gitignore` | The `.gitignore` written into the memory repo at bootstrap. |
| `workspace-config.schema.json` → `workspace.memory` | Opt-in config: `{ enabled, remote, repo_name, visibility, sync_mode }`. Absent ⇒ feature off (current behavior). |

## Config block

```jsonc
// config.json  (workspace.memory — optional; absent = feature disabled)
"memory": {
  "enabled": true,
  "remote": "git@github.com:acme/dal-platform-memory.git",  // set at bootstrap
  "visibility": "private",                                   // private REQUIRED for safety
  "sync_mode": "hybrid"                                      // commit | pr | hybrid (default commit)
}
```
`repos_root` (for config.portable.json generation) lives in the gitignored `config.local.json`, or is inferred as the longest common parent of the repo paths.

## Lifecycle / sync points

| When | Action |
|---|---|
| **Pre-flight** — start of any `/discover` / `/deliver` / `/learn` / `/context-refresh` run (if `memory.enabled`) | `sync-memory.js pull {ws}` — fetch + `pull --rebase` so the run reads the team's latest memory (warn-skips on dirty tree / failure). |
| **Bootstrap** — `/discover` end (if `memory.enabled` and no remote yet), or `/discover --memory-remote=<url>` | `git init`, write `.gitignore`, `gh repo create {repo_name} --private` (or use the provided remote), tokenize + check `agents/`, redact, generate `config.portable.json`, first commit + push. |
| **`/discover`** completes | `sync-memory.js {ws} --message "discover: onboard {slug}" --checkpoint=discover` |
| **`/learn`** applies findings | `sync-memory.js {ws} --message "learn: {n} updates ({run_id})" --checkpoint=learn` |
| **`/context-refresh`** writes docs | `sync-memory.js {ws} --message "context-refresh: {scope}" --checkpoint=context-refresh` |
| **`/deliver`** that changed context (new ADR / audit-findings update) | `sync-memory.js {ws} --message "deliver: {feature} (context updates)" --checkpoint=deliver` |

Each sync redacts before it commits (only the `agents/` path check runs earlier), so no path produces an unredacted commit. The publish path (direct commit vs PR) is chosen by `sync_mode` + what changed — see §3.

### Freshness — computed, not stored

"When was memory last refreshed?" is deliberately **not** kept as a stored field. For a *shared* repo it's a remote/git fact: a local `last_synced_at` would be machine-specific and would lie the moment a teammate pushed. The source of truth is the memory repo's own commit history (`git log -1 origin/main` → date + author + subject), plus `history/learn-log.md` for the `/learn` audit trail.

So freshness is **computed live** and surfaced where it's useful, never persisted:
- `pull` reports `last change <relative> (<subject>), you were N commits behind`.
- `status` (and `status --json`) reports last change + author, behind/ahead of origin, unpushed local commits, and dirty-tree state — for the user, the reporter, and the site-view.

## Auth

Uses the user's existing `git` / `gh` credentials (same as `/deliver` Phase 8 branch pushes). If push fails (no auth, no remote, diverged), the routine logs a warning and leaves the commit local — it never aborts the surrounding skill. Never `git push --force`.

## Domain identity and dependency edges (Parts 1 + 2)

These fields are part of the domain-durable-memory rollout. Both are purely additive — existing configs that omit them behave byte-identically.

### `domain.id` — stable opaque workspace identity

A workspace's `config.json` may carry a `domain.id` field:

```jsonc
"domain": {
  "id": "domain_01ARZ3NDEKTSV4RRFFQ69G5FAV",          // domain_<26-char Crockford-base32 ULID>
  // or with an optional team-chosen cosmetic prefix:
  "id": "domain_payments_01ARZ3NDEKTSV4RRFFQ69G5FAV",  // domain_<label>_<26-char ULID>
  ...
}
```

**Format**: `domain_` prefix + an optional team-chosen label + 26 Crockford-base32 ULID characters.

Two forms are both valid forever:
- `domain_<26-char ULID>` — plain form, no prefix.
- `domain_<label>_<26-char ULID>` — prefixed form; `<label>` matches
  `/^[a-z][a-z0-9-]{0,14}[a-z0-9]$/` (2–16 chars, lowercase alphanumerics + inner
  dashes; no underscores — underscore is the structural separator).

Full id regex: `/^domain_(?:[a-z][a-z0-9-]{0,14}[a-z0-9]_)?[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{26}$/`

**Frozen cosmetic label semantics**: the prefix is baked in at mint and never changes — even
if the team or domain is later renamed. Identity is the whole id string; uniqueness comes
from the ULID (two teams picking the same prefix never collide); renames never re-mint.
Consumers must treat the entire id as an opaque string.

**Purpose**: a stable opaque id that survives workspace rename or path changes — the precondition for cross-domain references. Nothing reads or validates it yet beyond the warn-only `validate-config.js` check.

**Carry-through**: `regeneratePortableConfig()` deep-clones the whole config before stripping only `repos[].path`. `domain.id` therefore flows into `config.portable.json` and to teammates via `/join` with zero code change.

**Back-fill**: run `node scripts/mint-domain-id.js --config=<path>` once per existing workspace (add `--prefix=<label>` to bake in a cosmetic label). The `/discover` run mints an id automatically into any new config it writes, using the prefix the user supplied in Phase B1 (or plain if skipped).

### `external_dependencies[]` — cross-domain dependency edges (dangling)

A workspace may declare known upstreams as a top-level array:

```jsonc
"external_dependencies": [
  {
    "target_id":  "domain_OTHER26CHARCROCKFORDULID",   // the peer's domain.id (domain_ prefix required)
    "relation":   "upstream",                        // child | peer | upstream
    "resolution": {
      "kind":          "absent",                     // local | github | absent
      "expected_name": "payments-workspace",         // optional hint (human-readable)
      "hint":          "git@github.com:acme/payments-memory.git",  // optional
      "pin":           "abc123def456..."             // optional git SHA
    },
    "trust":       "manual",                         // auto | manual | blocked (default manual)
    "share_scope": "semantic"                        // any string — enum open until Q3
  }
]
```

**All edges are currently inert.** They are declarations of intent — a human-readable, diffable, shareable dependency map. No resolution machinery exists yet (that is Part 3, blocked on Q3). The `resolution.kind: "absent"` value is the canonical starting state for any edge whose remote config has not yet been fetched.

**Validation**: `validate-config.js` checks shape when the array is present (warn-only on any malformed entry; absence of the array is completely silent). `share_scope` is deliberately not enforced — its enum is open until Q3.

**Carry-through**: like `domain.id`, the array deep-clones into `config.portable.json` for free and flows to teammates.

## Extended Context Index — lazy supplementary docs

`platform.md` is the always-loaded workspace context; it must stay lean. The
`## Extended Context Index` section (a user-owned stub emitted by `/discover`) is a
two-column table of supplementary docs a user has placed under `context/`:

| Doc | Read when… |
|-----|-----------|
| `adrs/0012-caching.md` | designing a caching layer or evaluating cache eviction |
| `runbooks/incident-response.md` | investigating a production incident |

**Lazy contract.** Agents read a linked file ONLY when the current task matches the
row's "Read when" hook. The index is never bulk-loaded. This keeps the always-loaded
`platform.md` lean while making supplementary docs discoverable.

**User-owned semantics.** The section is a human-edited stub. Generation emits it
empty; `/discover` incremental merges, `/context-refresh` refresh passes, and
`/learn` never overwrite or auto-populate it. `/learn` MAY propose (never auto-add)
one new index row when it creates a new sidecar doc — the user approves it like any
other finding.

**Rides memory-sync automatically.** The `context/` directory is already in
`sync-memory.js`'s allow-list; every file listed in the index is committed and shared
with the team by the normal memory-sync flow — no extra configuration required.

**Open relationship to domain-durable-memory (Q3).** The index rows are a CANDIDATE
answer to the domain-durable-memory Q3 question — how to declare which supplementary
docs are shared per `share_scope` across workspaces. This relationship is flagged here
as not-yet-decided; no share semantics are implemented. When Q3 is resolved the index
format may be extended (e.g. a third column), but existing two-column rows will remain
valid.

## Workspace rule extensions — always-on team rules

Two reserved, user-owned files let a team add conventions that **every** implementer
and reviewer dispatch applies, without touching plugin-shipped files:

- `{workspace_root}/{slug}/context/extended-rules/implementer.md`
- `{workspace_root}/{slug}/context/extended-rules/reviewer.md`

The directory is deliberately named `extended-rules` — never `rules` — so it cannot be
confused with the plugin's shipped `rules/` directory: the path alone signals ownership
(workspace) and semantics (additive extension).

**Contract — extension, never override.** The shipped
`rules/{implementer,reviewer}-common.md` load these files if present and apply their
items *in addition* to the shipped rules. Additive only: nothing in a workspace file
can relax, disable, or reinterpret a shipped rule; **on any conflict the shipped file
wins**, and the agent notes the ignored item in its report so the team learns it is
dead. A missing file — or one containing only comments (the scaffolded default) — is a
no-op. Reviewer findings that cite a team rule name the file
(`context/extended-rules/reviewer.md § <item>`) so every finding is traceable.

**Scaffolding.** `/discover` creates both files as comment-only stubs that state this
contract in place (discoverability: an existing stub tells the team the seam exists).
`/context-refresh` recreates a missing stub and never touches an existing one; its
audit warns only on a truly blank file. Both files ride memory-sync via the existing
`context/` allow-list — team rules reach every teammate automatically.

**Where a convention belongs** (decision table):

| Convention shape | Home |
|---|---|
| Applies to one repo | that repo's `AGENTS.md` / `agent-context/` |
| Always-on rule for a phase (implement / review), any topic | `context/extended-rules/{role}.md` |
| Short cross-repo fact every agent must know | `platform.md § Established Patterns` |
| Topic-scoped document, loaded only when relevant | `context/` file + an Extended Context Index row |
| Mechanical fix class with a detectable code pattern | `context/recipes/*.yml` — detected in every review, fixed via `/patch` |

Possible follow-up (not built): extension files for other roles (architect,
product-owner, ux, security) if the implementer/reviewer pair proves the pattern.

## Recipes — procedural memory with a split audience

Recipes (`context/recipes/*.yml`, schema in `skills/patch/recipe-schema.md`) are the
procedural tier of workspace memory: each one crystallizes a team decision about how a
class of problem gets fixed. Their two halves have different consumers:

- **Detector (`match`) — shared review lint.** Every code reviewer runs each applicable
  recipe's pattern against the diff (`rules/reviewer-common.md` Invariant 10 / Step 5b).
  Hits on new lines are findings citing the recipe; hits on pre-existing lines become
  "run `/patch --recipe=<name>`" suggestions. `applies_to` and `review_lint: false`
  filter what reviews run; detection is read-only and droppable with justification.
- **Fix template (`fix`) — `/patch`-exclusive.** Fix templates are applied only under
  `/patch`'s scope discipline and verify rules. Single carve-out: a `/deliver` fix round
  pastes the `fix` text into the fix list for recipe-cited findings on the feature's own
  new lines (pre-existing hits never enter a fix round — they were routed to `/patch`).

The maturity ladder: a recipe is born in `/patch` → its detector catches regressions in
review → when it keeps firing, `/learn` proposes promoting its one-line convention into
`context/extended-rules/implementer.md` or the clustering repo's `AGENTS.md` (prevention)
— the recipe stays, and the detector goes quiet. Recipes ride memory-sync via the
`context/` allow-list like everything else in this table.

Deliberately out: the Phase 6 assessor (its charter forbids per-file craft re-review —
Phase 5.5 already covers every modified repo), the architect (ADRs are the design-altitude
artifact; recipes are their mechanization), and the Extended Context Index (recipe
consumption is always-on + phase-hooked — rules territory, not lazy-index territory).

## Non-goals

- Not auto-public. `visibility: private` is required; bootstrap refuses `public`.
- Not a replacement for per-repo docs — those stay in their repos.
- Not versioning run history — `runs/` is local (use the reporter for trends).
