---
name: hardware-product-visualization
description: >-
  Plan, build and iterate a free headless Blender + Cycles product-visualization
  pipeline for a hardware project: check Blender pre-requirements, export KiCad
  GLB assets, author a deterministic scene/render script, use renders for
  product/UX review, and sync hashed outputs into the project.
---

# Hardware product visualization (Blender + Cycles)

Use when a project needs polished product renders, an exploded assembly, panel/label review, or
render-driven product/UX feedback. Free Blender + Cycles headless is the default; HWB does not bundle
Blender or an in-app mesh/render editor. This is separate from the EDA adapters (KiCad/EasyEDA) and
from the desk's Three.js visualization.

## 0. Pre-requirements

- Free **Blender** (4.5+/5.x): `brew install --cask blender` (macOS) or blender.org; verify with
  `blender --version`.
- Project `hwb.yaml`:
  ```yaml
  visualization:
    adapter: blender
    project_dir: visualization
    output_dir: visualization/renders
    renderer: cycles
    device: cpu   # headless-safe default; opt into gpu only after a successful test
  ```
- Run `hwb visualization status --project <dir> --smoke`; fix missing Blender/path before rendering.
- For KiCad projects: `kicad-cli pcb export glb` for main board + faceplate (see
  `docs/workbench/product-visualization.md` and `docs/conventions/visualization.md`).
- Do not edit `hwb.yaml`/BOM/PCB just to make a render; if the render reveals a layout/UX issue,
  follow the hardware iteration/workflow rules and record decisions.

## 1. Plan before building

- Confirm target deliverables (hero, exploded, top faceplate, detail, optional animation) and the
  revision/variant to render.
- Confirm **physical assumptions with datasheets first** (never eyeball a render): for every
  through-panel/under-panel component record body/shoulder height, bushing/thread length + panel
  thickness max + cutout tolerance, shaft/actuator length, and exact `PCB top + standoff = faceplate
  bottom` stack arithmetic. Check body clearance, nut/thread engagement and knob shaft protrusion;
  verify faceplate hole tolerances against the vendor drawing. See
  `docs/conventions/panel-faceplate.md`.
- Before/after rendering, review **product alignment & symmetry**: mirrored controls at equal inset
  and Y around the centerline, matching switch/knob families, deliberate LED/button grouping, and
  label/knob/notch clearance. Renders + top faceplate view are product/UX review artifacts; reject
  accidental asymmetry or cramped top-edge I/O.
- **Light softly.** Default to one large soft key light, weak fills and matte plastics and mask (roughness 0.6 or more, no
  clear coat), with no lamp mirrored in the board. Strong highlights and shiny plastic look artificial and hide the labels.
- Never overwrite a finished picture. Give a new series its own file names.
- Record material/placement/style choices in `decisions/log.jsonl` when they affect product/UX.

## 2. Export and prepare assets

- Export GLBs from the verified EDA revision into `visualization/assets/` with the exact KiCad
  command/path recorded in `visualization/README.md`.
- Import into Blender headless (`blender -b --python <script>`) and inspect bounds/units/materials
  first (`inspect_glb.py`-style probe). GLB is metres; know which axis is up and board top offset.
- Check whether the GLB swapped board/silk material roles by object vertex count/z-span; override
  `slot.material` directly on mesh objects (material-name remapping alone can miss/swap roles).
- Model simplified missing mechanical hardware from traceable dimensions (knobs, jacks, buttons,
  standoffs, LEDs). Label approximations clearly; never claim vendor CAD fidelity without source.

## 3. Build deterministic scene script

- One Python script per project under `visualization/scripts/`; supports modes (`hero`,
  `exploded`, `top`, `detail`, previews) and saves `.blend` + PNGs to a variant-scoped working
  folder (`visualization/renders/<variant>/` or the variant's `meta.visualization.output_dir`) so
  the Renders gallery links unsynced drafts to that variant; shared `visualization/renders/*.png`
  drafts are project-wide and appear only under **All variants**.
- Use a `FaceplateRig` parent empty for exploded views; place faceplate at exact stack height
  (PCB thickness + standoff + faceplate thickness); use flat shading for flat board meshes; AgX
  Medium High Contrast; studio floor + 4 softboxes at metre-scale energies (1–4 W); DOF f/8–10.
- Test one low-res preview (`preview` mode, 16–24 samples) before final renders (48–72 samples,
  CPU) so geometry/material mistakes are cheap to catch.
- Known macOS/Blender issue: Cycles **Metal** can crash in headless mode; force CPU if so and
  document it. Never run GUI; everything works via `blender -b --python`.

## 4. Review the render like a product designer

- Check label/knob overlap, pot row spacing, knob diameter, jack/DC spacing and plug exit clearance,
  switch/button similarity and side placement, faceplate cutout tolerances, LED visibility, stack
  height, and standoff/screw access. Explicitly check **symmetry/alignment**: left/right mirrored
  controls, aligned rows/columns, intentional LED grouping, and balanced top-I/O breathing room.
- Separate **visualization approximations** (custom caps/jacks) from **physical BOM parts**; ask the
  user when a real part/UX choice is material (use focused QCM rounds, recommendation default).
- Feed approved layout/UX changes back into PCB/faceplate/BOM/routing/DRC and re-render from the
  new verified revision. Renders are advisory, never replace DRC/datasheet/human fit validation.

## 5. Sync outputs into the project

```bash
hwb visualization status --project <dir> --variant <id> --json
hwb visualization sync --project <dir> --variant <id> --revision <id> \
  --file /abs/path/visualization/renders/hero.png:hero
```

- `--variant <id>` must match an existing `circuits/<id>.yaml`; sync writes
  `visualization/versions/<variant>/<revision>/` and `manifest.yaml` → `variants.<id>` and
  auto-logs `tool.run`. Omit `--variant` only for project-wide renders.
- Revisions are immutable: re-syncing identical content is an idempotent no-op, while changed
  content/extra files/duplicate `destName`/`kind` under an existing revision is rejected — bump
  `--revision`. Fix `VISUALIZATION_RENDER_VARIANT_MISMATCH`/`VISUALIZATION_MANIFEST_UNKNOWN_VARIANT`
  warnings from `hwb validate` before handoff.
- Commit only project-approved outputs per the project's git policy; keep scripts/README/scene as
  source. Run `hwb validate` after syncing; resolve hash mismatches/missing files before handoff.
- Project docs: `visualization/README.md` (how to reproduce, asset provenance, caveats) and link
  final renders in project notes/specs.
