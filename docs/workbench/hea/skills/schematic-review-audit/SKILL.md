---
name: schematic-review-audit
description: >-
  Comprehensive pre-layout electrical audit checklist for electronic schematics.
  Use this skill when reviewing, validating, or auditing an electronic schematic,
  inspecting net connectivity, checking floating pins, verifying pull-up/pull-down
  resistors, or preparing a schematic for PCB layout. Pairs with EDA MCP tools.
metadata:
  author: VLab Software
  version: 1.0.0
---

# Schematic Electrical Audit Skill

This skill guides an AI agent through a rigorous pre-layout electrical audit of an electronic schematic. It catches circuit bugs, floating nets, missing terminations, power-rail pitfalls, and strapping errors before committing to PCB routing.

## When to Run This Skill

- After schematic capture is finished and before transferring netlists to PCB layout.
- When an engineer asks to review, validate, sanity-check, or audit an EDA schematic.
- When evaluating connectivity anomalies, unconnected pins, or Electrical Rule Check (ERC) reports.

---

## Tool Integration Workflow (e.g. EasyEDA MCP)

When working with an active EDA session (such as `easyeda-pro` MCP):
1. **Context & Hierarchy:** Call `easyeda_get_context` to identify open schematic documents and project scope.
2. **ERC Run:** Call `easyeda_run_schematic_erc` to inspect native CAD flags.
3. **Floating Pins:** Call `easyeda_find_unconnected_pins` to retrieve open pins across all schematic sheets.
4. **Net Topology:** Call `easyeda_get_schematic_nets` and `easyeda_trace_net` to follow critical power, reset, and communication traces.
5. **Component Attributes:** Call `easyeda_list_schematic_components` and `easyeda_get_component_pins` to inspect IC packages and pin definitions.

---

## 6-Stage Audit Methodology

Follow these 6 stages sequentially. Record findings using [electrical-audit-template.md](../../templates/electrical-audit-template.md).

```mermaid
flowchart TD
    S1["1. Power Integrity & Decoupling"] --> S2["2. MCU Strapping & Reset"]
    S2 --> S3["3. Communication Buses (I2C/SPI/UART/USB)"]
    S3 --> S4["4. Floating Pins & Unconnected Nets"]
    S4 --> S5["5. Logic Thresholds & Level Shifting"]
    S5 --> S6["6. External Interfaces & ESD/TVS"]
```

### Stage 1: Power Rails & Decoupling Capacitors
- **Decoupling Rule:** Every power pin ($V_{DD}$, $V_{CC}$, $A_{VDD}$) of every IC must have at least one ceramic capacitor (typically $100\,\text{nF} / 0.1\,\mu\text{F}$) tied directly to $GND$.
- **Analog Isolation:** Microcontroller $A_{VDD}$ and $V_{REF}$ require a dedicated ferrite bead (e.g., $600\,\Omega @ 100\,\text{MHz}$) or small series resistor ($10\,\Omega$) plus a $10\,\mu\text{F} + 100\,\text{nF}$ LC/RC filter from digital $3.3\,\text{V}$.
- **Bulk Capacitance:** Every power entry point (USB port, barrel jack, regulator output) needs adequate bulk capacitance (minimum $10\,\mu\text{F}$ electrolytic or ceramic).
- **Linear Regulator (LDO) Stability:** Check regulator datasheet for minimum output capacitance and ESR requirements (e.g., older regulators like AMS1117 require tantalum or series resistor if using ceramic; modern LDOs like AP2112K/ME6211 are ceramic-stable).

### Stage 2: Microcontroller Strapping & Reset
- Inspect reset circuit: Confirm active-low `nRST` / `RESET` line has a pull-up ($10\,\text{k}\Omega$ to $3.3\,\text{V}$) and a small filter capacitor ($100\,\text{nF}$ to $GND$) unless the MCU internal pull-up and reset circuit explicitly forbid it.
- Audit strapping pins against [mcu-pinout-matrix.md](../mcu-strapping-and-pinout/references/mcu-pinout-matrix.md):
  - **ESP32:** GPIO0 must have pull-up to boot; GPIO12 must NOT be pulled high during boot if using 3.3V flash; GPIO2 must not be held high during download mode.
  - **STM32:** `BOOT0` must be pulled down ($10\,\text{k}\Omega$) for normal flash execution; `BOOT1/PB2` checked if applicable.
  - **RP2040:** `QSPI` pins reserved exclusively for flash; `RUN` pin pulled high.

### Stage 3: Communication Buses & Terminations
- **I2C Bus:** Verify both `SDA` and `SCL` lines have pull-up resistors to the bus $V_{DD}$ (standard: $4.7\,\text{k}\Omega$ for $100\,\text{kHz}$, $2.2\,\text{k}\Omega$ for $400\,\text{kHz}$). Do not rely solely on internal weak MCU pull-ups ($30\text{--}50\,\text{k}\Omega$).
- **SPI Bus:** Verify `CS` (Chip Select) has a pull-up to prevent bus collisions during MCU boot/tri-state.
- **UART:** Verify crossover connection ($TX \rightarrow RX$, $RX \leftarrow TX$) and common ground.
- **USB 2.0 Full-Speed:** Check if the MCU/PHY requires external series termination resistors on D+/D- ($22\text{--}27\,\Omega$) and whether a $1.5\,\text{k}\Omega$ pull-up on D+ (for device mode) is handled internally or needs external placement.

### Stage 4: Unconnected Pins & Intentional NC
- Group all unconnected pins discovered via `easyeda_find_unconnected_pins`.
- Distinguish between:
  - **Legitimate No-Connect (NC):** Pins labeled `NC` in the component datasheet.
  - **Missing Connections:** Unconnected power, ground, enable, or control pins (e.g., `EN`, `SHDN`, `MODE`). If `EN` is floating on an LDO, the regulator may never turn on!
  - **Unused Op-Amp Channels:** Never leave unused op-amp inputs floating (causes oscillation and excessive current draw). Connect as unity-gain buffer tied to mid-rail or ground.

### Stage 5: Logic Levels & Voltage Domain Matching
- Check all cross-IC connections between different voltage domains (e.g., $5\,\text{V}$ sensor talking to $3.3\,\text{V}$ MCU):
  - If a $5\,\text{V}$ push-pull output drives a non-5V-tolerant $3.3\,\text{V}$ pin $\rightarrow$ **FLAG AS CRITICAL BLOCKER**.
  - Verify presence of level shifter (MOSFET bidirectional circuit, TXB0104/TXS0108, or resistor divider for unidirectional signals).
  - Check 5V-tolerant pin markings in MCU datasheets (e.g., STM32 "FT" pins are 5V-tolerant only when $V_{DD} > 2.0\,\text{V}$).

### Stage 6: External Interfaces, Protection & ESD
- **USB / External Connectors:** Check for TVS protection array (e.g., USBLC6-2SC6, ESDALC6V1) placed close to the connector pins on D+, D-, and $V_{BUS}$.
- **Power Inputs:** Check for reverse-polarity protection (P-channel MOSFET, Schottky diode, or ideal diode controller) and overcurrent protection (PTC resettable fuse).
- **Inductive Loads:** Check for flyback / freewheeling clamp diodes across relays, motors, and solenoid coils.

---

## Detailed References

For comprehensive checklists, common circuit traps, and component verification tables, refer to:
- [Checklist & Common Traps Reference](./references/checklist-schematic-audit.md)
- [Electrical Audit Report Template](../../templates/electrical-audit-template.md)
