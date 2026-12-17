# /deliver-lite cards: does the fast lane stay fast and safe?

**What this folder covers:** the promises of `/deliver-lite` (ADR-009): the user is asked once
before anything is built, only work that fits the fast lane is built (the escalation rule), and
the run leaves the same layout as `/deliver` so `/learn`, `/design-tests`, the reporter and
site-view work on it unchanged.

## What belongs here

- Checks at `level: skill`, `skill: deliver-lite`. Lite runs live in `runs/deliver/` but carry
  `run_start.skill = "deliver-lite"`, so `/deliver` cards never see them and these never see
  `/deliver` runs.

## What doesn't

- Promises shared with every skill (phases close, gates answered): `../templates/skill-basics`.
- Versioned requirements across runs: `../deliver/requirements-versioned` (ADR-007).

## Cards here

| Card | Checks |
|---|---|
| `lite-fast-lane` | `one-gate-before-build` · `escalation-honoured` · `deliver-layout` |
