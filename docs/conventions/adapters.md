# EDA adapters (pluggable, never forced)

`hwb.yaml` chooses project-default **schematic + PCB adapters**; each variant may override them
through `circuits/<variant>.yaml` → `meta.eda` (see [hwb-yaml.md](./hwb-yaml.md)), with a
`variants.<id>` entry in `eda/manifest.yaml`. The harness never forces one EDA across projects or
across variants:

| Adapter | Role | Editable | PCB | Path |
| --- | --- | --- | --- | --- |
| `easyeda-mcp` | PROOF | yes | yes | EasyEDA Pro folder project + CLI/MCP, netlist/DRC/Gerber exports |
| `kicad` | PRODUCT alternate | yes | yes | KiCad schematic/PCB; netlist import via `hwb adapter kicad-import` or project script |
| `skidl` | PRODUCT alternate | yes | yes | SKiDL generates KiCad `.net`; same importer handles it |
| `import-only` | Reader only | no | no | Consume imported exports; do not require an editor |

`hwb adapter list` prints the matrix as markdown (or `--json`), including the separate optional **visualization adapter** matrix (`none` / `blender`; see [visualization.md](./visualization.md)) and **enclosure adapter** matrix (`none` / `build123d`; see [enclosure.md](./enclosure.md)).

Installation and MCP/client registration for the adapters is documented in
[docs/workbench/agent-setup.md](../workbench/agent-setup.md) (Hardware Workbench MCP, EasyEDA Pro
official CLI/MCP + VLab extension, KiCad/SKiDL + optional `kicad-mcp-pro`).

## KiCad / SKiDL import-only path (P2.5)

Import a KiCad netlist with the harness importer:

```bash
npm run hwb -- adapter kicad-import --file board.net --mapping mapping.json --name my-board --out circuits/my-board.yaml --project ~/hardware-projects/my-project
```

- Parses KiCad `.net` (also SKiDL output): components (`ref`, `value`, `footprint`, `libsource`) and nets/nodes.
- **No-connect nets** go to `unconnected:`, never `nets:`: KiCad's `unconnected-(…)`, and SKiDL's `N$1`, `N$2`, … when all their pins are on one part. An `N$1` that joins several parts is a real net without a name: it stays in `nets:` with a `KICAD_NET_UNNAMED` warning.
- A file without components is refused, and an import never replaces a layout arranged on the desk (`meta.layout: desk`) unless `--layout-reset` is given.
- Auto-maps only plain designators: `^R\d+$` resistor, `^C\d+$` ceramic/electrolytic by value, `^LED\d+$`, `^D\d+$` diode. Multi-letter prefixes that merely start with the same letter (`RV1` potentiometer, `CN1` connector, `DC1` jack, `RN1` resistor network) stay unmapped with a `KICAD_PART_UNMAPPED` warning unless explicitly mapped.
- Everything else needs an explicit mapping entry (see shapes below). Optional `pins` remaps netlist chip/SOIC pin numbers to package pad/breakout numbers for **both** regular nets and `N$N` NC nets. Optional `unconnected` lists **package/DIP pads** that are deliberately NC and is **not** remapped through `pins`.
  - `unconnected` trap: numeric overlap between `pins` keys (chip pins) and `unconnected` values (package pads) is expected on breakouts — e.g. the TLP2355 BOB-13655 fixture maps chip SO-6 pins 4/5 → DIP pads 6/7 while DIP pads 4/5 are deliberately NC. There is no automatic warning for that numeric overlap because the two keys live in different numbering layers.
  - `N$N` NC nets are remapped via `pins` before becoming `unconnected` package pads; explicit `mapping.unconnected` entries never are.
- Mapping JSON shapes: `parseImportMapping(raw)` in `src/harness/adapters.ts` accepts either an explicit wrapper `{ "byRef": { "<ref>": {...} }, "byPart": { "<lib:part>" | "<part>": {...} } }` or a flat object. Flat keys containing `:` go to `mappingByPart`; other keys with a standard reference-designator prefix + digits (`R1`, `RV1`, `CN1`, `DC1`, `LED1`, `U3`, …) go to `mapping`; all other keys (`TLP2355`, `PT2399`, `TL072`, …) go to `mappingByPart`. Invalid shapes/entries throw. `parseImportMapping` returns `{ mapping?: Record<string, ImportPartMapping>, mappingByPart?: Record<string, ImportPartMapping> }`; CLI/MCP should parse mapping JSON through this helper and pass the result to `kicadNetlistToBredbordDoc` (which keeps its existing `mapping`/`mappingByPart` options API).
- Unmapped parts are skipped with `KICAD_PART_UNMAPPED` warnings (details in `result.warnings` with `code`/`severity`/`ref`/`message`, plus `result.unmappedRefs`); the CLI exits non-zero (use `--allow-unmapped` only when intentionally partial). The emitted YAML `doc.meta` is exactly `{ adapter: 'kicad-import', warnings: <warning count>, unmapped_refs: [<sorted refs>] }` (there is no `meta.mappingWarnings`); CLI/MCP report the detailed `warnings`/`unmappedRefs` in their result output/JSON.
- `hwb schematic emit` readiness is honest for every adapter: it requires `eda/manifest.yaml` with `adapter` matching `hwb.yaml adapters.schematic`, then checks the adapter-specific source. Statuses: `unconfigured` (no `adapters.schematic`), `missing-manifest`, `adapter-mismatch`, `missing-project` (EasyEDA `eda.project_dir` absent), `missing-index` (EasyEDA `<project_dir>/<name>.eprj3` absent), `missing-source` (non-EasyEDA manifest `schematic.page`/`schematic.source` declared but file not found), `ready`. For `kicad`/`skidl`/`import-only`, `eda/manifest.yaml` + matching adapter is the minimum; there is no EasyEDA index (`indexPath: null`, `indexExists: false`), and a declared schematic page/source must exist on disk. For `easyeda-mcp`, the existing `.eprj3` index check remains the source check. The report includes `manifestPath`, `manifestExists`, `manifestAdapter`, and a human-readable `message`.

## Schematic explain `--block`

`hwb schematic explain --block <name>` matches case-insensitively against circuit-level `block`/`meta.block` (or `meta.blocks`/`blocks`), the circuit `name`, or part-level `block`/`group`. It returns only the matched circuit file(s) and the pins of matched parts (all pins for a circuit-level/name match; only parts in that block for part-level grouping). An unknown block throws `Block not found in circuits: <name>` with the known block/name list instead of returning every circuit silently.

## EasyEDA Pro CLI locality (hard rule)

EasyEDA Pro must write its own user data (`~/Documents/EasyEDA-Pro/` and `~/.config/EasyEDA-Pro/`). Never launch its CLI from a sandboxed / workspace-write shell — that pops the app's "File Permission Denied" dialog. Run `node scripts/easyeda-cli.mjs <args...>` with full filesystem access; it preflights user-data writability and strips `ELECTRON_RUN_AS_NODE`/`LCEDA_RUN_AS_NODE`. Use absolute forward-slash paths, `open --path <abs> --headless true`, and close sessions you opened. See `.agents/skills/hardware-eda-sync/SKILL.md`.

## Rules

- The PROOF adapter is `easyeda-mcp`; KiCad/SKiDL are PRODUCT paths and must not replace the PROOF adapter silently.
- Bredbord/LVS stays YAML-first regardless of EDA editor.
- Never invent pad→leg mappings: record them in a lock/evidence mapping. The Clocker TLP2355 BOB-13655 lesson is pinned as a grounding regression fixture: `tests/fixtures/tlp2355-bob-13655.{net,mapping.json}` + `tests/tlp2355-grounding.test.ts` (chip SO-6 pins 4/5/6 → DIP 6/7/8, unconnected package pads `U3.2/4/5`; fixture source path is `hardware/perfboard/composants.md`; old layer-collapse lock caught by `LOCK_PINOUT_MISSING`).
- **Residual limitation:** DS-3 validates lock/circuit key structure, not function semantics — it cannot catch a lock that uses the correct pin keys with swapped function values (e.g. `GND_ISO` and `VO` exchanged on the right DIP pads). Datasheet/human review of function values remains required.
