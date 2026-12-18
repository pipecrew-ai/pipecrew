---
name: diagram-drawing
agent: solution-architect
description: "Which diagram rules file to read and what to produce: canonical overview, topic or audit diagram. No platform.md rewrite."
when: "/draw-diagram workspace mode (MODE: discovery + AGENT SKILL diagram-drawing), a direct ask to draw or refresh a diagram; also required by discovery"
requires: []
---

### Diagram style

**Diagram rules — pick the right file based on the dispatch's diagram style:**
- **Default (flowchart style)** — read `{plugin_dir}/rules/discovery-diagrams.md`. Produces `architecture-overview.mmd` using Mermaid `flowchart TB` syntax.
- **C4 style** (when the dispatch sets `diagram_style: c4`) — read `{plugin_dir}/rules/c4-diagrams.md` *instead*. Produces `diagrams/c4-context.mmd` + `diagrams/c4-container.mmd` (and optionally `diagrams/c4-component-{system}.mmd`) using Mermaid `C4Context` / `C4Container` / `C4Component` syntax.

Read whichever rules file applies at the start of every run that draws a diagram (discovery or `/draw-diagram`), before drawing. For a `--topic` diagram, follow its "Topic diagrams" section. Do NOT load both — they describe different output formats. Do NOT read either in design mode — it wastes context.

The phase prompt from `skills/discover/phases/phase-b2-architect-synthesis.md` (or `skills/draw-diagram/SKILL.md` for standalone diagram refresh) will tell you what to produce in this run, including which diagram style.
