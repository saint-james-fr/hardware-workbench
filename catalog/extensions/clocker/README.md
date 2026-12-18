# Clocker compile extensions

Agent-facing part mappings and 3-board perfboard workflow for Clocker. Core footprints live in
`src/engine/compile/layout/parts-catalog.ts`; bredbord `def` ids are in
`src/engine/compile/catalog/registry.ts`.

## 3-board physical topology (2× `perma1609` + 1× `bb400`)

Because a single 30-column Perma-Proto Half holds Pico (cols 1–20) + `U1` (cols 21–27) with only
3 columns left, the Clocker perfboard is partitioned cleanly across **2× Perma-Proto Half**
(`perma1609`, 30 cols) + **1× complement breadboard** (`bb400`, 30 cols) for the entire galvanic
isolation stage:

| Board | Type | Contents | LVS |
| --- | --- | --- | --- |
| `card-a` | `perma1609` | Pico H (`A1`), clock buffer (`U1`), swing pot (`RV1`), LED (`D1`), pull-downs/caps | Full geometric LVS |
| `card-b` | `perma1609` | RUN buffer (`U2`), MIDI IN (`U8`/`D2`/`J6`), MIDI OUT (`U10`/`Q1`/`J7`) | Full geometric LVS |
| `board-iso` | `bb400` | `B0505S` SIP-4 (`U9` on MCU/bottom half; Vout jumpers across ravine), 5× `TLP2355` (`U3`–`U7`), `680 Ω`/`1 kΩ` stages, `J1`–`J5` (`bottom` rails = MCU, `top` rails = ISO) | Full geometric LVS |

## Regenerate & compile (single command flow)

```bash
# 1. Import KiCad netlist (drops SKiDL NCNet N$* into unconnected, disjoint 3-board split)
npx tsx scripts/kicad-net-to-bredbord-yaml.mts \
  ../clocker/hardware/skidl/generated/perfboard/clocker-perfboard.net \
  circuits/clocker/clocker-perfboard.netlist.yaml

# 2. Deterministic strip-aware placement + routing (verifies LVS + clearance in-process)
npx tsx scripts/build-clocker-perfboard-layout.mts

# 3. Compile desk JSONs for bredbord 3D UI
npm run lvs -- circuits/clocker/clocker-perfboard-desk.yaml
npm run compile -- circuits/clocker/clocker-perfboard-desk.yaml \
  -o agent-out/clocker-perfboard-desk.breadboard.json

# Pure breadboard bench prototype (2× bb830, 63 cols each: bb-mcu + bb-iso)
npm run lvs -- circuits/clocker/clocker-breadboard-2x830.yaml
npm run compile -- circuits/clocker/clocker-breadboard-2x830.yaml \
  -o agent-out/clocker-breadboard-2x830.breadboard.json

# Soldered target: 2× Adafruit Perma-Proto Full #1606 (60 cols each: perma-mcu + perma-iso)
npm run lvs -- circuits/clocker/clocker-perma-full-2x.yaml
npm run compile -- circuits/clocker/clocker-perma-full-2x.yaml \
  -o agent-out/clocker-perma-full-2x.breadboard.json
```

Open `agent-out/clocker-perfboard-desk.breadboard.json` in the bredbord desk via `npm run dev` →
Menu → **Open workspace** (or Import JSON).

## YAML types (Clocker)

| `type` | Notes |
| --- | --- |
| `pico-h`, `dip` + `SN74AHCT125N` / `SN74HC04N` | DIP across ravine `e/f` |
| `b0505s` | Isolated 5 V DC-DC SIP-4 (Mornsun B0505S-1WR3: pins 1–4 in one row on MCU half; isolation inside package) |
| `tlp-optocoupler` | TLP2355 / TLP2361 on SparkFun BOB-13655 (red SOIC-8→DIP adapter rework): **1=A, 3=K, 6=GND, 7=VO, 8=VCC**; **2, 4, 5** NC |
| `potentiometer`, `nmos-2n7000` | Single-row 3-pin parts |
| `cap-electrolytic`, `diode`, `din5`, `jack-3.5mm` | Panel jacks (`J1`–`J7`) are off-board |

If you built from an older Clocker layout or imported an older desk JSON, its DIP 6 and 8 power wiring is reversed. Reload the corrected circuit; for hardware, verify the empty socket with black on 6 and red on 8 before adding an optocoupler.

## Board profile

Set `meta.board` or `board.kind` to `perma1609`, `bb400`, or `bb830` (default). Multi-board files
declare each board's `id`, `type`, `x`, and `z` under `meta.desk.boards` and scope placements/wires
with `board:` / `card-a>30e`.
