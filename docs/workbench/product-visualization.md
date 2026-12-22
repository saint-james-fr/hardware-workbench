# Product visualization recipe — Blender + Cycles (headless)

Reference implementation of the `blender` visualization adapter, extracted from the `dub-multi-fx`
v4-single product-render experiment.

## 1. Prerequisites

- Verified schematic/PCB/fab artifacts (EDA adapter ready, DRC clean for the revision you render).
- Free **Blender** (4.5+/5.x) installed locally; `hwb visualization status --smoke` verifies
  executable, `--version`, and a tiny headless `import bpy` probe.
- `kicad-cli` for KiCad projects: `kicad-cli pcb export glb` can export the board, components,
  silkscreen/soldermask, copper zones/tracks/pads as GLB for Blender import.
- Prefer `device: cpu` for headless macOS/CI. Metal Cycles can crash in some headless builds; CPU is
  slower but deterministic. If GPU works on your machine, opt in via `device: gpu`.

## 2. Export board assets

```bash
kicad-cli pcb export glb \
  --output visualization/assets/main-board.glb \
  --include-tracks --include-pads --include-zones --include-silkscreen --include-soldermask \
  path/to/project.kicad_pcb
kicad-cli pcb export glb --output visualization/assets/faceplate.glb \
  --include-silkscreen path/to/faceplate.kicad_pcb
```

Check units/bounds in Blender (`kicad-cli` GLB is metres, board top z≈0, components +z). GLB
materials may swap board vs silk roles or look flat under studio lights; verify and override per
object/material slot, not only by material name (name suffixes change with import order).

## 3. Scene recipe (proven practice)

- Model missing mechanical parts procedurally or from datasheet dimensions: knobs (Ø12 mm typical
  D-shaft), pot bodies/shafts, 1/4in jacks, DC barrel jack, footswitch/TAP actuators, LED lenses,
  hex standoffs, screw heads. Note they are visualization approximations, not vendor CAD.
- Place faceplate at **board top + standoff height** (e.g. 1.6 mm PCB + 10 mm standoffs ⇒ faceplate
  bottom 11.6 mm, top 13.1/13.2 mm in metres). Measure actual GLB bounds instead of assuming.
- Use flat shading on flat PCB/faceplate meshes to avoid triangulation shading artifacts; use AgX
  view transform + softbox area lights at metre-scale power (~1–4 W, not 40+ W) and dark studio floor.
- Keep knobs/faceplate in a parent rig (`FaceplateRig`) for exploded views; add LED emissive lenses
  and small point lights; use 12 mm knobs / Ø7.5 mm pot holes / Ø12.5 mm switch cutouts / Ø3.5 mm
  LED holes / Ø3.4 mm M3 corner clearance for assembly tolerance (verify real parts).
- Render hero 3/4, exploded sandwich, top-down faceplate, and a detail; save `.blend` + scripts.
- Save working previews under a variant-scoped folder (`visualization/renders/<variant>/` or the
  variant's `meta.visualization.output_dir`) so unsynced drafts link to that variant in the
  Renders gallery; shared `visualization/renders/` files are project-wide.
- Use `hwb visualization sync` to hash outputs into `visualization/versions/<variant>/<revision>/`
  and record them in `visualization/manifest.yaml` → `variants.<variant>` (`--variant` must match
  an existing circuit variant; revisions are immutable — use a new `--revision` for changes).
- Review renders in the workspace **Renders** page (`/workspace/?page=renders`): synced manifest
  exports, hash mismatches/missing files and unsynced drafts under `visualization/renders/` appear
  in one gallery with a lightbox; **This variant** filters strictly to that variant while
  project-wide renders/drafts appear under **All variants**.

## 4. Review loop

Use renders as a **product/UX review instrument**: check **symmetry/alignment** (mirrored
TAP/BYPASS-style controls, aligned rows/columns, intentional LED/button grouping), knob/label
collision, jack spacing and plug clearance, button styles/heights through the faceplate, cutout
tolerances and LED visibility; feed findings back into the PCB/faceplate and re-render.

Before building the scene, complete the **datasheet stack-up proof** in
`docs/conventions/panel-faceplate.md`: body/shoulder height above PCB, bushing/thread length +
panel thickness max + cutout tolerance, shaft/knob protrusion, jack/DC/LED/light-pipe/standoff
heights, and exact stack arithmetic. Never lower standoffs without checking the tallest body.
Renders never replace datasheet dimensions,
DRC, or human fit validation.
