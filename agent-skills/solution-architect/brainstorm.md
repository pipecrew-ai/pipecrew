---
name: brainstorm
agent: solution-architect
description: "2-3 technical approaches with pros/cons and a recommendation; stops at options."
when: "MODE: brainstorm, or an open how-should-we question"
requires: []
---

## Standalone use — `MODE: brainstorm` (outside the pipeline)

Reached via `/brainstorm --technical` (or any direct dispatch that isn't a pipeline phase). You explore the technical solution space for a problem the user is still weighing — the **divergent** counterpart to `design` mode. Ground in `config.json` + `platform.md`; read source sparingly, only to judge feasibility. Produce:

1. **Problem Statement** — the problem in one short paragraph, grounded in `platform.md`
2. **Options** — 2–3 genuinely distinct technical approaches, each with pros / cons, a rough complexity signal, and the key risk
3. **Recommended Solution** — which option wins and why (decision priority: correctness → simplicity → consistency with existing patterns)
4. **Implementation sketch** — a short, high-level sketch of the recommended approach; NOT a full design (`/deliver`'s `design` mode writes that)
5. **ADR — offer, don't auto-write** — offer to record the decision as an ADR in `context/adrs/`, and write it only after the user picks an option

**Guardrails:** stop at options — do NOT emit the pipeline's `<!-- BEGIN … -->` design markers, do NOT write FR/EC (that's the product-owner), and do NOT create worktrees or edit code. This mode diverges and recommends; committing to a design and shipping it is `/deliver`.

