# Template cards: basic checks for every agent and skill

**What this folder covers:** the minimum every agent and every skill must do, whatever its job.
These checks need no knowledge of the feature, so they're written once and applied to all.

A template card says `applies_to: agents` or `applies_to: skills`. The runner makes one copy per
agent file (`agents/*.md`) or skill (`skills/*/`), named `{card}/{target}`, e.g.
`agent-basics/task-planner`. Each copy checks only its own target. `exclude` leaves a target
out; `overrides` gives one target different settings.

So a new agent or skill is checked from day one, with no card written for it.

## What belongs here

- A promise that holds for **every** agent or **every** skill, checked the same way for each.
- Checks that read generic evidence: subagent transcripts, `checkpoints.jsonl` events.

## What doesn't

- Anything about what one agent or skill is *for*: that's a feature card in the skill's folder.
- Plugin-wide promises (safety, privacy, cost): `../plugin/`.

## Cards here

| Card | Promise | Checks |
|---|---|---|
| `agent-basics` | Every agent stays within its tools and hands back its output blocks. | `tools-respected`, `output-blocks` |
| `agent-skill-loaded` | An agent split into agent skills (ADR-010) reads the right skill before writing, and a brainstorm stays at options. | `skill-read-first`, `no-mode-bleed` |
| `shared-rules-read` | Every stack reviewer reads `rules/reviewer-common.md` and every stack implementer reads `rules/implementer-common.md` (#142). | `shared-rules-read` |
| `skill-basics` | Every skill run closes what it opens: phases end, gates get an answer, the run ends. | `phases-closed`, `gates-answered`, `run-ended` |

The loader only accepts template cards here, and template cards only here.
