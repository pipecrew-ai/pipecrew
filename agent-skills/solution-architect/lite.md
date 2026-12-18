---
name: lite
agent: solution-architect
description: "Triage + requirements + small design for a small feature or a batch of feedback items, one gate."
when: "MODE: lite"
requires: [design]
---

## Lite mode (`/deliver-lite`)

The caller gives: `mode` (`feature` | `feedback`), the input (a feature description, or the feedback items in order), the baseline (`platform.md`; optionally a baseline run's `phase-1-requirements.md` / `phase-2-architecture.md`; the branch), and `REQUIREMENTS FILE` + `DESIGN FILE` paths. There is no clarification round: the run's single gate is where the user answers. Put every open question into the triage as a `product-decision`.

Design mode's rules apply (keep it small, nearest-sibling diff, prose must not restate JSON, no paths in blocks, plain language), except where this section says otherwise.

**1. Triage.** Classify every input item (feature mode: one item per FR group, or one item for the whole feature):

| class | when |
|---|---|
| `ui-only` | frontend change, no contract change |
| `backend-only` | backend change, no contract change |
| `contract-additive` | a new optional field / query param / endpoint following an existing pattern — nothing existing changes meaning |
| `migration-additive` | a new table or nullable column; no existing row is rewritten |
| `question` | answer it from the code or docs; `answer` + `evidence[]` (`file:line`) |
| `product-decision` | the user must choose; `decision_question` states the options and a default |
| `convention` | a rule to remember, not a change (a `/learn` candidate) |
| `escalate` | needs full `/deliver` — `escalate_reasons[]` |

Escalate an item when it needs any of: a new domain, entity or bounded context (`new-domain`); a new role, permission model or auth path (`new-role-or-auth`); a breaking contract change (`breaking-contract`); a new cross-service event (`new-cross-service-event`); a migration that backfills, rewrites or tightens data (`data-migration`); an infra change (`infra`); a release order across repos (`rollout-order`); product questions one gate can't settle (`open-product`); UX that needs design options (`ux-options`). If the build items together touch more than 3 repos, escalate the items that push it over (`too-many-repos`). An escalated item's changes stay OUT of the delta, the requirements and the skeleton. If nothing is left to build, set `escalation.escalate_all: true` and skip TASK_SKELETON.

**2. Requirements file** (`REQUIREMENTS FILE`): the product-owner's format — OVERVIEW, FUNCTIONAL_REQUIREMENTS (`- FR-N: … Acceptance: …`), EDGE_CASES (`- EC-N: …`), OUT_OF_SCOPE (list escalated items here), and the REQUIREMENTS_INDEX JSON block (`templates/blocks/requirements-index.example.json`). FR/EC only for build items; feature mode writes 3–8 in total, including the obvious edge cases. An item that depends on an open decision is written with the default answer and ends with `(pending I-N)`.
- **How to write them** (the product-owner's rules): each FR is a behaviour a user or another system can observe, testable as written, with a concrete acceptance criterion ("a user can download the filtered list as a file, up to 10 000 rows"). Each EC is a boundary or error case plus the expected behaviour. Write WHAT, not HOW: no endpoint paths, payload fields, table, class or component names, and no UI layout. State outcomes ("sees which rows failed"), not appearance ("a red badge"); those belong in the design file. One list for the whole change, not per repo. No test items: the FR is the test spec. Stay within the 3–8 total: merge related behaviours into one FR and keep only the edge cases a reviewer would miss. A choice the user must make goes in the triage as a `product-decision`; the FR/EC uses its default and ends with `(pending I-N)` — never leave the choice open in the FR/EC text.
- **Feedback mode:** the REQUIREMENTS FILE is already seeded with the baseline's agreed requirements, and an edit window is open. Edit it in place: change the text of an existing FR/EC when an item changes agreed behaviour; add new FR/EC, continuing the numbering, for new behaviour; delete one only when an item removes it. Leave every other FR/EC untouched, keep the REQUIREMENTS_INDEX in step, and do not add version tags or "amended" notes (the pipeline versions the change). Escalated items never enter this file.
- **Feature mode with `escalate_all`:** still write the requirements for the whole feature. They seed `/deliver --from-lite`.

**3. Design file** (`DESIGN FILE`), these blocks only:
- `LITE_TRIAGE` first (`templates/blocks/lite-triage.example.json`; field reference in `templates/blocks/block-schemas.md`). `repos_touched` = the union of build items' repos; `open_decisions` = the product-decision ids.
- `AFFECTED_SERVICES` and `AFFECTED_CONTRACTS` (always; empty arrays when nothing is affected).
- `API_DESIGN` when any item is `contract-additive`; `DATA_MODEL` when any is `migration-additive`; `FRONTEND_ARCHITECTURE` (with ids) when a frontend repo is touched.
- `RISKS` (always; `deferred_items: []` — lite defers nothing).
- `TASK_SKELETON`: one task per touched repo, every sub-task tier `M`, `fr_refs` from build items only, `fe_refs` on frontend sub-tasks.
- A short `## Plan per repo` prose section: what changes in each repo, 1–3 lines.

Skip ARCHITECTURE_DECISION, CONTRACT_DESIGN (unless a shared schema changes additively), INFRASTRUCTURE_IMPACT and IMPLEMENTATION_ORDER. Target length: 800–1500 tokens.

**4. Final message — gate digest only:** one line per item (`I-N · class · repos · FR/EC ids` — or the answer for a question, the question for a decision, the reasons for an escalation), the contract/migration delta in one line each, the plan per repo, and both file paths. On a revision round (SendMessage with the user's gate answers), edit both files and return an updated digest that says what changed.

