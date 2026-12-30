# Context curator — merging, evaluating, and testing workspace context

Status: **proposed** (designed in conversation 2026-12-19 → 2026-12-30; nothing implemented yet).

## Problem

PipeCrew's durable context is written by many people and many runs, and nothing looks after it as a whole.

1. **Memory PRs pile up.** With `sync_mode: pr` or `hybrid`, every change to the shared `context/platform.md` or an ADR opens a `memory/<checkpoint>-<sha>` PR (see `github-memory.md`). Nobody reviews them, so they accumulate. They overlap, duplicate each other, sometimes contradict each other, and the longer they wait the harder they are to merge.
2. **Repo context conflicts.** `AGENTS.md` and `agent-context/` live in each code repo and change inside feature branches (`/deliver` Phase 7, `/learn`). Two teammates' branches touching the same section conflict, and git can only resolve that as text, not as knowledge.
3. **Context drifts out of shape.** Over time context collects things that don't belong: too much detail, run history ("in PR #88 we fixed…"), facts an agent could read from the code, content in the wrong layer. Today's `context-manager` audit only checks staleness and a few hard limits (line count, number of must-know rules).
4. **No way to know whether context still answers what people ask.** Removing "too much detail" can silently remove something an agent needed.

## Goals / non-goals

- **Goals:** merge piled-up memory PRs without losing who wrote what; resolve repo-context conflicts by meaning; judge whether each piece of context is in the right place at the right level of detail; measure whether context still answers a set of real questions, and warn before a change makes it worse.
- **Non-goals:** auto-merging without the user's approval; rewriting the meaning of anything a teammate wrote; replacing `context-manager` (it still writes context from code); blocking work on question-set results.

## Parts

| Part | What it is |
|---|---|
| **`context-curator` agent** (new) | Read-only judgment agent. Reads the memory repo and the workspace's code repos; writes only into its run folder. **No Bash** — it can never push, merge, or close anything. Core in `agents/context-curator.md`; one mode file per mode in `agent-skills/context-curator/` (ADR-010): `merge-plan`, `merge-resolve`, later `evaluate`, `grade`. |
| **`/pipecrew:context-merge` skill** (new) | Runs the merge. Scripts do all `git` / `gh` work; the skill applies what the curator writes, after checks pass. |
| **`rules/context-placement.md`** (new, shared) | The single map of where each kind of knowledge belongs. Used by merge now, evaluate and grade later. |
| **`context-manager`** (unchanged) | Still the code → docs writer. The curator does not replace it; the curator reasons about competing claims from people and runs, which needs different inputs (authors, provenance, PRs). |

### The placement map (`rules/context-placement.md`)

| Label | What belongs there |
|---|---|
| always-loaded (`AGENTS.md`) | rules that must never be broken, build commands, pointers |
| on-demand (`agent-context/*`) | details read only when working in that area |
| workspace (`platform.md`) | facts that span repos |
| ADR | a decision plus the reason for it |
| history | what happened in a run or PR — human audit trail, not agent context |
| code comment | detail about one function |
| delete | anything an agent can work out from the code in a few lookups |

## Slice 1 — `/context-merge` for workspace memory PRs

### Principle: plan once, then merge each PR on its own

Combining N PRs into one new PR would lose authorship, the PR discussion, and which run taught what. Merging them one after another with plain rebases would make the result depend on the order. So the curator **plans all PRs together** (order doesn't matter), then the skill **merges each PR as itself**, oldest first.

### Steps

1. **Collect (script).** List open `memory/*` PRs with `gh`; for each: diff, author, base commit, and the skill/run that produced it.
2. **Sort the easy cases (script).** PRs that touch different sections; exact duplicates; colliding ADR / pattern numbers (renumbered with the existing `memory-numbers.js`).
3. **Plan (curator `merge-plan`, one dispatch per run, stronger model).** Reads every PR against current `main`. Labels each overlap:
   - **fits together** — different facts in the same place: keep both;
   - **duplicate** — same fact, different words: keep the better wording;
   - **replaced** — a newer run has evidence that supersedes the older claim;
   - **contradicts** — the curator **decides on its own**: facts are settled by reading the code; conventions and decisions by provenance and recency. Every decision gets a written reason and the evidence (`file:line`).
   Output: a plan file with one action per PR and the reasons.
4. **One approval step.** The user sees the per-PR actions, every contradiction with its decision and reason, and any PR that will be closed. Merging into shared memory is visible to the whole team, so this one approval stays.
5. **Merge train (script, oldest PR first).** For each PR: check out its branch and merge current `main` into it — **no rebase, no force-push**, so the author's commits stay as they were.

   | The PR, against the `main` it's about to land on | What happens | Trail |
   |---|---|---|
   | Clean | merge as-is | untouched |
   | Text conflict, claims fit together | curator writes the resolution (`merge-resolve`); committed as a labelled curator commit | PR's own commits + one curator commit |
   | Partly duplicates an earlier PR | dedupe commit drops the repeated lines, keeps the rest | PR's unique content keeps its author |
   | Contradicts another PR | resolution commit + PR comment with the decision, reason, evidence; then merge | both sides in history, reason on the PR |
   | Nothing unique left | **the only case a PR is closed without merging** — comment links the PR that replaced it and the reason | PR stays visible in GitHub |

6. **Context check before each merge.** In slice 1 this is the **claim check** (script): every claim from `main` and every claim from the PR must still be in the merged file, and nothing new may appear (unless the plan said "replaced" or "contradicts", in which case the removal must match the plan). If it fails, that PR is flagged in the report and **not** merged — a lost claim is a merge bug, not a judgment call. Later slices add evaluate and the golden set to this same step (as warnings, see below).
7. **Commit and land.** Resolution commits carry trailers, e.g. `Curator-Resolved: #15 ↔ #12`. Curator runs land with a **merge commit, not a squash**, so authorship stays visible in `main`'s history.
8. **Report.** A merge report for the run, plus one line per PR appended to `history/context-merge-log.md`: PR, author, action, reason, claim IDs.

### Worked example (shop domain)

PR #12 (Alice) and PR #15 (Bob) were opened from the same `main` and both appended a bullet to the end of § Established Patterns:

- #12: `- Orders: payment is captured at shipment, not at checkout.`
- #15: `- Orders: every order status change writes an audit entry.`

#12 merges clean. #15 now conflicts. The script checks out Bob's branch and merges `main` into it; the curator (`merge-resolve`, given base / main / Bob's version and the plan entry) keeps both bullets; the claim check confirms both claims are there and nothing was added; the commit `curator: resolve #15 against main (after #12)` gets a `Curator-Resolved: #15 ↔ #12` trailer; a comment on #15 explains it; #15 is merged. Bob's commit is unchanged, the PR shows as merged, and the log reads `#15 · Bob · merged with resolution · overlapped #12, both kept`.

### Who does what

| Step | Done by |
|---|---|
| list PRs, fetch diffs, sort easy cases | script |
| classify overlaps, decide contradictions, write reasons | curator `merge-plan` (1 dispatch, stronger model) |
| approval | skill |
| check out, merge `main` in | script |
| resolve a text conflict | curator `merge-resolve` (1 dispatch per conflicting PR, cheaper model) |
| claim check, commit, push, comment, merge / close | script, run by the skill |
| report + merge log | skill, using the curator's reasons |

Clean PRs cost no agent call. A run with 6 PRs, 2 conflicting, costs 1 plan dispatch + 2 resolve dispatches.

### Failure handling

- **Can't push to a PR branch** (permissions, fork): comment the proposed resolution on the PR, skip it, list it as "needs a manual merge".
- **No `gh` / no auth:** stop before the plan with a clear message; nothing is changed.
- **A PR changed after planning, or someone pushed to `main` mid-run:** re-plan that PR (open question — see below).
- **Never** `git push --force`, never commit straight to `main`.

### Nudge

When `/memory-sync pull` or a pipeline's pre-flight sees more than N open memory PRs, it suggests `/context-merge`. This addresses the real cause — unreviewed PRs — by keeping the pile small.

## Slice 2 — repo-context conflicts (`/context-merge --repo=<name>`)

During a rebase or merge that conflicts on `AGENTS.md` or `agent-context/`, the skill gives the curator three versions of the file (common base, ours, theirs). The curator writes the resolved file plus a short report; the same claim check runs; the skill writes it back into the in-progress rebase / merge. No merge train — there's only one conflict. (Moving context edits out of feature PRs was considered and not chosen.)

## Slice 3 — evaluate: placement and level of detail (read-only)

**Entry point:** a new skill, `/pipecrew:context-eval` (slice 5's golden set joins it later as `--golden`). Same three scopes as `/context-refresh`: one repo, the workspace, or everything. Read-only — it writes a report and changes nothing.

### Step 1 — split into chunks (script, `context-chunks.js`)

Runs over `platform.md`, ADRs, `AGENTS.md`, `agent-context/*`. Splits by generic markdown (headings, list items, table rows, paragraphs, code blocks — see "Robustness to structure changes"). Each chunk gets a content-hash ID, the layer it sits in (from the file), its line range and size. User-owned surfaces (Extended Context Index rows, `extended-rules/`, human-owned sections) are included but their findings are marked **owner decides**; slice 4 never edits them on its own.

### Step 2 — cheap signals per chunk (script, `context-signals.js`)

| Signal | Hints at |
|---|---|
| size against the layer's budget (e.g. `AGENTS.md` ≤150 lines) | compress / move |
| many `file:line` refs, long code blocks | too detailed / belongs in code |
| dates, PR numbers, run IDs, "we fixed…" | history |
| near-duplicate text in another file | duplicate across layers |
| names mentioned (classes, paths, endpoints) and whether they exist in code | dead reference, or maybe derivable |
| same hash as the last evaluation | skip, carry the previous verdict |

Signals are evidence passed to the curator; they never decide.

### Step 3 — the curator judges (`MODE: evaluate`)

One dispatch per file group (e.g. `platform.md`, or one repo's context), so chunks are judged next to their neighbours. Per chunk:

1. **Placement** — where it belongs, from the placement map.
2. **The three questions**, each answered with a reason:
   - **Could an agent work this out from the code?** Checked, not guessed: up to ~3 Grep / Read lookups for candidate chunks. *The code doing it* is not the same as *derivable*: "orders use soft delete (`deleted_at`)" is derivable → delete; "never hard-delete orders — tax audits need 7 years" is not (the code shows soft delete, not the reason) → keep, or promote to ADR.
   - **Does it stay true over time?** A list of every endpoint goes stale; a principle doesn't.
   - **Would an agent behave worse without it?** The deciding question.
3. **Action** — keep / move (target file + suggested heading) / compress (with proposed shorter text) / delete / promote to ADR. Duplicates across layers → "keep in X, replace in Y with a pointer".
4. **Confidence** — high / medium / low, with the evidence (`file:line` of lookups, signal IDs).

### Step 4 — report

Written to `runs/context-eval/{run_id}/`:
- **`report.md`** — per-file summary (in place / move / compress / delete, size against budget); findings grouped by action, high confidence first; low-confidence findings in a separate "unsure" section; structure notes (see below).
- **`findings.json`** — the same findings, machine-readable; slice 4 applies from it.

Example finding:

> **F-07 · compress · high** · `platform.md › Orders › Payment flow` (lines 112–148, 36 lines)
> **Belongs in:** workspace ✓ (spans orders + payments)
> **From code?** Partly — the call sequence is in `PaymentService.capture()` (payments repo, line 40); the rule "capture at shipment, never at checkout" is not.
> **Stays true?** The call sequence changes often; the rule doesn't.
> **Agent worse without it?** Without the rule, yes; without the sequence, no.
> **Proposed:** keep the 2-line rule, drop the 34-line sequence, add a pointer to `PaymentService`.

### Cost

First run evaluates everything; later runs only chunks whose hash changed. Code lookups only for chunks flagged as possibly derivable, capped per chunk. A mid-tier model should be enough (the signals do the mechanical work); move to the stronger model only if early runs make poor calls on `platform.md`.

## Slice 4 — apply evaluate findings

Reads `findings.json`, shows before/after diffs, applies the findings the user approves one by one (like `/learn`). Right before applying, each chunk is **found again by its hash in the current file** — line numbers are not trusted, because the file may have changed since the report:
- found → apply, then confirm nothing else in the file changed;
- not found → skip the finding as "out of date — the text changed since the report", and list it.

Evaluate also runs on merged results inside the merge train's context check, and from `/context-refresh`.

## Robustness to structure changes

People edit the structure of context files, and plugin updates change templates. Nothing here may depend on a known structure.

1. **Split by markdown syntax, not by expected sections.** The chunker never looks for section names. Any heading text works; a file with no headings falls back to paragraphs and lists; long prose is split by paragraph with a size cap. Heading text is only a hint for the curator. Non-markdown files are out of scope (validators cover them).
2. **Placement comes from the file, not the section.** The layer is decided by which file the chunk is in. A "move" targets a file plus a suggested heading chosen from that file's **current** headings (or a new one) — never an assumed template section.
3. **Identity comes from content, not location.** Chunk ID = hash of the normalised text (whitespace and markdown formatting ignored); the heading path is display only.

   | What changed | Match | Result |
   |---|---|---|
   | heading renamed, text unchanged | same hash | previous verdict carried |
   | chunk moved within the file | same hash | carried |
   | chunk moved to another file | same hash, different layer | **re-judged** (placement depends on the file) |
   | chunk text edited | closest previous chunk shown as "was" | re-judged |
   | bullets merged / file reorganised | new hashes | re-judged (costs tokens, still correct) |

   A structure change can cause extra evaluation, never a wrongly carried verdict.
4. **Markers tools rely on are handled separately.** `<!-- claude-only-mode -->`, `BEGIN/END` blocks, human-owned markers and the Extended Context Index come from **one** list the chunker reads, so a plugin update that changes markers is one edit. Chunks never span a marker; evaluate never proposes removing one. Owned content is also known by path (e.g. `extended-rules/`), so a removed marker doesn't expose it; a missing expected marker becomes a **structure note** in the report, not a finding.
5. **Checking that template sections exist is not the curator's job** — that stays with the existing validators (`validate-claude-md.js`). The curator never reports "section X missing", which would push people back to an old template after a plugin update.
6. **Slice 1 uses the same chunker** for its claim check, so a PR that renamed a heading doesn't make claims look lost — claims are matched by content.

**Tests:** `context-chunks.test.js` on fixture files with awkward shapes (no headings, deep nesting, renamed headings, tables, mixed prose, missing markers): the same text gets the same IDs across shapes, and markers are never crossed.

## Slice 5 — golden set: does context still answer real questions?

### The question set

A shared file, `{ws}/context/evals/golden.json`, synced by memory-sync like other memory.

```json
{ "id": "GQ-07",
  "question": "When is payment captured for an order?",
  "reference_answer": "Captured when the order ships, not at checkout. Checkout only authorises; a cancelled order releases the authorisation.",
  "key_facts": [
    "Payment is captured at shipment",
    "Checkout only authorises the card",
    "Cancelling releases the authorisation"
  ],
  "exact_terms": ["POST /orders/{id}/ship"],
  "must_not_contain": ["captured at checkout"],
  "critical": true,
  "added_by": "alice", "added": "2027-01-10", "source": "explain-cache" }
```

- **`reference_answer`** — the real answer, written or approved by a person (often a confirmed `/explain` answer).
- **`key_facts`** — sentences, checked by the judge (not matched as text). Pulled out of the reference answer by the curator, approved by a person.
- **`exact_terms`** — only things where a literal match means something: endpoint paths, config keys, table names, numbers.
- **`must_not_contain`** — known wrong claims, usually the old fact before a change.
- **`critical`** — the team marks the questions that matter most.

Candidate questions come from the `/explain` cache (real questions people asked), gaps the explainer reports, and `/learn` gaps.

**Why not loose keywords:** a keyword check that passes skips the judge, and a loose keyword ("ship") passes on wrong answers ("not captured at shipment"). A check that fails when it shouldn't only costs tokens; a check that passes when it shouldn't lets a wrong answer through. So literal checks are kept only where they are precise, and they never decide on their own.

### Running a question

1. The **explainer** answers in quick mode from context alone. Its list of files read shows whether it needed code.
2. The **literal checks** run (`exact_terms`, `must_not_contain`). Their results are passed to the judge as evidence — they are not a gate.
3. The **judge** (curator `MODE: grade`, cheaper model) always decides, in three steps:
   1. **Each fact, read through the reference answer:** present / missing / contradicted. The reference gives the short fact its full meaning, so a different wording ("charged when dispatched") is accepted and a look-alike is not.
   2. **The whole answer against the reference:** flags any statement that contradicts the reference but isn't in the fact list (e.g. a made-up refund rule). Statements on topics the reference doesn't cover are ignored.
   3. **Wrong answer or out-of-date entry:** when the answer disagrees with the reference, compare the reference with the current context (and code if needed). Context/code agree with the reference → the answer is **wrong**. Context/code now agree with the answer → the **entry is out of date**; the judge proposes a new reference answer + facts for approval.
   The judge must give a reason for any verdict that goes against the literal checks (e.g. a forbidden phrase found, yet judged correct).
4. **Verdict:** same meaning / partial (with which facts are missing) / wrong / entry out of date.

### Cost

Questions are **not re-asked when nothing they depend on changed.** The explainer's file list is fingerprinted (the same mechanism as the `/explain` cache). A question whose source files are unchanged since its last passing grade is skipped and keeps its verdict. A merge that touches one section of `platform.md` re-runs a handful of questions, not the whole set.

### Never blocking: info, warning, critical

| Level | When | What happens |
|---|---|---|
| **Info** | passes | one line in the report |
| **Warning** | partial; or wrong on a non-critical question | listed in the report and next to the change that caused it; no pause |
| **Critical** | wrong on a `critical` question; or any question that goes from right to wrong because of this change | **pause**: show the impact; the user chooses continue / skip this change / stop |

The impact is shown **before approval**, not after: when evaluate proposes changes or a merge plan is ready, the golden set runs against a scratch copy of the proposed result, and each finding shows its impact next to it:

> **F-04 Delete "Payment capture" paragraph from platform.md (too detailed)**
> ⚠ Critical: GQ-07 goes from right to wrong. Before: "captured at shipment…" → After: "the docs don't say when payment is captured."
> → continue / skip F-04 / stop

If the user continues, the decision and reason are recorded in the merge / evaluate log. The evaluator always finishes its full report; the golden set only informs. The only check that can stop a merge is slice 1's claim check.

## What slice 1 must build so later slices plug in

1. `rules/context-placement.md` as its own shared file.
2. One mode file per curator mode — adding `evaluate` and `grade` means adding files, not rewriting the agent.
3. A **context check** step before each merge that returns a level (info / warning / critical) plus the claim check's pass / fail. Slice 1 fills only the claim check.
4. Claim IDs in the merge log, so a later golden-set failure can be traced to the PR and decision that removed a fact.

## Plan

| Slice | Delivers |
|---|---|
| **1** | `/context-merge` for workspace memory PRs: curator `merge-plan` + `merge-resolve`, placement map, merge train with claim check, merge log, nudge |
| **2** | `--repo=<name>`: resolve `AGENTS.md` / `agent-context/` conflicts during a rebase or merge |
| **3** | `/context-eval`: `context-chunks.js` + `context-signals.js` + curator `evaluate` → read-only `report.md` + `findings.json` |
| **4** | apply evaluate findings (approved one by one, chunk found again by hash); evaluate in the merge train's context check and in `/context-refresh` |
| **5** | golden set: `golden.json`, explainer answers + curator `grade` judges, fingerprint skipping, impact shown before approval, never blocking |

## Open questions

1. **Mid-run changes:** if a PR gets new commits after planning, or someone pushes to `main` during the train — re-plan just that PR, or stop the train?
2. **Nudge threshold:** what N, and per workspace or plugin default?
3. **ADR:** this adds a new agent and a new skill — write an ADR (ADR-011) alongside this doc?
4. **Model choice:** stronger model for `merge-plan`, cheaper for `merge-resolve` and `grade` — confirm against the pricing file once slice 1 runs live.
5. **Claim extraction:** partly answered — claims come from the shared chunker (bullets, table rows, paragraphs), matched by content hash. Still open: whether a long paragraph should be split further into sentences for the claim check.
6. **Entry point for evaluate:** a new `/pipecrew:context-eval` skill (proposed) vs. a mode on `/context-refresh`.
