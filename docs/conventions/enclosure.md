# 3D-printed enclosure (optional)

A case, tray, stand or bracket for **one circuit variant**, made as code with [build123d](https://build123d.readthedocs.io)
and checked against that variant's own board. Projects without an `enclosure` block in `hwb.yaml` are not affected:
no finding, no missing file. In a project that uses it, a variant without a spec is not a gap either.

## Files

| Path | What |
| --- | --- |
| `hwb.yaml` → `enclosure` | Turns the adapter on; printer profile |
| `spec/enclosures/<variant>.yaml` | Sizes from the datasheets, parts to print, waivers |
| `mechanical/<name>.py` | Only for `kind: script`: the project's own model |
| `mechanical/versions/<variant>/<revision>/` | A revision that passed: `<part>.step`, `.stl`, `.3mf`, `assembly.glb`, `report.json`. Never edited |
| `mechanical/manifest.yaml` | Current revision and SHA-256 of each file, per variant |
| `mechanical/drafts/<variant>/` | The last build that failed, to look at. Ignored by git |

The board and the faceplate come from `eda/manifest.yaml` (KiCad only). Connector edges and openings come from
`edge_connectors` in `spec/fab-constraints/<variant>.yaml` ([fab-check.md](./fab-check.md)): they are not repeated.

## Commands

```bash
npm run enclosure:setup          # once per computer: Python environment in scripts/enclosure/.venv
npm run hwb -- enclosure status --variant <id> [--project <dir>] [--json]
npm run hwb -- enclosure build --variant <id> --revision <id> [--dry-run] [--project <dir>] [--json]
npm run hwb -- enclosure check --variant <id> [--revision <id>] [--project <dir>] [--json]
```

- `build` makes the parts, exports them, then checks the files **read back from disk**. It keeps a revision only when
  the check passes.
- `check` runs the same check on a kept revision, against today's board and sizes.
- `status` and the Enclosure page compare hashes only. They run no CAD.

## `hwb.yaml`

```yaml
enclosure:
  adapter: build123d        # none (default) | build123d
  project_dir: mechanical   # default; inside the project, never locks/
  # python_path: /path/to/python   # another environment that has build123d
  printer:
    name: Generic 256 mm printer
    simulated: true         # no real printer yet: the profile only sets the limits of the check
    bed_mm: [256, 256, 256]
    nozzle_mm: 0.4
    layer_mm: 0.2
    material: PETG          # PLA | PETG | ABS | ASA
```

## `spec/enclosures/<variant>.yaml`

Millimetres in the frame of the KiCad footprint at rotation 0, as in `spec/fab-constraints`: x right, y down.
z goes up from the component side of the board. `envelopes` and `plugs` are keyed by footprint name or by ref; the
ref wins. Every size has a `source`: the drawing and its page.

```yaml
version: 1
variant: my-pcb-v1
stack: { standoff_mm: 16, source: 'BOM ST1-ST4: M3 standoff 16 mm' }   # board to faceplate
lifts:                      # parts on sockets: KiCad draws them flat on the board
  A1: { mm: 8.5, source: 'header drawing p.1' }
envelopes:                  # parts without a 3D model in KiCad
  My_Pot_Footprint:
    solids:
      - { box: [-5.7, -0.5, 0, 5.7, 12.5, 8.2] }        # x0 y0 z0 x1 y1 z1
      - { from: [0, 7, 8.2], to: [0, 7, 25], d: 6 }     # cylinder: shaft
    source: 'drawing p.2'
plugs:                      # one per connector in edge_connectors
  My_Jack_Footprint: { axis_mm: 3, size_mm: 10, source: 'usual moulded plug', assumed: true }
no_height:                  # really flat, with the reason
  LOGO1: 'copper only'
parts:
  tray:
    kind: tray
    screw: { d_mm: 3, head_d_mm: 5.6, length_mm: 8, engagement_mm: 4, source: 'BOM SC5-SC8' }
  # stand: { kind: script, script: mechanical/stand.py, role: separate, params: { angle_deg: 12 } }
limits: { clearance_mm: 0.3, bridge_mm: 10 }
waivers: []                 # { code, ref, reason, by }: written by a person
```

**`kind: tray`** options, with defaults: `wall_mm` 2.4, `floor_mm` 2.4, `gap_mm` 0.5 (board to wall), `opening_gap_mm`
0.4, `post_height_mm` 6, `post_d_mm` 10, `wall_top_mm` (level with the faceplate), `min_pillar_mm` 4. Openings reach
the top of the wall, so the board goes straight in. Neighbours of one connector type less than 20 mm apart share one opening:
a row of jacks stays free.

**`kind: script`** runs `build(scene, params)` from a Python file under `mechanical/`. `scene` has the board (`pcb`),
the `components`, the `plugs` and the `face`; z = 0 is the underside of the board. It returns one build123d solid. The
file runs as code on this computer: read a script you did not write first. MCP file writes cannot reach `mechanical/`.

**`role: fitted`** (default) must let the board go in from above and the plugs reach their connectors. **`separate`** (stand,
travel case) must only clear everything.

## Check codes

| Code | Fails when |
| --- | --- |
| `ENC_SPEC_MISSING`, `ENC_SPEC_INVALID` | No spec for this variant, or a wrong field, ref or footprint name |
| `ENC_SOURCE_MISSING` | Board, faceplate, fab constraints or script not found |
| `ENC_SIZE_MISSING` | A part has no 3D model and no envelope, or its model is absent from the exported STEP |
| `ENC_PLUG_MISSING` | An edge connector has no plug size |
| `ENC_CLASH`, `ENC_CLEARANCE` | The printed part cuts a component or a board, or comes closer than `clearance_mm` |
| `ENC_STACK` | A component does not fit under the faceplate |
| `ENC_PLUG_BLOCKED` | The plug cannot reach its connector |
| `ENC_ASSEMBLY` | The board cannot go in from above |
| `ENC_SCREW` | A mounting hole is blocked or the screw does not hold |
| `ENC_WALL`, `ENC_BED`, `ENC_OVERHANG` | Too thin for the nozzle, too large for the bed, or a bridge longer than `bridge_mm` |
| `ENC_SOLID`, `ENC_MESH` | Not one closed solid, or the STL differs from the STEP |
| `ENC_EXPORT_MISSING`, `ENC_EXPORT_CHANGED` | A kept file is gone or was edited |
| `ENC_STALE` | The board, the sizes or the printer changed after the build (a warning in `hwb validate`) |
| `ENC_PLUG_ASSUMED` | Warning: a plug size has no drawing. Measure the real plug |

## What the check does not prove

- **The print.** Sizes are nominal; plastic shrinks and corners swell. A person first prints one corner with a post and an
  opening, and tries the screw, the board and the plug.
- **Print time, supports, strength, heat.** No slicer runs. The weight is for solid plastic, an upper bound.
- **The datasheet reading.** A wrong size in the spec gives a wrong pass. Someone other than its author reviews it.

Only a person waives a finding, and an enclosure never replaces the stack-up proof of
[panel-faceplate.md](./panel-faceplate.md).
