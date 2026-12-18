---
date: 2026-12-19
topic: missing-component-playbook
status: reference
audience: every agent session in this repo
---

# When a component is missing in bredbord: the Pico option-c case study

**Use this as the worked example of how far to go when bredbord lacks a component in the palette or
its model is too shallow for the job.** Pico H was in the YAML/compile catalogue, but only as a wide
DIP footprint. The PO asked for a real Pico model. The result runs actual RP2040 firmware, couples
to the breadboard at pin level, and keeps power explicit — without merging the whole upstream fork.

## Choose the smallest sufficient level

| Level | What it is | When to use | Example |
| --- | --- | --- | --- |
| 0. Footprint/compile only | YAML type, layout footprint, LVS/LVS trace, static UI symbol | Board is only being placed, wired and checked; no simulation behavior yet | Any new connector/IC before modeling |
| 1. Static behavioral model | `ChipModel` with family traits, fixed power rails, declared pins, overvoltage checks | DC/current/electrical checks and bench checklist don't need timing | Pico **option a** (shipped first, then superseded) |
| 2. Scripted/timing model | Generator sketch or pin profile (square wave, PPQN clock, protocol stub) | Timing is enough and duplicating firmware logic is acceptable | Nano built-in sketches, scripted Pico option b (not needed) |
| 3. Real emulation (option c) | Upstream/engine emulator behind `ChipModel`, real UF2/MicroPython, pin/ADC/serial coupling | Real firmware is the point; declared pins would drift from the binary | **Pico option c (this case study)** |

The levels are not a purity ladder: level 1 is still the right stop for most parts. Level 3 cost
about a day of porting/adaptation and ~1.4k engine lines plus glue; it is worth it when the user must
run a real `.uf2` or diagnose real firmware on the desk.

## What "option c" took for Pico

1. **Found the upstream engine first.** Upstream `qs-1/bredbord` had a full Pico subsystem on
   `rp2040-wasm@0.1.2` (both cores, PIO, ADC, UART, USB CDC, MicroPython, UF2, JIT). We ported the
   Pico core, not the upstream fork:
   - engine: `src/engine/sim/pico/{core,chip,program,check,wiring,apart,worker}.ts` and the small
     `src/engine/sim/tft.ts` dependency (TFT part UI was not exposed);
   - host: `src/app/pico/host.ts` (fetches core/bootrom/firmware assets, worker, program metadata);
   - asset: `public/pico/micropython.uf2`; dependency `rp2040-wasm@0.1.2`.
2. **Made Pico a real part kind, not a disguised DIP.** `PartDef` kind `pico` with 40 named pins,
   rows `h/c` (0.7" spacing), 3D green board and schematic symbol; compile catalogue maps YAML
   `pico-h` → desk `def: pico`; saved desk fixtures were regenerated/updated. Pico H's footprint
   stayed in `src/engine/compile/layout/parts-catalog.ts` (`PICO_H`) because the compile IR is
   separate from the desk renderer.
3. **Glued real emulation to the existing simulator.** Added the RP2040 family traits (3.3 V GPIO,
   50 kΩ pulls), `ChipIO`/`ChipModel` hooks (`pullDown`, `horizon`, `answers`, `connected`,
   `minVcc`), run-ahead/feedback coupling, serial monitor typing, run/lifecycle close, 3.3 V
   overvoltage checks (`Too much voltage: … limit 3.3 V`), and current-flow source handling. Kept
   fork-specific current flow, compile/LVS and pin trace untouched.
4. **Solved MCU power explicitly.** Upstream fixed Pico VBUS/3V3/GND as USB-powered whenever the
   simulation ran. We kept that as the default and added `PartDoc.usbPower`:
   - default (`undefined`/`true`): USB supplies VBUS 5 V, 3V3 output 3.3 V and GND; the board is a
     live source (Clocker works out of the box).
   - `usbPower: false` (Pico inspector → Power → **External 5 V on VBUS**): USB power is off; an
     external 5 V supply on VBUS powers the RP2040 and its onboard regulator still fixes 3V3 at
     3.3 V. Without external 5 V the board is unpowered.
   - The same switch works for Nano in the simulator/schematic nets; Pico exposes it in its card.
5. **Kept the UI on the fork's design.** The Pico inspector card shows status, power source,
   editable MicroPython `main.py` saved via the raw REPL, **Load .uf2** (memory-only for the session),
   serial output and the program's pin map. No full-screen TFT modal or upstream CodeMirror editor.
6. **Verified with real firmware and a demo.** `tests/pico.test.ts` runs MicroPython blink, button
   pull-up, overvoltage, error line, supplied UF2 and both power modes. Local check booted
   `~/code/micro/clocker/firmware/build/clocker.uf2` (LED on, no fault; USB MIDI still won't
   enumerate because rp2040-wasm's host only does CDC). `public/circuits/pico-blink.breadboard.json`
   is the one-click demo: Pico + 330 Ω + LED on GP15 with MicroPython saved in `part.data`.

## Existing Clocker circuits

All Clocker circuits (breadboard-debug, 2×830, 3×30, perma-full, perfboard desk) now compile to
`def: pico` and simulate with the new board; `readDoc` migrates old saved desks whose Pico was the
wide DIP `pico-h`. Clocker's 3.3 V MIDI TX inverter (`SN74HC04N`, U10) got a real HC desk model
(`74HC04`, min 2 V) instead of the LS part, so those circuits simulate without a false "No power"
warning; old Clocker saves with U10 as `74LS04` migrate to `74HC04`. The locally exported
`agent-out/clocker-*.breadboard.json` desks were updated the same way.

## What was deliberately not ported

TFT/amp parts and views, Doom, full-screen Pico display modal, upstream Python CodeMirror language
support, amplifier sound playback. The `apart`/worker path compiles and is present for heavy
programs, but no screen/amp parts are exposed. `sim.pins` static plumbing was deleted rather than
kept as a second power/behavior model.

## Reuse checklist for the next missing component

1. **Check what the component actually needs:** footprint/LVS only → level 0; DC/current only →
   level 1; timing → level 2; real binary/firmware → level 3.
2. **Search upstream + libraries first:** prefer an existing emulator/model over writing one; copy
   the minimal engine subset and record the version/revision (here `rp2040-wasm@0.1.2`).
3. **Separate compile footprint from desk part:** add/keep `src/engine/compile/layout/*` footprint
   and map YAML type → desk `def` in `catalog/registry.ts`; add `PartDef`/3D/symbol/UI surfaces only
   as needed.
4. **Keep the coupling behind `ChipModel`/`ChipIO`:** don't leak simulator state into `engine/compile/`
   or import Three.js there.
5. **Make power explicit and test both modes:** USB/default vs external input; verify overvoltage
   and off-state behavior; document which pins are driven/regulated.
6. **Ship evidence:** unit tests with a real fixture, a one-click demo circuit, and a short case
   study like this one; update `AGENTS.md`/`PROJECT-BRIEF.md` pointers without dumping detail there.

## Files that implement this example

- `src/engine/sim/pico/` + `src/engine/sim/tft.ts`
- `src/app/pico/host.ts`, `src/app/simulation.ts`
- `src/engine/parts.ts`, `src/engine/sim/chips.ts`, `src/engine/sim/simulator.ts`
- `src/view/components.ts`, `src/view/textures.ts`, `src/ui/inspector.ts`
- `tests/pico.test.ts`, `circuits/pico-blink.yaml`,
  `public/circuits/pico-blink.breadboard.json`
- Plan: `docs/plans/2026-12-19-visualizer-rework-10-items.md` ("Pico option c" section)
