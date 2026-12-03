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
  runs, and  │   reads   eval/cards/*.card.json             │
  before     │   runs    each card's checks                 │
  release    │   writes  ~/.claude/pipecrew/eval/results/   │──► table · checklist · (UI later)
             └──────────────────────────────────────────────┘
```

Two runners, two jobs. **Script tests sit beside the behaviour levels; a script is not a level.**

## Cards: one per feature

A **card** describes one feature of the plugin — not one file. It says what the feature promises
and lists the checks that prove it.

Why features and not files: one feature spans a script, an agent, a skill phase and a rule file;
and one shared file (say `rules/implementer-common.md`) changes the behaviour of many agents. A
card tied to files is either too narrow or fires on everything.

```json
{
  "id": "token-report-per-run",
  "title": "Token report per run",
  "promise": "Each run reports its own tokens.",
  "related": ["scripts/orch-tokens.js", "agents/reporter.md"],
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
`related` lists the plugin files that implement the feature; it decides when the expensive checks
run (below).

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
| `script` | a function in `eval/checks/{card}.js` | free, exact | always |
| `ai` | Claude reads the listed run files (`evidence`) against `pass_when` | tokens | only when a file in the card's `related` changed since the last tag, or with `--release` |

`pass_when` is required on every check: for a script check it documents what pass means; for an
`ai` check it *is* the rubric.

Every check returns a verdict — `pass`, `warn`, `fail`, `info`, `skip` or `error` — a one-line
summary, a reason for anything that isn't a pass, and short evidence pointers
(`{run_id}: {file}:{line}`).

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

## What exists and what's next

| Slice | Content | State |
|---|---|---|
| 1 | Card + results schemas, runner, version gating, results JSON, table and checklist views, 5 cards (all `script`) | built |
| 2 | `ai` checks (one fixed judge model), more cards for `/deliver` and `/learn` behaviour, a requirements-versioning card | next |
| 3 | Agent replay: re-run one agent on a past run's inputs with the old and the new prompt, compare | design open |
| 4 | Plugin-level safety / privacy cards, plus a small purpose-built canary `/deliver` run | later |
| 5 | A UI over the results files and cards | later |

## Alternatives we rejected

- **Cards tied to files** — too granular, and shared files fire everything.
- **Script as a level** — scripts are deterministic and already unit-tested.
- **A separate pipeline level** — every skill is a pipeline; `phase` covers it.
- **Cards as JS modules** — a UI can't read them without running code.
- **One runner for everything** — `eval/run.js` must stay the free pre-push gate that needs no run data.
