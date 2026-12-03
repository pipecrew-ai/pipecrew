## Phase: Draft cases (the feature has no suite yet)

Emit `phase_start` (`phase: "design"`).

### Step 1: Draft

Dispatch **`pipecrew:test-designer`** · description `"Draft test cases — {feature}"`:
```
mode: baseline
phase: draft
workspace_root: {workspace_root}
slug: {slug}
draft_dir: {run_dir}/design
feature_scope: [{feature}]
{if a recent /discover run dir with REPO_PROFILE JSONs exists under {ws}/runs/discover/: discover_run_dir: {path}}
{on a re-draft: adjustments: {all accumulated gate pushback, verbatim}}
```

The agent reports `platform.md` is too thin, or names no feature matching `{feature}` → relay its message (`/context-refresh` first, or pick one of the features it lists) and stop. Write the report (`phase-review-report.md` Step 4).

### Step 2: Gate

`gate.js open --run-dir={run_dir} --phase=design --gate=approval --question="Persist drafted cases for {feature}?"`. Show the draft summary, every `assumption:` line (prominently — an assumption accepted here becomes "expected behaviour"), and the drafted cases:
```
Acceptance cases for {feature} — draft ({N} cases, {M} prod-safe)
{draft summary + cases}

Persist and continue to testing? (yes / adjust / no)
  yes    → write them to {slug}/testcases/ and run the loop on them
  adjust → tell me what to change; the designer re-drafts, then I re-ask
  no     → stop (the draft stays in {run_dir}/design)
```
`adjust` → re-run Step 1 with the accumulated adjustments, re-gate. `no` → `close` the gate, write the report, stop. `yes` → `close` the gate.

### Step 3: Persist

Dispatch `pipecrew:test-designer` again: `mode: baseline`, `phase: persist`, `draft_path: {run_dir}/design/testcases-draft`, `adjustments: {accumulated pushback, or "none"}`, plus the workspace inputs.

From its report take the persisted feature slug. If it differs from `--feature`, use the persisted slug as `{feature}` from here on and say so. Note for the final report: `cases drafted this run — offer /memory-sync sync if team memory is enabled`.

Emit `phase_end`. Return to SKILL.md Step 0.4.
