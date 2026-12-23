# EasyEDA Pro invoke recipes (agent reference)

Use with `hardware-eda-sync` / `hardware-pcb-layout` skills. Always:

1. `node scripts/easyeda-cli.mjs doctor` (connected: true)
2. `open --path <abs>/eda/<project>/<project>.eprj3 --headless true`
3. `invoke --session <id> --code-file <recipe.mjs>`
4. `session close --session <id>` for headless sessions you opened

API discovery (installed client is authoritative):

```bash
node scripts/easyeda-cli.mjs doc api --class-name DMT_Pcb
node scripts/easyeda-cli.mjs doc api --class-name DMT_Schematic
```

## Recipes in this folder

| File | Purpose |
| --- | --- |
| [run-pcb-drc.mjs](./run-pcb-drc.mjs) | Run PCB DRC; log summary for manifest `pcb.drc` |
| [export-gerber-hint.mjs](./export-gerber-hint.mjs) | Comments-only checklist for Gerber/pick-place CLI export paths |
| [sync-schematic-to-pcb.mjs](./sync-schematic-to-pcb.mjs) | Force whole-schematic → PCB sync with `importChanges(schUuid, true)` and verify component-ref/net parity (never trust active-page bridge summaries) |
| [create-board-outline.mjs](./create-board-outline.mjs) | Create rectangular board outline with `pcb_MathPolygon.createPolygon` + `pcb_PrimitivePolyline.create` on layer 11; handles mm/mil + `ySign` flip |
| [place-align-components.mjs](./place-align-components.mjs) | Scripted placement via `pcb_PrimitiveComponent.modify` in native mil with Y-sign handling; verifies actual canvas containment vs bridge report + optional 3D render |
| [auto-route-pcb.mjs](./auto-route-pcb.mjs) | Auto-routing job (`startAutoRouting` → `getAutoJobStatus` → `getAutoJobLog`), checks `log.result.traces`, strict DRC after completion, warns on 0 traces / pin outside outline |
| [pcb-3d-preview.mjs](./pcb-3d-preview.mjs) | Open PCB 3D preview, set camera framing around board center, capture rendered area image as dataURL |
| [jlc-library-footprints.mjs](./jlc-library-footprints.mjs) | Pad centres and pin names of the JLC/LCSC library part (`lcsc` ids) and the calculated CPL rotation offset against KiCad pads (`board`); evidence for `rotation_confirmed` and pinout checks. Needs no project: `open --headless true` |

Usage: open the project headless, then invoke the recipe with its optional JSON `--args`. Always go
through `scripts/easyeda-cli.mjs`: EasyEDA runs a code file as a function body and rejects `export`,
so the wrapper unwraps these ES modules and passes `{ eda, args }` to `run()`:

```bash
node scripts/easyeda-cli.mjs open --path <abs>/eda/<project>/<project>.eprj3 --headless true
node scripts/easyeda-cli.mjs invoke --session <id> \
  --args '{"outline": {"width": 100, "height": 80}}' --code-file docs/workbench/easyeda-invoke/create-board-outline.mjs
node scripts/easyeda-cli.mjs session close --session <id>
```

Each recipe also exports its pure helpers (conversion, command construction, parity/result
classification, camera framing) so they are unit-tested without launching EasyEDA in
`tests/easyeda-recipes.test.ts`. Agents should copy/adapt these per project; never edit `.epcb2`
on disk while the GUI has the project open.

## Known VLab EasyEDA MCP bridge gaps (learned on Clocker E2, 2026-12-19)

Use VLab MCP for read/inspect/DRC/netclass/export work; use the official CLI API below when a
mutation is listed as broken. Always verify the actual canvas/3D state, not just bridge summaries.
Executable fallbacks live in this folder (run them via `node scripts/easyeda-cli.mjs invoke ...`).

- **Schematic → PCB sync / compare (`syncToPcb`, `createPcbFromSchematic`, `compare_schematic_pcb`)**
  is **active-schematic-page scoped**. On multipage schematics the preview/compare only sees the
  active sheet (e.g. 26 of 60 parts). The extension calls `pcb_Document.importChanges()` without
  `force`; in GUI/headless it returns `true` when the confirmation flow starts, not when changes
  are applied (bridge can report `applied` while PCB stays 0 components). **Fallback:** run
  [sync-schematic-to-pcb.mjs](./sync-schematic-to-pcb.mjs), which calls official CLI
  `pcb_Document.importChanges(<schematicUuid>, true)` (force mode, waits, re-reads whole-schematic
  vs PCB components/nets). Verify whole-schematic parity via pad-net/netlist, not page-scoped
  compare.
- **Board outline (`prepare_board_outline`)** fails confirmation with
  `Cannot read properties of undefined (reading 'primitiveId')`: extension creates outline with
  `pcb_PrimitiveLine.create`, but EasyEDA requires `pcb_PrimitivePolyline` on layer 11 for the board
  outline. **Fallback:** run [create-board-outline.mjs](./create-board-outline.mjs), which uses
  official CLI `pcb_MathPolygon.createPolygon(['R', x, y, width, height, 0, 0])` +
  `pcb_PrimitivePolyline.create('', 11, poly, lineWidth, false)`.
  - PCB native coordinates are **mil** (footprint pad pitch 2.54 mm = 100); VLab bridge reports
    raw values labelled "mm" in several tools (outline, airwires, lengths) — convert with `/39.37`.
  - **Y-axis sign trap:** a polygon source rectangle `['R', 0, 0, W, H, 0, 0]` and components
    created with positive Y land on opposite sides of the actual canvas/3D scene. VLab's board
    outline bounds and placement report can also use the opposite sign: they may say 60/60 placed
    while 3D shows components off-board, or 60/60 unplaced after aligning all parts on the board.
    Align components to the outline (negate Y via `ySign: -1` or create the matching flipped
    outline), then **verify in the 2D/3D view or export**, not by the placement report alone.
- **Auto-layout (`prepare_pcb_layout`) can hang**: observed 45 s timeout with `status: unknown`,
  lockHeld true, 0 components moved, and a stuck mutation lock (`mutation_busy`) that blocks later
  VLab mutations; no MCP tool resets it (extension reload required). Prefer scripted placement via
  official CLI `pcb_PrimitiveComponent.modify` (or a working manual layout) and keep VLab for
  reads. Executable recipe: [place-align-components.mjs](./place-align-components.mjs) (native
  mil, `ySign` flip, actual primitive-containment verification, optional 3D render).
- **Auto-routing:** VLab `prepare_pcb_routing` is blocked while a mutation lock is held. Official
  CLI job model (`pcb_Document.startAutoRouting` → `getAutoJobStatus` → `getAutoJobLog`) returns
  progress and does not block; check `log.result.traces` — it can complete 100% with 0 traces and
  warnings like "pin is outside the board outline" if outline units/orientation are mismatched.
  Once the board outline and components are Y-aligned, the same job model routes successfully
  (Clocker E2 v2: `startAutoRouting({optimization:1,cornerStyle:0,existingPrimitiveMode:"remove"})`
  → routability 1.0, 221 traces / 37 vias, native DRC 0/0, 0 airwires); read back tracks/vias and
  run strict DRC after completion. Executable recipe:
  [auto-route-pcb.mjs](./auto-route-pcb.mjs).
- **3D preview / screenshots:** official CLI `dmt_EditorControl.openPcb3DPreview()` +
  `pcb_3DPreview.getEngineInfo/getCamera/setCamera` + `getCurrentRenderedAreaImage(tabId)`
  (returns Blob → FileReader dataURL) works for real 3D verification/screenshots. A 3D preview
  update from a saved outline may need a project reload; default camera may not frame a flipped
  outline — set the camera explicitly around the board center. Executable recipe:
  [pcb-3d-preview.mjs](./pcb-3d-preview.mjs).

## Manifest after exports

Prefer `hwb pcb export-sync --revision <id> --file <abs-export.zip>:gerber` to copy blobs into `pcb/versions/` and append sha256 rows to `eda/manifest.yaml`.
