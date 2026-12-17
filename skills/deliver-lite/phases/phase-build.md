### Phase 3 · 4.5 · 5: Contract delta, task files, implementation

#### Step 0: Worktrees (skip with `--no-worktrees`)

For every repo in `repos_touched` (from `lite-summary.json`): create or reuse `../{repo-name}-{feature-slug}` on branch `feature/{feature-slug}` exactly as `/deliver` Phase 5 Step 0 does (`skills/deliver/phases/phase-5-build.md`), and verify each with `git -C {worktree} status`. Write the map `{repo_key: worktree_path}` to `{run_dir}/outputs/worktrees.json` with your file-write tool. With `--no-worktrees`, map each repo to its `config.repos[key].path`.

#### Step 1: Contract delta — Phase 3 (only when `contract_changed`)

Skip when `contract_changed` is false (log `Phase 3 skipped — no contract change`).

Otherwise follow `/deliver` Phase 3 (`skills/deliver/phases/phase-3-spec-edit.md`) Steps 0, 3a and 3b with these differences:
- The worktrees from Step 0 above are the Phase 3 worktrees — do not create new ones.
- **No Phase 3 gate**: the user approved the delta at the lite gate. Show the spec-editor's diff summary in chat as information.
- **Spec copies sync automatically**: when a repo has `spec_copies` for an edited service, run `/deliver` Phase 4 (`skills/deliver/phases/phase-4-plan.md` — the sync step only) without asking.
- A spec editor that reports a change it could not make additively → stop and print the `/deliver` line for the feature.

Emit `phase_start`/`phase_end` with `phase: "3"` (or `3a`/`3b`).

#### Step 2: Task files — Phase 4.5

Emit `phase_start` (`phase: "4.5"`).
```bash
node {plugin_dir}/scripts/lite-design.js descriptors --run-dir {run_dir} --config {ws}/config.json --worktrees {run_dir}/outputs/worktrees.json
node {plugin_dir}/scripts/assemble-task-file.js --run-dir {run_dir} --descriptor {run_dir}/outputs/task-descriptors.json --config {ws}/config.json --approved-slice all
node {plugin_dir}/scripts/lite-design.js dispatch-list --run-dir {run_dir} > {run_dir}/outputs/dispatch-list.json
```
Any non-zero exit → show the error and stop (no hand-written fallback). Fill the scratchpad Implementation Tasks table from `dispatch-list.json`. Emit `phase_end`.

#### Step 3: Implementation — Phase 5

Emit `phase_start` (`phase: "5"`). For each task in `dispatch-list.json`, in parallel (background; one repo per dispatch — repos that share a git repo run sequentially, `/deliver` Phase 5 MONOREPO RULE):

- `subagent_type` from the TYPE_TO_AGENT table (`skills/deliver/phases/dispatch-rules.md`) for `config.repos[task.repo].type`; phase label `5a` backend/worker, `5b` frontend, `5c` mock, `5d` infra.
- **description**: `"{Role} implementer — {repo}"`.
- **prompt** — the task file is the whole brief:
  ```
  repo_path: {worktree_path}
  task_file: {task.file}
  feature_summary: {feature_summary from blocks/task-skeleton.json}
  requirements: read them from the task file's "Functional requirements to enforce"
  {frontend only} ux_spec: none — follow the task file's component list and the repo's DESIGN_SYSTEM.md; match existing screens
  Implement everything in the task file's Sub-task checklist. Report per rules/implementer-common.md.
  ```
- On each return: `agent_end`, scratchpad task row → COMPLETED / FAILED, task-file `status: done` on success.
- **Commit the task** (worktree mode always; `--no-worktrees` only with `--commit`) exactly as `/deliver` Phase 5 COMMIT PER TASK: `feat({repo-short}): {task-title} [{task-id}]` with the `PipeCrew-Run-Id` / `PipeCrew-Version` trailers. Nothing to commit or FAILED → no commit. Record the SHA in the scratchpad.

A FAILED implementer after its retry (`rules/transient-failures.md`) → keep the others going; list it in the report.

Emit `phase_end`. Load `phases/phase-review.md` (or `phases/phase-report.md` with `--no-review`, or with `--no-worktrees` and no `--commit` — note `5.5 SKIPPED — uncommitted in-place changes`).
