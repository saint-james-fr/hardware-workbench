---
date: 2026-12-17
lane: 04-simulation-bench-parts
repos_inspected: 16
resources_read: 16
scope: circuit simulation and bench visualization (current flow, virtual instruments, MCU emulation); parts, datasheets, BOM and ordering tooling
grounding: hardware-workbench fork (src/engine/sim, meter.ts, parts.ts, netlist.ts), upstream qs-1/bredbord, Clocker repo (firmware, datasheets, DigiKey order CSVs)
---

# 04 — Simulation, bench instruments, parts and datasheets

## TL;DR

The Pico problem is already solved upstream. On 2026-12-15, one day after this fork's merge-base (`4aba68c`, 2026-12-14), qs-1/bredbord added a fully emulated Raspberry Pi Pico. It runs on `rp2040-wasm` (same author, MIT): both cores, PIO, ADC, UART, real UF2 and MicroPython. It couples to the circuit at pin level and flags 3.3 V overvoltage. Clocker's real firmware (`firmware/build/clocker.uf2`, Pico SDK C) can be loaded as a user UF2. There is one catch: Clocker is a USB-MIDI device, and rp2040-wasm's USB host only opens CDC serial. USB MIDI will not enumerate, but DIN MIDI on GP1 can be injected through rp2040-wasm's `uartDevice`.

The simulator already has everything needed for the two other inert Clocker parts. A Thevenin branch (`addBranch(a,b,g,v)`) gives a floating isolated source for the B0505S. A diode plus a `ChipModel` gives the TLP2355. Each is about 100–200 lines.

The point-select multimeter is mostly wiring, not new math. Continuity comes from `Connectivity` (union-find), resistance from `ohmmeterVolts` (an unpowered resistive solve) and voltage from `sim.netVolts`.

Current flow is the one truly new piece. Neither the fork nor upstream draws moving current. CircuitJS is the only inspected tool that animates current, and it does so cheaply. Its scheme is to advance a dot phase by I·k·dt every frame and draw 4 px squares every 16 px. It derives wire currents from KCL, and that derivation fails on loops. Breadboards are full of loops, so bredbord should instead solve a tiny per-net Laplacian.

On parts, LCSC and DigiKey are the usable datasheet sources. Nexar/Octopart gates datasheets behind a paid add-on, and its free tier is 100 parts lifetime. Mouser blocks automated PDF downloads. kicad-happy (MIT) already defines a good datasheet cache convention to copy: `datasheets/<MPN>.pdf` plus `manifest.json` with sha256, and extracted JSON with page-level evidence.

## Repos

| Repo | What it is | Language | License | Last activity |
| --- | --- | --- | --- | --- |
| [qs-1/bredbord](https://github.com/qs-1/bredbord) (upstream) | The 3D breadboard simulator this fork tracks | TypeScript | MIT | 2026-12-17 |
| [qs-1/rp2040-wasm](https://github.com/qs-1/rp2040-wasm) | RP2040 emulator in C compiled to WASM, pin-level API | C → WASM, JS API | MIT (boot ROM BSD-3 plus GPLv2 float library, see NOTICE.md) | 2026-12-16 (v0.1.2) |
| [wokwi/rp2040js](https://github.com/wokwi/rp2040js) | RP2040 emulator in TypeScript (Wokwi's Pico) | TypeScript | MIT | 2026-12-16 (v1.4.4) |
| [wokwi/avr8js](https://github.com/wokwi/avr8js) | AVR CPU core plus peripherals, no board glue | TypeScript | MIT | 2026-08-31 (0.21.1) |
| [wokwi/wokwi-cli](https://github.com/wokwi/wokwi-cli) | CLI, MCP server, scenario runner, diagram linter (client of Wokwi cloud) | TypeScript | MIT | 2026-10-23 |
| [wokwi/wokwi-elements](https://github.com/wokwi/wokwi-elements) | Visual web components for parts, with pin metadata | TypeScript (Lit) | MIT | 2026-12-17 |
| [sharpie7/circuitjs1](https://github.com/sharpie7/circuitjs1) | Falstad circuit simulator, GWT build | Java (GWT) | GPL-2.0 | 2022-11-04 |
| [pfalstad/circuitjs1](https://github.com/pfalstad/circuitjs1) | Active CircuitJS fork with a TypeScript port (`ts/`, 310 files) | Java plus TypeScript | GPL-2.0 | 2026-11-22 ("5.0.6ts") |
| [eelab-dev/EEcircuit](https://github.com/eelab-dev/EEcircuit) | ngspice compiled to WASM, in-browser SPICE | TypeScript | MIT | 2026-10-06 |
| [fritzing/fritzing-app](https://github.com/fritzing/fritzing-app) | Fritzing; ngspice-based simulator since 1.0 | C++ / Qt | GPL-3.0 (parts CC-BY-SA) | 2026-07-28 |
| [eeTools/SimulIDE-dev](https://github.com/eeTools/SimulIDE-dev) | Real-time circuit simulator with MCUs (AVR, PIC, QEMU-based ESP32/STM32, scripted CPUs) | C++ / Qt | AGPL-3.0 | 2026-12-17 |
| [yaqwsx/jlcparts](https://github.com/yaqwsx/jlcparts) | Searchable JLCPCB/LCSC parts table, static site | Python plus JS | MIT | 2026-06-23 |
| [uPesy/easyeda2kicad.py](https://github.com/uPesy/easyeda2kicad.py) | LCSC/EasyEDA symbols, footprints and 3D models to KiCad | Python | AGPL-3.0 | 2026-04-08 |
| [hildogjr/KiCost](https://github.com/hildogjr/KiCost) | BOM costing across distributors (Nexar, DigiKey, Mouser, element14, TME) | Python | MIT | 2026-07-08 |
| [openscopeproject/InteractiveHtmlBom](https://github.com/openscopeproject/InteractiveHtmlBom) | Interactive HTML BOM with sourced/placed checklists | Python plus JS | MIT | 2026-12-09 |
| [aklofas/kicad-happy](https://github.com/aklofas/kicad-happy) | Agent skills for KiCad: BOM, datasheets, distributors, SPICE | Python plus Markdown skills | MIT | 2026-11-15 |

rp2040-wasm, upstream bredbord and kicad-happy were not on the suggested list. I added them because they answer the Pico and datasheet questions more directly than anything else found.

### qs-1/bredbord (upstream)

**Mechanism**
- The Pico lives in `src/engine/sim/pico/`, 1,410 lines in total:
  - `chip.ts` (651), `apart.ts` (379), `check.ts` (122), `program.ts` (112), `core.ts` (92), `wiring.ts` (30), `worker.ts` (24).
  - Host and UI are in `src/app/pico/host.ts` and `src/ui/pico-screen.ts`.
  - First commit: 2026-12-15 ("Pico: MicroPython in the editor, in step with the circuit"). Latest: 2026-12-16 ("Nano and Pico: fixes from running other people's programs").
- `PICO_MODEL` is a `ChipModel`:
  - Family `'RP2040'`, traits `voh 3.3`, `roh 75`, `vol 0`, `rol 60`, `threshold 1.65`, `pull 50000`.
  - Schmitt inputs: rise 1.8 V, fall 1.45 V. RUN is biased to 3.3 V through 50 kΩ. `MAX_VCC` is 5.5.
- Power:
  - `PICO_POWER = { vbus: 40, v3: 36, gnd: [3,8,13,18,23,28,33,38] }`.
  - VBUS is fixed at 5 V and 3V3 at 3.3 V, as if on USB power. VSYS (≈ 5 − 0.3 V) is fed only to ADC channel 3; the VSYS pin itself is not driven.
  - A pin above 3.3 + 0.5 V raises the problem "Too much voltage … limit 3.3 V".
- Coupling to the circuit:
  - The emulated chip runs ahead of the circuit by up to `AHEAD = 2000` µs.
  - It stops early when a pin it drives could feed back into a pin it reads; this uses rp2040-wasm's `watch(mask, stop)`. The circuit then catches up and answers.
  - High-speed buses (the TFT and amp parts) are handed over word by word rather than edge by edge.
  - A played program can run on its own worker thread (`apart.ts`, `worker.ts`).
- Firmware: MicroPython (`main.py` saved through the raw REPL), a bundled Doom, or the user's own UF2 (kept for the session only).
- Dependencies: `rp2040-wasm: 0.1.2` and `avr8js ^0.21.1`.
- Neither upstream nor the fork has a current-along-wire animation (grep found none). Current shows only indirectly: LED brightness, meter readings, the problems list.

**Steal**
- The whole Pico subsystem.
- The run-ahead / stop-on-feedback coupling. It keeps a 125 MHz core from synchronising with the circuit every few cycles.
- The `'RP2040'` family traits and the overvoltage check.

**Avoid**
- Drifting further from upstream. It moves fast: 68 commits touching 146 files (+12,461 / −1,581 lines) since the merge-base, three days ago. The fork carries about 65 uncommitted modified files, so every week of delay makes the merge harder.

### qs-1/rp2040-wasm

**Mechanism**
- A C emulator compiled to WASM. Per its README it models:
  - both cores;
  - timed peripherals: UART, SPI, I2C (controller and target), PWM, ADC, PIO, DMA, USB, RTC;
  - flash;
  - "a USB host that opens a CDC device's serial port".
- Speed, author-reported via `npm run bench` on Node 24 (unverified by me): about 125 MIPS interpreted and 800 MIPS with the JIT (`src/jit.mjs` compiles hot Thumb code to WebAssembly). The same loop runs at 20 MIPS on rp2040js. The README adds: "Real code gains less from the JIT".
- API (`src/index.d.mts`):
  - Pin state: `pins{out, oe, in, pullUp, pullDown}` bitmasks.
  - Pin I/O: `drive(mask, levels)`, `watch(mask, stop)`, `onChange`.
  - Bus devices: `connect(device)`, `at`, `tap`.
  - ADC: `adc(ch, volts)`.
  - USB and serial: `usb(plugged)`, `serialOpen`, `serialWrite`, `serialRead`, `uartRead`.
  - `cpuSpeed`.
- `src/devices.mjs` holds about 230 lines of ready devices (`i2cRegisters`, `spiDevice`, `uartDevice`). Each edge a device must answer stops the chip and returns to JavaScript.
- Known gaps (README):
  - flash past 2 MB reads 0;
  - PIO `OUT_STICKY` is not modelled;
  - RAM-only (`no_flash`) UF2s do not run;
  - "The USB controller works only as a device".

**Steal**
- `uartDevice(chip, { tx: 0, rx: 1, baud: 31250 })` is exactly what a Clocker bench test needs to inject DIN MIDI clock into GP1.
- `adc(ch, volts)` can be fed from `sim.netVolts` on the pot wiper (Clocker's `SWING_ADC` on GP26).

**Avoid**
- Relying on it for USB MIDI. Clocker's `tusb_config.h` sets `CFG_TUD_CDC 0` and `CFG_TUD_MIDI 1`. The emulated host only opens CDC, so `tud_mounted()` will most likely stay false. That is inferred from the README, not tested.
- Bundling the boot ROM carelessly. `dist/bootrom-b2.bin` is mostly BSD-3, but its float library (`mufplib*.S`) is distributed under GPLv2. Keep it a separate file with its notice, as upstream does.

### wokwi/rp2040js

**Mechanism**
- `src/simulator.ts` drives a single `CortexM0Core` with an `executeInstruction` loop at 125 MHz.
- `src/gpio-pin.ts`:
  - `GPIOPinState { Low, High, Input, InputPullUp, InputPullDown, InputBusKeeper }`.
  - `addListener(cb)` reports output changes; `setInputValue(bool)` drives an input.
- The ADC exposes `channelValues` plus an `onADCRead` hook, so a host can supply the voltage at the moment of conversion.
- Missing or minimal peripherals: IO_QSPI, ROSC and VREG are unimplemented. SSI is minimal, and the README says flash writing is not supported.
- CI builds Pico SDK 1.2.0 to 2.3.1 `hello_usb` and runs it.
- Loads hex or UF2 (needs the boot ROM) and has a GDB server.
- Wokwi's Pico page says "Only a single core is simulated" and lists USB as partial (CDC only).

**Steal**
- The six-state pin enum as the vocabulary at the MCU/circuit boundary.
- The lazy `onADCRead` idea: sample the circuit only when firmware converts.
- The gdbdiff method from the author's project log (see Resources): step real silicon and the model side by side and diff CPU state.

**Avoid**
- Using it instead of rp2040-wasm now. It is single-core, about 6× slower on the README benchmark, and has no coupling layer for bredbord.

### wokwi/avr8js

**Mechanism**
- `src/peripherals/gpio.ts`:
  - `PinState { Low, High, Input, InputPullUp }`.
  - `AVRIOPort.addListener`, `pinState(i)`, `setPin(i, bool)`.
- ADC uses `channelValues`. The README is explicit that it "only implements the AVR CPU core" and that boards need "glue code".
- Bredbord's glue is in the fork's `src/engine/sim/nano.ts`. `AvrFirmwareRun.step(io)` does four things:
  1. Copies each header pin's level into `setPin`.
  2. Runs `AVR_SLICE_CYCLES = 64` (`avrInstruction(cpu); cpu.tick()`).
  3. Reads back `pinState` into `io.set` (0 / 1 / null) and `io.pull(header, …)` for `InputPullUp`.
  4. Returns 64/16e6 s, a 4 µs quantum, as the next wake-up.

**Steal**
- The boundary: CPU core as a library, the circuit glue owned by bredbord (`ChipIO`).

**Avoid**
- Fixed-quantum lockstep for fast chips. At 125 MHz, a 64-cycle slice is 0.5 µs, which means millions of synchronisation points per second. Upstream's run-ahead design exists for this reason.

### wokwi/wokwi-cli

**Mechanism**
- Scenarios live in `packages/cli/src/TestScenario.ts`: YAML with `version: 1` and a list of `steps`.
- Step keys registered in `commands/simulate.ts`:
  - `delay`, `wait-serial`, `write-serial`;
  - `expect-pin`, `expect-chip-output`, `set-control`;
  - `take-screenshot`, `touch`, `touch-press`, `touch-release`, `touch-move`.
- `ExpectPinCommand` calls `client.pinRead` and compares a digital 0/1 only.
- The simulation is remote. The client connects to `DEFAULT_SERVER = 'wss://wokwi.com/api/ws/beta'` and needs `WOKWI_CLI_TOKEN`.
- MCP tools (`mcp/WokwiMCPTools.ts`):
  - simulation control: `wokwi_start_simulation`, `stop`, `resume`, `restart`, `get_status`;
  - serial and pins: `write_serial`, `read_serial`, `read_pin`, `set_control`;
  - capture: `take_screenshot`, `export_vcd`.
- `packages/diagram-lint` rules: `duplicate-id`, `invalid-pin`, `missing-component`, `unknown-part-type`, `wrong-coord-names`, `invalid-attribute`, `misplaced-coords`, `redundant-parts`, `unsupported-part`.
- Also: custom chips compiled to WASM with WASI-SDK, VCD export, coverage and a heap monitor.

**Steal**
- The scenario shape: steps, `wait-*` with timeouts, `expect-*`.
- The MCP verb list as the minimum agent surface.
- VCD export, so traces open in standard tools.
- The lint rule names as a checklist for bredbord's YAML validator.

**Avoid**
- The cloud dependency and the token.
- Digital-only expectations. Bredbord has analog values, so its expectations can assert volts and amps.

### wokwi/wokwi-elements

**Mechanism**
- `src/pin.ts` defines `ElementPin { name, x, y, signals: PinSignalInfo[], number?, description? }`.
- Signals are typed: `i2c`, `spi`, `usart`, `power{ voltage }`, `pwm`, `analog`.
- Pins named `GND.1`, `GND.2`, … are internally connected (the same convention appears in Wokwi's Pico page).
- Purely visual, with no electrical behaviour.

**Steal**
- Typed pin signals on bredbord `PartDef`s, for example `GP26: [gpio, analog(ch 0)]` and `3V3: power(3.3)`. Checks can use them ("SWING_ADC must land on an ADC-capable pin"), and `describe` tools can explain pins to agents.

**Avoid**
- Nothing structural; just note it carries no electrical model.

### sharpie7/circuitjs1 and pfalstad/circuitjs1

**Mechanism**
- Modified Nodal Analysis (MNA), described in `INTERNALS.md`.
- `calculateWireClosure` merges wire-connected posts into one node before building the matrix, the same thing bredbord's `Connectivity` union-find does.
- Wire currents are not in the matrix:
  - `calcWireInfo` orders wires so that one end has every non-wire neighbour known, then `calcWireCurrents` sums `getCurrentIntoNode` of those neighbours (KCL).
  - On a cycle of wires it stops with "wire loop detected".
- Current dots (`CircuitElm.java`):
  - `drawDots` draws 4×4 px squares every 16 px, offset by `pos %= 16`.
  - `updateDotCount` does `cadd = cur*currentMult; cadd %= 8; return cc + cadd`.
  - In `CirSim.java` (~line 1288), `c = exp(currentBar/3.5 − 14.2)` and `currentMult = 1.7 * inc_ms * c`, so speed is linear in current with a user slider for gain. The sign flips for electron flow.
- Probe-anywhere readouts:
  - Hovering an element calls `getBasicInfo`, which shows `I = …` and `Vd = …`; subclasses add more (the resistor adds `R` and `P`).
  - Hovering a post shows that node's voltage (`mousePost` / `getPostVoltage`, `CirSim.java` ~1420).
  - Wires are coloured by voltage (`getVoltageColor`).
- Optocoupler (`ts/OptocouplerElm.ts`) is a composite subcircuit:
  - `DiodeElm 6 1` drives `CCCSElm 1 2 3 4`, which feeds the base of `NTransistorElm 3 4 5`.
  - The current-controlled current source applies a piecewise polynomial CTR curve, capped at 100 µA of base current and scaled by a `ctr` parameter. Beta is 700.
- Also present: dependent sources (CCCS, CCVS, VCCS, VCVS), `TransformerElm`, `SubcircuitElm`.

**Steal**
- The dot animation (phase += I·gain·dt, squares every N px). It is O(wires) per frame.
- Hover readouts of I, Vd and P as the zero-setup meter.
- Voltage colouring of wires.
- Opto-as-composite as a fallback model.

**Avoid**
- The ordered KCL pass: breadboard strips, rails and parallel jumpers create loops.
- Copying code: it is GPL-2.0 and bredbord is MIT. Reimplement from the description.

### eelab-dev/EEcircuit

**Mechanism**
- `src/workers/simulationWorker.ts` runs ngspice compiled to WASM (`eecircuit-engine ^1.8.0`): `new Simulation(); await start(); setNetList(netlist); await runSim()`.
- A pool of 4 workers with a 30 s timeout. Results stay in the browser.

**Steal**
- An optional "deep check": export one subcircuit (for example the opto plus its resistor) to a SPICE netlist and run it in a worker when a vendor SPICE model exists.

**Avoid**
- SPICE as the interactive engine. Transient runs per edit are slow and can fail to converge, and MCUs and modules such as the Pico or B0505S have no SPICE model.

### fritzing/fritzing-app

**Mechanism**
- `src/simulation/simulator.cpp` loads ngspice through `sharedspice.h`.
- Parts that lack a model are greyed out (`greyOutNonSimParts`), and over-limit parts show smoke images.
- `updateMultimeter` reads three probe connectors: "com probe", "v probe", "a probe". It handles voltmeter (DC), ammeter and ohmmeter variants; ohms are computed as V/I with a test source.
- `modelpartshared.cpp` reads `<spice><line>` and `<model>` from each part's `.fzp` file, with connector placeholders, plus `<url>` for the datasheet. (I read the simulator through `git show` because the clone was sparse.)

**Steal**
- Make inert parts look inert. Grey them out, and have every instrument say "unknown: U9 has no model" instead of showing 0 V.
- A per-part model block in the part definition, like `<spice>`, and a datasheet URL beside it.

**Avoid**
- GPL-3.0 code.
- An ngspice-per-edit loop.
- Physical-probe-only measurement. Fritzing needs a multimeter part with wired probes.

### eeTools/SimulIDE-dev

**Mechanism**
- `src/microsim/cores/qemu/qemudevice.h` defines `qemuArena_t`, a shared-memory block between the simulator and a QEMU process. It holds:
  - `simuTime` and `qemuTime` in picoseconds;
  - register data and address;
  - IRQ;
  - `gpioIn` / `gpioSeq`;
  - I2C fields;
  - a `simuAction` enum.
- ESP32 and STM32 run through QEMU this way.
- `cores/scripted/scriptcpu.h` lets an MCU be written in AngelScript.
- Instruments are separate components: voltmeter, ampmeter, probe, oscilloscope, logic analyzer.

**Steal**
- The scripted-CPU idea for Pico option (b): a short script that owns pins and time.
- Picosecond-resolution time sync between engines.

**Avoid**
- AGPL-3.0 code and QEMU's operational weight.

### yaqwsx/jlcparts

**Mechanism**
- `jlcparts/jlcpcb.py` uses the official `open.jlcpcb.com` API with JOP HMAC-SHA256 auth (`JLCPCB_APP_ID`, `JLCPCB_ACCESS_KEY`, `JLCPCB_SECRET_KEY`). It also uses website endpoints under `jlcpcb.com/api/overseas-pcb-order/v1/…`.
- Datasheet fallback order: `datasheetUrl` → `dataManualUrl` → `dataManualOfficialLink`.
- `LCSC-API.md` documents unofficial LCSC endpoints.
- Output is a static site with an IndexedDB client.

**Steal**
- The datasheet field fallback order.
- An offline, cached catalogue for fast agent lookups.

**Avoid**
- Website-internal endpoints for anything that must keep working.

### uPesy/easyeda2kicad.py

**Mechanism**
- `easyeda/easyeda_api.py` calls:
  - `https://easyeda.com/api/products/{lcsc_id}/components`;
  - an SVG endpoint;
  - `modules.easyeda.com/3dmodel/{uuid}` and a STEP endpoint.
- `easyeda_importer.py`:
  - datasheet = `lcsc.url`, falling back to `https://www.lcsc.com/datasheet/{C#}.pdf`;
  - MPN and manufacturer come from `c_para`;
  - symbol pins carry names.

**Steal**
- LCSC C-number → named symbol pins, as a second source to cross-check a datasheet pinout.
- LCSC C-number → 3D model for the visualizer.

**Avoid**
- AGPL-3.0 code and unofficial endpoints. Use it as documentation of URL shapes only.

### hildogjr/KiCost

**Mechanism**
- One module per distributor in `kicost/distributors/`:
  - `api_nexar`: GraphQL at `https://api.nexar.com/graphql`, token from `identity.nexar.com`, `supMultiMatch` with at most 20 parts per query, `bestDatasheet{name,url}`, sellers and offers.
  - `api_digikey`: through `kicost_digikey_api_v3`, `primary_datasheet`.
  - `api_mouser`: `api.mouser.com/api/v1.0`, `DataSheetUrl`.
  - Also `api_element14`, `api_tme`, `api_partinfo_kitspace`.
- A `QueryCache` with a TTL. `distributors_info.py` lists BOM-paste URLs per distributor.

**Steal**
- One adapter per distributor behind one interface.
- Batch queries and a TTL cache keyed by MPN.

**Avoid**
- Coupling to third-party wrapper packages for the DigiKey API; call v4 directly.

### openscopeproject/InteractiveHtmlBom

**Mechanism**
- `DATAFORMAT.md` defines the `pcbdata` JSON: `bom.both`, `bom.F`, `bom.B`, fields and nets.
- Default checkbox columns are `['Sourced', 'Placed']`, persisted in `localStorage` under `KiCad_HTML_BOM__<title>__…`.
- Hovering a BOM row highlights the part on the board.

**Steal**
- Sourced / Placed (plus "Tested") columns as the order-recap-to-build checklist.
- Two-way highlight between BOM row and breadboard part.

**Avoid**
- The KiCad PCB input; bredbord's layout is the board.

### aklofas/kicad-happy

**Mechanism**
- Skills: `bom`, `datasheets`, `digikey`, `element14`, `jlcpcb`, `kicad`, `lcsc`, `mouser`, `pcbway`, `spice`.
- `datasheet-extraction.md` defines the cache layout:
  - PDFs at `<project>/datasheets/<MPN>.pdf`;
  - extractions at `datasheets/extracted/<sanitized_mpn>.json`, plus `.scout.json` and `.plan.json`;
  - a `manifest.json`.
- MPNs are sanitized by replacing anything outside `[A-Za-z0-9_.-]` with `_`.
- `lookup()` compares sha256 to detect stale extractions.
- Each value is a `SpecValue` with `min / typ / max / unit / condition`, plus an evidence page and a confidence, behind "trust gates". There are six categories and a 0–100 quality score; schemas are in `skills/datasheets/schemas/`.
- Download notes:
  - DigiKey links are direct PDFs.
  - element14 (Farnell CDN) has no bot protection.
  - LCSC's CDN works.
  - Mouser blocks automated downloads.
  - Some manufacturers need a browser User-Agent.
  - A Playwright fallback is opt-in.
- LCSC lookup goes through `jlcsearch.tscircuit.com` (no auth; extra fields dropped 2026-09) and `wmsc.lcsc.com/ftps/wm/product/detail?productCode=C…`, which returns `pdfUrl`.

**Steal**
- The cache convention almost as-is (see the storage convention below).
- Evidence page plus confidence on every extracted value.
- sha256 staleness checks.
- The per-distributor download notes.

**Avoid**
- Building the full LLM extraction pipeline before a deterministic need exists. Start with pinout and absolute maximum ratings only.

## Resources

1. **Wokwi docs: [wokwi-pi-pico reference](https://docs.wokwi.com/parts/wokwi-pi-pico)**
   - Wokwi's Pico runs on rp2040js, and "Only a single core is simulated".
   - USB is partial (CDC serial only), I2C and SPI are master-only, DMA works only for PIO, the temperature sensor always reads 0, and SSI is "just the minimum to make the bootloader happy".
   - RUN, 3V3_EN and ADC_VREF are "not available in the simulation".
   - Ground pins are named `GND.1` to `GND.8` (physical 3, 8, 13, 18, 23, 28, 33, 38), the same list as upstream bredbord's `PICO_POWER.gnd`.

2. **Wokwi docs: [Chips API, Analog](https://docs.wokwi.com/chips-api/analog)**
   - Verbatim: "Wokwi is a digital simulator with basic analog support, so there is currently very limited analog simulation."
   - "The reference voltage for all the virtual ADCs is 5 volts (regardless of the MCU)." A Pico's 3.3 V ADC range is therefore not modelled faithfully.
   - Analog is just `pin_adc_read` / `pin_dac_write` on single pins. There are no currents and no loads.
   - Conclusion: Wokwi is a model for UX and test scenarios, not for current flow.

3. **Wokwi docs: automation scenarios** (docs.wokwi.com, wokwi-ci section)
   - Scenario files are YAML: a name, a version, then ordered steps, run by `wokwi-cli --scenario`.
   - Steps either act (`set-control`, `write-serial`), wait (`delay`, `wait-serial`) or assert (`expect-pin`).
   - Serial output is the main assertion channel; pin checks are digital.
   - The same file runs in CI, which is the property we want for agent-generated bench checklists.

4. **Wokwi docs: diagram.json format**
   - A part is `{ type, id, top, left, attrs }`. Connections are `[from, to, color, routeHints]` with `id:pin` endpoints.
   - Wire routing hints are stored with the connection. The diagram is both netlist and layout, like bredbord's `CircuitDoc`.
   - Pin names are per-part strings and are validated by the linter (`invalid-pin`).

5. **Wokwi docs: custom chips getting started**
   - A custom chip is C compiled to WASM plus a `chip.json` declaring pins and attributes.
   - Behaviour is event-driven: watch pins, then write pins or set timers.
   - This is the pattern for a TLP2355 in Wokwi: watch the input pin, write VO. Behaviour is digital only, so it cannot express "IF must exceed 1.6 mA".

6. **Uri Shaked, Hackaday.io project log: [Raspberry Pi Pico Emulator](https://hackaday.io/project/177082-raspberry-pi-pico-emulator)** (logs "Hardcore GDB Debuggin'", 2021-03-22, and "[gdbdiff bug squashing!](https://hackaday.io/project/177082-raspberry-pi-pico-emulator/log/192865-gdbdiff-bug-squashing)", 2021-05-15)
   - rp2040js was live-coded from scratch on streams starting 2021-01-25, building on the author's avr8js experience.
   - gdbdiff "runs the same piece of code on both the physical Pi Pico … and the emulated Pi Pico, instruction by instruction, and compares the CPU state after each instruction". It talks to the silicon through OpenOCD and to the emulator through its gdbserver stub.
   - Bugs it found were Cortex-M0+ flag errors (ADD T2, ADCS overflow, CMP carry) and LSRS shifting by 32 or more. The last one broke `printf()` number output.
   - The Pico SDK flag `PICO_DEOPTIMIZED_DEBUG` disables optimisation so emulated code is debuggable.
   - Lesson for us: validate behavioural models differentially against the real bench, for example the multimeter readings of the built Clocker versus simulated values.

7. **CircuitJS [`INTERNALS.md`](https://github.com/pfalstad/circuitjs1/blob/master/INTERNALS.md)**
   - MNA with wires collapsed into nodes before solving, which shrinks the matrix.
   - Wire currents are reconstructed after the solve, for display only.
   - Nonlinear elements iterate per timestep, and linear circuits reuse the factored matrix.
   - Element current is the quantity animated; the dots are pure presentation.

8. **Toshiba [TLP2355 datasheet](https://toshiba.semicon-storage.com/info/TLP2355_datasheet_en_20260115.pdf)**, Rev 10.0.A dated 2026-04-07. Local copy in `clocker/datasheets/`; the file name says 20260115.
   - The output is a logic buffer: LED on gives VO high. The TLP2358 is the inverter version.
   - Totem-pole output. VCC 3–20 V. tpd 250 ns max. A 0.1 µF bypass between pins 6 and 4 is mandatory ("may not switch properly" without it).
   - LED: VF 1.45 / 1.55 / 1.70 V at 10 mA. Recommended IF(ON) 2–10 mA. IFLH typ 0.5, max 1.6 mA. VFHL min 0.8 V. IHYS typ 0.05 mA. Absolute maximum IF 20 mA, VR 5 V.
   - Output and supply:
     - ICCL typ 1.4 mA and ICCH typ 1.9 mA, both max 3.0 mA.
     - IOSL typ 100 mA at 3.6 V. IOSH typ −14 mA at 3.6 V.
     - VOH at 3 V and −2.6 mA: min 1.78 V, typ 2.1 V.
     - Absolute maximum IO +25 / −15 mA.
   - Derived model values (my arithmetic): roh ≈ (3 − 2.1) V / 2.6 mA ≈ 350 Ω, and rol ≈ 3.6 V / 100 mA ≈ 36 Ω.

9. **B0505S-1WR3 datasheets, two of them**: Mornsun [B_S-1WR3](https://www.mornsun-power.com/public/uploads/pdf/B_S-1WR3.pdf) (linked from `src/ui/about.ts`) and a Xingning Yicheng B_S-1WR3 V1.0 (the PDF actually committed in `clocker/datasheets/B0505S-1WR3.pdf`).
   - Both list the same headline figures: 5 V in (4.5–5.5 V), 5 V out, 200 mA maximum, 20 mA minimum load, unregulated.
   - The second-source sheet gives:
     - efficiency 82 / 86 % (min / typ) at full load;
     - input current at 5 V: 240 mA full load and 6 mA no load (typ), 250 and 10 mA max;
     - load regulation from 10 to 100 % load: typ 5 %, max 15 %;
     - maximum capacitive load 2,400 µF;
     - continuous, self-recovering short-circuit protection;
     - isolation 1,500 VDC for 1 minute, 20 pF isolation capacitance;
     - 200–340 kHz switching.
   - The Mornsun sheet I read earlier gives about 10 % load regulation over 20–200 mA and about 8 mA no-load input current.
   - The BOM (`hardware/perfboard/bom.md`) says "Mornsun B0505S-1WR3", but the committed PDF is from another maker. This is a live example of why a datasheet must be pinned to the ordered manufacturer.

10. **DigiKey API portal** (developer.digikey.com): Product Information V4, Order Status, MyLists, Ordering
    - Product Information V4 returns the datasheet URL per product and uses OAuth2 client-credentials (two-legged).
    - Order Status reads a customer's orders and needs three-legged OAuth, so the user logs in once.
    - MyLists can create and populate lists, which gives a BOM-to-cart path. Ordering requires a credit (net-terms) account.
    - Rate-limit numbers were not captured (unverified).

11. **Nexar**: API page, compare-plans page, support article on part limits
    - GraphQL over OAuth client credentials. A "part" counts against a monthly quota.
    - Evaluation tier: 100 parts lifetime. Standard: 2,000 per month, without specs or datasheets. Pro: 15,000 per month, with datasheets (`bestDatasheet`, `documentCollections`) as a paid add-on.
    - Prices of about $500 and $2,000 per month come from a third party, zenode.ai (unverified).
    - Conclusion: not a free datasheet source.

12. **Mouser API**: Order History API page, Cart API page, API guide PDF. Read through verbatim search-engine extracts; the api-hub page timed out in the fetcher.
    - Order History endpoints: `ByDateRange`, `ByDateFilter`, by `salesOrderNumber` and by `webOrderNumber`. This is the order-recap source for Mouser.
    - Cart API: up to 100 items per request and 399 per cart.
    - Search returns `DataSheetUrl`, but automated PDF downloads are blocked (kicad-happy's notes).
    - Auth is an API key (separate keys for search and order, unverified).

13. **LCSC API docs** (lcsc.com/docs): index, how to apply, API list
    - Access requires an application approved with a business licence.
    - Requests are signed with SHA-1 over key, nonce, secret and timestamp, with a 60 s timestamp window and an IP whitelist.
    - Endpoints include `keywordsearch` and `productdetails`. Luminovo and CalcuQuote are listed as authorized third parties.
    - Conclusion: a hobbyist cannot rely on it. The public datasheet URL patterns (`lcsc.com/datasheet/C….pdf`, `wmsc.lcsc.com/…/product/detail`) are unofficial but work today.

14. **D2S-FLOW** ([arXiv 2502.16540](https://arxiv.org/abs/2502.16540))
    - LLM extraction of specs from datasheets reaches 0.86 exact match, 0.92 F1 and 0.96 "EC" on 80 datasheets.
    - Accuracy comes from structure: locate the relevant section first, then normalise units, then extract.
    - About 1 value in 7 is not an exact match, so values must keep a page reference and be checkable.

15. **PCBSchemaGen** ([arXiv 2602.00510](https://arxiv.org/abs/2602.00510))
    - It builds a knowledge graph from IC datasheets. Each IC is reduced from about 16k tokens to about 300 tokens, a 30–70× cut, while keeping pin roles and constraints.
    - Pins map to about 34 semantic roles (for example `primary_vdd`). The graph encodes isolation boundaries; the worked example is an isolated DC-DC converter.
    - Verification is deterministic: an electrical rules check, then knowledge-graph pin checks, then subgraph isomorphism. It found LLM-only verification "prone to hallucinations".
    - Benchmark: 23 tasks across digital, analog and power.

16. **PelerinCorp datasheet-extractor** (Hugging Face model card)
    - A Qwen3-4B LoRA fine-tune that extracts 93.3 % of fields correctly on 30 unseen datasheets, so about 1 field in 15 is wrong.
    - It runs locally, which avoids sending PDFs to a cloud model.
    - The model card lists the typical errors (unit and condition confusion), the same failure mode as D2S-FLOW.
    - A related claim, the "chipsnitch" pinout benchmark (638 pins, 98.7 % names matching KiCad), comes from a search snippet only (unverified).

## Feasibility for bredbord

### Clocker facts the models must satisfy

All of these come from `circuits/clocker/clocker-breadboard-2x830.yaml`.

- **Clock path:** Pico GP2–GP5 (A1.4–A1.7) → U1 74AHCT125, powered from VBUS 5 V → R1–R4 680 Ω → TLP2355 LED (U3–U6, anode pin 1, cathode pin 3 to GND).
  - Expected IF ≈ (5 − 1.55) / 680 ≈ 5.1 mA. That is inside the recommended 2–10 mA and 3× above IFLH max (1.6 mA).
  - TLP VO (pin 7 on the breakout) goes through R11–R14 1 kΩ to jack tips J1–J4.
- **Isolated side:**
  - +5V_ISO comes from U9 pin 4 and GND_ISO from U9 pin 3. U9 is the B0505S, its input fed from VBUS and GND.
  - R29 (220 Ω) across the isolated rails draws 22.7 mA, which meets the converter's 20 mA minimum load.
  - Five TLPs add 5 × 1.4–1.9 mA (ICC typ, datasheet) ≈ 7–10 mA. The isolated load is about 30–33 mA of 200 mA.
- **Other paths:**
  - RUN: GP7 → U2 → U7.
  - MIDI in: U8 TLP2361 on 3V3 → GP1.
  - MIDI out: GP0 → U10 SN74HC04 → Q1 2N7000 → J7.
  - LED: GP6 → R8 220 Ω → D1.
  - Swing pot: RV1 10 k → GP26.
- **Power:** Clocker is USB-powered (VBUS = A1.40), which fits upstream's "VBUS fixed at 5 V" assumption.
- **Firmware:** Pico SDK C with tinyusb USB-MIDI (`CFG_TUD_CDC 0`, `CFG_TUD_MIDI 1`) and DIN MIDI on `uart0` at 31,250 baud (GP0 TX, GP1 RX). It polls `tud_mounted()` without blocking.

### Pico: three options

| Option | What it is | Effort | Value | Risks |
| --- | --- | --- | --- | --- |
| (a) Static behavioural model | `ChipModel` with `'RP2040'` traits (copy upstream: roh 75 Ω, rol 60 Ω, threshold 1.65 V, Schmitt 1.8 / 1.45 V). 3V3 fixed at 3.3 V when VBUS is present. GPIO levels declared in YAML (`sim: { pins: { GP2: 1, GP6: 1, GP0: 1 } }`). Idle draw as a constant load. 3.3 V overvoltage problem. | 0.5–1 day | All DC currents visible: LED, the 4 opto LEDs, buffer inputs, 3V3 rail. The meter reads real voltages. No timing. | Declared states can disagree with firmware; there is no check that they match. |
| (b) Scripted model | Reuse the Nano generator-sketch pattern in `nano.ts` (`SKETCHES`, `yield seconds`), or a declarative pin profile such as `GP2: square(2 Hz, 50 %)` or a "24 PPQN at 120 BPM" helper. | 1–2 days on top of (a) | Clocks toggle, the scope shows waveforms and current dots move over time. Agents can write it. Enough for bench checklists. | Duplicates firmware logic; can drift from `main.c`. |
| (c) Full emulation | Port upstream's `src/engine/sim/pico/*`, the `'RP2040'` family, the power and overvoltage changes in `simulator.ts`, `parts.ts` kind `'pico'`, the `rp2040-wasm` dependency and host/UI. Then map the compile catalogue's `pico-h` to `pico`. | 2–5 days, mostly merge conflicts. Either merge upstream (68 commits) or cherry-pick about 1.4k lines of core plus edits to shared files. | Runs the real `clocker.uf2`, with real timing, real GPIO and real ADC. DIN MIDI clock can be injected with `uartDevice` on GP1. | USB MIDI will not enumerate (host is CDC-only). Whether Clocker emits clocks with no MIDI input is unverified. Merge cost grows daily. |

Recommendation: do (a) now. It is small, and the `'RP2040'` traits and power fix are the same code (c) needs. Schedule (c) as an upstream merge rather than a rewrite. Skip (b) unless a bench checklist needs timing before (c) lands. rp2040js on its own is not worth integrating now that rp2040-wasm exists with the coupling already written.

### TLP2355 behavioural model

The input side is a real diode, so LED current is solved, not guessed. Add `addDiode(A, K, vf = 1.55, g)` with g ≈ 1/10 Ω. The LED's series resistance is not in the datasheet; 10 Ω is an assumption that only matters at high IF.

The output side is a chip slot:

- **Powered when** VCC − GND ≥ 3 V (VCC pin 8 and GND pin 6 on the 8-pin breakout; pins 6 and 4 on the bare SO-6).
- **Logic:**
  - VO high when IF > threshold, else low.
  - Use threshold = 1.6 mA (datasheet max) for a worst-case model, or 0.5 mA typ for a nominal one.
  - Keep 0.05 mA hysteresis.
- **Drive:** `voh = VCC`, `roh ≈ 350 Ω`, `vol = 0`, `rol ≈ 36 Ω` (derived above). Add ICC ≈ 1.9 mA high / 1.4 mA low as an idle load on VCC.
- **Problems to flag:**
  - IF > 20 mA (absolute maximum);
  - reverse voltage > 5 V;
  - VCC > 20 V;
  - IF between 0 and 2 mA ("below recommended IF(ON), may not switch");
  - output current beyond +25 / −15 mA;
  - optionally, no 0.1 µF between VCC and GND within the same strip. This is a layout check, not a simulation check.

One engine detail needs a spike. `ChipIO.volts()` is measured against the chip's own ground, which here is GND_ISO, while the LED sits in the main ground domain. The difference V(A) − V(K) is still valid. Re-evaluation, however, must be triggered by the LED diode switching, not by a logic threshold on A. The simplest robust route is a dedicated part kind in `simulator.ts` whose output slot reads `diodeCurrent(d)` after each settle, rather than a plain `dip` `ChipModel`.

The fallback is a CircuitJS-style composite: diode → current-controlled source with a CTR curve → NPN, which could map onto the transport current of bredbord's transistor model. It needs a current-controlled coupling across two clusters that share no conductance, which the current `Network` may not support (unverified). Prefer the slot model.

TLP2361 (MIDI in) and TLP2358 can reuse the model with inverted logic. Check each datasheet's thresholds; I did not verify the TLP2361.

### B0505S behavioural model

- **Output:** `addBranch(+VOUT, −VOUT, g = 1/Rout, v = Voc)`. This is one Thevenin branch, floating relative to the input side.
  - Fit to the datasheets: Voc ≈ 5.3–5.5 V and Rout ≈ 1.5–3 Ω. From the 10–100 % load regulation, ΔV ≈ 0.25–0.5 V over 180 mA gives 1.4 Ω (second-source typ) to 2.8 Ω (Mornsun).
  - Scale Voc with Vin (unregulated; line regulation is about 1.2 % per 1 % of Vin).
- **Input:** a load from +VIN to −VIN with I_in ≈ I_noload + Vout·Iout / (η·Vin), where I_noload is 6–8 mA and η is 0.82 at full load.
  - Bredbord has no dependent current source across clusters. Recompute this as an equivalent conductance after each settle, the same fixed-point pattern as the bench supply's current limit.
  - For Clocker's ~32 mA isolated load this gives about 8 + (5 × 0.032) / (0.82 × 5) ≈ 47 mA at the input. Efficiency at light load is worse than 82 %, so this is optimistic.
- **Problems:**
  - Vin outside 4.5–5.5 V;
  - load below 20 mA ("output above rating, add a dummy load": exactly why R29 exists);
  - load above 200 mA;
  - output short (self-recovering);
  - more than 2,400 µF on the output.
- **Floating ground:** the isolated side is anchored only by `G_LEAK` (1e-12 S to 0 V). Voltages on +5V_ISO relative to main GND are arbitrary. The meter must say "different ground domain" when its two points sit on galvanically separate clusters instead of printing a number. The real bench reads a floating, meaningless value there too.

### Point-select multimeter: exact vs approximate

Every piece already exists in the engine. The new work is a "virtual meter" that takes two `HoleRef`s instead of a physical `MeterDoc` with leads, plus an MCP and CLI tool such as `measure(a, b, mode)`. That is about 1–2 days including UI.

| Reading | How | Exact or approximate |
| --- | --- | --- |
| Continuity (0 Ω, same net) | `conn.netOf(a) === conn.netOf(b)` from `Connectivity` union-find (`src/engine/netlist.ts`) | **Exact** for wires, strips, rails and closed switches. No solve, works unpowered. |
| Continuity (beep) | Real meters beep below a threshold (bredbord `CONTINUITY_OHMS = 50`). Use the resistance reading below. | Exact under the model; a 47 Ω resistor beeps, as on a real meter. |
| Resistance | `ohmmeterVolts` builds an unpowered `Network` of passives and transistors only, with chips and supplies left out and capacitors open. It drives the meter's test source (0.45 V through 10 kΩ) and converts with `ohmsFromVolts(v) = rs·v/(vt − v)`. | **Exact** for resistor networks. **Approximate** across diodes and transistors: 0.45 V keeps silicon off, which matches real meters. **Wrong** near chips: real unpowered CMOS conducts through ESD diodes, while bredbord treats chips as open. |
| Diode test | 3 V through 2.2 kΩ (`DIODE_VOLTS`) | Shows the model Vf. Fine for LEDs and opto LEDs. |
| DC voltage | Powered sim, `sim.netVolts(net)` difference | **Exact under the models.** Accuracy equals model accuracy. Inert parts (today: Pico, TLP, B0505S) leave nets floating, so readings are meaningless and should say so. Different ground domains: flag instead of printing. |
| AC volts / frequency | Existing 1 s window sampling (`AC_WINDOW`) | Approximate: windowed, depends on the sim time step. |
| Current through a part | Read from the solve: resistor `(Va − Vb)/R`, `diodeCurrent`, `slotCurrent`, `transistorCurrents`, `outflow` of a fixed net (for example the Pico 3V3 pin) | **Exact under the model**, with no need to break the circuit. This is a virtual-only advantage over a real meter. |
| Current through a wire or strip segment | Needs the per-net distribution below | Exact KCL. The split across parallel paths assumes equal conductances (see below). |

Zero-setup readouts like CircuitJS's hover (I, Vd, P on parts; V on holes) are the cheapest version of all this. They need no meter mode: hover a hole for its voltage and hover a part for its current and power.

### Current-flow rendering

**Where currents come from.** Every part-pin current is already known after a settle: branches, diodes, transistors, chip slots and supply outflow. Wires, strips and rails are merged into one node per net by `Connectivity`, so their individual currents are unknown. The situation is the same as CircuitJS.

**Per-net distribution.** For each net:

- Build a small graph. Nodes are the occupied holes. Edges are jumper wires, strip or rail segments between occupied holes, and (optionally) the board's rail jumpers.
- Inject each hole's part-pin currents. They sum to about zero by KCL.
- Solve L·φ = I, where L is the graph Laplacian with unit conductance per edge and one node grounded.
- Each edge current is φa − φb.

This handles loops and gives a deterministic, KCL-exact split. Equal parallel paths share current equally, which is right for identical jumpers. Using length-weighted conductances would make it closer to real wire resistance.

Clocker's largest net (GND) has about 50–60 holes, so a dense solve is about 60³/3 ≈ 72k flops. Recompute only when the sim settles to new currents, not every frame. A spanning-tree push (CircuitJS-style) is cheaper still, but it is exact only on trees and arbitrary on loops.

**Animation.** Per wire, phase += speed(I)·dt each frame, then draw dots at `(k·spacing + phase) mod length` along the wire's curve.

- Use a log speed map, because Clocker currents span about 10 µA (opto output into a jack) to about 50 mA (B0505S input): speed = s0·log10(1 + |I|/1 µA). Hide dots below about 1 µA.
- Colour by voltage, CircuitJS-style, as an optional second channel.

Rendering choices in Three.js, by cost:

1. **Shader dashes on the existing wire meshes.** The fragment shader draws dots from `fract(uLen·uv.x/spacing − uPhase)`, with one phase uniform or instance attribute per wire. Per frame this updates N floats, with no geometry churn. This is the cheapest option.
2. **One `InstancedMesh` of small spheres.** Per frame, update instance matrices for about 5 dots per wire. For Clocker's roughly 200 wires that is about 1,000 instances, still trivial.
3. **Scrolling texture per wire** (`map.offset`). It needs one material or texture per wire, so it costs extra draw calls. Avoid.

Strip and rail currents inside the board need an overlay. Dots can travel along a thin line drawn over the strip between occupied holes, because the strip metal is not a mesh.

I did not inspect `src/view/wires.ts` for this report; whether wire meshes carry a length-parametrised UV is unverified.

### Wokwi scenarios as the model for agent bench checklists

Keep Wokwi's shape (YAML, ordered steps, act / wait / expect, timeouts) and change three things:

1. **Analog assertions**, using the virtual meter above:
   - `expect-volts { at: U3.7, ref: GND_ISO, min: 4.5, max: 5.5 }`
   - `expect-current { through: R1, min: 3mA, max: 8mA }`
   - `expect-continuity`, `expect-ohms`
   - `expect-freq`
   - `expect-no-problem`
2. **Local and headless.** `src/engine` imports nothing from Three.js or the UI (grep). `tests/helpers/bench.ts` already builds circuits and reads `v(hole)` and `run()` in Vitest. A scenario runner can compile the YAML through `compileFromYaml` and drive `Simulator` in Node, with no token and no cloud.
3. **One file, two audiences.** Each step renders as a human instruction for the real bench, for example "red probe on U3 pin 7, black on GND_ISO, expect 4.5–5.5 V". Physical bring-up and simulation then share one checklist, and results can be entered back as measured values. The Clocker repo already has a hand-written `bringup.html`; this would generate it.

## Parts, datasheets, BOM and orders

### Sources and APIs

| Source | Auth | Datasheet | Order recap | Cart / list upload | Limits and notes |
| --- | --- | --- | --- | --- | --- |
| DigiKey API v4 | OAuth2. Client credentials for product data; three-legged (user login) for orders. | `DatasheetUrl` per product. PDFs download directly (kicad-happy). | Order Status API | MyLists API. Ordering API needs a credit account. | Rate limits not captured (unverified). Clocker already orders here. |
| Mouser API | API key | `DataSheetUrl`, but automated downloads are blocked | Order History API (`ByDateRange`, `ByDateFilter`, `salesOrderNumber`, `webOrderNumber`) | Cart API: 100 items per request, 399 per cart | Keep Mouser links as links; download manually. |
| LCSC official API | Application approved with a business licence; SHA-1 signature, 60 s window, IP whitelist | `productdetails` (field names unverified) | None found | None found | Not realistic for a hobbyist. |
| LCSC unofficial | None | `https://www.lcsc.com/datasheet/<C#>.pdf` (easyeda2kicad fallback); `wmsc.lcsc.com/ftps/wm/product/detail?productCode=C…` → `pdfUrl` (kicad-happy) | n/a | n/a | Works today; may break. LCSC's CDN allows scripted download. |
| JLCPCB open API | JOP HMAC-SHA256 (app id, access key, secret) | `datasheetUrl` → `dataManualUrl` → `dataManualOfficialLink` (jlcparts) | Unverified | n/a | jlcparts builds its catalogue from it. |
| EasyEDA | None (unofficial) | via LCSC | n/a | n/a | Symbols with pin names and 3D models per C-number (easyeda2kicad). |
| Nexar / Octopart | OAuth client credentials | `bestDatasheet`, Pro tier plus paid add-on only | No | No | Evaluation: 100 parts lifetime. Standard: 2,000 per month without datasheets. KiCost batches 20 parts per query. |
| element14 / Farnell | API key (KiCost `api_element14`) | Datasheet URL; CDN has no bot protection | Unverified | Unverified | |
| TME, Kitspace partinfo | Key plus secret (TME); none (Kitspace) | Present in KiCost adapters | Unverified | Unverified | Kitspace's current status unverified. |

**Licensing limits**
- Datasheet PDFs are manufacturer-copyrighted. Downloading for your own project is normal practice; redistributing them in a public repo is a grey area (unverified for each manufacturer).
- Clocker currently commits 6 PDFs (about 26 MB, including the 18 MB Pico datasheet). Whether `saint-james-fr/clocker` is public is unknown.
- Distributor API terms usually restrict caching and redistributing their data; the specific terms were not read (unverified).
- Code licences matter for what we copy: easyeda2kicad and SimulIDE are AGPL, Fritzing is GPL-3, CircuitJS is GPL-2. Take ideas and URL shapes, not code. jlcparts, KiCost, InteractiveHtmlBom, kicad-happy, rp2040js, rp2040-wasm and avr8js are MIT.

### Storage convention proposal

Adapted from kicad-happy, per hardware project (for example `micro/clocker/`):

```text
parts/
  parts.yaml              # one entry per distinct part: key, mpn, manufacturer, vendor SKUs, datasheet key, sim model
datasheets/
  manifest.json           # committed: per MPN {manufacturer, source_url, source (digikey|lcsc|mfr|manual),
                          #   fetched_at, sha256, bytes, pages, revision}
  <MPN>.pdf               # sanitized [A-Za-z0-9_.-] → '_' ; gitignored by default (or LFS), re-fetchable
  extracted/<MPN>.json    # committed: pinout, absolute maximum, recommended operating, key characteristics;
                          #   each value {min,typ,max,unit,condition,page,confidence}
orders/
  digikey/<order-no>.json # raw Order Status API response, or the CSV export, committed as received
  mouser/<order-no>.json
  lcsc/<order-no>.csv
bom.yaml                  # generated: refdes → part key, qty needed / ordered / spare, sourced / placed / tested
```

Rules:

- **MPN is the filename.** The manifest records the manufacturer. If two manufacturers share an MPN (the B0505S case), suffix with a manufacturer slug: `B0505S-1WR3__mornsun.pdf`.
- **Order lines are the source of truth for which part is on the bench.** Import order → normalise lines to `{vendor, sku, mpn, manufacturer, qty, unit_price, currency, order_no, date}` → match to circuit parts by MPN, then by type plus value for passives (for example 680 Ω) → report unmatched lines.
- **Always download** at import time:
  1. vendor API URL;
  2. LCSC pattern;
  3. manufacturer URL;
  4. otherwise record `source: manual` with the URL.

  Always store sha256. Re-extract only when the hash changes.
- **The visualizer reads the local manifest.** `src/ui/about.ts` (about 50 remote datasheet URLs today) should prefer the local PDF and show its revision and source.
- **Extraction starts deterministic and narrow.**
  - Pinout and absolute maximum ratings first.
  - Cross-check pin names against the bredbord `PartDef` and against EasyEDA symbol pins.
  - Drive simulator limits from them (IF max 20 mA, VCC max 20 V, and so on).
  - LLM extraction is about 86–93 % accurate (resources 14 and 16), so every value carries a page number and is reviewed once.
- **Parsers must quote CSV fields.** Clocker's `order-supplement.csv` contains the MPN `TLP2355(TPL,E)` unquoted, so that row parses as 6 fields instead of 5.

## Cross-cutting patterns and open questions

### Patterns

1. **The CPU core is a library; the glue is the product.** avr8js says this outright, rp2040js and rp2040-wasm expose pin listeners, and bredbord's `ChipModel` / `ChipIO` is the glue. Behavioural models (opto, DC-DC, a static Pico) plug into the same interface as emulated MCUs.
2. **Coupling strategy matters more than CPU speed.** The patterns seen:
   - fixed-quantum polling (bredbord Nano, 4 µs);
   - run-ahead with stop-on-feedback (upstream Pico);
   - shared memory with picosecond clocks (SimulIDE plus QEMU);
   - a remote server (Wokwi).

   Run-ahead is the right default for bredbord.
3. **Inert must be visible.** Fritzing greys out parts without a model. Bredbord instruments should explain unknowns ("floating: U9 has no model", "different ground domain") instead of printing 0.
4. **Virtual instruments read the solver, not wired leads.** CircuitJS's hover readouts are the zero-setup version. Physical-lead meters (Fritzing, SimulIDE, bredbord's `MeterDoc`) stay useful for teaching and bench rehearsal.
5. **Deterministic checks beat LLM judgement.** Examples: PCBSchemaGen's knowledge graph plus subgraph isomorphism, Wokwi's lint rules and scenarios, kicad-happy's evidence pages and trust gates.
6. **Validate models against reality differentially.** gdbdiff did this for CPU instructions. For bredbord, one scenario file should run against both the simulation and the real bench (meter readings entered by hand) and diff the results.

### Open questions

1. **Merge upstream wholesale or cherry-pick the Pico?** The fork has about 65 uncommitted modified files; upstream changed 146 files in 3 days.
2. **Does Clocker emit clocks with no MIDI clock input** (for example an internal BPM or free-run mode)? If not, a full-emulation demo needs DIN MIDI injection on GP1. USB MIDI is not available in rp2040-wasm.
3. **Which B0505S is on the bench?** The BOM says Mornsun but the committed PDF is a Xingning Yicheng second source. Their regulation figures differ (about 10 % versus 5 % typ).
4. **Is `saint-james-fr/clocker` public?** This decides whether PDFs stay committed or move to a gitignored cache with a committed manifest.
5. **DigiKey API access.** Registering an OAuth app and logging in once (three-legged) is needed for automatic order import. Until then, import the CSV export.
6. **TLP2355 model placement.** Should the opto be a new part kind in `simulator.ts` (output reads the LED diode current), or should `ChipIO` gain a "pin current" input that `dip` chips can read? The second option would also serve current-sense chips later.
7. **Strip and rail visuals for current.** Does the board renderer expose strip geometry to draw dots on, or does it need an overlay layer? `src/view/board.ts` was not inspected.
