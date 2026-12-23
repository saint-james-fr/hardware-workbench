---
name: hardware-pin-bridge
description: >-
  Keep chip pinout, breakout/adapter map, and breadboard netlist as three separate grounded
  artifacts. Use when mapping datasheet pins to a breadboard, breaker board, perfboard, or
  debugging LVS/pinout mismatches and lock/stale rules.
---

# Pin grounding & breakout maps

HWB's TLP lesson: **never collapse three layers**:

1. **Chip pinout** — datasheet pin number/name/package (`datasheets/<MPN>.pdf` + `locks/`).
2. **Breakout map** — adapter board / module pad → device leg + rail mapping (`modules/<id>.yaml` record with `pads`, `package`, `dimensions_mm`, `source`, `bom_ref`; see `docs/conventions/modules.md`).
3. **Netlist** — project `circuits/*.yaml` refs/nets and physical board placement.

## Practice

- Extract and cite the datasheet pin function page before wiring; keep a draft `locks/<ref>-<mpn>.yaml` with evidence refs and datasheet sha256 sidecar.
- Draft first, **human locks** (`status: locked`, `locked_by: human`, `locked_at`). Lock per ref, not one giant file, so partial stale is visible.
- If a breakout/module is used, write its pad↔pin map explicitly in `modules/<id>.yaml` (including NC/unconnected pins as `{ nc: true }`) and cite the breakout schematic/photo in `source`. Do not assume DIP pin order matches a breakout's silkscreen order. `hwb validate` checks module records (`MODULE_*` codes: pads shape, duplicate legs, source evidence, dimensions, `bom_ref` present in a BOM revision).
- On breadboard/perfboard builds, decide breakout/module vs direct DIP before the BOM: label BOM-only extras with `kind`/`needed_qty`/`pack_size`/`used_by` (`docs/conventions/bom.md`); on `build_medium: pcb` do not carry breakout rows.
- In `circuits/*.yaml`, declare every unused pin explicitly in `unconnected` (wildcards like `PICO.*` are OK) so LVS catches accidental floating/connected pins.
- Run LVS/compile before trusting a layout: `npm run lvs -- circuits/foo.yaml` or MCP `netlist_lvs` / `netlist_compile`. Fix findings, don't waive them.
- On datasheet hash change or netlist edit touching a locked ref, mark that lock `stale` until a human re-checks. `hwb validate` warns `LOCK_STALE_DATASHEET` (sidecar fetched_at newer than locked_at) / `LOCK_STALE_EVIDENCE` (digest mismatch) and the visualizer registry reports the lock stale; a human re-locks.
- Record findings/decisions (`decisions/log.jsonl`, `events/bench.jsonl`) with refs (`U2.6`, `CLK_O`, etc.).
- `hwb validate` checks lock evidence `sha256_file` existence/shape, `locked_by: human` / ISO `locked_at` for `locked`, pinout string values, that locked/draft lock refs still appear in `circuits/**/*.yaml` parts, and the **minimal lock↔circuit gate**: lock pinout keys cover every pin of that ref used in `nets`/`unconnected` with no extra keys, plus MPN/package match where derivable (no pin-function↔net-name inference; `stale` stays manual). Run `hwb validate` before compile/LVS.

- **Pinout belongs to the ordered package.** A TO-92 and a SOT-23 of the same transistor have different pin
  orders; clones of one IC can differ too. Record the pins of the exact MPN and package. If the netlist
  uses other numbers, write the mapping in `pin_map` of `spec/fab-constraints/<variant>.yaml`, never in a script.
- **Every pin gets a decision:** in a net, or in `unconnected`. A pin that nobody lists disappears from the
  schematic, the board and every parity check (`NET_PIN_UNDECLARED`). Check supply, ground and enable
  pins by name.

## Failure signatures

- Pin function mismatch → wrong net/pin; check package orientation and datasheet page.
- Breakout swapped rows/pads → LVS nets islands or shorts; fix breakout map, not just wires.
- Unknown supply/ground pins → explicit lock evidence; never rely on “typical circuit” alone.
