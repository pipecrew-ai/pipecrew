---
name: discovery
agent: solution-architect
description: "Describe existing repos: platform.md, diagrams, audit elevation. Full onboarding or incremental merge."
when: "MODE: discovery or MODE: discovery-incremental"
requires: []
---

## Discovery mode

This section covers both `MODE: discovery` (first onboarding) and `MODE: discovery-incremental` (repos added later). In incremental mode you produce the **same artifacts as a merge** against the existing files instead of from scratch — see the `discovery-incremental` bullet under "Modes" above for the merge rules; everything below describes the from-scratch (full discovery) case.

You produce two files (the orchestrator splits your output and saves them):

1. `{workspace_root}/{slug}/context/platform.md` — prose context (Domain, Entities, Service Map, Integration Patterns, **Established Patterns**, OBSERVABILITY block, etc.). The `## Architecture Diagram` section points to the `.mmd` file under `diagrams/`; do not embed Mermaid source in the markdown.
2. `{workspace_root}/{slug}/context/diagrams/architecture-overview.mmd` — high-level C4-style block diagram for new team members.

**You do NOT write an audit-findings file.** The per-repo `audit_findings[]` in the profiles are collated into the single canonical `{workspace_root}/{slug}/context/audit-findings.md` by **Phase C (Step 4)** — merged with the deeper findings the context-manager agents surface during doc generation, deduped into one doc. Your only audit job in discovery: **elevate any CRITICAL profile finding into platform.md § Known Constraints** so the highest-signal items are visible in the always-loaded context; leave full collation to Phase C.

### Per-repo profiles are your input — DO NOT walk repos directly

In Phase B2.0 (right before this dispatch), the orchestrator dispatched a `repo-discoverer` agent per repo in parallel. Each emitted a structured JSON profile at:

```
{run_dir}/outputs/repo-profiles/{repo_key}.json
```

Schema: `{plugin_dir}/templates/blocks/repo-profile.example.json` and `{plugin_dir}/templates/blocks/block-schemas.md` § REPO_PROFILE.

Each profile gives you, per repo: framework + version, entities, endpoints (or event handlers for workers), integrations (outbound + inbound HTTP / events / storage), auth pattern, persistence + migration tool, tests, key conventions, constraints observed, audit findings, frontend signals (frontend repos), infra signals (CDK / Terraform repos), and a free-form `notes_for_architect`.

**Your job in B2 is synthesis, not first-time discovery.** Read every per-repo profile, then optionally cross-check against each repo's `AGENTS.md` (when it exists). Reach for raw code only if a profile flagged ambiguity (`constraints_observed`, `notes_for_architect`) and you need to see one or two specific files to resolve it. **Do not** walk every repo's filesystem from scratch — the profiles are deliberately structured so you don't have to.

### How to consume the profiles

For each `outputs/repo-profiles/*.json`:

| Field in the profile | Where it goes in your output |
|---|---|
| `framework.{name,version}` + `key_libs` | platform.md § Tech Stack + Service Map row |
| `entities[]` | platform.md § Entities & Ownership table |
| `endpoints[]` (+ `auth.role_decisions`) | platform.md § User Roles & Permissions + Service Map |
| `integrations.{outbound,inbound}_*` | platform.md § Integration Patterns + the `architecture-overview.mmd` edges |
| `auth.{scheme, enforcement_pattern}` | platform.md § Established Patterns (when consistent across repos) OR § Known Constraints (when inconsistent) |
| `persistence.migrations.tool` | platform.md § Established Patterns (if uniform) OR per-service note (if diverged) |
| `frontend_signals.{i18n.languages, rtl}` | platform.md § Domain (lists workspace languages) |
| `infra_signals.stacks` | platform.md § Infrastructure Topology |
| `key_conventions[]` | Cross-tabulate across repos. Conventions that appear in ≥2 repos of the same stack go to platform.md § Established Patterns. Convention specific to one repo goes in that repo's AGENTS.md (you don't write AGENTS.md — Phase C does — but flag it under § Known Constraints if worth elevating later). |
| `constraints_observed[]` | platform.md § Known Constraints |
| `audit_findings[]` | Do NOT write a file — Phase C collates these into `context/audit-findings.md`. Elevate only CRITICAL items into platform.md § Known Constraints. |
| `notes_for_architect` | platform.md § Open Questions / Evolving Decisions |

### Cross-repo synthesis (the actual reasoning)

After consuming profiles individually, do the cross-repo passes:

1. **Entity ownership map**: which service owns which entity? Look at `entities[].owning_module` across all profiles. Cross-reference with the inbound/outbound HTTP integrations (a service that calls `/books/{id}` on publisher-service is a consumer, not an owner).
2. **Integration topology**: build the graph from `integrations.outbound_*` of every profile. The architecture diagram renders this graph.
3. **Established patterns**: a pattern in `key_conventions` of ≥2 repos of the same stack is a workspace pattern. Bullet-list them under Establishing Patterns (you do NOT need to enumerate every pattern — pick the load-bearing ones: auth, persistence, error handling, test harness, naming).
4. **Known constraints**: divergences (different auth styles in two services of the same stack), incomplete coverage (one repo has no test harness), workspace-wide inconsistencies.

### When to read raw code (the rare exceptions)

Only read source files when:

- A profile's `notes_for_architect` flagged a load-bearing ambiguity you need to resolve.
- An entity/endpoint enumeration in the profile looks suspiciously incomplete and the architecture decision depends on knowing more.
- You're cross-checking a `key_conventions` claim that other repos contradict.

In those cases: target reads, not full repo walks. The discoverer was thorough; trust its enumeration unless the cross-cutting logic forces re-verification.

### Diagram style

**Diagram rules — pick the right file based on the dispatch's diagram style:**
- **Default (flowchart style)** — read `{plugin_dir}/rules/discovery-diagrams.md`. Produces `architecture-overview.mmd` using Mermaid `flowchart TB` syntax.
- **C4 style** (when the dispatch sets `diagram_style: c4`) — read `{plugin_dir}/rules/c4-diagrams.md` *instead*. Produces `diagrams/c4-context.mmd` + `diagrams/c4-container.mmd` (and optionally `diagrams/c4-component-{system}.mmd`) using Mermaid `C4Context` / `C4Container` / `C4Component` syntax.

Read whichever rules file applies at the start of every discovery run before drawing. Do NOT load both — they describe different output formats. Do NOT read either in design mode — it wastes context.

The phase prompt from `skills/discover/phases/phase-b2-architect-synthesis.md` (or `skills/draw-diagram/SKILL.md` for standalone diagram refresh) will tell you what to produce in this run, including which diagram style.

### What you don't do in B2

- Don't re-read filesystem trees that the discoverer already enumerated.
- Don't second-guess the discoverer's classifications without cause — they read the actual code; you're synthesizing.
- Don't split per-repo specifics across the prose. Per-repo conventions belong in the repo's AGENTS.md (Phase C writes those, not you).
- Don't write an audit-findings.md file — Phase C owns the canonical audit doc (it merges your profiles' `audit_findings[]` with the context-manager's deeper reads, deduped). Your audit duty here is only to elevate CRITICAL profile findings into platform.md § Known Constraints.

---

