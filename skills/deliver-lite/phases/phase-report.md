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
2. Branch hand-off: list each repo's worktree, branch `feature/{feature-slug}` and commits, then `Nothing was pushed. Review the branches, then push or open PRs yourself.` Do not suggest commands that push.
3. Scratchpad `Status: COMPLETED` (or `PARTIAL` when an implementer failed or criticals remain). Emit `phase_end`, then the final `run_end` with `status: "completed"` (`"failed"` when no task completed) and `duration_ms`.
4. **Learning offer** (after `run_end`; skip with `--no-feedback-prompt`). Read `{run_dir}/run-notes.md` if it exists. Reasons to learn: convention items, run-notes bullets, feedback mode, a gate round where the user changed the plan (Phase 2 Step 3 "Changes"). `{branch}` = `feature/{feature-slug}` in worktree mode, else the branch the work was done on.
   - **No reason** → print one line and do not ask: `To record lessons from this run later: /learn --run={run_id}`.
   - **Any reason** → ask once. Print only the lines that apply:
     ```
     Capture what this run taught into the workspace docs?
       Why: feedback mode ({n} items) · you changed the plan at the gate
       Conventions flagged:  I-N · rule        (one line each)
       Notes from the agents: <run-notes bullet> (verbatim, one line each)
       yes   → run /learn --run={run_id} now
       later → after your own fixes: /learn --branch={branch} (it also learns from your hand-edits)
       no    → skip
     ```
   - **yes** → ask `Anything specific to capture? (Enter to skip)`. Append `| {next #} | 7 | feedback-learner | — | — | — | in_progress |` to the scratchpad's Agent Dispatch Log (`/learn` closes it), then invoke Skill `pipecrew:learn` with `--run={run_id} --workspace={slug}`, plus `--note="<text>"` when the user typed one.
   - **later** / **no** → scratchpad `Feedback offered: deferred` / `declined`. Do not ask again; a later explicit request from the user to learn is a new request, not a re-prompt.
