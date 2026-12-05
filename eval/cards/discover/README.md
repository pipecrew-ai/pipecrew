# /discover cards: does onboarding describe the repos truthfully?

**What this folder covers:** the promises of `/discover`, the skill that reads a project's repos
and writes the workspace's context (platform description, repo profiles, generated agents).
Every later skill trusts that context, so the core promise is that what `/discover` writes
matches what it actually found in the code.

## What belongs here

- Checks at `level: skill`, `skill: discover`.
- Plugin-level checks that read only `/discover` runs, when the promise is about `/discover`.

## What doesn't

- Promises about the docs staying fresh after later code changes: that's `/context-refresh`
  (or `../deliver/context-refresh-coverage` for the refresh a delivery triggers).
- What every skill must do: `../templates/skill-basics`.

## Cards here

| Card | Promise | Checks |
|---|---|---|
| `discover-agrees` | What /discover reports matches what it found in the repos. | `report-matches-profiles` (ai) |

Not covered by a feature card yet: the generated agents and the repo `AGENTS.md` files.
