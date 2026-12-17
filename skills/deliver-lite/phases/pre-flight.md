### Pre-flight

1. **Workspace + config.** Follow `/deliver` pre-flight Steps 0 and 1 (`skills/deliver/phases/pre-flight.md`): resolve `{workspace_root}` and `{slug}` through the registry, validate `config.json`, set `{ws}` = `{workspace_root}/{slug}`, `{runs_dir}` = `{ws}/runs/deliver/`, `{plugin_version}`. Stop when `{ws}/context/platform.md` is missing (Step 1.5).
2. **Run id.** `/deliver` pre-flight Step 2: `{run_id}` = `{YYYY-MM-DD-HHMMSS}-{feature-slug}` from the description. `{run_dir}` = `{runs_dir}/{run_id}/`.
3. **Run dir.** `mkdir -p {run_dir}/outputs {run_dir}/tasks {run_dir}/review {run_dir}/fix-rounds`. Emit `run_start` with `skill: "deliver-lite"`, `workspace_slug`, `args`, `ts`, `plugin_version`, `session_id` (`$CLAUDE_CODE_SESSION_ID`).
4. **Scratchpad.** Write `{run_dir}/scratchpad.md`:
   ```markdown
   # Run Scratchpad — /deliver-lite

   ## Run Info
   - **Feature**: {description}
   - **Run ID**: {run_id}
   - **Workspace**: {slug}
   - **Skill**: deliver-lite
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
   | 7 · Report | PENDING | |

   ## Triage
   (filled after the gate: build / question / decision / convention / escalated items)

   ## Implementation Tasks
   | # | Task | Repo | Agent | Status | Worktree |
   |---|---|---|---|---|---|
   ```
5. **Site-view.** `/deliver` pre-flight Step 6: start `node {plugin_dir}/skills/site-view/server.js --workspace={slug} --run-id={run_id}` in the background and print the `[site-view ▶]` line.

Then load `phases/phase-design.md`.
