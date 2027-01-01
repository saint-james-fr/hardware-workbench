---
name: hardware-eda-sync
description: >-
  Drive the EDA adapter of a hardware project: EasyEDA Pro CLI/MCP, KiCad or SKiDL. Use to open or
  create `.eprj3` projects, wire schematics, import KiCad netlists, record exports in
  `eda/manifest.yaml`, and before any EasyEDA command.
---

# EDA sync

`hwb.yaml` names the adapters (`adapters.schematic`, `adapters.pcb`) and a variant can override them in
`meta.eda`. Use the named adapter; the YAML netlist and LVS stay the source of truth with every one.
Adapter matrix, import mapping and `schematic emit` statuses:
[docs/conventions/adapters.md](../../../docs/conventions/adapters.md). Installation, MCP registration and
smoke tests: [docs/workbench/agent-setup.md](../../../docs/workbench/agent-setup.md).

Paths and commands are relative to the **workbench repo** (`visualizer.repo` in `hwb.yaml`); from a project
repo, use the `hwb_*` MCP tools or `npm --prefix <workbench repo> run hwb -- …` with absolute paths.

## EasyEDA Pro CLI/MCP

**HARD RULE — never launch EasyEDA from a sandboxed shell.** EasyEDA Pro must write its own user data (`~/Documents/EasyEDA-Pro/` — logs, database, libraries, projects — and `~/.config/EasyEDA-Pro/`). Running its CLI from a workspace-write / file-sandboxed shell makes Electron pop the **"File Permission Denied"** dialog inside EasyEDA.

- **Use the wrapper:** `node scripts/easyeda-cli.mjs <easyeda-pro args...>` run with **full filesystem access**. It preflights write access to the two user-data dirs, refuses with instructions *before* starting EasyEDA if access is missing, and strips `ELECTRON_RUN_AS_NODE`/`LCEDA_RUN_AS_NODE`. Never run the raw binary in a sandbox to "test if it works".
- If calling the binary directly, it must be outside a sandbox, with both env vars unset:
  `env -u ELECTRON_RUN_AS_NODE -u LCEDA_RUN_AS_NODE /Applications/EasyEDA-Pro.app/Contents/MacOS/EasyEDA-Pro <cmd>`.
- Tested with EasyEDA Pro v4.1.128 on macOS.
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

## PCB

Layout, fab-check and export are in the `hardware-pcb-layout` skill. EasyEDA's saved PCB can omit
`preferenceConfig`/`display` fields on generated records: patch them minimally so that `format validate`
passes, then verify again headless. A netlist export is empty until the placed parts went through
**Convert to PCB**.

## KiCad / SKiDL

- The built-in path is `kicad-cli` + `hwb adapter kicad-import` + `hwb pcb export-sync`; a KiCad MCP server
  is optional.
- Import: `hwb adapter kicad-import --file board.net --mapping mapping.json --out circuits/board.yaml`. Only
  plain `R`/`C`/`LED`/`D` designators map by themselves; every other part needs a mapping entry, or it is
  skipped with a warning. In a mapping, `pins` translates chip pins to package pads; `unconnected` is already
  in package pads and is not translated.
- **Generated `.kicad_sch`:** use real pin types (`power_in`, `output`, `passive` only for passives) and set a
  no-connect flag only for pins in the YAML `unconnected` list. Otherwise ERC cannot fail
  (`FAB_ERC_VACUOUS`). Schematic parity proves nothing about the netlist that both sides came from.
- **Before `hwb pcb export-sync`** of Gerber, drill or CPL files: `hwb pcb fab-check --variant <id>` must
  pass, and `--variant` is required in a project with variants. A new export of the same file replaces its
  hash in the manifest. Record `pcb.drc` after the sync: a new revision clears the old result.
- Order URLs and the DRC sign-off stay with a person.
