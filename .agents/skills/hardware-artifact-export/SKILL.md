---
name: hardware-artifact-export
description: >-
  Export a clean, order-ready hardware project artifact bundle (JLCPCB Gerbers/drill/DRC/previews,
  SMT BOM + JLC-format CPL, DigiKey/external sourcing CSVs, firmware, docs/renders, KiCad source,
  README, SHA-256 checksums) using Hardware Workbench CLI/MCP commands and EDA CLIs. Use when the
  user asks to export project artifacts, build an order package, refresh the Downloads bundle, or
  package a variant for fabrication/assembly.
---

# Artifact / order-package export

This skill is the canonical workflow for exporting a hardware project variant as a clean order
package (e.g. `~/Downloads/<name>/`). **Do not create project-local custom export CLIs as the source
of truth** — drive it through HWB CLI/MCP operations and the project's EDA adapter/CLI, with project
documents as source of truth. Use the MCP tools when available (`hwb_validate`, `hwb_context`,
`hwb_status`, `hwb_prime`, `hwb_pcb_emit`, `hwb_bom_export`, `hwb_pcb_export_sync`,
`hwb_footprints_check`, `hwb_hea_status`, `hwb_visualization_sync`, `hwb_log`) or the equivalent
`npm --prefix <hardware-workbench> run hwb -- <command>` CLI.

## Read first

- Project `AGENTS.md`, `hwb.yaml`, `eda/manifest.yaml`, current variant/BOM pointer.
- Relevant skills: `hardware-workbench` (gates/traceability), `hardware-eda-sync` (EDA adapters/exports),
  `hardware-bom-order` (revisions/exports/orders), `hardware-pcb-layout` (layout checks),
  `hardware-engineering-assistant` (HEA electrical/DFM gates), `hardware-product-visualization`
  (3D renders), `hardware-datasheet`/`hardware-pin-bridge` if evidence changed.
- Current JLCPCB stock rule in project `AGENTS.md`: default SMT assembly is JLCPCB; every SMD LCSC
  must have sufficient **JLCPCB assembly stock** (not just LCSC catalog stock) at export/order.

## Workflow

### 1. Resolve project state (CLI/MCP)

```bash
HWB="npm --prefix /absolute/path/to/hardware-workbench run --silent hwb --"
$HWB context <project>            # cold resume: variant/BOM/manifest/open gates
$HWB validate <project>           # must be 0 errors / 0 warnings
$HWB status <project>
$HWB hea status --variant <id> --project <project>
```

From `eda/manifest.yaml` pick the variant; confirm `project_dir`, schematic/PCB sources, faceplate
source, `schematic.bom_revision` and `pcb.bom_revision`, and the variant-scoped BOM revision
(`bom/variants/<variant>/current.yaml`). If the board/parts changed since the last order, follow
`hardware-bom-order`: create a **new** BOM revision with `hwb bom new-revision` (never overwrite an
old revision), update the manifest links, and review with `hwb bom diff`.

### 2. Preflight gates (fail closed)

```bash
$HWB footprints check --variant <id> --project <project>
$HWB pcb emit --variant <id> --project <project>   # schematic/manifest/fab readiness report
$HWB pcb fab-check --variant <id> --project <project>   # KiCad: board against datasheet constraints
```

`fab-check` needs `spec/fab-constraints/<variant>.yaml`
([docs/conventions/fab-check.md](../../../docs/conventions/fab-check.md)). If the file is missing, write
it from the datasheets first; do not export without it. Reports and "verified" notes of another variant
do not count for this one.

Also run the adapter's DRC on main board + faceplate (for KiCad: `kicad-cli pcb drc --format json`
and `-o <txt>`), require **0 violations / 0 unconnected**, and verify strict 45° routing with
`pcbnew` if the board requires it (0 non-45°/non-orthogonal track segments). Verify HEA
electrical-audit + DFM reports are present/current under `reports/hea/` (iterate or explicitly waiver
findings before exporting). Stop and report if any gate fails.

### 3. Refresh project artifacts with HWB / EDA CLI

Keep project `pcb/versions/<variant>/` and `bom/variants/<variant>/exports/` current first; then copy
to the clean bundle. Use the **manifest's declared export keys/paths** where present.

**KiCad adapter** (paths from `manifest.variants.<variant>.pcb`):

- Regenerate Gerbers/drill for main + faceplate with `kicad-cli pcb export gerbers` (full layer set:
  `F.Cu,B.Cu,F.Paste,B.Paste,F.Silkscreen,B.Silkscreen,F.Mask,B.Mask,Edge.Cuts` for main; faceplate
  includes empty `F.Cu,B.Cu,F.Mask,B.Mask` + `F/B.Silkscreen,Edge.Cuts`) and
  `pcb export drill --format excellon --excellon-units mm --generate-report`.
- Pack **one ZIP per board with Gerbers and drill files together**. JLC takes one file per board, and a
  separate drill ZIP gets forgotten. Leave the drill map and report out of the ZIP.
- Generate DRC txt/json, `pcb export stats`, PDF previews (`F.Cu,F.Silkscreen,Edge.Cuts`; bottom
  `B.Cu,F.Silkscreen,Edge.Cuts`; faceplate `Edge.Cuts,F.Silkscreen`) + PNG previews.
- Generate position files: `pcb export pos --format csv --units mm --side both` (all) and
  `--smd-only` (SMT raw). Build the **JLC-format SMT CPL**: header exactly
  `Designator,Mid X,Mid Y,Layer,Rotation`, one row per SMD ref, `Layer=T`. Never upload the raw
  KiCad-header CSV as the JLC CPL.
  - **Position** = centre of the pads, not the footprint origin. They differ on custom footprints.
  - **Rotation** = KiCad rotation + offset of that footprint, normalized 0–360. JLC uses the 0° direction
    of its own library footprint for the ordered LCSC part. Calculate the offset with
    [jlc-library-footprints.mjs](../../../docs/workbench/easyeda-invoke/jlc-library-footprints.mjs) and
    record it with its source in `rotation_confirmed`. Do not use offset tables from the web or from another
    project: they were wrong by 90° for a gull-wing SMD-6 optocoupler. The same recipe prints the
    library pin names; compare them with the netlist.
- Register/re-hash project exports and manifest with
  `hwb pcb export-sync --revision <rev> --file <abs>:<kind> [...] --variant <id> --project <project>`
  (or MCP `hwb_pcb_export_sync`), then update `pcb.bom_revision` and `schematic.bom_revision` in
  `eda/manifest.yaml` if the BOM revision changed. Write the DRC result in `pcb.drc` only now: syncing a new
  revision clears the old one. Run `hwb validate`.

**BOM / sourcing exports:**

- `hwb bom export --vendor digikey --variant <id> --revision <rev> --project <project>` (MCP
  `hwb_bom_export`) produces the immutable DigiKey CSV under `bom/variants/<variant>/exports/`.
- Build the clean JLC SMT BOM from the BOM revision + SMT CPL refs: one row per BOM item, all refs in
  the CPL, every ref covered exactly once, columns `Comment,Designator,Footprint,LCSC Part #,Quantity`.
  Verify every SMD row has an LCSC code and **live JLCPCB assembly stock** for the order quantity
  (including minimum placement/loss allowance; prefer Basic). Record stock-check date/counts in a
  stock report under `reports/hea/` and BOM notes; if short, select a stocked equivalent with the
  same value/package/spec — if the package changes, rework footprint/DRC/Gerbers/CPL/BOM together.
- External/THT/mechanical list = BOM items not in SMT CPL and not PCB/board itself. Export a complete
  DigiKey/external parts CSV (refs, qty, manufacturer, MPN, verified DigiKey PN where known,
  description, sourcing notes), a DigiKey-stocked subset + simple upload CSV, and an
  other-supplier CSV for pots/generic hardware. Do not guess supplier SKUs; verify or leave a note.
- Save `full-bom-<rev>.csv` alongside project BOM exports.

**Firmware / docs / renders / source:**

- Copy firmware sketch + README + compiled hex (if present) from the project firmware directory.
- Copy current schematic PDF, HEA reports, verification/audio/stock reports, specs/ordering guide,
  and current 3D renders/previews from `reports/`. If board/faceplate geometry changed, re-render
  first via `hardware-product-visualization` + `hwb visualization status/sync`; never present stale
  renders as current.
- Copy current main board + faceplate `.kicad_pcb`/`.kicad_pro` to source folder.

### 4. Build the clean output bundle

Use a clean directory structure under `~/Downloads/<name>/` (replace an old bundle only when the user
asks; keep only current-revision files, no obsolete rev filenames):

```
01_JLCPCB_PCB/          main + faceplate Gerber/drill ZIPs, DRC txt/json, drill reports, stats,
                        PDF/PNG previews
02_JLCPCB_SMT/          JLC SMT BOM + JLC-format CPL, raw CPL reference, coverage check,
                        SMT README, stock verification report
03_DIGIKEY_AND_EXTERNAL/ complete external list, verified DigiKey subset + upload CSVs,
                        other-supplier pots/hardware, checklist, full BOM, full DigiKey CSV
04_FIRMWARE/            sketch, README, hex/
05_DOCS_AND_RENDERS/    schematic PDF, renders/comparison, verification/HEA/audio/stock reports,
                        specs & ordering guide
06_KICAD_SOURCE/        current main/faceplate .kicad_pcb/.kicad_pro
README_ORDERING.md      variant/BOM rev, folder map, step-by-step order steps, verification summary
CHECKSUMS.sha256        SHA-256 of every file in the bundle
```

Generate `JLC_SMT_COVERAGE_CHECK.txt` (counts of CPL refs, BOM lines/refs, 0 missing LCSC, 0 ref
mismatches, CPL header/rotation note) and verify its counts programmatically. Write
`CHECKSUMS.sha256` last with relative paths (`hash  ./relpath`) and verify with
`shasum -a 256 -c CHECKSUMS.sha256`.

### 5. Verify & log

- `hwb pcb fab-check --variant <id> --project <project> --bundle <bundle>` → 0 errors, and no check
  `not-run`. Run it last, on the folder that will be uploaded: it compares CPL, ZIPs, BOM and sources
  with the project. Any later re-export needs it again.
- Ask for an independent review of the bundle (another agent or a person, starting from the PDFs and
  the exported files). Report its verdict, also when it is HOLD.
- `shasum -a 256 -c CHECKSUMS.sha256` → all OK; confirm file count and no stale old-rev files. This
  proves only that files are unchanged.
- `hwb validate <project>` → 0 errors/0 warnings; manifest hashes match; deliverables listed.
- Log the export decision/session with `hwb log decision --topic <variant>.artifact-export
  --decision "..." --refs ...` (or MCP `hwb_log`) and note stock-check/3D-render state and any
  pending human gates (physical fit, bench, flash).
- Commit project changes (manifest/exports/docs/specs) per the project's git convention; do not
  commit machine-local `~/Downloads` bundles unless the project tracks them.

## Pitfalls

- Exporting stale project exports/manifest hashes instead of regenerating and `export-sync`ing.
- Leaving out-of-stock or non-LCSC SMD lines in the JLC SMT BOM; treating LCSC catalog stock as
  JLCPCB assembly stock.
- Uploading a raw KiCad CPL, footprint-origin positions, or rotation offsets without evidence.
- A coverage check that compares reference names only: it passed with 8 parts 5 mm off their pads.
- An order README that does not name the drill data, solder mask colour and surface finish, or gives no
  list of pin-1 positions for the JLC placement preview.
- Including THT/headers/Nano/relay or the passive faceplate in JLC SMT BOM/CPL.
- Forgetting mechanical quantities (knobs, standoffs, screws, light pipes, nuts, dual-gang pot) or
  ignoring the mandatory external-parts list; assuming DigiKey stocks every Alpha pot/hardware item.
- Copying stale 3D renders/previews after a board or faceplate layout change.
- Mixing revisions in the bundle, or deleting old files without updating checksums/manifest.
