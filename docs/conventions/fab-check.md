# Fab check — `hwb pcb fab-check`

Fail-closed gate for KiCad PCB variants. It covers what ERC, DRC and renders cannot see: the board can
be a perfect copy of a wrong netlist, a wrong footprint or a wrong assumption.

Why it exists: [escape analysis of 2026-12-23](../plans/2026-12-23-fab-escape-analysis.md).

```bash
hwb pcb fab-check --variant <id> --project <dir>                  # board, schematic, BOM, firmware
hwb pcb fab-check --variant <id> --project <dir> --bundle <dir>   # also ZIPs, CPL, BOM CSV, checksums
```

MCP: `hwb_pcb_fab_check`. Exit 0 needs 0 errors. `pcb emit` shows the result, and `pcb export-sync`
refuses Gerber, drill and CPL files while it fails. In a project with variants, `export-sync` of those
files needs `--variant`. `--waive-fab-check <reason>` is for a human decision only.

A PASS is necessary, not sufficient. The gate compares the board with
`spec/fab-constraints/<variant>.yaml`; if that file is wrong, the gate is wrong too. See
[Independent evidence](#independent-evidence).

## When

1. Write the constraints file **before placement**, from the datasheets.
2. Run without `--bundle` after each placement or routing change.
3. Run with `--bundle` on the exact folder that will be uploaded, after the last export.
4. Then have the design reviewed by someone who did not make it (see below), before the human order gate.

## Constraints file

`spec/fab-constraints/<variant>.yaml`, one per variant. Board coordinates are KiCad millimetres (Y down).
`source` is required evidence: datasheet file and page, or a measurement. An empty source, or a missing
entry, is `FAB_CONSTRAINT_COVERAGE`.

| Key | Content | Needed for |
| --- | --- | --- |
| `pin_map` | `{ Q1: { '1': '2' } }` netlist pin → pad, when the package numbers pins differently | parts whose YAML pins are not pad numbers |
| `mechanical_pads` | `{ J10: [MP] }` pads without a net on purpose | shield tabs, pegs |
| `supply_pins` | `{ U8: { '6': 3V3, '5': GND, source: … } }` | every `U*` and `Q*` |
| `decoupling` | `{ cap, ic, pin, max_mm, source }` pad-to-pad distance | every IC supply |
| `land_patterns` | `{ <footprint>: { pads: { '1': [x, y] }, holes: [[x, y, w, h]], tolerance_mm, source } }`: pad centres and unplated holes from the drawing, `w` and `h` = minimum | every footprint of the project's own library |
| `edge_connectors` | `{ edge, opening: [x, y], max_gap_mm, source }`, `opening` in footprint coordinates at 0° | every `J*` not in `internal_connectors` |
| `panel_features` | `{ axis: [x, y], hole: [x, y], tolerance_mm, source }`, `axis` in footprint coordinates | every pot, LED, switch under a faceplate |
| `unmapped_panel_holes` | `{ at, reason }` | screw holes and other holes without a part |
| `resistors` | `{ worst_case_w, fault_w?, source }`: 60 % of the rating in use, 100 % with one shorted cable | every `R*` |
| `power_nets` | `{ min_width_mm, neck_mm }`, `neck_mm` = longest thin run allowed at a pad | supply nets |
| `rail_budgets` | `{ rail, source_min_v, drops_v: […], required_min_v, source }` | every rail that feeds an IC |
| `polarity_marks` | refs that need a pin-1 or cathode mark | every `D*` and `U*` |
| `rotation_confirmed` | `{ <KiCad footprint>: { offset_deg, source } }` | every polarised footprint in the CPL |
| `firmware` | `source`, `mcu`, `pins: { MACRO: { gpio, pin, net } }`, `unused_ok` | boards with an MCU module |
| `hardware` | `required: [{ match, qty }]` screws, standoffs, knobs, adapters | every board |
| `waivers` | `{ code, ref, reason, by }` | human decisions; the finding stays visible |

Worked example: `spec/fab-constraints/clocker-pcb-v2.5-FULLSMD-JLCPCB.yaml` in the Clocker project.
Schema: `fabConstraintsSchema` in `src/harness/fab-check.ts`.

## Codes

| Code | Meaning |
| --- | --- |
| `FAB_CONSTRAINTS_MISSING`, `_INVALID`, `FAB_CONSTRAINT_COVERAGE` | the constraints file is absent, malformed or incomplete |
| `FAB_SOURCE_MISSING` | manifest, board, schematic, BOM or firmware file cannot be read |
| `NET_PIN_UNDECLARED` | a pin is neither in a net nor in `unconnected` |
| `FAB_PAD_NET_MISMATCH` | a pad does not carry the net that the YAML gives it. Test points (`TP1`, `TP2`, …) are bare pads and stay out of the YAML; each must sit on a net of the circuit |
| `FAB_SUPPLY_PIN` | a supply or ground pin is on the wrong net, or on none |
| `FAB_ERC_VACUOUS` | ERC cannot find a missing supply: pins typed `passive`, or a no-connect flag on a supply pin |
| `FAB_DECAP_DISTANCE` | a capacitor is too far from the supply pin it serves |
| `FAB_LAND_PATTERN` | pads or mounting holes of a project footprint differ from the drawing |
| `FAB_EDGE_CONNECTOR` | a connector opening faces inward or stays inside the board |
| `FAB_PANEL_AXIS` | a shaft or LED axis misses its faceplate hole |
| `FAB_RESISTOR_POWER`, `FAB_RAIL_BUDGET`, `FAB_POWER_TRACK` | rating, worst-case voltage, track width |
| `FAB_THERMAL_RELIEF`, `FAB_VIA_IN_PAD` | hand soldering, solder wicking |
| `FAB_TEST_POINT` | a rail in `rail_budgets` has no test point (warning) |
| `FAB_SILK_REF`, `FAB_SILK_POLARITY` | no visible reference or polarity mark |
| `FAB_FIRMWARE_PIN` | firmware GPIO differs from the board, or a connected GPIO has no firmware |
| `FAB_HARDWARE_COUNT`, `FAB_BOM_FOOTPRINT` | hardware is short, or the BOM orders another package |
| `FAB_CPL_CENTROID`, `_COVERAGE`, `_ROTATION`, `_ROTATION_UNCONFIRMED` | position file errors |
| `FAB_BOM_LCSC` | the JLC BOM orders another LCSC number than the BOM revision (`lcsc`, or `mpn` when it is a C-number, or `spec/footprint-assignments.yaml`) |
| `FAB_ZIP_DRILL` | a declared board (`source`, `faceplate_source`) has no Gerber ZIP, a layer or drill file is missing, or pads, holes and round cut-outs sit elsewhere than on the board. Files keep KiCad's names (`<board>-F_Cu.gtl`) and absolute coordinates |
| `FAB_BUNDLE_STALE`, `FAB_CHECKSUMS` | the upload folder is old or altered |

`checks.<code>: not-run` in the JSON is not a pass. Without `--bundle` the bundle codes are `not-run`.

## Independent evidence

A check proves something only when its two sides come from different sources. These do not count:

- Schematic, board and BOM generated from one netlist, then compared with each other.
- A stack-up or axis dimension copied from the CAD into the spec, then "confirmed" against the CAD.
- A constraint value read from the layout. Read it from the datasheet, with the file and page.
- ERC on a schematic whose pins are all `passive`, or where a script places every no-connect flag.
- CPL and BOM compared by reference names only.
- A render that uses an idealised model of the part.
- "Verified" copied from another variant. Status is per variant and per revision.

Ask of every green result: *which fault would have made this red?* Prove it once: break the input
(remove the ground pin, rotate the connector) and see it fail.

## Independent review before the order

The author of a board does not sign it off, and that includes the agent that wrote its constraints
file. A new reviewer (another agent thread or a person) starts from the datasheet PDFs and the files in
the bundle, derives the facts again and compares. The report goes to `reports/hea/<variant>-dfm-report.md`
with the verdict. A fix after the review needs a new `fab-check --bundle` and a re-check of what changed.

## Limits

- KiCad boards only. For EasyEDA boards, do the same checks by hand and record them in the HEA report.
- Not covered: signal polarity through inverters and optocouplers, levels while the MCU is in reset, body heights, plug clearance, creepage,
  stock, price. These stay in the HEA audits, the [faceplate gate](./panel-faceplate.md) and the human
  order gate (JLC placement preview).
