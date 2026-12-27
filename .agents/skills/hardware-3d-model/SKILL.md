---
name: hardware-3d-model
description: >-
  Close 3D and simulation model gaps flagged by `hwb bredbord audit` (3D_GAP /
  SIM_MODEL_GAP): triage, research real CAD/STEP/photos/datasheet dimensions,
  model or convert a high-quality mesh, attach it under assets/parts/ with a
  provenance manifest, and get human validation when precision/fit matters.
  Use for specific/mechanical/precision/custom parts, not generic shared DIPs
  or passives. A 3D-printed case or stand is `hardware-enclosure`.
---

# Hardware 3D modeling workflow

**Trigger:** `hwb bredbord audit --project <dir>` reports `3D_GAP` or `SIM_MODEL_GAP` (also surfaced
when the user asks for better visuals/higher-fidelity desk or an enclosure shell). Run audit again
after attaching assets; `3D_ASSET_OK` does not mean human-validated.

**Default stance:** basic ICs and parts sharing a catalog design (DIP op-amps/logic/delay ICs,
axial resistors, ceramic/electrolytic caps, diodes, TO-92 transistors, 5 mm LEDs, basic regulators)
**do not need custom models** — the catalog generic model is enough. **Specific, mechanical,
precision, and high-quality parts are encouraged**: model those when visual accuracy/fit matters.
No in-app mesh pipeline or automatic CAD conversion is built into HWB; this is agent work.

## 1. Triage (`3D_GAP` priority)

| Priority | Examples | Action |
| --- | --- | --- |
| **high** | Enclosure (`1590B`, `125B`, `1590N1`, …) shell/drilling fit; custom modules/breakouts; unknown/missing part defs; precision mechanical parts where dimensions drive fit | Source/model a simplified or high-fidelity asset from traceable dimensions |
| **medium** | Off-board/panel jacks (1/4 in TRS/mono, 3.5 mm, DIN-5) using the catalog placeholder box/barrel; connector-specific panel fit | Source the real connector drawing (Switchcraft 112BX/111X, Neutrik, Cliff, …) and model or attach a shared type asset |
| **low / skip** | Shared DIP chips, passives, LEDs, basic regulators, already-detailed catalog models (`pico`, `nano`, `lcd-1602`, `pot`, switches, `tlp-optocoupler` BOB, `b0505s`) | No custom model required; note why if asked |

`SIM_MODEL_GAP` is **non-blocking**: optional research/datasheet-based simulator model proposal
(`src/engine/sim`) for unmodelled parts (e.g. `LM78L05`, `TL072CP`, `OPA2134PA`, `PT2399`). Report
it, and only invest in a sim model when signal-path fidelity matters; do not confuse it with 3D work.

## 2. Research (record provenance as you go)

Search for the real part before modeling:

- Manufacturer CAD/STEP/3D downloads and drawings: Hammond (enclosures), Switchcraft/Neutrik/Cliff
  (jacks), SparkFun/Pololu/Adafruit (breakouts/modules), TI/STMicroelectronics/PTC (IC packages).
- LCSC/EasyEDA component models (e.g. `easyeda2kicad` / LCSC `C`-number exports).
- Datasheet dimension figures/land patterns and vendor mechanical drawings.
- Wikimedia Commons or product photos for **visual reference only** (silhouette/proportions/material
  breakup) — do not infer critical dimensions from a perspective photo.
- Record source URL, license/attribution, author/modeler and access date for every asset.

## 3. Model / convert (real dimensions, mm, clean mesh)

- Extract real dimensions; **never invent mechanical dimensions** — cite the source (datasheet page,
  drawing, CAD file). If a dimension is approximate, say so in manifest `notes`.
- Use **millimetres**; set origin/placement to the mating datum (e.g. board/seating plane, pin
  datum, panel face) and pin/connector positions where relevant. Note origin/scale in the manifest.
- Adapt/convert vendor STEP/GLB with available CLI tools (e.g. Blender background, FreeCADCmd,
  `gltf-transform`, MeshLab); keep material groups (metal/plastic/PCB) and a sensible polygon count
  for the Three.js desk (simplify high-poly CAD, preserve silhouette and mounting features).
- If no online model exists, model procedurally from datasheet orthographic drawings/measured
  product references with high fidelity; prefer simple primitives/rounded boxes over noisy scans.

## 4. Attach + manifest

Place the asset under the project:

- Per-ref: `assets/parts/<ref>.glb` (e.g. `assets/parts/J1.glb`, `assets/parts/X1.glb`)
- Type-shared: `assets/parts/<type>.glb` (e.g. `assets/parts/jack-6.35mm.glb`)
- Enclosure: `assets/parts/enclosure-<model>.glb` (e.g. `assets/parts/enclosure-1590b.glb`)

Then update `assets/parts/manifest.yaml` (see `docs/conventions/3d-models.md` and the template):

```yaml
assets:
  - id: enclosure-1590b
    path: assets/parts/enclosure-1590b.glb
    ref: ENCLOSURE.1590B
    type: enclosure
    source_url: https://www.hammfg.com/...      # cite the real source
    license: CC-BY-4.0                         # attribution/license as required
    dimensions_mm: [112, 60.5, 31]
    units: mm
    origin: center-bottom
    scale: 1.0
    sha256: <64-hex digest of the .glb>
    modeler: agent
    date: 2026-12-19
    validated_by_human: false
    notes: simplified shell from manufacturer drawing; mounting holes omitted
```

Record the work in project JSONL (append-only): a `decisions/log.jsonl` entry for material model
choices, and `events/session.jsonl`/`events/tool.jsonl` entries for the audit/modeling/attachment
run (source links, conversion commands, hashes). If a logged command wrapper such as `hwb log`
exists in your environment use it; otherwise append records matching
`docs/conventions/jsonl-events.md`.

## 4b. Product renders (optional)

For finished-product renders / exploded views / product-UX review with free headless Blender+Cycles, use the `hardware-product-visualization` skill and `docs/conventions/visualization.md`; keep asset provenance rules here (`visualization/assets/` vs `assets/parts/`).

## 5. Re-audit + human validation

- Run `hwb bredbord audit --project <dir> --dry-run` (or archive a new report with `--out`), verify
  the `3D_GAP` clears and `3D_ASSET_OK` / manifest findings look right.
- **Human validates** when precision/fit matters (enclosure, panel jacks, mechanical mounting).
  Only a human sets `validated_by_human: true` (or locks/attaches evidence); never claim validated
  or measured without human confirmation. Leave `validated_by_human: false` until then.
- Do not edit another lane's files or run `git add`/commit from the modeling workflow unless asked.

## Hard rules

- **Basic ICs/shared designs do not need custom models; specific/precision/high-quality parts are
  encouraged.** Do not spend time modeling every resistor or DIP chip.
- **No invented dimensions.** Cite datasheet/drawing/CAD source; visual photos only validate shape.
- **No in-app mesh pipeline.** Assets live in the project tree; the desk consumes catalog models
  today and project assets are the provenance/attachment target.
- **Provenance is part of the asset**: source URL, license/attribution, dimensions, sha256, origin/
  scale, modeler/date, human validation status.
