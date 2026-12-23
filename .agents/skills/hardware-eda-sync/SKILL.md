---
name: hardware-eda-sync
description: >-
  Drive pluggable EDA adapters from a hardware project: EasyEDA Pro MCP/CLI (PROOF) and
  KiCad/SKiDL alternates. Use for opening/creating .eprj3 projects, recording evidence,
  validating formats, syncing EDA artifacts, and respecting git policy.
---

# EDA sync & PROOF adapter

`hwb.yaml` names the adapters (`adapters.schematic`, `adapters.pcb`). For **my-project PROOF** the adapter is **`easyeda-mcp`**; KiCad/SKiDL are PRODUCT alternates. Bredbord/LVS stays YAML-first regardless of EDA editor.

**Install / register the tools first:** [docs/workbench/agent-setup.md](../../../docs/workbench/agent-setup.md)
covers the `hardware-workbench` MCP, EasyEDA Pro desktop + official CLI/MCP (`--mcp stdio`), the optional
VLab EasyEDA Pro MCP extension (`@vlabsoftware/easyeda-pro-mcp` + `easyeda_mcp_bridge.eext`), and
KiCad / SKiDL / optional `kicad-mcp-pro` installation, configuration, verification and troubleshooting.

## EasyEDA Pro CLI/MCP (this Mac)

**HARD RULE — never launch EasyEDA from a sandboxed shell.** EasyEDA Pro must write its own user data (`~/Documents/EasyEDA-Pro/` — logs, database, libraries, projects — and `~/.config/EasyEDA-Pro/`). Running its CLI from a workspace-write / file-sandboxed shell makes Electron pop the **"File Permission Denied"** dialog inside EasyEDA. That is always our fault, never the user's.

- **Use the wrapper:** `node scripts/easyeda-cli.mjs <easyeda-pro args...>` run with **full filesystem access** (e.g. DSH `sandbox_permissions: "danger-full-access"`). It preflights write access to the two user-data dirs, refuses with instructions *before* starting EasyEDA if access is missing, and strips `ELECTRON_RUN_AS_NODE`/`LCEDA_RUN_AS_NODE`. Never run the raw binary in a sandbox to "test if it works".
- If calling the binary directly, it must be outside a sandbox, with both env vars unset:
  `env -u ELECTRON_RUN_AS_NODE -u LCEDA_RUN_AS_NODE /Applications/EasyEDA-Pro.app/Contents/MacOS/EasyEDA-Pro <cmd>`.
- Binary: `/Applications/EasyEDA-Pro.app/Contents/MacOS/EasyEDA-Pro` (v4.1.128.eafc08c8 tested).
- If `ELECTRON_RUN_AS_NODE=1` is inherited, Electron runs as plain `node` and treats `doctor` as a JS file (`MODULE_NOT_FOUND` / node help) — the wrapper removes it.
- Check bridge first: `doctor` → `{"ok":true,"value":{"connected":true,"bridgeVersion":...}}`.
- Correct flags for the common commands: `open --path <ABSOLUTE path to .eprj3> --headless true`, `invoke --session <id> --code-file <file>`, `format validate --file <absolute project file>`, `session close --session <id>`. Use absolute forward-slash paths (relative `open --path` has returned `notLoaded` before).
- Discover commands/API from the installed client, don't assume:
  `--help`, `open --help`, `doc api --class-name DMT_Project ...`, `doc format`.
- **Folder project layout:** project root `eda/<name>/` containing index `<name>.eprj3` + `sch/` + `pcb/` (and optional `panel/`).
  - Open: `--path eda/my-project/my-project.eprj3` with `--headless true` for CLI work.
  - `hwb.yaml` / `eda/manifest.yaml` use `project_dir: eda/my-project`; `.gitignore` ignores `eda/*/` under `git_policy: ignore` while manifest stays tracked.
- Use documented editor APIs via `invoke --session <id> --code-file <file>` (e.g. `eda.dmt_Project.createProject`, `createBoard`, `modifyBoardName`, `dmt_Schematic`, `dmt_Pcb`, `dmt_Panel`).
- **Close the headless sessions you opened** (`session close --session <id>`), leave the user's GUI session untouched.
- Validate generated source files: `EasyEDA-Pro format validate --file eda/.../P1.esch2` and `.epcb2`; warnings like missing CANVAS are expected for minimal generated docs, errors are not.
- **Schematic wiring: net labels always (PO decision).** Do not route long point-to-point wires. Place parts on a readable grid and give each connected pin a short stub/net-label with the exact YAML net name; one canonical name per net; power/ground via named net labels/flags. EasyEDA API: `sch_PrimitiveWire.create([[x,y,stubX,stubY]], '<NET>')`; optional `sch_PrimitiveComponent.createNetFlag('Power'|'Ground','<NET>',x,y)`. Verify net-label names + pin counts against the circuit YAML netlist and log parity in `events/tool.jsonl`.
- `hwb validate` checks `eda/manifest.yaml` project_dir/git_policy consistency and each `exports` row (`ts`, `kind`, `path`, 64-hex `sha256`, path inside repo, on-disk hash match; missing artifacts warn).
- P2.1 wrappers: `hwb schematic plan` prints `spec/schematic-plan.md`; `hwb schematic emit` is a thin readiness report over adapter/project/index/manifest; `hwb schematic explain --net <net> --ref <ref>` is file-based over circuits/locks/datasheets with citations; `hwb bredbord audit` builds a structured report from current files.
- Log every meaningful command/response (`doctor`, create/open, format validate, exports) in `events/tool.jsonl` and update `eda/manifest.yaml` (`last_opened_session`, `bridge_version`, exports hashes).
- Do not edit `.eprj3` files on disk while the editor has the project open unless using its sync-aware API/CLI.
- **VLab EasyEDA MCP bridge gaps — use the tested official-CLI recipes in
  `docs/workbench/easyeda-invoke/`** (see its README): `sync-schematic-to-pcb.mjs` (force
  `importChanges(schUuid, true)` + whole-schematic component/net parity; active-page bridge compare is
  incomplete), `create-board-outline.mjs` (`pcb_MathPolygon.createPolygon` +
  `pcb_PrimitivePolyline.create` layer 11, native mil, `ySign` flip), `place-align-components.mjs`
  (scripted `pcb_PrimitiveComponent.modify`, verify actual canvas containment + 3D render, not bridge
  placement summaries), `auto-route-pcb.mjs` (job model, checks `log.result.traces`, strict DRC
  after; warns on 0 traces / pin outside outline), `jlc-library-footprints.mjs` (JLC library
  pads, pin names and CPL rotation offset of the ordered parts), `pcb-3d-preview.mjs` (framed
  `openPcb3DPreview` + `getCurrentRenderedAreaImage`). VLab auto-layout can hang and leave a stuck
  mutation lock; native PCB coordinates are mil while VLab often labels them mm; polygon outlines
  and positive-Y components can be on opposite Y signs. Always use
  `node scripts/easyeda-cli.mjs` with full filesystem access, close headless sessions, and verify
  real canvas/3D/export state.
  VLab extension/server install and `easyeda_doctor` checks live in
  [docs/workbench/agent-setup.md](../../../docs/workbench/agent-setup.md); VLab is optional for
  read/inspect/DRC/context use, while official CLI recipes are authoritative for mutations.

## PCB layout (Scene 6)

- Use **`hardware-pcb-layout`** skill + `hwb pcb plan|emit|export-sync` / MCP `hwb_pcb_*`.
- Workspace **PCB page** copies a handoff prompt (greenfield vs existing `.epcb2`); invoke recipes: `docs/workbench/easyeda-invoke/README.md`.
- **HEA is the reference** for pre-layout and pre-fab checks: `hwb hea status --project <dir> --variant <id>`, follow `docs/conventions/hea.md`, iterate on findings, and keep reports under `reports/hea/`.
- **Footprint reporting rule:** when reporting custom / verify / online / missing footprints, always use Markdown bullet points (one bullet per group/ref with refs, footprint, status, required action).
- **BOM ↔ PCB variant link:** PCB edits that change parts/footprints/DNP/LCSC substitutions require a new variant-scoped BOM revision (`hwb bom new-revision --variant <id> --reason ...`) and `eda/manifest.yaml` links (`schematic.bom_revision` / `pcb.bom_revision`); validate checks the links exist and warns if stale.

## Schematic/PCB evidence status (my-project)

- Done: EasyEDA folder scaffold + **proof-only schematic P1 populated** from `circuits/prototype-v1.yaml` (28 library symbols + 83 net labels across 25 nets, format validate 0 errors, net-label names/counts exactly match prototype netlist, reopened/readback verified; manifest links schematic↔BOM rev D). **DS-1 accepted proof-only topology for v1 PROOF** (production deferred to PRODUCT/rev-2).
- W1.4 done: EasyEDA JLCEDA netlist export corroborates exact 25-net/83-pin parity (requires `Convert to PCB` on placed parts — otherwise components export empty), schematic DRC 0 errors/1 expected warning (single-pin LPF1_OUT), live `CLK_O` explain with PT2399 p.3 citation, artifacts + sha256 in `eda/manifest.yaml`/`events/tool.jsonl`.
- W1.5 done: proof-only PCB routed (28 footprints, 2-layer 101.6x58.42 mm, 215 copper segments, DRC 0 errors/0 warnings), Gerber zip + pick-and-place + DRC report in `pcb/versions/2026-12-18-proof-v1/` with sha256 in `eda/manifest.yaml`/`events/tool.jsonl`, JLC fab CSV from BOM rev D, **DS-2(b) `eda.git_policy: track` applied and tag `hwb/proof/v1`**. Note: EasyEDA's saved PCB omits `preferenceConfig`/`display` fields on 5 generated records — patch minimally for format validate then re-verify headless.

## KiCad / SKiDL alternates

- **Install/register:** install KiCad (`kicad-cli` on PATH or Settings -> Local toolchain), optionally
  create a SKiDL venv (`pip install skidl`) or register third-party `kicad-mcp-pro` (start
  `readonly`); step-by-step commands and configs are in
  [docs/workbench/agent-setup.md](../../../docs/workbench/agent-setup.md). The built-in HWB path is
  `kicad-cli` + `hwb adapter kicad-import` + `hwb pcb export-sync`; a KiCad MCP server is optional.
- **P2.5 adapter depth / P2.6 grounding fixture:** `hwb adapter list` shows the matrix (`easyeda-mcp` PROOF; `kicad`/`skidl` PRODUCT; `import-only` reader). Generic KiCad/SKiDL import: `hwb adapter kicad-import --file board.net --mapping mapping.json --out circuits/board.yaml` (SKiDL `N$N` NC nets → `unconnected`, anchored passive auto-map only for `R\d+`/`C\d+`/`LED\d+`/`D\d+` so `RV1`/`CN1`/`DC1`/`RN1` warn unless mapped, warn/skip unmapped parts; `pins` maps chip/SOIC pins to breakout/DIP pins; `unconnected` lists package pads already in DIP numbering and is NOT remapped). Mapping JSON accepts `{ byRef, byPart }` or a flat ref/part-keyed object via `parseImportMapping` in `src/harness/adapters.ts`; `doc.meta` is `{ adapter: 'kicad-import', warnings: <count>, unmapped_refs: [...] }` with detailed warnings in `result.warnings`/`unmappedRefs`. Clocker's `scripts/kicad-net-to-bredbord-yaml.mts` stays the project-specific mapping example; TLP2355 BOB-13655 lesson is regression-pinned in `tests/tlp2355-grounding.test.ts` (source `hardware/perfboard/composants.md`; DS-3 cannot catch correct keys with swapped function values — datasheet/human review still required). `schematic emit` is honest for all adapters: requires `eda/manifest.yaml` with matching `adapter`; kicad/skidl/import-only need no EasyEDA `.eprj3` (and report `indexPath: null`/`indexExists: false`), while a declared schematic page/source must exist on disk (`missing-manifest`/`adapter-mismatch`/`missing-source` otherwise). `schematic explain --block <name>` matches circuit block/meta.block/name or part block/group and rejects unknown blocks.
- **Generated `.kicad_sch`:** use real pin types (`power_in`, `output`, `passive` only for passives) and set a
  no-connect flag only for pins in the YAML `unconnected` list. Otherwise ERC cannot fail
  (`FAB_ERC_VACUOUS`). Schematic parity proves nothing about the netlist that both sides came from.
- **Before `hwb pcb export-sync`** of Gerber, drill or CPL files: `hwb pcb fab-check --variant <id>` must
  pass, and `--variant` is required in a project with variants. A new export of the same file replaces its
  hash in the manifest.
- Keep them adapter-driven (PRODUCT: Clocker-style). Don't force KiCad on EasyEDA-first projects or vice versa.
- Commit exports/artifacts per platform conventions; keep human gates on order URLs and DRC/sign-off.
