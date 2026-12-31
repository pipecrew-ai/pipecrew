### Pre-flight

1. **Workspace + config.** Follow `/deliver` pre-flight Steps 0 and 1 (`skills/deliver/phases/pre-flight.md`): resolve `{workspace_root}` and `{slug}` through the registry, validate `config.json`, set `{ws}` = `{workspace_root}/{slug}`, `{runs_dir}` = `{ws}/runs/deliver/`, `{plugin_version}`. Stop when `{ws}/context/platform.md` is missing (Step 1.5).
2. **Mode + baseline.**
   - Feature mode (a description, no `--feedback`): `{mode}` = `feature`.
   - Feedback mode (`--feedback`): `{mode}` = `feedback`. `--feedback=-` → ask the user to paste the items and keep the text for Step 4. Resolve the baseline:
     ```bash
     node {plugin_dir}/scripts/lite-design.js baseline --ws {ws} --config {ws}/config.json {--from-run={id} | --branch={branch}} [--no-worktrees]
     ```
     Pass `--no-worktrees` only when the user passed `--no-worktrees`. Without `--from-run` / `--branch`, use the branch checked out in the first repo of `config.repos` that is on a `feature/…` branch; none → ask for `--branch` or `--from-run`. Exit 1, or an empty `worktrees` map without `--no-worktrees` → show the message, stop, and ask the user to confirm the branch/baseline run (or pass `--no-worktrees`) rather than continuing. Keep the JSON as `{baseline}` (`run_id`, `run_dir`, `feature_slug`, `branch`, `worktrees`, `requirements_version`, `cases_file`, `cases_lineage_ok`).
3. **Run id.** `/deliver` pre-flight Step 2: `{run_id}` = `{YYYY-MM-DD-HHMMSS}-{feature-slug}` from the description; feedback mode uses `{baseline.feature_slug}-feedback`. `{run_dir}` = `{runs_dir}/{run_id}/`.
4. **Run dir.** `mkdir -p {run_dir}/outputs {run_dir}/tasks {run_dir}/review {run_dir}/fix-rounds`. Feedback mode: write the items text to `{run_dir}/outputs/feedback.md` (file-write tool), then `node {plugin_dir}/scripts/lite-design.js items --run-dir {run_dir} --input {run_dir}/outputs/feedback.md` → `outputs/feedback-items.json`, and seed the requirements from the baseline: `node {plugin_dir}/scripts/lite-design.js seed --run-dir {run_dir} --from {baseline.run_dir}` (copies them, versions them, opens the edit window). Emit `run_start` with `skill: "deliver-lite"`, `workspace_slug`, `args`, `ts`, `plugin_version`, `session_id` (`$CLAUDE_CODE_SESSION_ID`).
5. **Scratchpad.** Write `{run_dir}/scratchpad.md`:
   ```markdown
   # Run Scratchpad — /deliver-lite

   ## Run Info
   - **Feature**: {description}
   - **Run ID**: {run_id}
   - **Workspace**: {slug}
   - **Skill**: deliver-lite
   - **Mode**: {feature | feedback}
   - **Baseline**: {baseline.run_id · branch · requirements v{N} | none}
   - **Flags**: {flags}
   - **Started**: {date}
   - **Status**: IN_PROGRESS
   - **Current Phase**: 2 · Lite design

   ## Phase Status
   | Phase | Status | Notes |
   |---|---|---|
   | 2 · Lite design + gate | PENDING | |
   | 3 · Contract delta | PENDING | |
   | 4.5 · Task files | PENDING | |
   | 5 · Implementation | PENDING | |
   | 5.5 · Review | PENDING | |
   | 6 · Assessment | PENDING | |
   | Tests | PENDING | |
   | 7 · Report | PENDING | |

   ## Triage
   (filled after the gate: build / question / decision / convention / escalated items)

   ## Implementation Tasks
   | # | Task | Repo | Agent | Status | Worktree |
   |---|---|---|---|---|---|
   ```
6. **Site-view.** `/deliver` pre-flight Step 6: start `node {plugin_dir}/skills/site-view/server.js --workspace={slug} --run-id={run_id}` in the background and print the `[site-view ▶]` line.

Then load `phases/phase-design.md`.
