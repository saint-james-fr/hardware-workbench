# EDA adapters (pluggable, never forced)

`hwb.yaml` chooses **one schematic + PCB adapter pair per project**. The harness never forces one EDA across projects:

| Adapter | Role | Editable | PCB | Path |
| --- | --- | --- | --- | --- |
| `easyeda-mcp` | PROOF (ADR-0001) | yes | yes | EasyEDA Pro folder project + CLI/MCP (`eda/tape-echo/`), netlist/DRC/Gerber exports |
| `kicad` | PRODUCT alternate | yes | yes | KiCad schematic/PCB; netlist import via `hwb adapter kicad-import` or project script |
| `skidl` | PRODUCT alternate | yes | yes | SKiDL generates KiCad `.net`; same importer handles it |
| `import-only` | Reader only | no | no | Consume imported exports; do not require an editor |

`hwb adapter list` prints the matrix as markdown (or `--json`).

## KiCad / SKiDL import-only path (P2.5)

`scripts/kicad-net-to-bredbord-yaml.mts` is the **Clocker reference** project-specific mapping (3-board perfboard split, TLP2355 breakout pin map, off-board jacks). For generic projects use the harness importer:

```bash
npm run hwb -- adapter kicad-import --file board.net --mapping mapping.json --name my-board --out circuits/my-board.yaml --project ~/code/hw/my-project
```

- Parses KiCad `.net` (also SKiDL output): components (`ref`, `value`, `footprint`, `libsource`) and nets/nodes.
- **SKiDL NC nets** (`N$1`, `N$2`, …) are emitted into `unconnected:`, never `nets:`.
- Auto-maps simple passives (`R*` resistor, `C*` ceramic/electrolytic by value, `LED*`, `D*`). Everything else needs a mapping entry keyed by ref (`{ "U3": { "type": "tlp-optocoupler", "part": "TLP2355", "pins": {"1":"1","3":"3","4":"6","5":"7","6":"8"}, "unconnected": ["2","4","5"] } }`) or by `lib:part`/`part`; optional `pins` remaps chip/SOIC pin numbers to package pad/breakout numbers, and optional `unconnected` lists package pads that are deliberately NC (already in package/DIP numbering, not remapped).
- Unmapped parts are skipped with `KICAD_PART_UNMAPPED` warnings and the CLI exits non-zero (use `--allow-unmapped` only when intentionally partial); output keeps `meta.mappingWarnings`/`unmapped_refs`.
- `hwb schematic emit` treats `kicad`/`skidl`/`import-only` as readiness readers (no EasyEDA `.eprj3` required).

## Rules

- tape-echo PROOF stays `easyeda-mcp` (ADR-0001); KiCad/SKiDL are PRODUCT paths and must not replace the PROOF adapter silently.
- Bredbord/LVS stays YAML-first regardless of EDA editor.
- Never invent pad→leg mappings: record them in a lock/evidence mapping. The Clocker TLP2355 BOB-13655 lesson is pinned as a grounding regression fixture: `tests/fixtures/tlp2355-bob-13655.{net,mapping.json}` + `tests/tlp2355-grounding.test.ts` (chip SO-6 pins 4/5/6 → DIP 6/7/8, old layer-collapse lock caught by `LOCK_PINOUT_MISSING`).
