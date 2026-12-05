# Evaluating the plugin

How we check that a change to PipeCrew still does what it promises. This page explains the
design; the reference for writing cards is [`eval/cards/README.md`](../../eval/cards/README.md).

Dev tooling only: everything lives under `eval/`. Users never see it, and no skill runs it.

---

## The problem

A change to the plugin can break things in two different ways:

1. **A script gives a wrong answer.** Scripts are deterministic — same input, same output — so a
   unit test with a fixture catches this, every time, for free.
2. **Behaviour drifts.** An agent ignores a rule, a phase skips a step, a report shows stale
   numbers, a task file no longer matches the requirements. This only shows up on **real runs**,
   and often only some of the time.

Unit tests cover the first. The second needs evidence from real `/deliver`, `/learn`, … runs,
checked the same way every release — not a checklist ticked once and forgotten.

## The answer in one picture

```
             ┌──────────────────────────────────────────────┐
  before     │ node eval/run.js                             │  script correctness
  every push │ unit tests + structural checks, fixtures      │  (free, deterministic)
             └──────────────────────────────────────────────┘

             ┌──────────────────────────────────────────────┐
  after real │ node eval/evaluate.js --runs <ws>/runs …     │  behaviour on real runs
  runs, and  │   reads   eval/cards/**/*.card.json          │
  before     │   runs    each card's checks                 │
  release    │   writes  ~/.claude/pipecrew/eval/results/   │──► table · checklist · (UI later)
             └──────────────────────────────────────────────┘
```

Two runners, two jobs. **Script tests sit beside the behaviour levels; a script is not a level.**

## Cards: one per feature

### What is an evaluation card?

**An evaluation card (card for short) is a test sheet for one feature of the plugin.** It says in one sentence what the feature
promises, and lists the checks that prove the promise still holds on real runs.

Think of an inspection sheet for one part of a car: "the brakes stop the car within 40 m" — and
underneath, the tests an inspector does to confirm it. A card is the same thing for one PipeCrew
feature.

A card has three parts:

| Part | What it is | Example |
|---|---|---|
| **Feature** (`id`, `title`) | the thing being checked | Token report per run |
| **Promise** (`promise`) | what it must always do, in one sentence | Each run reports its own tokens. |
| **Checks** (`checks`) | the tests that prove it, each with what "pass" means | two different runs never show the same total |

Each check also says **where it looks** (its level: one agent, one skill or phase, or the whole
plugin) and **how it decides** (its type: a small script, or Claude judging against `pass_when`).

A card is **not** a unit test (those test one script with fake data, before every push), it is
**not** tied to one file (a feature spans many), and it is **not** code (it's a JSON file; only
script checks point to a function).

### Why features, not files

A card describes one feature of the plugin — not one file. It says what the feature promises
and lists the checks that prove it.

Why features and not files: one feature spans a script, an agent, a skill phase and a rule file;
and one shared file (say `rules/implementer-common.md`) changes the behaviour of many agents. A
card tied to files is either too narrow or fires on everything.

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

Cards are **JSON, not code**, so a UI can list, filter and display them without running anything.
A card does **not** list plugin files: the runner works out which files each check depends on
(slice 2; see [Which changes make an `ai` check run](#which-changes-make-an-ai-check-run)). A card
only adds an optional `related_extra` for a link the runner can't see.

Two kinds of card work together:

- **Feature cards** (like the one above), hand-written for a specific promise.
- **Template cards** (slice 2): basic checks written once and applied to every agent or every skill
  (see [Basic checks for every agent and skill](#basic-checks-for-every-agent-and-skill)).

## Levels: where the behaviour shows up

Each check sits at one level:

| Level | Question it answers | Target | Example |
|---|---|---|---|
| `agent` | Did this agent do what its prompt and rules say? | an agent | the task planner copies requirement text verbatim |
| `skill` | Did this skill's flow work end to end? | a skill, optionally a phase | `/deliver` phase 7 reports tokens per run |
| `plugin` | Does a promise hold across every skill? | a promise | stale cached data is flagged, never shown as current |

The plugin-level promises:

| Promise | Means |
|---|---|
| `safety` | read-only agents stay read-only; nothing is pushed without approval; production is never changed |
| `privacy` | secrets are redacted; no workspace names in public issues |
| `consistency` | schema, validator and rules agree; manifests carry the same version; reports flag stale data |
| `cost` | what a run costs in tokens |
| `handoff` | what one skill writes, the next can read; shared numbering doesn't collide |

**File a check at the level where the behaviour shows up, not where the changed file lives.** There
is no separate "pipeline" level — every skill is a pipeline, and `phase` covers multi-stage skills.

A check may *use* a script to collect evidence. When a check finds a script giving a wrong answer
on real data, that data becomes a fixture in the script's unit test — so the free pre-push gate
catches it from then on.

## Check types: `script` or `ai`

| Type | Who decides | Cost | Runs |
|---|---|---|---|
| `script` | a function in the `{card}.js` beside the card | free, exact | always |
| `ai` | Claude reads the listed run files (`evidence`) against `pass_when` | tokens | only when a file in the check's related set changed since the last tag, or with `--release` |

`pass_when` is required on every check: for a script check it documents what pass means; for an
`ai` check it *is* the rubric.

Every check returns a verdict — `pass`, `warn`, `fail`, `info`, `skip` or `error` — a one-line
summary, a reason for anything that isn't a pass, and short evidence pointers
(`{run_id}: {file}:{line}`).

## Which changes make an `ai` check run

*Built (slice 2).* Scanning which files changed is free (`git diff` + a string match). What the related set
saves is **judge tokens**: it decides which `ai` checks run between releases. A hand-written list
would miss the rules and templates a prompt pulls in, and go stale when a prompt starts using a new
one. So the runner works it out for each check, every time:

1. **Start from the check's target.** `agent` → `agents/{agent}.md`; `skill` →
   `skills/{skill}/SKILL.md`, plus that phase's file when `phase` is set. A `script` check also adds
   the plugin scripts its function runs.
2. **Follow references.** Add every `rules/*.md`, `scripts/*.js`, `templates/*`, agent or skill
   those files mention, then what *those* mention, until nothing new turns up
   (`eval/lib/refs.js`, built from the reference parsers the structural tests already use).
3. **Add `related_extra`** from the card, for links a scan can't see (e.g. a hook that runs during
   a phase without being named in it).

An `ai` check runs when any changed file is in its set. `evaluate.js --explain <card>` prints the
set and the chain that pulled each file in.

A change to a shared file such as `rules/implementer-common.md` therefore reaches exactly the checks
whose prompts use it. If a few core rules end up in nearly every set, a short ignore list keeps the
cost down. When writing a card from a fix PR: any file of that PR that isn't in the computed set
points to a missing reference — add it to `related_extra`.

## Basic checks for every agent and skill

*Built (slice 2).* Hand-written feature cards only cover what someone thought of. Generic checks alone
aren't enough either — they prove an agent ran in the right shape, not that it did the right
thing. So there are two layers: **basic checks everywhere**, automatically, and **feature cards**
for specific promises.

Basic checks are ordinary `script` cards with one extra field, `applies_to`:

```json
{
  "id": "agent-basics",
  "title": "Agent basics",
  "promise": "Every agent stays within its tools and hands back its output blocks.",
  "applies_to": "agents",
  "overrides": { "openapi-spec-editor": { "output-blocks": { "required": [] } } },
  "checks": [
    { "id": "tools-respected", "level": "agent", "type": "script",
      "pass_when": "Every tool the agent called is in its frontmatter tools list.", "script": "toolsRespected" },
    { "id": "output-blocks", "level": "agent", "type": "script",
      "pass_when": "Each dispatch hands back at least one of its BEGIN/END blocks.", "script": "outputBlocks" }
  ]
}
```

| Template | Checks |
|---|---|
| `agent-basics` | `tools-respected`: only declared `tools` used (a read-only agent never writes) — `fail` otherwise; `output-blocks`: each dispatch hands back at least one of the blocks its prompt defines (blocks are often per mode), or exactly the ones an override requires — `warn` otherwise |
| `skill-basics` | `phases-closed`: every phase that started also ended; `gates-answered`: every gate that opened was closed; `run-ended`: runs end, and one silent for 2+ days is abandoned — `warn` otherwise |

Agent checks read the evidence Claude Code already keeps: each run's `session_id` leads to the session transcript, and each dispatched agent has its own transcript next to it (`{session}/subagents/agent-*.jsonl` + `.meta.json`) with its tool calls, the dispatch prompt and what it handed back (`eval/lib/transcripts.js`; `--claude-home` points elsewhere). Old runs whose transcripts are gone `skip`.

When cards load, a small generic expander (`eval/lib/targets.js`) turns each template into one copy
per target — `agent-basics/troubleshooter`, `agent-basics/task-planner`, … — each with its own
verdict. Targets come from a fixed table (`agents` → `agents/*.md`, `skills` →
`skills/*/SKILL.md`), so a new agent or skill is covered on the next evaluation with nothing to
register. The check functions receive the target and read what to check from its own file
(frontmatter `tools`, required blocks), so nothing agent-specific lives in the card.

## Coverage

*Built (slice 2).* Every evaluation adds a coverage block — skills (and their phases), agents and
plugin promises × checks — to the results JSON, the terminal view and the `--markdown` checklist.
It's computed over all cards, whatever `--only` selected, and shows three different gaps:

- **No feature check:** only the basic checks cover it. This is the to-do list for feature cards.
- **No run data:** no real run (or, for an agent, no dispatch transcript) to evaluate. More cards
  won't fix this; real runs (or the rehearsal run, slice 4) will.
- **Runs not recorded:** the skill *has* run, but its run folders have no `checkpoints.jsonl` or no
  `run_start`, so no check can read them. The fix is in the skill's observability, not in eval.

It's informational, not a release blocker.

## Which runs a check looks at

- The runner discovers runs under any skill (`runs/deliver/…`, `runs/learn/…`). A check reads
  runs of its own `skill`; other levels name one with `reads`.
- Every run records the plugin version that made it (`run_start.plugin_version`). A check with
  `since: "x.y.z"` only looks at runs made by that version or newer — so a check for a new
  feature isn't failed by runs from before the feature existed. No matching run → `skip`, never a
  false `fail`.

## Results

Each evaluation writes one JSON file to `~/.claude/pipecrew/eval/results/{timestamp}.json`
(schema `eval/schemas/results.schema.json`). **Never inside the repo** — results name real
workspaces and runs. The terminal table and the `--markdown` checklist are views of that file; a
future UI reads the same files, and keeping one file per evaluation gives history for free.

## When it runs

Locally, from the plugin repo — the run data lives on the developer's machine, so not in CI.

| Moment | Command | What runs |
|---|---|---|
| After a real run | `node eval/evaluate.js --since <last tag> --runs <ws>/runs` | all `script` checks; `ai` checks for changed features |
| **Before every release** | add `--release` | everything; any `fail` blocks the release until it's fixed or waived in the release notes |
| One feature | `--only <card>[/<check>]` | that card or check |

The release step is part of the release ritual in [`CLAUDE.md`](../../CLAUDE.md).

## Where new cards come from

- **Every fix or feature ships with its card** (or a new check on an existing card) for the
  promise it makes. It is then re-checked every release instead of once.
- Rows of a hand-written evaluation checklist become checks.
- A finding on real data becomes a check so it can't silently come back.
- The coverage table shows where feature cards are still missing.

Slice 2 planned about ten feature cards for the main skills, beside the five from slice 1. Five are
built (✓); the other five wait for run data the skill doesn't record yet (see Coverage):

| Skill | Promise to check |
|---|---|
| `/deliver` | ✓ requirements → design → tasks stay consistent (ai); ✓ nothing pushed without approval; ✓ task files follow the latest requirements version (#119) |
| `/learn` | only approved findings are applied; plugin issue drafts contain no workspace names |
| `/discover` | config, platform.md and the generated agents agree |
| `/review` | every finding points to a real file and line |
| `/explain` | a cached answer is refreshed when its source files change |
| `/troubleshoot` | never runs a mutating command |
| `/patch` | stays small; bounces bigger work to `/deliver` |

✓ also: `/learn` issue drafts pass the leak gate; `/discover` report matches its repo profiles (ai).
Waiting: `/learn` approved-only (approvals aren't recorded in the run), `/review`, `/explain`,
`/troubleshoot` (no checkpoints — runs not recorded), `/patch` (no declared size limit to check).

## What exists and what's next

| Slice | Content | State |
|---|---|---|
| 1 | Card + results schemas, runner, version gating, results JSON, table and checklist views, 5 cards (all `script`) | built |
| 2 | `ai` checks (judge: Sonnet 5.5, pinned), computed related sets, basic-check templates for every agent and skill, the coverage table, five starter feature cards, a requirements-versioning card | built |
| 3 | Agent replay: re-run one agent on a past run's inputs with the old and the new prompt, compare | design open |
| 4 | Plugin-level safety / privacy cards (`push-needs-approval`, `issue-drafts-leak-free`, `read-only-agents`, `memory-redacted`), plus a rehearsal: a scripted practice `/deliver` run on a small practice project before a release, only when the release touches what it tests | cards built; rehearsal practice project + driver built (`eval/rehearsal/`), release step next |
| 5 | A UI over the results files and cards | later |

## Alternatives we rejected

- **Cards tied to files** — too granular, and shared files fire everything.
- **Script as a level** — scripts are deterministic and already unit-tested.
- **A separate pipeline level** — every skill is a pipeline; `phase` covers it.
- **Cards as JS modules** — a UI can't read them without running code.
- **One runner for everything** — `eval/run.js` must stay the free pre-push gate that needs no run data.
- **Hand-written `related` lists** — incomplete from day one, go stale, miss shared files.
- **Only default cards per skill / agent** — generic checks prove shape, not the specific promise.
- **One generated card file per agent and skill** — dozens of files that drift; two templates
  expanded at load time give the same per-target results.
