# Hardware Workbench (bredbord-compile) — agent notes

Fork of [bredbord](https://github.com/qs-1/bredbord) with a **YAML netlist → layout → LVS** pipeline
under `src/engine/compile/` and a 3D breadboard desk.

## Read first (don't ask the user to re-explain the project)

1. **[docs/workbench/PROJECT-BRIEF.md](docs/workbench/PROJECT-BRIEF.md)** — cold-start brief: what
   we are building, workspaces, division of work, canonical doc map, locked principles, current state.
2. **[docs/plans/2026-12-18-proof-then-product-roadmap.md](docs/plans/2026-12-18-proof-then-product-roadmap.md)**
   — **current snapshot + execution order (PROOF first, then PRODUCT), decision gates (DS-1/2/3),
   park guardrails**. Read before choosing work or planning a session; update its §1 snapshot when
   the state changes.
3. [GLOSSARY.md](GLOSSARY.md) — shared vocabulary (HWB, harness, visualizer, gates, locks, PROOF, tape-echo).
4. [ARCHITECTURE.md](ARCHITECTURE.md) — repository layout and dependency rules.
5. Product canon in `docs/workbench/`:
   - [00-global-architecture.md](docs/workbench/00-global-architecture.md)
   - [product-definition.md](docs/workbench/product-definition.md)
   - [catalog-review-v1.md](docs/workbench/catalog-review-v1.md) (PO-signed tags: PROOF / PRODUCT / LATER / OUT)
   - [proof-ledger.md](docs/workbench/proof-ledger.md) (evidence truth per PROOF row)
   - [verification-flow-options.md](docs/workbench/verification-flow-options.md)
   - [roleplay-delay-pedal-session.md](docs/workbench/roleplay-delay-pedal-session.md)
   - [bredbord-fork-trim-list.md](docs/workbench/bredbord-fork-trim-list.md)
6. Brainstorms and plans: `docs/brainstorms/`, `docs/plans/` (check the roadmap first; older plans
   are historical). UI shell mocks live in `docs/workbench/mock/`.
7. Hardware project conventions: [docs/conventions/README.md](docs/conventions/README.md).
   Agent routing / skills / issue tracker: [docs/agents/agent-routing.md](docs/agents/agent-routing.md),
   [docs/agents/domain.md](docs/agents/domain.md), [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md).
8. Research (`docs/workbench/research/`) is benchmark input — non-normative unless cited by an ADR,
   catalog review, or product doc.

## Current state (snapshot 2026-12-19 02:55 CET — see roadmap §1)

- **Execution order:** [docs/plans/2026-12-18-proof-then-product-roadmap.md](docs/plans/2026-12-18-proof-then-product-roadmap.md)
  is the live snapshot + order: **close tape-echo PROOF first, then PRODUCT**. New visualizer feature
  breadth is parked until PROOF closes or the PO reorders. Decision sessions DS-1 (circuit scope),
  DS-2 (order/bench reality + `.eprj3` track policy + rev-2 confirm), DS-3 (grounding gate depth)
  and human lock G2 block PROOF closure.
- **Product canon** is `docs/workbench/` (2026-12-18 synthesis + signed catalog review). Older
  brainstorms under `~/code/micro/clocker/docs/brainstorms/` are background; newer canon supersedes
  their DB/ops/Compare-wall model (files-first source of truth, optional SQLite, lock UI not Compare).
- **Visualizer / frontend rework:** all 10 items from
  [docs/plans/2026-12-19-visualizer-rework-10-items.md](docs/plans/2026-12-19-visualizer-rework-10-items.md)
  landed — fork trim, project registry + `project ▸ variant` context bar, docs drawer, human lock UI
  + evidence, bench checklist events, pin-trace edge cases, current-flow dots. The point multimeter
  item was removed after PO review (existing physical multimeter covers two-point probing). A fuller
  **design-lab mock suite** now lives in `docs/workbench/mock/` (multi-page experience prototype +
  5 shell directions A–E + feedback overlay; see `DESIGN-BRIEF.md`).
- **Pico full emulation (option c) landed:** real RP2040 emulation via `rp2040-wasm@0.1.2`
  (`src/engine/sim/pico/`, `src/app/pico/host.ts`): MicroPython `main.py` from the inspector
  textarea, bundled `public/pico/micropython.uf2`, user-loaded `.uf2` (session only), real GPIO,
  ADC, serial, overvoltage checks and per-part `usbPower` (default USB; `false` = external 5 V on
  VBUS). Static option-a `sim.pins` plumbing is gone. TFT/amp/Doom extras were not ported.
- **Harness + tape-echo delay-pedal example:** owned by another agent lane (currently advancing
  BOM CLI, validation hardening, then populated EasyEDA schematic). Do not duplicate or revert that
  work; this repo's harness commands/pages are shared surface. Most tape-echo PROOF rows are still
  seeded/partial/open; proof-ledger is the evidence truth.
- **Future / background:** upstream Pico TFT/amp/Doom extras (not ported), SQLite index (LATER),
  in-app agent pipelines (OUT), custom mesh pipeline (OUT), Flux MCP (OUT).

## How we work here (agentic norms)

- Read the **roadmap** + brief + relevant canon before touching code. Follow its order and park
  guardrails; run a short **decision session only when an item has a real product/technical fork**
  (DS tables in the roadmap). If the item is clear, execute directly — do not force a brainstorm.
- Read the brief + the relevant plan/doc before touching code; the user should not need to repeat
  context. Work plan items **one by one without re-asking** when docs/plans answer the question; ask
  only when a missing user decision would materially change the result.
- **Design first when visual:** for shell/UI changes, propose or update static HTML mocks under
  `docs/workbench/mock/` before editing `ui.ts`; offer layouts/mocks for the user to choose.
- **Trim only what the plan says is safe** ([trim list](docs/workbench/bredbord-fork-trim-list.md)):
  upstream community/phone/gallery/account leftovers are removed/demoted; workspace is an export
  target, not source of truth; keep engine/compile/3D/sim/instruments.
- **When an item is done:** update the plan checklist/evidence and `PROJECT-BRIEF.md` / this file if the
  current state changed; run `npm run typecheck` and `npm test` (plus `npm run build` / `npm run lvs`
  when relevant); update docs for behavior/contract changes.
- **Git:** commit only your own files (explicit paths, never `git add -A` while another agent may have
  uncommitted work). Leave unrelated changes alone. Do not commit `dist/` or generated blobs unless asked.
- **Boundaries:** git files are the source of truth; SQLite is optional derived; no in-app agent
  pipelines; human-only locks; three-layer grounding (datasheet pinout ≠ breakout map ≠ netlist) never
  collapses; do not import Three.js from `src/engine/compile/`.
- Verify with tests/CLI rather than narration; browser/preview only when the task asks for browser work
  or the user asks to see a mock/layout.

## Commands

```bash
npm install
npm test                    # vitest suite
npm run typecheck
npm run build
npm run lvs -- circuits/breadboard-debug.yaml
npm run compile -- circuits/foo.yaml -o out.json
npm run hwb -- validate ~/code/hw/tape-echo   # project conventions check
npm run hwb -- context ~/code/hw/tape-echo    # cold-agent resume pack
npm run hwb -- project new <dir> --full       # scaffold from template
npm run mcp                                   # stdio MCP for agents
npm run dev                                   # http://localhost:5173/app/
```

## Netlist YAML (breadborder syntax)

- Files in `circuits/*.yaml` (`30f`, `top+12`, parts, nets, optional `placement` / `wires`).
- Omit `placement` and `wires` to run the automatic solver (`breadboard-debug.netlist.yaml`).
- Declare `unconnected` explicitly (`PICO.*` wildcards supported).
- Pico compiles to desk `def: pico` and runs real firmware: MicroPython saved from the inspector
  (the Pico card has an editor + serial output) or a `.uf2` loaded for the session. MicroPython code
  lives in `part.data`; `usbPower: false` on the part disables USB power so an external 5 V supply
  on VBUS runs it (its 3V3 output still regulates).

## Agent surface (MCP + CLI)

Headless pipeline: `compileFromYaml` / `lvsFromYaml` in `src/engine/compile/pipeline.ts` (no Three.js);
the desk uses the same path via `UI.importYamlText`.
MCP tools: `circuits_list`, `circuit_read`, `circuit_write`, `netlist_lvs`, `netlist_compile`
(optional `deskJsonPath` under `circuits/` or `agent-out/`); resources `bredbord://agents`.

**Dev desk:** Menu → **Circuit library** reads `circuits/library.yaml`; deep link
`http://localhost:5173/app/?circuit=clocker/clocker-breadboard-2x830`.
**Linked hardware projects:** `/api/projects` discovers `hwb.yaml` projects under `HWB_PROJECT_ROOTS`
(default `~/code/hw`); deep link `?project=tape-echo&variant=prototype-v1`. The `project ▸ variant` bar
opens **Docs** (read-only docs drawer, human lock/unlock, stale hash detection) and **Bench**
(selection context, checklist, human results appended to `events/bench.jsonl`). The Pico card in
the inspector exposes power source (USB / external 5 V), MicroPython code, serial output and `.uf2`
loading.
**Design mocks:** `docs/workbench/mock/index.html` is the lab home (page map, user stories, review
protocol); `directions.html` compares shell directions A–E; `mock.css` mirrors visualizer tokens.
These are design input only — no real-code changes until a direction is chosen.
**Desk tools:** Wire menu → **Current flow** animates Laplacian wire currents above 1 µA; the
existing physical multimeter handles two-point probing. `?panel=docs` opens the docs drawer after load.
**Workspace menu:** **Export to workspace…** / **Open workspace** writes `agent-out/<slug>.breadboard.json`
via `/api/workspaces` (export only; local mirror in preview builds).

## Adding a component type

1. Footprint in `src/engine/compile/layout/parts-catalog.ts` (rigid/flexible).
2. YAML type handling in `src/engine/compile/intent/parts-from-spec.ts`.
3. Bredbord `def` mapping in `src/engine/compile/catalog/registry.ts`; add `PartDef` in `src/engine/parts.ts` if missing.
4. Test: load YAML → `npm run lvs` clean.

Clocker-specific notes: `catalog/extensions/clocker/`.

## Architecture

- **Intent:** YAML
- **Layout IR:** `Circuit` in `compile/layout/types.ts` (solver + LVS)
- **Emit:** `CircuitDoc` for the bredbord desk (`compile/emit/`, hole names `f30` not `30f`)

Do not import Three.js from `src/engine/compile/`.

## Agent skills & issue tracker

- **GitHub Issues** on [saint-james-fr/hardware-workbench](https://github.com/saint-james-fr/hardware-workbench)
  (`gh issue …`); see `docs/agents/issue-tracker.md`. Local `.scratch/` is deprecated.
- Triage labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix` — see
  `docs/agents/triage-labels.md`.
- Cursor skill for MCP + dev URLs + schematic/breadboard viz: `.cursor/skills/bredbord-visualization/SKILL.md`.
