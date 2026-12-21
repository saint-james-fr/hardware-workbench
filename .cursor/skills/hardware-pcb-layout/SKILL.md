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
  `pcb-3d-preview.mjs`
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

- End scripts that modified a loaded board (`board.Remove(...)` etc.) with a flushed
  `os._exit(0)` instead of normal interpreter teardown: KiCad's bundled SWIG
  bindings (swig#3600, SWIG 4.1.1–4.5.1) unbalance the SWIG capsule refcount on
  `Remove()` and crash in `Py_FinalizeEx` GC (`SIGSEGV`, exit 139) **after**
  `SaveBoard()` already succeeded.
- Never call `zone.GetFilledPolysList(layer)` unless
  `zone.HasFilledPolysForLayer(layer)` is true; otherwise KiCad throws
  `std::out_of_range` across SWIG, which aborts the process (`SIGABRT`).
- For Blender/Cycles on Apple Silicon: keep `cycles.device='CPU'` (headless-safe
  default) or set `CYCLES_METAL_DISABLE_BINARY_ARCHIVES=1` before rendering to
  avoid the Metal binary-archive compiler crash.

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
- Claim fab-ready without hashed exports in `eda/manifest.yaml`
- Report custom/verify/online/missing footprints in prose — always use Markdown bullet points
  (one bullet per group/ref with refs, footprint, status, required action)
- Edit an old BOM revision or leave a PCB-derived BOM change unlinked — make a new variant revision
