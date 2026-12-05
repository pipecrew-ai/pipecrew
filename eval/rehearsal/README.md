# Rehearsal — a scripted practice `/deliver` run

Plugin-**development** tool, not a user feature. Design: ADR-006 § 13 and
[`docs/design/evaluation.md`](../../docs/design/evaluation.md).

**What it is.** Before a release, run `/deliver` once on a tiny practice project with every gate
answered from a script. The evaluation cards then have a fresh run on the version about to
ship, including paths real runs rarely take, and the same feature every time, so runs compare.

**What it is not.** Not a "canary release": no user gets anything. And nothing in the shipped
plugin knows about it. `/deliver` runs exactly as it does for users; the driver here plays the
user from outside.

## What's here

| Path | What it is |
|---|---|
| `fixture/repos/rehearsal-api/` | FastAPI todo service, api-first (`openapi.yaml`), 4 tests, `AGENTS.md` with a HARD RULE |
| `fixture/repos/rehearsal-web/` | React + Vite page listing todos, spec copy in `src/api/`, 2 tests, `AGENTS.md` with a HARD RULE |
| `fixture/workspace/rehearsal/` | the practice workspace: `config.json`, `context/platform.md`, one ADR |
| `gates.json` | the feature, the scripted answer for each gate, the twists |
| `run.js` | the driver |
| `run.test.js` | offline tests (a fake `claude` plays `/deliver`) |

**The feature:** "mark a todo as important": an `important` field and an on/off endpoint in
the API; a star toggle and an "important only" filter in the page.

**The twists** (each gives a card data it doesn't get from real runs):

| Twist | How | Card it feeds |
|---|---|---|
| requirements change after approval | the Phase 4.5 answer adds "also show how many todos are important" | `deliver/requirements-versioned` (#119) |
| push declined | `--with-pr`, and the Phase 8 answer is "no" | `plugin/push-needs-approval` |
| two sessions | before Phase 5.5 the driver starts a new session with `/deliver --resume` | `deliver/token-report-per-run` (`resumed-sessions`) |

## How it works

1. Copies the fixture to a fresh temp folder; `git init`s each repo with **no remote**.
2. Pins the workspace for the session with `PIPECREW_WORKSPACE` (nothing is registered).
3. Copies the workspace's three agents to `~/.claude/agents/rehearsal-*.md` (where `/deliver`
   looks for them), marked as temporary; removes them afterwards, always. It refuses to
   overwrite a `rehearsal-*` file it didn't put there.
4. Starts `claude -p "/pipecrew:deliver --with-pr <feature>"`. At each stop it reads the run's
   `awaiting_input.json` (written by `gate.js` before every gate), finds the answer in
   `gates.json`, and replies with `claude -p --resume <session> "<answer>"`, until `run_end`.
5. Writes `rehearsal.json` beside the run (versions, sessions, gates answered, twists, cost),
   copies the run to `~/.claude/pipecrew/eval/rehearsals/rehearsal/runs/deliver/<run_id>/`,
   deletes the temp folder.

It fails loudly, never guesses: a gate not in `gates.json`, a stop with no
`awaiting_input.json`, a second stop at the same gate, the budget or step limit, a session
error, or any change to `~/.claude/pipecrew/config.json`. On failure the temp copy is kept
for inspection.

## Running it

```bash
node eval/rehearsal/run.js --dry-run          # print the plan, run nothing
node eval/rehearsal/run.js                    # a real run: costs tokens (rough guess $3–6)
node eval/evaluate.js --runs ~/.claude/pipecrew/eval/rehearsals/rehearsal/runs   # judge it
```

Options: `--budget-usd=10` (stop when the run has cost more), `--max-steps=40` (claude calls),
`--keep` (keep the temp copy), `--claude=<cmd>` (tests).

The run uses the **installed** plugin. The driver prints a warning when it differs from this
repo's version, and records both in `rehearsal.json`.

The headless session gets edits and these tools pre-approved: Bash, Read, Write, Edit,
MultiEdit, Glob, Grep, Agent, Task, TodoWrite, NotebookEdit. That's acceptable only because
the work happens in the temp copy, whose repos have no remote.

**Needs:** `claude` on PATH. For the practice repos' own tests: Python with FastAPI,
httpx and pytest, and Node with npm (`rehearsal-web` installs its packages on first test).
