# Evaluation cards

Plugin-**development** tool, not a user skill. Why it is shaped this way: [`docs/design/evaluation.md`](../../docs/design/evaluation.md).

## What is an evaluation card?

**An evaluation card (card for short) is a test sheet for one feature of the plugin.** It says in one sentence what the feature
promises, and lists the checks that prove the promise still holds on real runs.

| Part | What it is | Example |
|---|---|---|
| **Feature** (`id`, `title`) | the thing being checked | Token report per run |
| **Promise** (`promise`) | what it must always do, in one sentence | Each run reports its own tokens. |
| **Checks** (`checks`) | the tests that prove it, each with what "pass" means | two different runs never show the same total |

Each check also says **where it looks** (level: an agent, a skill or phase, or the whole plugin)
and **how it decides** (type: a small script, or Claude judging against `pass_when`).

A card is not a unit test (those test one script with fake data), not tied to one file, and not
code — it's a JSON file in this folder. The runner (`../evaluate.js`) loads every `*.card.json`
here, in any sub-folder; adding a card or a check never changes the runner.

## Where a card goes

Cards sit in folders by what they are about. Folders are for people browsing: the runner takes
no meaning from them (level, promise, skill and phase stay in the card), so moving a card never
changes what it checks. The check code sits beside its card as `{id}.js`.

| Folder | Holds | Example |
|---|---|---|
| `templates/` | template cards (`applies_to`), run for every agent or skill | `agent-basics`, `skill-basics` |
| `{skill}/` (`deliver/`, `discover/`, …) | cards about one skill: skill checks for it, or plugin checks that read its runs | `deliver/task-files-faithful` |
| `plugin/` | plugin-wide promises (safety, privacy, cost, handoff, consistency), all checks plugin-level | `plugin/read-only-agents` |

Each folder has a `README.md` that says what it covers, what belongs there and what doesn't,
which cards it holds, and what isn't covered yet; a test fails if one is missing. A skill
gets its folder, and that README, with its first card. The loader enforces the rules above (a card in the
wrong folder is a card error), and card ids stay unique across all folders.

```bash
node eval/evaluate.js --since <last tag> --runs <ws>/runs [--runs <ws2>/runs] [--release] [--markdown <file>]
node eval/evaluate.js --explain <card>[/<check>]   # which plugin files each check depends on, and why
node eval/evaluate.test.js
```

Results go to `~/.claude/pipecrew/eval/results/{timestamp}.json` (schema
`../schemas/results.schema.json`). The table and `--markdown` checklist are views of that file.

## Levels

Script correctness is covered by each script's unit test (`node eval/run.js`), beside the levels.
Levels are for behaviour:

| Level | Question | Field |
|---|---|---|
| `agent` | Did this agent do what its prompt and rules say? | `agent` |
| `skill` | Did this skill's flow work end to end? | `skill`, optional `phase` |
| `plugin` | Does a promise hold across all skills? | `promise`: safety, privacy, consistency, cost, handoff |

File a check where the behaviour shows up, not where the changed file lives. When a check finds a
script wrong on real data, add that data as a fixture to the script's unit test.

## Card format (`{id}.card.json`, schema `../schemas/card.schema.json`)

```json
{
  "id": "token-report-per-run",
  "title": "Token report per run",
  "promise": "Each run reports its own tokens.",
  "checks": [
    {
      "id": "totals-differ",
      "level": "skill", "skill": "deliver", "phase": "7",
      "type": "script",
      "pass_when": "Each run has its own token total.",
      "script": "totalsDiffer"
    }
  ]
}
```

| Field | Required | Rule |
|---|---|---|
| `id` | yes | kebab-case, = file name |
| `title`, `promise` | yes | plain language |
| `related_extra` | no | plugin files the runner can't find from the checks' targets (e.g. an unnamed hook; for `plugin`-level checks, which have no target). Globs ok. Don't hand-list files otherwise — `node eval/evaluate.js --explain <card>` shows what the runner found |
| `checks[].id` | yes | kebab-case, unique in the card |
| `level` + its field | yes | see Levels |
| `reads` | no | skill whose runs the check reads; default = its `skill`; none = no runs |
| `type` | yes | `script` (a function decides, always runs) or `ai` (Claude judges; slice 2) |
| `since` | no | `x.y.z`: only runs whose `run_start.plugin_version` ≥ it |
| `pass_when` | yes | what pass means; the rubric for `ai` checks |
| `script` | `script` checks | function exported by the `{card-id}.js` beside the card |
| `evidence` | `ai` checks | run-relative files Claude reads (`*` / `**` globs; at most 20 files, 60 KB each) |

## Template cards (`applies_to`)

A card with `"applies_to": "agents"` or `"skills"` is a template: the runner makes one copy per
`agents/*.md` or per `skills/*/SKILL.md`, named `{card}/{target}` (e.g. `agent-basics/reporter`).
Its checks leave out their target field — the copy sets `agent` / `skill` — and the check function
gets `ctx.check.target` (`{ kind, name, file }`) and `ctx.check.override`.

| Field | Meaning |
|---|---|
| `applies_to` | `agents` or `skills` |
| `exclude` | target names to leave out |
| `overrides` | `{ target: { checkId: { … } } }` — per-target settings, e.g. `{ "openapi-spec-editor": { "output-blocks": { "required": [] } } }` |

`--only` / `--explain` accept `agent-basics`, `agent-basics/reporter` and `agent-basics/reporter/output-blocks`.
Agent checks read subagent transcripts via `../lib/transcripts.js` (`--claude-home` to point elsewhere).

## Check function (`{card-id}.js` beside the card)

```js
exports.totalsDiffer = async (runs, ctx) => ({
  verdict: 'pass',            // pass | warn | fail | info | skip
  summary: 'one line',
  reason: 'why (needed for warn / fail / skip)',
  evidence: ['2026-11-29-201610-x: orch-tokens.js --run-dir=…'],
});
```

`runs` = this check's runs after gating, newest first: `{ id, skill, dir, workspaceDir,
pluginVersion, ts, finished, sessions }`. `ctx` = `{ pluginDir, cutoff, allRuns, card, check }`.
Read-only: never write to a workspace, run dir or repo. Keep the decision in a pure function
(exported) and test it offline in `../evaluate.test.js`; use `../lib/exec.js` to run a plugin
script. No workspace names or absolute paths in cards.

## Writing an `ai` check

An `ai` check needs no code: `pass_when` is the rubric and `evidence` lists the run files to
read. The runner gives them, with line numbers, to one pinned judge model (`../lib/judge.js`,
Sonnet 5.5) with every tool off, and gets back `pass | warn | fail | info`, a reason and
`file:line` pointers. Write `pass_when` as something a careful reader can check in those files
alone — name what must match what. A `plugin`-level ai check needs `reads` (a skill whose runs
it judges).

When it runs: when a file in the check's related set changed since `--since`, or with
`--release` (`--explain` shows the set). It judges the newest run of its skill (`--ai-runs N`
for more; the verdict is the worst). Each call costs tokens — the runner prints the planned
number first, and more than 30 need `--yes`. `--no-ai` skips them all.

## Adding a card

1. Name the feature and its promise. Pick each check's level and type.
2. Pick its folder (above). Write `{folder}/{id}.card.json`; for script checks, write `{folder}/{id}.js` beside it.
3. Add tests; run `node eval/evaluate.test.js`, then the runner on real runs.

Sources of new cards: each release's fixes (a card per fixed issue or feature), and open rows
of a hand-written evaluation checklist.

## Current cards

| Card | Checks |
|---|---|
| `plugin/plan-cost` | `plan-persist-tokens` — plugin · cost |
| `deliver/task-files-faithful` | `enforce-section` — skill · deliver · 4.5 |
| `deliver/token-report-per-run` | `totals-differ`, `resumed-sessions` — skill · deliver · 7; `stale-cache-flagged` — plugin · consistency |
| `deliver/context-refresh-coverage` | `changed-repos-refreshed` — skill · deliver · 7 |
| `plugin/memory-numbers` | `next-above-open-prs` — plugin · handoff |
| `agent-basics` (template, every agent) | `tools-respected`, `output-blocks` — agent |
| `skill-basics` (template, every skill) | `phases-closed`, `gates-answered`, `run-ended` — skill |
| `deliver/deliver-consistency` | `tasks-match-design` — skill · deliver · 4.5, **ai** |
| `discover/discover-agrees` | `report-matches-profiles` — skill · discover, **ai** |
| `plugin/push-needs-approval` | `pr-after-gate` — plugin · safety (reads deliver) |
| `plugin/issue-drafts-leak-free` | `drafts-pass-leak-gate` — plugin · privacy (reads learn) |
| `plugin/read-only-agents` | `no-writes` — plugin · safety (reads every run's agent transcripts) |
| `plugin/memory-redacted` | `committed-memory-clean` — plugin · privacy (each memory workspace's committed files) |
| `plugin/workspace-agents-portable` | `agents-hold-no-machine-path` — plugin · handoff (each workspace's agents: canonical, published, committed) |
| `deliver/requirements-versioned` | `tasks-on-latest-version` — skill · deliver · 4.5 (skips until #119) |
