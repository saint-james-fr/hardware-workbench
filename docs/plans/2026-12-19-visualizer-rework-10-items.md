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
| 1 | **Shell HTML mocks** | `docs/workbench/mock/` pages: project home (Needs you queue + G0–G7 pips), lock inspector + evidence popover, bench checklist + point multimeter. Static pages using visualizer tokens before ripping `ui.ts` (trim list §Next step). | ✅ |
| 2 | **Fork trim** | Remove Android/phone modal + phone entry prompt, demote examples gallery, hide/drop leftover upstream account/community surface; local-first default (`VITE_LOCAL_ONLY`), keep a single debug example reachable. | ✅ |
| 3 | **Project registry + context bar** | Files-first project registry (read `hwb.yaml`, variants from project `circuits/`), Vite dev API, `?project=&variant=` deep links; context bar `project ▸ variant` replacing workspace-as-SoT; workspace becomes export target. | ✅ |
| 4 | **Project docs drawer** | Read-only drawer for spec markdown, BOM current/versions, locks, events summary, reports, datasheets PDF links, orders; safe path serving + local PDF open. | ✅ |
| 5 | **Lock UI + evidence** | Inspector lock chip (`draft` / `locked` / `stale`), evidence line (datasheet + sha256 sidecar + page/notes), human-only lock/unlock writing `locks/*.yaml` through dev API; stale when sidecar/PDF hash differs. | ✅ |
| 6 | **Point multimeter** | Two-point virtual meter (`continuity` / `ohms` / `dcv`) between arbitrary holes from engine (`Connectivity`, `ohmmeterVolts`, sim `netVolts`), probe mode + dock readout; unit tests. | ✅ |
| 7 | **Bench selection + checklist** | Inspector Bench zone: selection context (refs/nets/holes), project checklist from `reports/bench-checklist-*.md` + `events/bench.jsonl`; step outcomes/measurements appended via dev API (human action), copy-selection for agent. | ✅ |
| 8 | **Pin trace edge cases** | Close the brainstorm acceptance gaps: NC-declared-but-wired explicit message (matches LVS vocabulary), unplaced pin, off-board jack tip/sleeve row, doc v1 degraded mode; tests. | ✅ |
| 9 | **Pico static behavioural model (option a)** | `RP2040` family traits, VBUS/V3V3 power + GND, 3.3 V overvoltage problem, declared GPIO levels from YAML (`sim.pins`); simulator integration + tests (no upstream merge required). | ✅ |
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
| 1 | `docs/workbench/mock/{index,project-home,lock-inspector,bench-multimeter}.html` + `mock.css` |
| 2 | `app/index.html`, `src/main.ts`, `src/ui/ui.ts`, `src/styles.css`; `tests/rework-trim.test.ts` |
| 3 | `src/harness/project-registry.ts`, `scripts/vite-project-api.ts`, `src/ui/project-client.ts`, context bar in `app/index.html` / `src/ui/ui.ts`; `tests/project-registry.test.ts` |
| 4 | `src/ui/docs-drawer.ts`, `src/ui/markdown.ts`, drawer markup in `app/index.html`; `tests/markdown.test.ts`, API smoke on `tape-echo` |
| 5 | Lock panel in `src/ui/docs-drawer.ts`, inspector chip/evidence in `src/ui/inspector.ts`, human-only `PUT /api/projects/:id/lock`; stale hash check + tests in `tests/project-registry.test.ts` |
| 6 | `src/engine/virtual-meter.ts`, generalized `ohmmeterVoltsBetween` in simulator, Measure tool + `src/ui/measure-panel.ts`; `tests/virtual-meter.test.ts` |
| 7 | `src/shared/bench-checklist.ts`, `src/ui/bench-context.ts`, `src/ui/bench-panel.ts`, inspector Bench fold, `POST /api/projects/:id/bench`; `tests/bench-checklist.test.ts` |
| 8 | Pin-trace statuses/messages (`nc-relié`, `patte-non-posée`, off-board, `compileMeta` degraded mode) in `src/ui/pin-trace.ts`; `tests/compile-trace.test.ts` |
| 9 | `src/engine/sim/pico.ts` (`PICO_MODEL`, `RP2040` family), power/overvoltage in simulator, `sim.pins` YAML plumbing; `tests/pico-model.test.ts` |
| 10 | `src/engine/sim/current-flow.ts` (Laplacian wire currents, log speed), simulator `currentFlow`, flow dots in `src/view/wires.ts`, Wire menu toggle; `tests/current-flow.test.ts` |

Verified: `npm test` (61 passed | 1 skipped, 539 passed | 2 skipped),
`npm run typecheck`, `npm run build`, dev `/api/projects` smoke against `tape-echo`.
