# Hardware Workbench — agent notes

Fork of [bredbord](https://github.com/qs-1/bredbord): a **YAML netlist → layout → LVS** pipeline
(`src/engine/compile/`), a files-first harness (`hwb` CLI + stdio MCP), a 3D breadboard desk (`/desk/`) and a
project shell (`/app/`).

## Read first

1. [Roadmap §1](docs/plans/2026-12-18-proof-then-product-roadmap.md) — the only state snapshot, and the
   order of work. Update it when the state changes; other docs link to it.
2. [ARCHITECTURE.md](ARCHITECTURE.md) — layers and dependency rules, before you add an import or a module.
3. [GLOSSARY.md](GLOSSARY.md) — vocabulary; add a missing term there instead of coining a synonym.

Then by task:

| Task | Read |
| --- | --- |
| Product scope, what is PROOF / PRODUCT / LATER / OUT | [PROJECT-BRIEF.md](docs/workbench/PROJECT-BRIEF.md), [catalog-review-v1.md](docs/workbench/catalog-review-v1.md) |
| Files of a hardware project (BOM, locks, events, `hwb.yaml`) | [docs/conventions/README.md](docs/conventions/README.md) |
| Workspace UI, notes, settings, desk bridge | [workspace-frontend.md](docs/workbench/workspace-frontend.md), [workspace-files.md](docs/conventions/workspace-files.md), [desk-bridge.md](docs/workbench/desk-bridge.md) |
| Routes and API URLs (all built in `src/shared/urls.ts`) | [urls.md](docs/workbench/urls.md) |
| Desk autosave and history | [desk-persistence.md](docs/workbench/desk-persistence.md) |
| Add or replace a component | [pico-option-c-case-study.md](docs/workbench/pico-option-c-case-study.md) |
| 3D-printed case, tray or stand (optional, per variant) | [enclosure.md](docs/conventions/enclosure.md) |
| Remove something that came from bredbord | [bredbord-fork-trim-list.md](docs/workbench/bredbord-fork-trim-list.md) |
| Install or register tools (MCP, EasyEDA, KiCad, Blender, build123d) | [agent-setup.md](docs/workbench/agent-setup.md) |
| Which skill for which job | [agent-routing.md](docs/agents/agent-routing.md) |

`docs/workbench/research/` and `docs/brainstorms/` are background, not decisions.

## How we work here

- **Execute plan items without re-asking** when the docs answer the question. Ask only when a missing user
  decision would change the result.
- **Visual change: mock first.** Propose static HTML under `docs/workbench/mock/` and let the user choose.
- **New hardware idea:** question rounds in the format of
  [kickoff-questionnaire.md](docs/conventions/kickoff-questionnaire.md); log the answers as decisions.
- **Done means** `npm run typecheck`, `npm test` and `npm run format:check` pass (plus `npm run build` /
  `npm run lvs` when relevant), and the docs that describe the change are updated.
- **Verify with tests and the CLI.** Use a browser only when the task or the user asks for it.
- **Git:** commit your own files by explicit path; another agent may have uncommitted work in the tree. Keep
  `dist/`, machine-local `.mcp.json` files and generated blobs out of commits.
- **Plans and state are files** (roadmap, `docs/plans/`); there is no issue tracker.

## Boundaries

- Files in git are the source of truth. There are no agent pipelines inside the app.
- Three-layer grounding never collapses: datasheet pinout ≠ breakout map ≠ netlist.
- Physical-fact locks are human-only: UI/API, never an MCP write.
- `tests/architecture-boundaries.test.ts` enforces the layer rules, for example no Three.js in
  `src/engine/compile/`.
- **EasyEDA:** always run `node scripts/easyeda-cli.mjs <args...>` with full filesystem access and absolute
  paths, never the raw binary from a sandboxed shell, and close the sessions you opened. Recipes:
  [easyeda-invoke](docs/workbench/easyeda-invoke/README.md).

## Hardware rules

They bind every hardware design, here and in project repos. The linked file is the full rule.

- **Fab check** ([fab-check.md](docs/conventions/fab-check.md)): datasheet facts go in
  `spec/fab-constraints/<variant>.yaml` before placement, and `hwb pcb fab-check --variant <id> --bundle <dir>`
  passes on the exact folder that is uploaded. A board with a floating ground pin and a reversed jack once
  passed ERC, DRC and parity. Only a person can waive it.
- **Independent evidence:** a check counts only if its two sides come from different sources. "Verified"
  belongs to one variant and one revision. The author of a board does not sign it off. Before you trust a new
  check, break its input once and see it fail.
- **BOM ↔ PCB** ([bom.md](docs/conventions/bom.md)): a PCB edit that changes parts needs a new BOM revision
  for that variant, linked in `eda/manifest.yaml`; old revisions stay as they are.
- **Placement and panels** ([panel-faceplate.md](docs/conventions/panel-faceplate.md)): every PCB pass reasons
  about use — shaft positions, knob spacing, connector access, stack height, hand soldering, status LEDs — and
  every panel has a datasheet-backed stack-up proof. Ask the user when a placement decision is material.
- **Faceplate artwork:** the user picks one of five concepts before anything changes in KiCad (skill
  `hardware-faceplate-design`).
- **HEA** ([hea.md](docs/conventions/hea.md)) is the reference for schematic and PCB review; fix or
  explicitly waive each finding. It is advisory and never becomes a lock.
- **Footprint reports** ([footprints.md](docs/conventions/footprints.md)) are bullets:
  `refs — footprint — status — required action`.
- **Datasheet exports** ([datasheets.md](docs/conventions/datasheets.md)) and **renders**
  ([visualization.md](docs/conventions/visualization.md)) are advisory; they replace neither locks nor DRC.
- **Wiring and netlist changes:** never call a connection right from its pins alone. For each path, list every
  resistor with its value, including the far end's series resistor (the receiver's, on a MIDI DIN), compute the
  current or voltage it implies with the assumptions stated, compare with the project's own spec and design notes
  (`spec/`, `hardware/`), and confirm the real holes or strips against the harness. Then run HEA
  ([hea.md](docs/conventions/hea.md)) on that variant before calling it fine. A part that "works" is not a
  spec check.

## Commands

`npm run hwb -- --help` prints the CLI; `npm run --silent ops` prints every CLI/MCP operation.

```bash
npm run dev                 # http://localhost:5173/ → /app/ (desk at /desk/)
npm test                    # vitest; test:all adds the long 6502 suite
npm run typecheck           # src + scripts + tests
npm run format              # prettier; format:check in CI
npm run build && npm run serve
npm run lvs -- circuits/breadboard-debug.yaml
npm run compile -- circuits/foo.yaml -o agent-out/foo.breadboard.json
npm run hwb -- validate|context|status|prime <project-dir>
npm run mcp                 # stdio MCP server (config: .mcp.json.example)
```

## Netlist YAML (breadborder syntax)

- Files in `circuits/*.yaml`: holes (`30f`, `top+12`), `parts`, `nets`, optional `placement` / `wires`. Omit
  both to run the automatic solver; LVS then checks the real geometry. Declare every unused pin in
  `unconnected` (`PICO.*` wildcards work).
- `hwb parts` lists the part types. Compile rejects a type that has no desk part.
- `pico-h` compiles to desk `def: pico` and runs real firmware: MicroPython in `part.data`, or a `.uf2` loaded
  for the session. `usbPower: false` lets an external 5 V supply on VBUS run it.
- **Desk-pinned** files (`meta.layout: desk`) hold a layout that a person made: change `parts`/`nets` only,
  keep `placement`/`wires`, and sign with `hwb desk commit`.
- `meta.layout: netlist` or `meta.desk: skip` marks a PCB-only variant: no desk, no geometry LVS.

## Harness and MCP

- One registry, `src/harness/operations/`, declares every operation (schema, annotations, safe paths, logging,
  handler). `scripts/hwb.ts` and `scripts/hwb-mcp.ts` are thin adapters: add an operation in the registry, then
  run `npm run --silent ops > docs/workbench/mcp-tools.md`.
- A mutating project operation logs one `tool.run` event to `<project>/events/tool.jsonl`. Reads and dry runs
  do not log.
- Parsed files from `src/harness/file-cache.ts` are shared: `structuredClone` before you edit one.
