---
name: hardware-pcb-layout
description: >-
  Agent-driven PCB layout and fab for HWB Scene 6: EasyEDA Pro MCP/CLI greenfield
  or existing-board sync, DRC, Gerber export, manifest hashing, JLC fab CSV.
---

# PCB layout & fab (Scene 6)

Use with **hardware-eda-sync** for EasyEDA guardrails (`easyeda-cli.mjs`, full FS access).

## Start

1. `hwb pcb plan` → read `spec/pcb-plan.md`
2. `hwb schematic emit` must be **ready**
3. `hwb pcb emit` → copy readiness into your plan
4. Workspace **PCB page** → **Copy agent prompt** (greenfield vs existing PCB)
5. **HEA pre-layout reference loop:** `hwb hea status --project <dir> --variant <id>` → run the
   HEA schematic review audit before placing/routing; before fab/order run the HEA `pcb-dfm-jlcpcb`
   audit. Follow `docs/conventions/hea.md`, save reports under `reports/hea/`, and iterate until HEA
   findings are fixed or explicitly waived.

## Fab-check gate (mandatory, KiCad)

DRC compares the board with the netlist. It cannot see a wrong netlist, a wrong footprint or a wrong
dimension. `hwb pcb fab-check` compares the board with the datasheets. Full reference:
[docs/conventions/fab-check.md](../../../docs/conventions/fab-check.md).

1. **Before placement**, write `spec/fab-constraints/<variant>.yaml` from the datasheet PDFs, with file
   and page for each value. Drawings are often image-only: render the page
   (`pdftoppm -r 200 -png`) and look at it. Never read a constraint from the layout.
2. Run `hwb pcb fab-check --variant <id> --project <dir>` after each placement or routing change, and
   with `--bundle <dir>` on the folder that will be uploaded.
3. Fix findings. A waiver is a human decision with a name and a reason.
4. Ask for an **independent review** before you call a board ready to order: another agent or a person
   derives pins, axes, openings and CPL again from the PDFs and the bundle. You do not sign off your own board.

Work that has gone wrong before:

- **Generated schematics:** give each pin its real type (`power_in`, `output`, …). All-`passive` pins, or
  a script that puts a no-connect on every open pin, make ERC pass always. Remove one ground pin and see
  ERC fail once.
- **Custom footprints:** origin at the pad centroid, and pin-1 mark and outline on the silkscreen. Take
  every pad and hole from the drawing into `land_patterns`, and check for each dimension if it runs between
  centres or edges. A slot has round ends: make it longer than a square hole for a flat leg. If one
  dimension of a copied footprint was wrong, check all the others too.
- **Connectors:** find the mating face in the drawing and check that it faces out of the board edge. A
  render with an idealised model proves nothing.
- **Shafts and LEDs:** take the axis from the drawing, measured from the pins, not from the body. Check
  which end pin is counter-clockwise.
- **Capacitors:** place each one with its IC and pin. Do not let a packer group them by value.
- **Package change (THT → SMD, 1206 → 0603):** recalculate power, pinout, heights and thermal relief. Nothing
  stays "verified" from the previous variant.
- **Any later edit** (via, label, part moved to fix DRC): run the gate again.

## EasyEDA loop (easyeda-mcp)

- Install/register EasyEDA Pro + **EasyEDA Pro MCP** (`--mcp stdio`) alongside **hardware-workbench**
  MCP (and optionally the VLab extension for read/DRC helpers) via
  [docs/workbench/agent-setup.md](../../../docs/workbench/agent-setup.md)
- Always drive EasyEDA via `node scripts/easyeda-cli.mjs` with **full filesystem access**, use
  absolute forward-slash paths, and **close headless sessions** (`session close --session <id>`)
- `doctor` → `open --path <abs>.eprj3 --headless true` → `invoke` recipes under
  `docs/workbench/easyeda-invoke/` (README lists each with purpose/usage). Official-CLI fallbacks
  for the VLab bridge gaps are runnable there: `sync-schematic-to-pcb.mjs`,
  `create-board-outline.mjs`, `place-align-components.mjs`, `auto-route-pcb.mjs`,
  `pcb-3d-preview.mjs`. `jlc-library-footprints.mjs` gives the JLC library pads, pin names and CPL rotation
  offset of the ordered parts, also for KiCad boards
- Iterate place/route → **PCB DRC** until clean; record `pcb.drc` in manifest
- Verify the **real 2D/3D/export state** (not just VLab placement summaries): polygon board
  outlines vs component Y signs can disagree, and VLab placement reports can report the opposite
  sign / units (mil vs mm). Use `pcb-3d-preview.mjs` (`openPcb3DPreview` +
  `getCurrentRenderedAreaImage`) or official CLI exports to confirm parts sit inside the board;
  check DRC `Clearance`/outline errors and connectivity separately (unrouted = `General` connection
  errors even when placement looks fine).
- **PCB edits change the BOM:** create a new variant-scoped BOM revision
  (`hwb bom new-revision --variant <id> --reason ...`) for any part/footprint/DNP/LCSC change and
  link it in `eda/manifest.yaml` (`variants.<id>.pcb.bom_revision` / `schematic.bom_revision`).
- Export Gerber + pick-place (MCP `discover` + `call`); **`hwb pcb export-sync`** into `pcb/versions/<revision>/`
- `hwb bom export --vendor jlcpcb --revision <bom-rev>`
- Log decisions + `events/tool.jsonl`; human **G7** before fab order

## KiCad / SKiDL (PRODUCT)

Adapter-specific PCB sources; same manifest + `pcb/versions/` export hashing pattern. Install KiCad
(`kicad-cli`), SKiDL and optional `kicad-mcp-pro` using
[docs/workbench/agent-setup.md](../../../docs/workbench/agent-setup.md); import netlists with
`hwb adapter kicad-import`, run `kicad-cli` DRC/exports, then hash with `hwb pcb export-sync`.

**Headless `pcbnew` Python scripts (KiCad 10 bundle pitfalls):**

- End **every** `pcbnew` script that creates or loads a board (even if it only places
  parts, assigns nets, adds zones, reads geometry, or calls `SaveBoard()`; no `Remove()`
  needed) with a flushed `os._exit(0)` instead of normal interpreter teardown: KiCad's
  bundled SWIG bindings (swig#3600, SWIG 4.1.1–4.5.1) leave SWIG type capsules whose GC
  traversal crashes in `Py_FinalizeEx` (`SIGSEGV`, exit 139) **after** `SaveBoard()`
  already succeeded. Append:
  `import os as _os, sys as _sys; _sys.stdout.flush(); _sys.stderr.flush(); _os._exit(0)`
- Never call `zone.GetFilledPolysList(layer)` unless
  `zone.HasFilledPolysForLayer(layer)` is true; otherwise KiCad throws
  `std::out_of_range` across SWIG, which aborts the process (`SIGABRT`).
- For Blender/Cycles on Apple Silicon: keep `cycles.device='CPU'` (headless-safe
  default) or set `CYCLES_METAL_DISABLE_BINARY_ARCHIVES=1` before rendering to
  avoid the Metal binary-archive compiler crash.

## Layout rules checklist (pre-route and pre-fab)

A schematic can be electrically correct while the physical layout is wrong. Before routing and
again before fab, check every item below; load the matching HEA skill under
`docs/workbench/hea/skills/` and fix or explicitly waive findings in `reports/hea/`.

1. **Reference planes:** Never route a signal across a split/gap in its reference plane. Check
   every signal trace against the plane directly underneath it; add return-stitching vias at
   unavoidable layer changes. (`high-speed-and-routing`)
2. **Decoupling placement:** Place each decoupling capacitor as close as possible to its IC power
   pin, with short, wide traces/pour and the GND via close to the capacitor pad, with 0.5 mm or more
   between the via ring and any SMD pad where there is room (0.2 mm minimum). Limit: 5 mm
   pad to pad for logic, 10 mm for optocouplers, unless the datasheet asks for less; it goes in
   `decoupling` of the constraints file.
   (`power-tree-and-thermal`)
3. **Antenna keep-out:** Enforce the datasheet keep-out zone on **all** layers — no copper,
   traces, components, mounting screws/metal, or silkscreen under or near the antenna.
   (`rf-antenna-and-wireless`)
4. **Power sizing:** Size every power trace and via for the maximum current plus a safety margin
   (IPC-2152 / `hwb hea calc ampacity`); use copper pours for high-current paths and multiple
   parallel vias for layer changes. (`power-tree-and-thermal`)
5. **Differential pairs:** Keep controlled impedance, a continuous reference plane, matched trace
   lengths, and no stubs; route as pairs and check skew. (`high-speed-and-routing`)
6. **Switching regulator hot loops:** Minimize the area of the input-capacitor → switch → diode/SW
   → ground loop; place the input capacitor close to the regulator and follow the manufacturer's
   recommended layout. (`power-gan-sic-and-switched-mode`, `power-tree-and-thermal`)
7. **Ground stitching vias:** Stitch ground planes together along board edges, around high-speed
   traces and RF/antenna feeds, and at high-speed layer transitions. (`high-speed-and-routing`,
   `rf-antenna-and-wireless`)
8. **Board-edge keepout for high-speed traces:** Keep fast/edge-rate signals away from the board
   edge — roughly 3–5× the trace-to-reference-plane dielectric height — and prefer inner layers
   where the stackup allows. (`high-speed-and-routing`)
9. **Thermal paths:** Give hot components (regulators, power stages) sufficient copper area and a
   thermal-via array per the datasheet; verify junction temperature (`hwb hea calc thermal-tj`).
   (`power-tree-and-thermal`)
10. **Test points:** Provide accessible copper test pads for every power rail, communication bus,
    programming interface, and key debug signal, and on both sides of every isolator. Hand-built
    boards: plated 1.0 mm holes (`TP1`…, `TestPoint_THTPad_D2.0mm_Drill1.0mm`), signal name printed on
    both sides, grouped, with a GND of the same domain in each group. They stay out of the YAML and
    the BOM; the gate reports a rail without one (`FAB_TEST_POINT`). For production ICT follow the
    single-sided bottom-access, pad-geometry, pitch, and tooling-hole rules in `design-for-testability-dft`.
11. **Standoffs:** Keep tracks and vias 3.9 mm away from an M3 hole centre (metal standoff, 5.5 mm hex).
12. **Via-in-pad:** Avoid placing vias inside component pads (solder wicks into the via → weak
    joints). If via-in-pad is unavoidable, specify **filled and capped** vias and budget for the
    extra fab cost. (`pcb-dfm-jlcpcb`)

## Faceplate / panel stack-up & alignment gate (mandatory)

Before routing/ordering any design with a faceplate, panel or enclosure front:

- Open the actual datasheet for **every** through-panel/under-panel part (switches, pots, jacks, DC
  jack, LEDs/light pipes, standoffs/screws). Record body/shoulder height above PCB, bushing/thread
  height + diameter + panel thickness max, panel cutout nominal/tolerance, shaft/actuator length.
- Do the stack arithmetic explicitly: `PCB top + standoff = faceplate bottom`; compare every body
  height against faceplate bottom, bushing thread/nut engagement above faceplate top, and shaft
  protrusion for the selected knob. Never shrink standoffs without re-doing this check.
- Verify hole/notch tolerances against the vendor drawing and check labels/labels at arm's length.
- Treat the front panel as a product surface: prefer mirrored/symmetric placement around the
  centerline, matching actuator/knob families, intentional LED/button/switch grouping, and
  breathing room from top-edge I/O. Do not accept accidental asymmetry on the top render.
- Propagate any layout/faceplate/stack change through PCB + faceplate + BOM revision + fab +
  schematic/docs + HEA + visualization, then re-run DRC/strict routing/validate and commit.
  Canonical checklist: `docs/conventions/panel-faceplate.md`.

## Do not

- Launch EasyEDA from a sandboxed shell
- Overwrite schematic from YAML when mode is **existing PCB**
- Claim fab-ready without hashed exports in `eda/manifest.yaml`, a passing `fab-check --bundle` and an
  independent review
- Pass `--waive-fab-check` on your own decision
- Report custom/verify/online/missing footprints in prose — always use Markdown bullet points
  (one bullet per group/ref with refs, footprint, status, required action)
- Edit an old BOM revision or leave a PCB-derived BOM change unlinked — make a new variant revision
