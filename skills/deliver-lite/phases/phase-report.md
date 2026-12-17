### Phase 7: Report

Emit `phase_start` (`phase: "7"`).

#### Step 1: Reporter

Dispatch the `reporter` exactly as `/deliver` Phase 7 Step 7.1 (`skills/deliver/phases/phase-7-report.md`) — same inputs, same token and requirements-version lines — and add to its prompt:
```
This is a /deliver-lite run (run_start.skill = "deliver-lite"). Add a "## Lite triage" section after the
summary, built from {run_dir}/outputs/blocks/lite-triage.json and the scratchpad ## Triage section:
- Built: item, repos, FR/EC, task id, commit SHA
- Answers: each question item with its answer and evidence
- Decisions: each product-decision with the user's answer (or "default accepted")
- Escalated: each escalated item with its reasons and the line: /deliver "<restated item>" --from-lite={run_id}
- Conventions: each convention item, as "candidate for /learn"
- Feedback mode: baseline run {baseline.run_id}, branch {baseline.branch}, requirements v{N} → v{N+1} (from the requirements_amended event)
- Tests: from {run_dir}/outputs/cases.json and the scratchpad Tests row — cases re-run and their result, cases updated, or the /design-tests / /test-and-fix line to run
```
Verify `report.md` like `/deliver` does; on reporter failure write a short fallback with the same sections.

`/deliver` Phase 7 Step 7.2 (context refresh) does NOT run for lite — the change is small; the user can run `/context-refresh` when needed.

#### Step 2: Close out

1. Show the report's summary and the Lite triage section in chat.
2. Convention items present → offer: `Record these conventions? — run: /learn "<item text>"` (one line per item). Do not run `/learn` yourself.
3. Branch hand-off: list each repo's worktree, branch `feature/{feature-slug}` and commits, then `Nothing was pushed. Review the branches, then push or open PRs yourself.` Do not suggest commands that push.
4. Scratchpad `Status: COMPLETED` (or `PARTIAL` when an implementer failed or criticals remain). Emit `phase_end`, then the final `run_end` with `status: "completed"` (`"failed"` when no task completed) and `duration_ms`.
