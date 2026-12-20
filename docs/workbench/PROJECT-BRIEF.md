---
date: 2026-12-19
topic: project-brief
status: cold-start-context
audience: every agent session in this repo
---

# Hardware Workbench — cold-start brief (read this first)

You should **not** need the user to re-explain what we are building. This file is the
short, durable context; the linked docs are the canonical detail.

## What we are building

**Hardware Workbench (HWB)** — an **agent-first harness** for hardware projects plus a
**visualizer** (3D breadboard desk + simulator):

- **Harness** (orchestration outside the app): `hwb` CLI, skills, project tree, validators,
  JSONL observability (`decisions/`, `events/`), locks, MCP wrappers. Git files are the
  source of truth; SQLite is optional and derived.
- **Visualizer** (this repo, `hardware-workbench`): YAML netlist → layout → LVS compile
  pipeline, Three.js desk, schematic lens, instruments, inspector, docs/locks/bench UX.
  We do **not** build agent pipelines inside the app; agents drive through CLI/MCP/skills.

**North star validation (v1):** walk a **delay pedal (`demo-pedal`)** from idea → spec →
versioned BOM → schematic → breadboard prototype → PCB artifacts with full trace so a cold
agent can resume. See [product-definition.md](./product-definition.md),
[catalog-review-v1.md](./catalog-review-v1.md),.

## Workspaces and who does what

| Where | Role |
| --- | --- |
| `/Users/maxencerobinet/code/apps/hardware-workbench` (this repo) | Visualizer + compile/LVS/MCP + workbench docs |
| `/Users/maxencerobinet/hardware-projects/demo-pedal` | Golden-path hardware project (delay pedal) — harness artifacts |
| `/Users/maxencerobinet/code/micro/clocker` | Reference project only (not cloned/templated for new ideas) |

**Current state & order:** state lives in **one place** — read §1 of the
[PROOF-then-PRODUCT roadmap](../plans/2026-12-18-proof-then-product-roadmap.md) before choosing work,
and update that snapshot when the state changes. In short (historical anchor): HWB v1 PROOF
(demo-pedal) is validated, Phase 2 P2.1/P2.2/P2.3/P2.5/P2.6 landed, P2.4 workspace frontend is
implemented in `/workspace/`, and the 2026-12-19 audit remediation is recorded in the roadmap
snapshot. Do not copy live status into this brief.

## Canonical docs (read in this order)

1. [GLOSSARY.md](../../GLOSSARY.md) — shared vocabulary (HWB, visualizer, harness, gates,
   locks, PROOF, demo-pedal).
2. [ARCHITECTURE.md](../../ARCHITECTURE.md) — repo layout and dependency rules
   (`workspace/ui/app → view → engine`, no Three.js in `engine/compile/`; boundary test enforces).
3. [00-global-architecture.md](./00-global-architecture.md) — product architecture.
4. [bredbord-fork-trim-list.md](./bredbord-fork-trim-list.md) — what to remove/keep/replace
   in the visualizer fork, and the visualizer "killers" (current flow, Pico sim, docs drawer,
   bench checklist, human lock UI/evidence).
5. [product-definition.md](./product-definition.md) + [roleplay-delay-pedal-session.md](./roleplay-delay-pedal-session.md)
   — scenes 1–7 and validation objective.
6. [verification-flow-options.md](./verification-flow-options.md) — datasheet/lock flows
   (prefer lock/unlock + evidence popover, not a permanent Compare wall).
7. Brainstorms/plans:
   - [../plans/2026-12-18-proof-then-product-roadmap.md](../plans/2026-12-18-proof-then-product-roadmap.md)
     — **read first: live snapshot, PROOF-then-PRODUCT order, decision gates, parked work**.
   - [../brainstorms/2026-12-13-pin-trace-inspector-brainstorm.md](../brainstorms/2026-12-13-pin-trace-inspector-brainstorm.md)
   - [../plans/2026-12-13-feat-pin-trace-inspector-jack-plan.md](../plans/2026-12-13-feat-pin-trace-inspector-jack-plan.md)
   - [../../../../micro/clocker/docs/brainstorms/2026-12-17-product-shell-l4-refinement.md](../../../../micro/clocker/docs/brainstorms/2026-12-17-product-shell-l4-refinement.md)
     (background; newer canon keeps lock UI over permanent Compare wall and files-first source of truth)
   - [../plans/2026-12-19-visualizer-rework-10-items.md](../plans/2026-12-19-visualizer-rework-10-items.md)
     — visualizer rework, **all 10 items landed**; follow-ups parked behind PROOF.
8. Missing-component playbook: [pico-option-c-case-study.md](./pico-option-c-case-study.md) — how far to go when bredbord lacks a component (Pico option c example: footprint → static → real emulation, explicit MCU power).
9. Research (non-normative unless cited): [research/](./research/) — especially lane 04
   (simulation/instruments/current flow/Pico options) and lane 05 (lock UI).
10. Conventions (hardware projects): [../conventions/README.md](../conventions/README.md).
11. Agent routing: [../agents/agent-routing.md](../agents/agent-routing.md).
12. Agent installation/setup: [agent-setup.md](./agent-setup.md) — Hardware Workbench MCP, EasyEDA
    Pro official CLI/MCP + VLab extension, KiCad/SKiDL + optional KiCad MCP, skills and verification.

## Locked principles / decisions

- **Git files are the source of truth.** Append-only JSONL is the event narrative; SQLite
  `.hwb/index.sqlite` is optional and rebuildable (LATER).
- **No in-app agent pipelines.** Ship tools (CLI/MCP), skills, rules, project tree.
- **Emit before explain** for schematics; both are product features.
- **Three-layer grounding** never collapses: chip pinout (datasheet) ≠ breakout map ≠
  netlist. Human locks physical facts; agents can draft only.
- **Catalog tags** (PO-signed): `PROOF` must be demonstrable on demo-pedal; `PRODUCT` in v1
  definition; `LATER` after first validation; `OUT` (in-app mesh pipeline, Flux MCP,
  firmware build inside HWB).
- **EDA:** pluggable; demo-pedal PROOF adapter = EasyEDA Pro MCP; KiCad/SKiDL = PRODUCT.
- **Bredbord/LVS** is YAML-first regardless of EDA editor.
- **Trim the fork:** keep engine/compile/3D/sim/instruments/schematic/Clocker extension;
  remove/demote upstream community, landing, phone, account/Supabase, gallery UX. Workspace
  = export target, not silent source of truth.
- **Visualizer UX:** shell mocks as HTML before ripping `ui.ts`; lock/unlock on facts with
  evidence (no permanent Compare wall); current flow on wires; imported docs drawer; debug
  checklist + events. The new multi-page design-lab mocks live in `docs/workbench/mock/`
  (`DESIGN-BRIEF.md`).

## Commands

```bash
npm test
npm run typecheck
npm run lvs -- circuits/breadboard-debug.yaml
npm run compile -- circuits/foo.yaml -o agent-out/foo.breadboard.json
npm run hwb -- validate ~/hardware-projects/demo-pedal
npm run hwb -- context ~/hardware-projects/demo-pedal
npm run dev            # http://localhost:5173/ → /workspace/ (dev APIs; desk at /app/)
```
