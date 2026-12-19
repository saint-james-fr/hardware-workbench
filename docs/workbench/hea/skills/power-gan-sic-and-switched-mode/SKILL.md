---
name: power-gan-sic-and-switched-mode
description: >-
  High-power switching, Wide-Bandgap (GaN / SiC) power stages, gate loop minimization, and snubber design.
  Use this skill when designing or auditing buck/boost/inverter power stages, GaN FET drivers,
  Kelvin source connections, ultra-fast dV/dt loops (>100V/ns), or power MOSFET snubbers.
metadata:
  author: VLab Software
  version: 1.0.0
---

# Wide-Bandgap (GaN / SiC) & Switch-Mode Power Skill

This skill enforces layout and electrical design rules for high-frequency, high-efficiency switch-mode power converters using silicon MOSFETs and Wide-Bandgap semiconductors (Gallium Nitride - GaN and Silicon Carbide - SiC).

## When to Run This Skill

- When designing or auditing DC-DC converters, motor drivers, inverters, and high-frequency power supplies ($> 500\,\text{kHz}$ or $dV/dt > 50\,\text{V/ns}$).
- When laying out GaN FETs (e.g. EPC, Navitas, GaN Systems, TI LMG) or SiC MOSFETs (Wolfspeed, ST).
- When dimensioning gate drive loops, bootstrap circuits, RC snubbers, or power stage thermal copper.

---

## Tool Integration Workflow (e.g. EasyEDA MCP)

When working with an active EDA session (such as `easyeda-pro` MCP):
1. **Gate Drive Loop Area:** Call `easyeda_get_pcb_tracks` between gate driver output pins (`OUT`, `HO`, `LO`) and MOSFET gate/source pads.
2. **Kelvin Source Trace:** Verify that gate driver return pin (`COM` / `VSS`) routes directly to the dedicated Kelvin Source pad of the FET, separated from the high-current power ground.
3. **Switch Node Copper Size:** Call `easyeda_get_copper_zones` on the switch node (`SW` / `PHASE`). The polygon must be large enough to carry current, but compact enough to minimize parasitic capacitive coupling to neighboring ground planes.
4. **Thermal Via Arrays:** Call `easyeda_get_pcb_vias` under exposed thermal pads of power stages.

---

## 4 Core Pillars of Wide-Bandgap Design

```mermaid
flowchart TD
    G1["1. Ultra-Low Inductance Gate Loop"] --> G2["2. Kelvin Source Return"]
    G2 --> G3["3. Compact SW Node Geometry"]
    G3 --> G4["4. RC Snubber & Bootstrap Network"]
```

### Pillar 1: Gate Loop Parasitic Inductance ($L_{gate} < 2\,\text{nH}$)
- GaN FETs switch within nanoseconds ($dV/dt > 100\,\text{V/ns}$). Parasitic gate inductance combined with gate-to-source capacitance forms an LC tank that can cause severe ringing and spurious turn-on (cross-conduction / shoot-through).
- **Layout Rule:**
  - Route gate drive trace directly above its return path on the adjacent layer (inner layer 2) to maximize mutual inductive cancellation.
  - Place gate resistors ($1\text{--}5\,\Omega$) and antiparallel Schottky discharge diodes immediately at the FET gate terminal ($\le 2\,\text{mm}$).
  - Decouple gate driver $V_{DD}$ with ultra-low ESR $100\,\text{nF}$ ceramic capacitor placed within $1\,\text{mm}$ of the driver pins.

### Pillar 2: Kelvin Source Connection
- High $dI/dt$ flowing through the common source parasitic inductance ($L_S$) induces a negative counter-voltage:
  $$V_{induced} = L_S \times \frac{dI}{dt}$$
- This induced voltage opposes the gate driver command and slows down or rings the switch.
- **Rule:** Never share the power ground return path with the gate driver return. Use a dedicated Kelvin Source connection that taps directly into the source die pad before connecting into the power bus.

### Pillar 3: Switch Node (SW) Optimization
- The switch node oscillates between $0\,\text{V}$ and $V_{IN}$ at high frequencies, acting as an electrostatic (E-field) noise source.
- **Rules:**
  - Minimize the physical area of the SW node copper to reduce capacitive radiation to adjacent circuits.
  - Position the inductor and high-side/low-side switches immediately adjacent to each other.
  - Void the internal reference ground plane directly beneath the SW pad if required by the GaN controller vendor to reduce parasitic capacitance ($C_{SW-GND}$).

### Pillar 4: RC Snubber & Bootstrap Diode Design
- When parasitics cause overshoot voltages exceeding $85\%$ of the FET breakdown voltage ($V_{DS,max}$), add an RC snubber network ($R_{snub} \approx 2\text{--}10\,\Omega$, $C_{snub} \approx 100\text{--}470\,\text{pF}$) across the low-side switch.
- Use ultra-fast recovery Schottky diodes or integrated bootstrap switches to ensure full gate enhancement during high-side conduction.

---

## Detailed References

- [GaN / SiC Layout Rules, Inductance Models & Snubber Sizing](./references/gan-sic-layout-rules.md)
- [Power Tree & Thermal Architecture Skill](../power-tree-and-thermal/SKILL.md)
