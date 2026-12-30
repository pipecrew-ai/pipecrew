# How context evaluation works in PipeCrew

> **Status: designed, not built yet.** This page explains the planned design in plain language.
> The full technical design is in [`docs/design/context-curator.md`](design/context-curator.md).

PipeCrew's agents work from **context**: the workspace's `platform.md` and ADRs, and each repo's
`AGENTS.md` and `agent-context/`. Good context makes every run better. But context is written by
many people and many runs, and nothing looks after it as a whole. Context evaluation keeps it
**merged, in the right place, and still useful**.

It answers three questions:

| Question | Part |
|---|---|
| Did the team's changes to shared memory land together without losing anything? | **Merge** — `/context-merge` |
| Is each piece of context in the right place, at the right level of detail? | **Evaluate** — `/context-eval` |
| Can the context still answer the questions people actually ask? | **Golden set** — `/context-eval --golden` |

All three are done by one new agent, the **context curator**. It only makes the content decisions:
it can read the shared memory and the code, and it can write only into its own run folder.
It cannot push, merge, or close anything. Scripts do all the git and GitHub work, and only after
checks pass and you approve.

---

## 1. Merge — when memory PRs pile up

When a team shares workspace memory on GitHub, changes to `platform.md` and ADRs open
`memory/…` pull requests. If nobody reviews them, they pile up — overlapping, repeating each
other, sometimes disagreeing.

`/context-merge` handles the pile without losing who wrote what:

1. **Plan all PRs together.** The curator reads every open memory PR against `main` at once,
   so the result doesn't depend on which PR happens to go first. It sorts each overlap:
   - **fits together** — different facts in the same place → keep both;
   - **duplicate** — the same fact in different words → keep the better wording;
   - **replaced** — a newer run has evidence that supersedes an older claim;
   - **contradicts** — the curator decides on its own. Facts are settled by reading the code,
     and every decision comes with a written reason and the evidence.
2. **You approve the plan once.**
3. **Each PR is merged as itself, oldest first.** Nothing is squashed into one big PR, and no
   one's commits are rewritten. When a PR conflicts, the curator adds one clearly labelled
   resolution commit to that PR and comments on it with the reason.
4. **A PR is closed without merging only when nothing unique is left in it** — and the comment
   links the PR that replaced it.
5. **A claim check runs before every merge:** every claim from `main` and from the PR must still
   be there. If one would be lost, that PR is stopped and flagged — a lost claim is a merge bug.
6. **Everything is recorded** in the merge report and in `history/context-merge-log.md`.

**Example.** Alice's PR adds "payment is captured at shipment" and Bob's adds "every order status
change writes an audit entry" — both at the end of the same section. Alice's merges clean. Bob's
now conflicts. The curator keeps both bullets in one resolution commit on Bob's PR, the claim
check confirms nothing was lost, and Bob's PR is merged — his commit unchanged, the reason on the PR.

The same agent also resolves conflicts in a repo's `AGENTS.md` or `agent-context/` during a
rebase or merge (`/context-merge --repo=<name>`).

---

## 2. Evaluate — is each piece in the right place?

Context drifts out of shape: too much detail, run history ("in PR #88 we fixed…"), facts an agent
could read from the code, things in the wrong file. `/context-eval` looks at every piece and
suggests what to do with it.

### Where things belong

| Place | What belongs there |
|---|---|
| `AGENTS.md` (always loaded) | rules that must never be broken, build commands, pointers |
| `agent-context/*` (read on demand) | details needed only when working in that area |
| `platform.md` (workspace) | facts that span repos |
| ADR | a decision and the reason for it |
| history | what happened in a run or PR — for people, not agents |
| code comment | detail about one function |
| delete | anything an agent can work out from the code |

### How it works

1. **Split into pieces** (script). Files are split by plain markdown — headings, list items, table
   rows, paragraphs — never by expected section names.
2. **Cheap signals** (script). Size against the file's budget, many `file:line` references, dates
   and PR numbers (a sign of history), near-duplicates in another file, names that no longer exist
   in the code. Signals are evidence only; they never decide.
3. **The curator judges each piece** with three questions:
   - **Could an agent work this out from the code?** It checks with a few searches instead of
     guessing. *The code doing something* is not the same as *derivable*: "orders use soft delete"
     can be seen in the model → delete; "never hard-delete orders — tax audits need 7 years of
     history" cannot, because the code doesn't say why → keep, or make it an ADR.
   - **Does it stay true over time?** A list of every endpoint goes out of date; a principle doesn't.
   - **Would an agent do worse without it?** The question that decides.
4. **A report** with one suggested action per piece — keep, move, compress, delete, or make it an
   ADR — with the reasons and a confidence. Low-confidence suggestions are kept separate.
5. **You approve suggestions one by one**, and only those are applied. Before applying, each piece
   is found again by its content; if the file changed since the report, that suggestion is skipped.

### It doesn't break when the structure changes

People rename and reorganise sections, and plugin updates change templates. Evaluation never
depends on a known structure: pieces are found by **content**, not by section name, and where a
piece "sits" is decided by the **file**, not the heading. A renamed heading changes nothing; a
reorganised file just gets evaluated again. Sections people own are never edited automatically.

---

## 3. Golden set — can context still answer real questions?

Deleting "too much detail" can silently delete something an agent needed. The golden set is a
shared list of real questions about the platform, each with the answer it should get.

```json
{ "id": "GQ-07",
  "question": "When is payment captured for an order?",
  "reference_answer": "Captured when the order ships, not at checkout. Checkout only authorises; a cancelled order releases the authorisation.",
  "key_facts": ["Payment is captured at shipment", "Checkout only authorises the card", "Cancelling releases the authorisation"],
  "exact_terms": ["POST /orders/{id}/ship"],
  "must_not_contain": ["captured at checkout"],
  "critical": true }
```

- A person writes (or approves) the **reference answer**; the curator pulls the **key facts** out of it.
- **Exact terms** are only for things where an exact match means something — paths, names, numbers.
- **Must not contain** lists known wrong claims, usually the old fact before a change.
- Questions come from what people actually asked `/explain`.

### How an answer is graded

The explainer answers each question from the context alone. Then the curator judges, in three steps:

1. **Each key fact** — present, missing, or contradicted — read through the reference answer, so
   different wording is accepted and a look-alike isn't.
2. **The whole answer against the reference** — catches a wrong claim that isn't on the fact list.
3. **Wrong answer, or out-of-date question?** If the context and code now agree with the answer,
   the platform changed: the question is out of date, and the curator proposes an updated one.

The exact checks run first, but only as evidence — the judge always decides. To keep it cheap, a
question is re-asked only when the files its answer came from have changed.

### It informs — it never blocks

| Level | When | What happens |
|---|---|---|
| **Info** | the answer is right | one line in the report |
| **Warning** | partly right, or wrong on a non-critical question | listed next to the change that caused it |
| **Critical** | wrong on a question marked critical, or right → wrong because of this change | pause: you see the impact and choose continue, skip this change, or stop |

You see the impact **before** you approve a change, not after something breaks:

> **F-04 Delete "Payment capture" paragraph (too detailed)**
> ⚠ Critical: GQ-07 goes from right to wrong.
> → continue / skip F-04 / stop

---

## Rollout

| Slice | What |
|---|---|
| 1 | `/context-merge` for workspace memory PRs |
| 2 | Repo-level conflicts (`--repo`) |
| 3 | `/context-eval` — read-only report |
| 4 | Apply approved suggestions |
| 5 | Golden set |
