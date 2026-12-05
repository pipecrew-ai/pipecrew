# /deliver cards: does a feature delivery hold together?

**What this folder covers:** the promises of `/deliver`, the skill that takes a feature from
requirements to design, task files, code, review and PRs. The cards follow the work as it moves
between phases: what was agreed must reach the task files intact, and the run must report on
itself honestly at the end.

## What belongs here

- Checks at `level: skill`, `skill: deliver` (usually with a `phase`).
- Plugin-level checks that read only `/deliver` runs, when the promise is about `/deliver`
  itself (e.g. its token report).

## What doesn't

- Plugin-wide promises that happen to be tested on `/deliver` runs, such as "nothing pushed
  without approval" or "planning doesn't get more expensive": `../plugin/`.
- What every skill must do (phases close, gates answered): `../templates/skill-basics`.

## Cards here, by phase

| Phase | Card | Promise | Checks |
|---|---|---|---|
| 4.5 plan | `task-files-faithful` | Task files carry every requirement they reference, word for word, and nothing invented. | `enforce-section` |
| 4.5 plan | `deliver-consistency` | The task files carry out the approved requirements and design: nothing dropped, nothing contradicted. | `tasks-match-design` (ai) |
| 4.5 plan | `requirements-versioned` | After a requirements change, task files carry the newest version or are marked stale. Skips until #119 ships. | `tasks-on-latest-version` |
| 7 report | `token-report-per-run` | Each run reports its own tokens, a resumed run counts every session, and stale data is flagged. | `totals-differ`, `resumed-sessions`, `stale-cache-flagged` |
| 7 report | `context-refresh-coverage` | Every repo a run changed gets its docs refreshed, or is listed as deferred. | `changed-repos-refreshed` |

Not covered by a feature card yet: phases 1–3 (requirements, design, spec edits), 5–6
(implementation, review, assessment) and 8 (PR publish, apart from `../plugin/push-needs-approval`).
The coverage block in each results file lists these gaps.
