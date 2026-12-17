### Tests: case mapping, targeted case update, `--env` re-run

Emit `phase_start` (`phase: "tests"`, `stage_group: "verify"` — put the same `stage_group` on every event of this phase). Skip the whole phase (scratchpad `Tests SKIPPED — {reason}`) when nothing was built, or when every implementer failed.

#### Step 1: Map the change to acceptance cases

- **Feedback mode** with `{baseline.cases_file}` set and `{baseline.cases_lineage_ok}` true:
  ```bash
  node {plugin_dir}/scripts/lite-design.js cases --run-dir {run_dir} --cases-file {baseline.cases_file} > {run_dir}/outputs/cases.json
  ```
  → `rerun` (cases covering a built or changed FR/EC), `update` (cases covering a changed or removed one), `uncovered_added` (new FR/EC no case covers).
- **Feedback mode, cases authored from another lineage** (`cases_lineage_ok` false): FR/EC ids don't line up. No mapping; the report suggests `/design-tests --run={run_id}`.
- **Feature mode, or no cases file**: no mapping. The report suggests `/design-tests --run={run_id}` to write cases for this feature.

#### Step 2: Targeted case update (only when `update` or `uncovered_added` is non-empty)

Follow `/design-tests` Steps 2–4 (`skills/design-tests/SKILL.md`) in deliver mode with `run_dir: {run_dir}` (this run's requirements are the full latest version) and `feature_slug: {baseline.feature_slug}`. `{draft_dir}` = `{run_dir}/outputs/testcases-draft/`. Add to the draft prompt:
```
Targeted update: change ONLY cases {update ids} (their FR/EC changed) and add cases for {uncovered_added}.
Keep every other active case exactly as it is.
```
Its own gate (`yes / adjust / no`) decides. `no` → the report lists the cases as outdated.

#### Step 3: Re-run on an environment (only with `--env`)

Needs `rerun` (after Step 2's persist, the updated and added case ids join it). Empty → skip with reason `no mapped cases`.

Deploy gate (`gate.js open --phase=tests --gate=approval`):
```
Deploy {branch} ({repos}) to {env}, then reply:
  deployed — re-run {N} case(s): {ids}
  skip     — no re-run; the report lists the command
```
`deployed` → run the `/test-and-fix` skill with `--feature={baseline.feature_slug} --cases={ids} --env={env}` (plus `--commit` when this run committed). It runs its own loop and report; relay its result line and report path. `skip` → print `/test-and-fix --feature={feature} --cases={ids} --env={env}` for later.

Emit `phase_end`. Load `phases/phase-report.md`.
