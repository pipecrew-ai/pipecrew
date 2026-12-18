### Phase 2: Lite design + the gate

Emit `phase_start` (`phase: "2"`, `stage: "Lite design"`).

#### Step 1: Dispatch the architect

**Tool**: `Agent` · **subagent_type**: `pipecrew:solution-architect` · **description**: `"Lite design — {feature-slug}"`
```
MODE: lite
AGENT SKILL: {plugin_dir}/agent-skills/solution-architect/lite.md
mode: {mode}
workspace_root: {workspace_root}
slug: {slug}
input: {feature mode: the description, verbatim | feedback mode: the items from outputs/feedback-items.json, one "I-N: text" line each, in order}
{feedback mode only:}
baseline_requirements: already copied into REQUIREMENTS FILE (v{N}, edit window open)
baseline_design: {baseline.run_dir}/outputs/phase-2-architecture.md
branch: {baseline.branch}
REQUIREMENTS FILE: {run_dir}/outputs/phase-1-requirements.md
DESIGN FILE: {run_dir}/outputs/phase-2-architecture.md

Read config.json and context/platform.md (feedback mode: also the baseline design), then follow your "Lite mode" section. Write both files.
Your final message is the gate digest only.
```

#### Step 2: Split + validate (before the gate)

```bash
node {plugin_dir}/scripts/split-design.js {run_dir}/outputs/phase-1-requirements.md
node {plugin_dir}/scripts/split-design.js {run_dir}/outputs/phase-2-architecture.md
node {plugin_dir}/scripts/lite-design.js validate --run-dir {run_dir} --config {ws}/config.json > {run_dir}/outputs/lite-summary.json
```

- `split-design.js` exit 3, or `lite-design.js` exit 1 → re-dispatch the architect via `SendMessage` with the errors and escalation violations (the script prints them as JSON): `"Fix these in both files, same conversation, then return an updated digest: {errors + escalation_violations}"`. Re-run this step. After 2 failed rounds, show the errors to the user and stop.
- Read `lite-summary.json` — it is the source for every later branch (`contract_changed`, `migration`, `repos_touched`, `open_decisions`, `escalated_items`, `all_escalated`).

#### Step 3: The gate

`node {plugin_dir}/scripts/gate.js open --run-dir={run_dir} --phase=2 --gate=approval --question="Approve the lite plan?"`. Present the architect's digest in this shape:

```
/deliver-lite — {feature}
  Build ({build_items}): one line per build item — I-N · class · repos · FR/EC
  Answers ({n}):         one line per question — I-N · answer (evidence)
  Decisions ({n}):       one line per product-decision — I-N · question [default]
  Conventions ({n}):     I-N · rule  (offered to /learn at the end)
  Escalated ({n}):       I-N · reasons → needs /deliver
  Contract delta:        {none | one line per change}  ·  Migration: {none | one line}
  Repos:                 {repos_touched}, plan per repo (1 line each)
  Files:                 outputs/phase-1-requirements.md · outputs/phase-2-architecture.md

Approve? Answer the decisions (or accept the defaults), and say what to drop or escalate.
(approve / changes)
```

- **Changes / decision answers / drop / escalate** → `SendMessage` the architect the user's answers verbatim; it edits both files and returns a new digest. Redo Step 2, re-present. A dropped item is removed; an item the user escalates becomes `escalate` with reason `open-product` unless the user gives one.
- **Approved** → `gate.js close`, then:
  1. Version the requirements:
     - feature mode: `node {plugin_dir}/scripts/amend-requirements.js init --run-dir {run_dir}` (now v1);
     - feedback mode: `node {plugin_dir}/scripts/amend-requirements.js amend --run-dir {run_dir} --source followup --reason "feedback batch: {build_items} item(s), lite run {run_id}"` (v{N} → v{N+1}; closes the edit window). Exit 3 (no FR/EC changed — e.g. only questions and conventions) is fine: the window is closed and the version stays. Exit 5 → fix the REQUIREMENTS_INDEX in step with the file, re-run.
  2. Fill the scratchpad `## Triage` section from `lite-summary.json` + the digest.
  3. `all_escalated: true` → print `Nothing here fits the fast lane — run: /deliver "{restated feature}" --from-lite={run_id}` with the escalation reasons, write the report (`phases/phase-report.md`) and stop.
  4. Some items escalated → keep going with the rest; the report prints `/deliver "{restated escalated scope}" --from-lite={run_id}` for them.

Emit `phase_end`. Load `phases/phase-build.md`.
