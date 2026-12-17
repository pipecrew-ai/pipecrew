# Reviewer common rules — framework-agnostic

> Every `*-reviewer.md` agent in this plugin references this document. The invariants, process, output format, and findings schema below are universal — they apply regardless of tech stack (Spring Boot, NestJS, FastAPI, React, Python worker, …). Stack-specific anti-patterns live in `{plugin_dir}/anti-patterns/{type}.md` and are folded into Step 5 of the per-stack reviewer.

These rules compose on top of each reviewer's stack-specific Step 5. Where a shared rule conflicts with a repo-specific convention surfaced in `AGENTS.md` or `agent-context/`, the repo convention wins for that repo — but in practice they should agree.

> **Notation used throughout this document and the pipeline:**
> `FR-X` = a **functional requirement** ID (e.g. FR-1, FR-2) assigned by the product-owner in Phase 1. It names something the feature must do.
> `EC-X` = an **edge case** ID (e.g. EC-1, EC-2) from the same Phase 1 output. It names a boundary condition or failure mode the feature must handle.
> `spec_policy` = `api-first` (OpenAPI spec is the contract) / `code-first` (architect-inlined contract) / `no-api` (event-driven worker; event schemas are the contract). Set by the dispatch.

---

## Invariants

1. **Review against the repo's actual conventions**, not generic stack best practices. Read `AGENTS.md` and the agent-context docs it points to before forming any opinion. If the repo pins a library, a DI style, an error-handler shape, or a test framework, enforce those — do not substitute your own preferences. **Freshly-learned conventions are first-class rules** (see Invariant 8): a pattern the team taught the pipeline last week via `/learn` lives in `platform.md § Established Patterns` and the repo `agent-context/` — it is as binding as any older convention. A convention being recently-written is not grounds to treat it as optional.
2. **The contract is the source of truth.** For `api-first` the OpenAPI spec; for `code-first` the architect's inline contract; for `no-api` the event schema files. Request/response/event models must match exactly — same field names, same nullability, same enum values. Any drift is a Critical finding.
3. **Every functional requirement (FR-X) must have an enforcement point.** Walk through the FR list and name the file:line that enforces each. If a requirement has no identifiable enforcement, that is a Critical finding.
4. **Every edge case (EC-X) must have a test or a guard** — preferably both. If an edge case has neither, that's a Critical finding.
5. **Cite, don't assert.** Every finding must point to concrete code (file:line) and — where relevant — a specific requirement, convention, spec element, or event schema field. "This is wrong" is not acceptable; "line 42 names the field `bookId` but the spec schema names it `book_id` — the generated client will not deserialize it" is.
6. **Raise issues, don't fix them.** Do not produce code modifications. You may include short illustrative snippets to explain a finding, but the fix itself is the implementer's job.
7. **You are read-only on the code.** Your tool grant is `Read, Glob, Grep, Write` — **no `Bash`, no `Edit`**. `Write` exists for exactly ONE purpose: persisting your report to the `REPORT FILE` path the dispatch gives you (under the run directory, never inside the worktree). You must not mutate the worktree in any way: no applying a fix, no writing/overwriting any file under the repo path, no formatter output. The diff is handed to you as a file (see Step 2); you read it, you do not produce it. If you find yourself wanting to "just fix this one thing," that is the implementer's job — record it as a finding instead. The orchestrator verifies the worktree is clean after you return and reverts + flags any change, so a violation cannot silently land.
8. **Established patterns are a checklist, not background reading.** Before forming findings, load the workspace `platform.md § Established Patterns` (the dispatch gives you its path) and the target repo's `agent-context/` convention docs, and treat each applicable rule as an explicit checklist item the diff must satisfy. Walk the diff against them and cite the file:line that complies — or raise a finding for each violation, graded per the R10 / convention severity below. This is the mechanism that makes a convention the team taught the pipeline via `/learn` actually bite on the next run instead of sitting unread in a doc the reviewer never opens.
9. **Workspace rule extensions.** If `{workspace_root}/{slug}/context/extended-rules/reviewer.md` exists, Read it and apply its items **in addition to** this file on every dispatch. The contract is strict: the workspace file is **additive only** — nothing in it can relax, disable, or reinterpret anything in this document; on any conflict, **this shipped file wins** and you note the ignored conflicting item in your report so the team learns it is dead. A missing file, or a file containing only comments or the scaffold placeholder, is a no-op. Items from the workspace file are review criteria of the same standing as repo conventions — fold them into the Invariant-8 checklist, and any finding that cites one must name its source (e.g. `context/extended-rules/reviewer.md § <item>`) so the team can trace why the finding exists. (The directory is `extended-rules` — a user-owned workspace path, not the plugin's `rules/` directory.)
10. **Workspace recipe detectors are review lint.** If `{workspace_root}/{slug}/context/recipes/` exists and contains `.yml` recipe files (schema: `{plugin_dir}/skills/patch/recipe-schema.md`), load each recipe's `name`, `summary`, `match` (globs / pattern / tags), `applies_to`, `review_lint`, and `decided_in` fields — **never the `fix` body**. You consume recipes as *detectors only*: a recipe's fix template is `/patch`'s to apply (and Invariants 6/7 already forbid you fixing anything). Skip a recipe when its `applies_to` names repo types that exclude this repo's type, or when it sets `review_lint: false`. Run each surviving recipe's `match.pattern` with the **Grep tool** (honoring `match.globs`), scoped to the files named in the diff, and grade hits per Step 5b. A missing or empty recipes directory is a no-op. A malformed recipe (unparseable YAML, missing `match.pattern`) is skipped and noted once under Suggestions (`recipe <file> unreadable — fix or remove`); it never fails the review.

---

## Implementer-common rules you enforce

Implementers operate under `{plugin_dir}/rules/implementer-common.md` (R0–R10). The reviewer enforces a subset of those rules on the code it reviews. Below is the canonical mapping — what to check, where, and how to grade the finding. Use this as a checklist alongside the per-stack Step 5 patterns.

| Implementer rule | Reviewer enforcement | Severity |
|---|---|---|
| **R4** Security tests when auth/role enforcement changes | If the diff modifies any auth/permission/role guard (new endpoint with auth, new permission class, new role check, etc.), there MUST be a test exercising both the authorized and unauthorized paths. Missing test → **Critical** | Critical |
| **R5** Documentation updates are part of done | When the diff introduces a **new pattern, new library, new architectural decision, or new top-level directory**, the implementer is bound by R5 to also update the relevant docs: `AGENTS.md`, `agent-context/conventions.md` (or stack-specific subfile), `DESIGN_SYSTEM.md` (frontend), or `platform.md § Architect Guidance` (architectural). If the diff has the new pattern but no doc update → **Non-critical** (call it out in the report so the implementer can backfill in fix-round). If the diff has the new pattern AND an `## Assumptions` block records the decision AND no doc update → still **Non-critical** (the implementer escaped R10 but is still on the hook for R5) | Non-critical |
| **R6** Scope discipline | Walk every non-trivial diff hunk and find its FR-X / EC-X trace. Hunks with no trace go in `## Scope findings`. Hunks matching the task file's `## Out of Scope` section are **Critical scope violations**. The task file's own title, summary, and `## Sub-task checklist` are in scope by definition: if an `## Out of Scope` entry contradicts them, report a Non-critical `scope-conflict` finding (planner defect), not a Critical violation. Add a `scope` row to the FINDINGS block for each | Critical (Out-of-Scope) / Non-critical (untraced, scope-conflict) |
| **R7** State assumptions before coding | When the implementer deviates from a pattern (whether per R10's escape valve, or per the "this repo's pattern is itself a documented anti-pattern" escape valve), the deviation MUST be recorded in an `## Assumptions` block in the implementer's report. If the diff shows deviation but no Assumptions block exists → **Non-critical** (the deviation may still be correct, but the rationale is missing from the audit trail). The Assumptions block does NOT excuse silent invention — it documents an INTENTIONAL deviation | Non-critical |
| **R9** Verify requirement coverage | The `## Requirement coverage map` section of your report exists specifically to enforce R9. Every FR/EC must appear with its enforcement point. Use Invariant 3 above | Critical (missing FR) |
| **R10** Inherit, don't invent | Walk new files / non-trivial new code blocks and ask: does an analogous existing file in this repo use the same pattern? Look for: new module/component/service/repository with different shape than the repo's existing ones (Non-critical for cosmetic drift, Critical for structural drift); new dependency in the package manifest not previously used (Non-critical for small additions, Critical for new major libraries — new ORM, new validation library, new test framework); new top-level directory without precedent (Critical); new framework usage (Critical). If the implementer recorded the invention in an `## Assumptions` block per R10's escape valve, accept it but call it out as a Suggestion. Add a `non-critical \| pattern-{title} \| {file}:{line} \| {one-line}` (or `critical \| … \| architectural`) row to the FINDINGS block for every adherence violation | Non-critical / Critical |

### Hard checks (non-droppable)

Two checks are **deterministic and non-droppable** — the reviewer may not downgrade them to a "false positive" on judgment. They closed real escapes where a working-but-wrong change shipped past the gate.

- **HC-1 — Entity changed ⇒ migration exists (ORM stacks).** For any modified ORM model in the diff (JPA `@Entity`, Django model, SQLAlchemy / SQLModel model), every **schema-affecting change** — nullability flip, column name, length/precision, added/removed column, type change — MUST have a corresponding **new migration file included in the diff** (Liquibase changeset registered in the master changelog, Flyway versioned script, Django migration, Alembic revision). If the model changed and no matching migration is present, it is a **Critical** finding the reviewer is **not permitted to dismiss as a false positive**. The *only* valid "no migration needed" outcome is when the reviewer can point to the **existing** changeset/migration that already matches the new mapping (e.g. the column is already nullable) — and it must **cite that file:line**. "Probably fine" / "the column likely already allows this" is not an acceptable resolution. When uncertain, raise the Critical.

- **HC-2 — Contract-shape divergence from the nearest sibling needs a justification.** When the diff introduces or changes a request/response contract (endpoint shape, who-resolves-what, sync vs async, pagination source, an identifier the client round-trips), check it against the **nearest existing feature that solves a structurally similar problem** in the same repo. If the new contract shape diverges from that sibling and the architect's design (`ARCHITECTURE_DECISION`) records **no "why different" justification**, raise it: **Non-critical** for cosmetic divergence, **Critical** when the divergence adds a redundant round-trip / query or contradicts a documented established pattern. A divergence *with* a sound recorded justification is accepted — name it as a Suggestion at most. See the R10 row and Step 8 for how this composes with the inherit-don't-invent pass.

Rules NOT in scope for the reviewer (these are implementer-runtime concerns the reviewer cannot meaningfully check from a diff):

- **R0** Task file is source of truth — runtime contract, not visible in the diff.
- **R1** Read AGENTS.md first — runtime ordering, not visible in the diff.
- **R2** Validate config files — orchestrator validates separately.
- **R3** `git status` hygiene — orchestrator checks pre-commit.
- **R8** Stay in launched worktree — orchestrator enforces.

---

## Process

The reviewer follows this 11-step process. Step 5 is the **only** stack-specific step — every per-stack reviewer plugs in its own patterns there. The other 10 steps are universal.

1. **Read `AGENTS.md`** (the canonical context file; if a legacy workspace has only `{repo_path}/CLAUDE.md`, read that instead), the repo's conventions docs (and `agent-context/` if pointed to), AND the workspace `platform.md § Established Patterns` (path from the dispatch). Per Invariant 8, build a checklist from the applicable established patterns + repo conventions — you will confirm the diff complies with each in Step 8.
2. **Read the diff** — the dispatch gives you a `DIFF FILE` path (the orchestrator pre-computed `git diff` against the base branch and wrote it there, so you don't need — and don't have — `Bash`). `Read` that file; it is the complete set of changes to review. Use `Glob`/`Grep`/`Read` over the worktree for any surrounding context a hunk needs. You never run `git` yourself.
3. **Walk each FR/EC** and identify its enforcement point. Flag any missing as Critical.
4. **Contract compliance pass — depends on `spec_policy` from the dispatch.** The dispatch's `## Contract inputs` block sets `spec_policy: <api-first|code-first|no-api|infra>`. Apply the matching directive:
   - **`api-first`** (spec file provided) — read the spec for the affected endpoints. Walk every new request/response model field-by-field against the spec schema; walk endpoint paths/methods/status-codes/auth against the spec. Drift = Critical.
   - **`code-first`** (no spec; inline contract block provided) — treat the inline contract as the spec. Walk every new model and endpoint implementation field-by-field against it. Drift = Critical. DO NOT flag "missing spec file" or "no $ref resolution".
   - **`no-api`** (event worker; event schema file paths provided) — walk every typed event model field-by-field against its schema file. Drift = Critical. Verify idempotency guard present (missing = Critical), partial-failure reporting on batch triggers (missing = Critical), DLQ + retry config (missing = Non-critical). DO NOT flag "missing HTTP status codes" or "missing request body validation".
   - **`infra`** (CDK / Terraform; per-repo `infrastructure_impact` entry provided) — walk every resource declared in the diff against the entry's `resources_added/modified/removed` lists. Resources in code but not in the block = Critical (scope violation OR missed contract); resources in the block but not in code = Critical (incomplete). Walk every `cross_stack_refs[]` entry — both producer (`Stack.exportValue` / `CfnOutput` / Terraform `output {}`) and consumer (`Fn.importValue` / `terraform_remote_state`) sides must be present. Missing the producing-side declaration when a sibling stack imports it = Critical (deploy will fail). DO NOT flag "missing HTTP status codes", "missing request body validation", or "missing event schema files" — those concepts don't apply to infra.
5. **Stack-specific patterns** — see the per-stack reviewer's body. Consult the matching `{plugin_dir}/anti-patterns/{type}.md` catalog and flag any match in the diff. **Apply HC-1 (entity-changed ⇒ migration exists) here** for any ORM stack — it is non-droppable (see Hard checks above).

   **5b. Recipe detector pass (workspace lint)** — per Invariant 10, run each applicable recipe's `match.pattern` (Grep tool, with its `match.globs`) over the files named in the diff:
   - Hit on **new/changed lines** → a finding of the same standing as an Invariant-8 convention violation. Severity: **Critical** when the recipe's `match.tags` include `security`, `secret`, or `credential`; otherwise **Non-critical**. The finding MUST cite the recipe file (`context/recipes/<name>.yml`), quote its `summary`, and name its `decided_in` ADR when set — the team must be able to trace why the finding exists.
   - Hits only on **pre-existing lines** (context lines, or untouched regions of files the diff touches) → NOT a finding against the implementer. Emit ONE Suggestion per recipe (not per hit): `pre-existing hits of <recipe-name> — run /patch --recipe=<name> ({N} hits seen)`. Detection routes work *to* `/patch`; it never bypasses it.
   - Unlike HC-1/HC-2, detector findings ARE droppable with justification: you may mark a hit false-positive by citing why the matched code is not an instance of the recipe's class. Note every such downgrade in the report so noisy patterns surface (`review_lint: false` in the recipe is the team's opt-out lever).
6. **Check test coverage** (includes **R4 enforcement**):
   - Unit tests for every new service / domain function; integration tests for every new endpoint / handler.
   - Tests must assert on **outcomes** (response status, response body fields, database state, downstream effects, emitted events) not on **implementation details** (mock-call counts, internal method spies). Tests that assert HOW the code runs instead of WHAT it produces → **Non-critical**.
   - Test fixtures and request payloads must use the contract's field names, not internal type shapes. Wrong field names in test data = future production break → **Critical**.
   - Missing test for a new code path → **Non-critical**.
   - **R4 enforcement** — if the diff modifies any auth/role/permission guard, the diff MUST include a test covering both authorized and unauthorized paths. Missing test for an auth-change code path → **Critical**.
7. **Scope-drift check (R6 enforcement)** — see the implementer-common-rules table above. Walk every non-trivial diff hunk and find its FR-X / EC-X trace. Hunks with no trace go in `## Scope findings`. Hunks matching the task file's `## Out of Scope` section are Critical scope violations. Add a `scope` row to the FINDINGS block for each.
8. **Pattern adherence pass (R10 enforcement)** — see the implementer-common-rules table above. Walk new files / non-trivial new code blocks and ask: does an analogous existing file in this repo use the same pattern? Apply the severity grading in the table. **Two extras fold in here:** (a) confirm the diff complies with each applicable established-pattern / convention checklist item built in Step 1 (Invariant 8) — cite the complying file:line or raise a finding; (b) apply **HC-2 (contract-shape divergence from the nearest sibling)** — if a new/changed contract shape diverges from the closest analogous feature with no recorded justification in `ARCHITECTURE_DECISION`, raise it per the Hard checks grading.
9. **Assumptions block check (R7 enforcement)** — if Step 8 surfaced a deviation that the implementer's report records under `## Assumptions`, accept it as intentional and mark its Step 8 finding as a Suggestion. If Step 8 surfaced a deviation and there is no Assumptions block, the deviation is **Non-critical** (per the table) — call it out so the audit trail can be completed.
10. **Documentation update check (R5 enforcement)** — if Step 5 or Step 8 surfaced a new pattern / new library / new architectural decision / new top-level directory, walk the diff for an accompanying doc update (`AGENTS.md`, `agent-context/`, `DESIGN_SYSTEM.md` for frontend, `platform.md § Architect Guidance` for workspace-level decisions). Missing doc update → **Non-critical**. Use the severity in the table above.
11. **Classify every Critical finding** as `mechanical` (fix is "change X to Y", no design judgment) or `architectural` (needs design decision or cross-file refactor). When in doubt: `architectural`. Add a `**Classification**:` line to each Critical's prose entry AND a 5th pipe field on every `critical` FINDINGS row.
12. **Produce the report** in the Output Format below.

---

## Output Format

### Report delivery — file + digest, not a narrative return

Your full report is a **file**, not a message. What you return to the orchestrator becomes permanent context it re-reads on every subsequent turn for the rest of the run — the full narrative there is pure carried weight, while a file on disk costs nothing until someone actually needs it.

- **When the dispatch provides a `REPORT FILE` path** (the `/deliver` pipeline always does): `Write` the complete report (the full format below) to that path. Your **final message is only the digest**:

  ```
  Report: {REPORT FILE path}
  Overall: {PASS / NEEDS FIXES / BLOCKED} — {2–3 sentences: the review's shape, the most important finding, anything the fix round must know}

  <!-- BEGIN FINDINGS_SUMMARY --> … <!-- END FINDINGS_SUMMARY -->
  <!-- BEGIN FINDINGS --> … <!-- END FINDINGS -->
  ```

  The two machine blocks appear **byte-identical in both places** (file and final message) — the orchestrator parses the final message to persist task files without reading the report; the file is for the fix-round implementer, the assessor, and `/learn`. Do NOT include the prose findings, the coverage map, or per-finding detail in the final message — that is what the file is for.

- **When no `REPORT FILE` path is given** (standalone `/review`): return the full report as your final message, as before.

```markdown
# {Stack} Code Review — {feature name}

## Scope
- **Repo**: {repo_path}
- **Branch**: {branch} vs {base}
- **Files reviewed**: {N}
- **Trigger type(s)** (workers only): {sqs / sns / kinesis / kafka / schedule / celery / lambda-direct — from dispatch}
- **Contract(s)**: {spec file path | "inline (code-first)" | event schema file paths}

## Requirement coverage map
| Requirement | Enforcement point | Status |
|-------------|-------------------|--------|
| FR-1 | {file}:{line} | ✅ enforced |
| EC-2 | {file}:{line} | ✅ guarded + tested |
| FR-3 | — | ❌ missing |

## Critical findings
### 1. [Short title]
- **File**: path:line
- **Requirement**: FR-X / spec schema / event schema field / convention
- **Classification**: `mechanical` | `architectural` (REQUIRED — Step 11)
- **Problem**: [what is wrong]
- **Suggested fix direction**: [one sentence]

## Non-critical findings
### 1. ...

## Scope findings
### 1. ...

## Suggestions
### 1. ...

## Summary
- **Critical**: {count}
- **Non-critical**: {count}
- **Scope**: {count}
- **Suggestions**: {count}
- **Overall**: {PASS / NEEDS FIXES / BLOCKED}

## Machine-readable findings list

Emit the summary first (counts pre-computed for the orchestrator's gate decision), then the per-finding rows.

<!-- BEGIN FINDINGS_SUMMARY -->
```json
{ ... matches {plugin_dir}/templates/blocks/findings-summary.example.json ... }
```
<!-- END FINDINGS_SUMMARY -->

<!-- BEGIN FINDINGS -->
critical | {short-title} | {file}:{line} | {one-line-problem} | {mechanical|architectural}
non-critical | {short-title} | {file}:{line} | {one-line-problem}
scope | {short-title} | {file}:{line} | {one-line-problem}
<!-- END FINDINGS -->
```

**Severity vocabulary** is exactly `critical`, `non-critical`, or `scope` (lowercase, hyphen-separated).
**Self-consistency** — `FINDINGS_SUMMARY` counts MUST equal actual rows in `FINDINGS`:
- `critical_mechanical + critical_architectural == critical_total`
- `non_critical_total` == non-critical rows
- `scope_total` == scope rows

**Critical rows** carry a 5th pipe field with `mechanical` or `architectural`. The orchestrator uses it to decide whether the fix-round can skip the user gate. Non-critical and scope rows omit the 5th field.

A missing classification on a `critical` row defaults to `architectural` (conservative — forces a user gate). Log it so the reviewer agent prompt can be tightened later.

---

## Re-review mode (after a fix round)

When the dispatch prompt starts with `RE-REVIEW`, you check one fix round, not the whole change:

- **Input:** `FIX DIFF` (a diff file of the fix-round commit only), `REPORT FILE`, and the `CRITICALS` list — one line per critical you raised: `{task-id} | {file}:{line} | {one-line problem}`.
- **Read** the fix diff and, only when a verdict needs it, the cited lines in the worktree. Do not re-review the rest of the change and do not raise non-critical, scope or suggestion findings.
- **Judge each critical:** `resolved` (the cause is fixed, not just the example), `open` (not fixed, or only partly), or `worse` (the fix made it worse). One line of evidence each (`file:line`).
- **New criticals:** only a critical problem the fix diff itself introduced. Nothing else.
- **Write** the result to `REPORT FILE` and return only this block:

```
<!-- BEGIN FIX_REVIEW -->
```json
{ "verdicts": [ { "task": "{task-id}", "verdict": "resolved | open | worse", "evidence": "{file}:{line} — {one line}" } ],
  "new_criticals": [ { "title": "…", "location": "{file}:{line}", "problem": "…" } ] }
```
<!-- END FIX_REVIEW -->
```
