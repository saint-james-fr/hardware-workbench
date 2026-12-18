---
title: Visualizer / frontend / breadboard rework — 10 work items
type: feat
status: done-2026-12-19
date: 2026-12-19
---

# Visualizer rework — 10 work items

Cold-start context: [docs/workbench/PROJECT-BRIEF.md](../workbench/PROJECT-BRIEF.md).
Sources: [00-global-architecture.md](../workbench/00-global-architecture.md),
[bredbord-fork-trim-list.md](../workbench/bredbord-fork-trim-list.md),
[product-definition.md](../workbench/product-definition.md),
[verification-flow-options.md](../workbench/verification-flow-options.md),
[pin-trace brainstorm](../brainstorms/2026-12-13-pin-trace-inspector-brainstorm.md),
[product shell L4](../workbench/../../../../micro/clocker/docs/brainstorms/2026-12-17-product-shell-l4-refinement.md).

Another agent owns harness + tape-echo example work. These items are the
**frontend / visualizer / breadboard** side only.

## Work items

| # | Item | Outcome | Status |
| --- | --- | --- | --- |
| 1 | **Shell HTML mocks** | `docs/workbench/mock/` pages: project home (Needs you queue + G0–G7 pips), lock inspector + evidence popover, bench checklist. Static pages using visualizer tokens before ripping `ui.ts` (trim list §Next step). | ✅ |
| 2 | **Fork trim** | Remove Android/phone modal + phone entry prompt, demote examples gallery, hide/drop leftover upstream account/community surface; local-first default (`VITE_LOCAL_ONLY`), keep a single debug example reachable. | ✅ |
| 3 | **Project registry + context bar** | Files-first project registry (read `hwb.yaml`, variants from project `circuits/`), Vite dev API, `?project=&variant=` deep links; context bar `project ▸ variant` replacing workspace-as-SoT; workspace becomes export target. | ✅ |
| 4 | **Project docs drawer** | Read-only drawer for spec markdown, BOM current/versions, locks, events summary, reports, datasheets PDF links, orders; safe path serving + local PDF open. | ✅ |
| 5 | **Lock UI + evidence** | Inspector lock chip (`draft` / `locked` / `stale`), evidence line (datasheet + sha256 sidecar + page/notes), human-only lock/unlock writing `locks/*.yaml` through dev API; stale when sidecar/PDF hash differs. | ✅ |
| 6 | **Point multimeter** | Skipped/removed — existing physical multimeter already covers two-point probing; no duplicate virtual point tool. | — removed |
| 7 | **Bench selection + checklist** | Inspector Bench zone: selection context (refs/nets/holes), project checklist from `reports/bench-checklist-*.md` + `events/bench.jsonl`; step outcomes/measurements appended via dev API (human action), copy-selection for agent. | ✅ |
| 8 | **Pin trace edge cases** | Close the brainstorm acceptance gaps: NC-declared-but-wired explicit message (matches LVS vocabulary), unplaced pin, off-board jack tip/sleeve row, doc v1 degraded mode; tests. | ✅ |
| 9 | **Pico static behavioural model (option a)** | `RP2040` family traits, VBUS/V3V3 power + GND, 3.3 V overvoltage problem, declared GPIO levels from YAML (`sim.pins`); simulator integration + tests. Superseded 2026-12-19 by **Pico option c** full emulation (below). | ✅ → c |
| 10 | **Current flow on wires** | Per-net Laplacian wire-current distribution from solved pin currents (KCL-exact on loops), log-speed dot animation on jumper wires with toggle, hide below 1 µA; engine tests. | ✅ |

## Order & verification

1 → 2 → 3 → 4 → 5 → 6 → 7 → 8 → 9 → 10 (8 can move earlier if cheap).

Every item: unit tests where logic is testable, `npm run typecheck`, `npm test` green;
docs updated when behavior/contract changes. Browser-only checks use the dev server via
`preview_*` only when browser work is explicitly asked; otherwise verify with tests/build.

## Definition of done (goal)

- All 10 rows complete with evidence (files + tests/API responses).
- `npm test` and `npm run typecheck` green.
- Project brief / docs updated to reflect the reworked visualizer surface.


## Completion evidence (2026-12-19)

| # | Evidence |
| --- | --- |
| 1 | Design-lab mock suite in `docs/workbench/mock/`: `index.html`, `directions.html`, `projects.html`, `project-home.html`, `kickoff.html`, `spec.html`, `bom.html`, `schematic.html`, `bredbord.html`, `bench.html`, `pcb.html`, `history.html`, `artifacts.html`, `mock.css`, `mock.js`, `DESIGN-BRIEF.md` (old deep-dive URLs redirect to the new pages) |
| 2 | `app/index.html`, `src/main.ts`, `src/ui/ui.ts`, `src/styles.css`; `tests/rework-trim.test.ts` |
| 3 | `src/harness/project-registry.ts`, `scripts/vite-project-api.ts`, `src/ui/project-client.ts`, context bar in `app/index.html` / `src/ui/ui.ts`; `tests/project-registry.test.ts` |
| 4 | `src/ui/docs-drawer.ts`, `src/ui/markdown.ts`, drawer markup in `app/index.html`; `tests/markdown.test.ts`, API smoke on `tape-echo` |
| 5 | Lock panel in `src/ui/docs-drawer.ts`, inspector chip/evidence in `src/ui/inspector.ts`, human-only `PUT /api/projects/:id/lock`; stale hash check + tests in `tests/project-registry.test.ts` |
| 6 | Removed after PO review: physical multimeter already provides two-point probing. |
| 7 | `src/shared/bench-checklist.ts`, `src/ui/bench-context.ts`, `src/ui/bench-panel.ts`, inspector Bench fold, `POST /api/projects/:id/bench`; `tests/bench-checklist.test.ts` |
| 8 | Pin-trace statuses/messages (`nc-relié`, `patte-non-posée`, off-board, `compileMeta` degraded mode) in `src/ui/pin-trace.ts`; `tests/compile-trace.test.ts` |
| 9 | Superseded by option c: `src/engine/sim/pico/` (`core`, `chip`, `program`, `check`, `wiring`, `apart`, `worker`), `src/app/pico/host.ts`, `rp2040-wasm@0.1.2`, `public/pico/micropython.uf2`, simulator `PICO_MODEL` integration + overvoltage + `usbPower`; `tests/pico.test.ts` |
| 10 | `src/engine/sim/current-flow.ts` (Laplacian wire currents, log speed), simulator `currentFlow`, flow dots in `src/view/wires.ts`, Wire menu toggle; `tests/current-flow.test.ts` |

Verified: `npm test` (61 passed | 1 skipped, 539 passed | 2 skipped),
`npm run typecheck`, `npm run build`, dev `/api/projects` smoke against `tape-echo`.


## Design-lab mock iteration (2026-12-19)

Replaced the three light mocks with a full clickable multi-page experience prototype and a 5-way
shell direction lab:

- `docs/workbench/mock/DESIGN-BRIEF.md` — user stories → pages map, view architecture, component
  reuse notes, constraints, review protocol.
- `docs/workbench/mock/index.html` — lab home with page map, user stories and review instructions.
- `docs/workbench/mock/directions.html` — Directions A–E (sidebar hub, command-first, scene journey,
  split library/canvas, mode-based) with tradeoffs and pick buttons.
- Full prototype pages: `projects`, `kickoff`, `project-home`, `spec`, `bom`, `schematic`,
  `bredbord`, `bench`, `pcb`, `history`, `artifacts`.
- Shared `mock.js` — tabs, ⌘K command palette, feedback annotation overlay, copy/toast helpers.
- Item 6 (virtual point multimeter) removed: physical multimeter already covers two-point probing;
  `bench.html` records readings typed from the real meter instead of duplicating a probe UI.


## Pico option c (2026-12-19) — supersedes static option a

PO reordered option c out of the PROOF-first park:

- **Engine:** `src/engine/sim/pico/{core,chip,program,check,wiring,apart,worker}.ts` ported from
  upstream qs-1/bredbord; `PicoModel` runs on `rp2040-wasm@0.1.2`; MicroPython `main.py` from
  `part.data` via the raw REPL, bundled `public/pico/micropython.uf2`, user `.uf2` for the session.
  `def: pico` part kind (`parts.ts`), compile catalogue maps `pico-h` → `pico`, real 3D Pico board
  and schematic symbol; `simPins` / `sim.pins` static plumbing removed.
- **Simulator coupling:** `PICO_MODEL` chip case + RP2040 family/pull-down/answer/horizon hooks,
  pin-level GPIO/ADC coupling, serial monitor, 3.3 V overvoltage problems (`Too much voltage: …`).
- **MCU power (explicit):** `PartDoc.usbPower` defaults to USB (VBUS 5 V + 3V3 3.3 V + GND, live);
  set `usbPower: false` (Pico card → Power → External 5 V on VBUS) to require an external 5 V
  supply on VBUS (still regulates its 3V3 output). Tested in `tests/pico.test.ts`.
- **Inspector:** Pico status, power source, MicroPython textarea + Save to Pico, Load `.uf2`,
  serial output, program pin map.
- **Not ported:** TFT/amp/Doom parts, Pico full-screen TFT modal, upstream Python CodeMirror editor
  and AmpSound (the simulator/UI stays on this fork's design).
- **Verified:** `npm run typecheck`, `npm test` (63 passed / 1 skipped files; 548 passed / 2 skipped),
  `npm run build`; `clocker.uf2` boots in a local check (LED on, no fault).
- **Playbook / case study:** [pico-option-c-case-study.md](../workbench/pico-option-c-case-study.md)
  — missing-component levels and the Pico option-c example.
- **Demo:** `public/circuits/pico-blink.breadboard.json` (Circuit library: Pico blink — MicroPython demo);
  source `circuits/pico-blink.yaml`; tests in `tests/pico.test.ts` cover it.
