# Modules & breakout adapters (`modules/`)

**Optional folder:** `modules/<id>.yaml` records a breakout board, adapter, or module footprint
and its **pad → leg map** — the middle layer of the three-layer grounding rule:

1. **Chip pinout** — datasheet pin table + human lock (`datasheets/`, `locks/`).
2. **Breakout map** — adapter pad → DIP leg/header (`modules/<id>.yaml`).
3. **Netlist** — board-facing legs/refs (`circuits/*.yaml`).

Never collapse these layers: a chip's SO-6 pin numbers are not the adapter's DIP leg numbers.

Create a record when a project uses a breakout/module that changes pin landing or package
(e.g. SOIC→DIP adapter, SOT-23→DIP, castellated module, SIP DC-DC converter). Straight DIP parts
that plug directly into the board do not need a module record.

Declare the strategy on the variant (or project default) and link mounted refs:

```yaml
# hwb.yaml project default or circuits/<variant>.yaml meta.assembly
meta:
  build_medium: perfboard      # override the project pcb default for a mixed repo
  assembly:
    smd: breakout              # direct | breakout | mixed
    breakouts: [bob-13655]     # modules/<id>.yaml records used by this variant
parts:
  U3:
    type: tlp-optocoupler
    part: TLP2355
    module: bob-13655          # ref is mounted on that carrier; netlist pins are carrier legs
```

`meta.assembly` / `meta.build_medium` are validated per variant (`VARIANT_ASSEMBLY_*`,
`VARIANT_BUILD_MEDIUM_INVALID`, `ASSEMBLY_BREAKOUT_MISSING`, `CIRCUIT_MODULE_INVALID`,
`CIRCUIT_MODULE_MISSING`). PCB-only variants use direct SMD footprints in
`spec/footprint-assignments.yaml` without breakout rows; breadboard/perfboard variants may carry
SMD parts on adapters with `kind: breakout` BOM rows + module records. The chip pinout
(`locks/`/datasheets), module pad→leg map, and netlist remain three separate layers; structured
chip-pin→pad landing maps are a later enhancement (currently notes/evidence).

## Shape

```yaml
id: bob-13655
name: SparkFun BOB-13655 SOIC-8 to DIP-8 adapter
mpn: BOB-13655
package: DIP-8          # board-facing package
footprint: BOB-13655    # layout/3D footprint label
bom_ref: BOB1           # BOM line covering the adapter (see bom.md)
pads:                   # breakout pad → board-facing leg (or { nc: true })
  "1": { leg: 1 }
  "2": { leg: 2 }
  # ...
  "9": { nc: true }     # optional: explicitly unconnected pad
dimensions_mm:          # mechanical / 3D fit
  length: 10.4
  width: 9.8
  pcb_thickness: 1.2    # optional
source:                 # evidence for the pad → leg map
  - type: vendor-schematic
    url: https://cdn.sparkfun.com/datasheets/BreakoutBoards/SparkFun_SOIC8-DIP-Adapter_v11.pdf
    note: Adapter pad N connects to DIP leg N (1:1)
  - type: project-note
    path: hardware/perfboard/composants.md
lock: locks/u3-tlp2355.yaml   # optional chip-pin layer lock if one lock covers this module
notes: |
  Free-text integration notes.
```

## Required fields

| Key | Required | Notes |
| --- | --- | --- |
| `id` | yes | Non-empty; should match the filename stem |
| `name` | yes | Human-readable adapter/module name |
| `package` | yes | Board-facing package (e.g. `DIP-8`, `SIP-4`) |
| `pads` | yes | Mapping pad id → leg number/string, or `{ leg: <n> }`, or `{ nc: true }` |
| `bom_ref` | no | BOM item ref covering the adapter/module; warn if absent from every BOM revision |
| `dimensions_mm` | no | Positive numeric `length` and `width` (optional `height`/`pcb_thickness`) |
| `source` | recommended | String or list of evidence entries (`type` + `url`/`path`/`file`/`note`); missing → warning |
| `lock` | no | Project-relative lock file; warn if missing |
| `mpn`, `footprint`, `notes` | no | Strings |

## Validation (`hwb validate`)

Optional `modules/` directory — existing projects without it stay valid.

| Code | Severity | Meaning |
| --- | --- | --- |
| `MODULE_PARSE` / `MODULE_INVALID` | error | YAML parse/root error |
| `MODULE_FIELD` | error | Missing/invalid required or typed field |
| `MODULE_ID_MISMATCH` | warning | `id` differs from filename stem |
| `MODULE_PADS_MISSING` / `MODULE_PADS_INVALID` | error | Missing/invalid `pads` mapping |
| `MODULE_PADS_EMPTY` | warning | Empty `pads` mapping |
| `MODULE_PAD_INVALID` | error | Pad entry not a leg or `{ leg }` / `{ nc: true }` |
| `MODULE_PAD_DUPLICATE_LEG` | warning | Two pads map to the same leg (confirm intended tie) |
| `MODULE_SOURCE_MISSING` | warning | No source evidence for the breakout map |
| `MODULE_SOURCE_INVALID` | error | Invalid source entry shape / path escape |
| `MODULE_SOURCE_FILE_MISSING` | warning | Local source path does not exist |
| `MODULE_DIMENSIONS_INVALID` | error | Bad `dimensions_mm` values |
| `MODULE_BOM_REF_MISSING` | warning | `bom_ref` not found in any BOM revision |
| `MODULE_LOCK_MISSING` | warning | `lock` path missing/outside project |

## Related

- [bom.md](./bom.md) — build medium + labeled extra BOM rows (`kind: breakout|module|...`)
- [locks.md](./locks.md) — human-locked chip pinouts
- `hardware-pin-bridge` skill — three-layer grounding workflow
