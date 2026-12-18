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

**Current state & order (2026-12-18 15:29 CET):** read the
**[PROOF-then-PRODUCT roadmap](../plans/2026-12-18-proof-then-product-roadmap.md)** first — it holds
the live snapshot, execution order, decision status and parked work. In short: **agent-side
demo-pedal PROOF close-out is complete (W1.3–W1.7 landed)** — DS-1 proof-only topology; DS-2(a) live
physical order/bench waived (seeds stay labelled) with real DigiKey CSV from BOM rev D + normalized
SBOM (`bom/sbom/demo-pedal-sbom-2026-12-18-d.json`, 0 unresolved refs, warnings) + order mapping
matched + refreshed audit `seeded:false`; DS-2(b) `eda.git_policy: track` with committed
`eda/demo-pedal/` snapshot and tag `hwb/proof/v1`; DS-2(c) rev-2 confirmed; DS-3 Option B
lock↔circuit validate gate live with tests. EasyEDA proof-only schematic has 28 symbols / 83 net
labels across 25 nets with JLCEDA netlist-export parity exact, schematic DRC 0 errors/1 expected
warning, live `CLK_O` explain citing PT2399 p.3; routed 2-layer 101.6×58.42 mm proof-only PCB has
28 footprints, 215 copper segments and clean PCB DRC, with hashed Gerber/pick-and-place/DRC
artifacts and JLC fab CSV. `hwb validate` 0/0, typecheck/tests/LVS pass, cold-agent resume #2
logged. **G2 PT2399 human lock is CLOSED** (`locks/u2-pt2399.yaml`: `status: locked`,
`locked_by: human`, `locked_at: 2026-12-18T08:56:23Z`; PO confirmed; audit `PINOUT_HUMAN_LOCKED`;
validate 0/0) — **HWB v1 PROOF is VALIDATED**; every PROOF row is live or explicitly PO-waived.

**Phase 2 PRODUCT hardening:** **P2.1 CLI parity**, **P2.2 JSON schemas + stale-lock/circuit
validation depth**, **P2.3 MCP writable project workflow tools + skills/docs/template**, **P2.5
generic KiCad/SKiDL import-only adapter**, **P2.6 Clocker reference lane** (committed
`ead4958`/`8272272`/`5bfa519`, TLP2355 grounding fixture) landed. **P2.4:** direction A-refined is implemented as `/workspace/` (project shell/pages, pure fullscreen Bredbord embed, separate Bench debug page, real three.js bridge, file-backed edits/comments/doc-lock/debug scenarios); see `docs/workbench/workspace-frontend.md` and `docs/plans/2026-12-19-frontend-workspace-implementation.md`. Project notes + pasted images landed: `notes/notes.md` notebook + `assets/notes/` uploads, persistent Notes side panel (docked/overlay), spec markdown Edit/Preview with image paste, comment attachments, bench step photos. Workspace settings expanded: project roots + adapters/git policy + new-project defaults (verification mode, starter variant name, author identity `actor`), gate strictness, local toolchain paths with install help/detection, and desk history retention. Default BOM vendor preference remains a P2.8 follow-up (DigiKey/JLCPCB export already exists). P2.7 (LATER/OUT) not started. BOM rev D stays
procurement-draft (generic MPNs warning). **Post-P2 audit remediation landed:** MCP/CLI path
sandbox + protected outputs, audit immutability/procurement warning, lock evidence digest
binding, validation/schema/order depth, vendor CSV order mapping, adapter/schematic honesty,
engine sim models + current-flow cache/overlay, human-lock dev token channel, docs/dead-code
cleanup, and demo-pedal evidence/doc sync (`052dd58`). **Benchmark follow-ups:** content-addressed
lock hashes + append-only `events/locks.jsonl`, automatic CLI/MCP tool logging + `hwb log`, typed
bench checklist + advisory simulator cross-check, datasheet pin-table extraction + quote evidence,
fuller audit codes, and 3D/simulation model-gap reporting + `hardware-3d-model` skill (demo-pedal
1590B GLB asset attached; `hwb/proof/v1` final snapshot `d43b344`).

**Build medium + extra BOM/module conventions (2026-12-18):** optional `hwb.yaml`
`build_medium: breadboard|perfboard|pcb` drives part-package/extras rules; labeled BOM extras
(`kind: breakout|module|socket|header|board|mechanical|consumable`, `needed_qty`/`order_qty`/
`pack_size`/`used_by`/`included_on`/`note`) are validated (`BOM_ITEM_*`, `BOM_PACK_QTY_SHORT`,
`BOM_BREAKOUT_ON_PCB`) and recognized by audit (`BOM_EXTRA_LABELED`); optional `modules/<id>.yaml`
records breakout/module pad→leg maps (`MODULE_*`, `docs/conventions/modules.md`). Clocker reference:
`build_medium: perfboard`, BOM rev `2026-12-18-b`, `modules/bob-13655.yaml`.

The **visualizer** rework
([../plans/2026-12-19-visualizer-rework-10-items.md](../plans/2026-12-19-visualizer-rework-10-items.md))
landed all 10 items (point multimeter removed after PO review — physical multimeter covers two-point
probing). **Pico option c** landed: real RP2040 emulation via `rp2040-wasm` runs MicroPython or a
`.uf2` with real pins/ADC/serial, and MCU power is explicit (USB by default; per-part external 5 V
on VBUS in the inspector). Static `sim.pins` was removed. Follow-ups (browser polish,
TFT/amp/Doom Pico extras) remain pending.

## Canonical docs (read in this order)

1. [GLOSSARY.md](../../GLOSSARY.md) — shared vocabulary (HWB, visualizer, harness, gates,
   locks, PROOF, demo-pedal).
2. [ARCHITECTURE.md](../../ARCHITECTURE.md) — repo layout and dependency rules
   (`ui/app → view → engine`, no Three.js in `engine/compile/`).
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
