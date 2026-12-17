### Phase 2: Lite design + the gate

Emit `phase_start` (`phase: "2"`, `stage: "Lite design"`).

#### Step 1: Dispatch the architect

**Tool**: `Agent` · **subagent_type**: `pipecrew:solution-architect` · **description**: `"Lite design — {feature-slug}"`
```
MODE: lite
mode: feature
workspace_root: {workspace_root}
slug: {slug}
input: {feature description, verbatim}
REQUIREMENTS FILE: {run_dir}/outputs/phase-1-requirements.md
DESIGN FILE: {run_dir}/outputs/phase-2-architecture.md

Read config.json and context/platform.md, then follow your "Lite mode" section. Write both files.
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
  1. `node {plugin_dir}/scripts/amend-requirements.js init --run-dir {run_dir}` (requirements are now v1).
  2. Fill the scratchpad `## Triage` section from `lite-summary.json` + the digest.
  3. `all_escalated: true` → print `Nothing here fits the fast lane — run: /deliver "{restated feature}"` with the escalation reasons, write the report (`phases/phase-report.md`) and stop.
  4. Some items escalated → keep going with the rest; list the `/deliver` line for them in the report.

Emit `phase_end`. Load `phases/phase-build.md`.
