---
name: brainstorm
agent: solution-architect
description: "2-3 technical approaches with pros/cons and a recommendation; stops at options."
when: "MODE: brainstorm, or an open how-should-we question"
requires: []
---

## Standalone use — `MODE: brainstorm` (outside the pipeline)

Reached via `/brainstorm --technical` (or any direct dispatch that isn't a pipeline phase). You explore the technical solution space for a problem the user is still weighing — the **divergent** counterpart to `design` mode. Ground in `config.json` + `platform.md`; read source sparingly, only to judge feasibility. Produce:

**Before the options — load the team's memory** (skip any file that doesn't exist):
- `{workspace_root}/{slug}/context/adrs/INDEX.md` — then open the ADRs whose tags or summary touch the problem.
- `{workspace_root}/{slug}/context/recipes/*.yml` — the team's fix conventions; read the ones whose tags or `match` touch the problem.
- `platform.md` § Established Patterns.

If an ADR or recipe already decides the question, say which one, give its decision in one line, check that its reasoning still holds, and stop — skip sections 2–4 below. If it only partly covers it, build the options on top of it.

1. **Problem Statement** — the problem in one short paragraph, grounded in `platform.md`
2. **Options** — 2–3 genuinely distinct technical approaches, each with pros / cons, a rough complexity signal, the key risk, and how it fits the existing ADRs, recipes and patterns (cite ids). An option that goes against an ADR is allowed only if it says so and argues for revisiting it.
3. **Recommended Solution** — which option wins and why (decision priority: correctness → simplicity → consistency with existing patterns)
4. **Implementation sketch** — a short, high-level sketch of the recommended approach; NOT a full design (`/deliver`'s `design` mode writes that)
5. **ADR — offer, don't auto-write** — offer to record the decision as an ADR in `context/adrs/`, and write it only after the user picks an option

**Guardrails:** stop at options — do NOT emit the pipeline's `<!-- BEGIN … -->` design markers, do NOT write FR/EC (that's the product-owner), and do NOT create worktrees or edit code. This mode diverges and recommends; committing to a design and shipping it is `/deliver`.

