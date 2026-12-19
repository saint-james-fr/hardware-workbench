---
name: battery-bms-and-power-path
description: >-
  Battery management systems (BMS), multi-cell balancing, power-path switching, and fuel gauging.
  Use this skill when designing or auditing battery chargers (Li-ion, LiPo, LiFePO4), power-path selectors,
  Kelvin current sense shunts, NTC thermal cutoffs, or multi-cell protection circuits.
metadata:
  author: VLab Software
  version: 1.0.0
---

# Battery Management Systems (BMS) & Power-Path Skill

This skill guides an AI agent through designing and auditing battery-powered systems, charging stages, multi-cell balancing circuits, seamless power-path switching, and thermal safety cutoffs.

## When to Run This Skill

- When designing or auditing circuits powered by lithium batteries (1S up to 16S Li-Ion, LiPo, LiFePO4).
- When implementing USB-C to Battery charging with automatic Power-Path management (e.g. BQ24074, BQ25713, TP4056 with ideal diode).
- When routing high-current battery discharge paths and Kelvin 4-wire current sense shunts.
- When verifying battery protection ICs (overvoltage, undervoltage, overcurrent, and NTC thermistor temperature limits).

---

## Tool Integration Workflow (e.g. EasyEDA MCP)

When working with an active EDA session (such as `easyeda-pro` MCP):
1. **Trace Battery Power Nets:** Call `easyeda_trace_net` on `VBAT`, `PACK+`, `PACK-`, `CELL1`..`CELL_N`, and `VBUS`.
2. **Current Sense Shunt Routing:** Call `easyeda_get_pcb_tracks` around the current sense resistor to confirm differential Kelvin routing directly into the fuel gauge or BMS IC.
3. **NTC Thermistor Placement:** Call `easyeda_find_component` to verify the NTC thermistor is physically adjacent to the battery connector/pack pads.
4. **MOSFET Thermal Heatsinking:** Call `easyeda_get_pcb_pads` and `easyeda_get_copper_zones` on back-to-back protection FETs to ensure sufficient copper pour for heat dissipation.

---

## 5 Golden Rules of BMS & Battery Architecture

```mermaid
flowchart TD
    B1["1. Seamless Power-Path (No Brownout)"] --> B2["2. Kelvin 4-Wire Sense Routing"]
    B2 --> B3["3. Back-to-Back Protection FETs"]
    B3 --> B4["4. Cell Balancing & Sense Filtering"]
    B4 --> B5["5. NTC Thermal Protection Network"]
```

### Rule 1: Dynamic Power-Path Management
- When USB power is connected while a battery is depleted:
  - Without power-path: The system load and charging battery compete for current, often dropping system rail below brownout thresholds.
  - **With Power-Path:** The external DC/USB input powers the system load directly while simultaneously charging the battery. If load exceeds input power, the battery supplements the load without dropping the rail.
- Use dedicated power-path ICs (e.g. TI BQ series) or an ideal diode circuit (P-FET + Schottky + resistor network) rather than simple parallel diodes.

### Rule 2: Kelvin 4-Wire Current Sense Shunt Routing
- Battery current sensing requires low-value shunt resistors ($1\,\text{m}\Omega\text{--}10\,\text{m}\Omega$).
- **Kelvin Connection Rule:**
  - Route the voltage sense traces (`SRP`, `SRN`) as a tightly coupled differential pair directly from the **inner underside of the shunt solder pads**.
  - High current must flow through the outer edges of the pads. Never tap the sense line off the main high-current polygon away from the pad!
  - Place a local $100\,\text{nF}$ filter cap and $10\text{--}100\,\Omega$ series resistors at the IC input pins.

### Rule 3: Back-to-Back N-Channel Protection MOSFETs
- Single MOSFETs cannot block bidirectional current because of the internal body diode.
- Always place two N-channel MOSFETs back-to-back (common-drain or common-source configuration):
  - One FET controls **Charge Enable (CHG)**.
  - The other FET controls **Discharge Enable (DSG)**.
- High-side switching is preferred over low-side switching in systems with communication lines (e.g. SMBus / I2C / UART) to prevent ground bounce and level shift destruction.

### Rule 4: Multi-Cell Tap Filtering
- For multi-cell packs ($2\text{S}\dots 16\text{S}$):
  - Every cell voltage sense line (`VC0`, `VC1`, etc.) must have an RC low-pass filter (typically $100\,\Omega + 100\,\text{nF}$) placed close to the BMS monitoring IC.
  - Passive balancing resistors must be sized for manageable heat dissipation ($P = I_{bal}^2 \times R_{bal}$, typically $50\text{--}200\,\text{mW}$ per channel) and isolated from the temperature-sensitive fuel gauge.

### Rule 5: NTC Thermistor Thermal Protection
- Charging lithium batteries below $0^\circ\text{C}$ causes permanent lithium metal plating and catastrophic dendrite short-circuits.
- Charging above $45^\circ\text{C}$ risks thermal runaway.
- **Circuit Rule:** Always connect a $10\,\text{k}\Omega$ NTC thermistor ($B = 3950$) from the `TS` / `TEMP` pin to ground, with thermal grease or mechanical contact to the cell casing.

---

## Detailed References

- [BMS Architectures, Chemistry Tables & Protection Reference](./references/bms-architectures.md)
- [Power Tree & Thermal Skill](../power-tree-and-thermal/SKILL.md)
