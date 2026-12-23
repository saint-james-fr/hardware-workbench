---
name: power-tree-and-thermal
description: >-
  Power architecture, rail sizing, thermal dissipation, and decoupling calculation for hardware designs.
  Use this skill when dimensioning power supplies, selecting LDO vs Buck converters, calculating
  thermal dissipation (junction temperature), sizing trace widths for high currents (IPC-2152),
  or auditing power integrity.
metadata:
  author: VLab Software
  version: 1.0.0
---

# Power Tree & Thermal Architecture Skill

This skill guides an AI agent through calculating electrical efficiency, thermal limits, power dissipation, and trace current capacities across power delivery networks (PDN).

## When to Run This Skill

- When designing or reviewing the power architecture of a PCB (e.g. $12\,\text{V} \rightarrow 5\,\text{V} \rightarrow 3.3\,\text{V}$).
- When choosing between a Linear Low-Dropout Regulator (LDO) and a Switch-Mode Buck Converter.
- When verifying whether a regulator will overheat (calculating junction temperature $T_J$).
- When calculating PCB trace widths for high-current rails using IPC-2152 standards.

---

## Tool Integration Workflow (e.g. EasyEDA MCP)

When working with an active EDA session (such as `easyeda-pro` MCP):
1. **Trace Power Rails:** Call `easyeda_trace_net` on power nets (e.g. `VBUS`, `+12V`, `+5V`, `+3V3`, `GND`).
2. **Inspect Sized Tracks:** Call `easyeda_get_pcb_tracks` to measure the actual routing width of high-current paths.
3. **Inspect Copper Pours:** Call `easyeda_get_copper_zones` to ensure power and ground are poured on internal or outer planes.
4. **Thermal Relief Verification:** Call `easyeda_get_pcb_pads` on regulator thermal tabs to confirm thermal vias to inner/bottom copper planes.

---

## 4-Step Power & Thermal Design Procedure

```mermaid
flowchart TD
    Step1["1. Power Budget & Current Estimation"] --> Step2["2. Topology Selection: LDO vs Buck"]
    Step2 --> Step3["3. Thermal Dissipation & TJ Calculation"]
    Step3 --> Step4["4. Trace Width & Via Sizing (IPC-2152)"]
```

### Step 1: Power Budget & Rail Inventory
1. List all active ICs, sensors, and actuators connected to each voltage rail.
2. Calculate the worst-case continuous current ($I_{peak}$ and $I_{average}$).
3. Always include a $25\text{--}30\%$ engineering safety margin over maximum anticipated draw:
   $$I_{design} = I_{max\_load} \times 1.30$$

### Step 2: Topology Selection (LDO vs Buck Converter)
Calculate linear power dissipation:
$$P_D = (V_{IN} - V_{OUT}) \times I_{OUT} + (V_{IN} \times I_Q)$$

**Rule of Thumb for Decision:**
- If $P_D \le 0.35\,\text{W}$ in a SOT-23 package $\rightarrow$ **LDO is suitable**.
- If $P_D \le 0.80\,\text{W}$ in a SOT-223 / DFN package with thermal copper $\rightarrow$ **LDO is acceptable**.
- If $P_D > 1.0\,\text{W}$ or $\Delta V \times I_{OUT} > 1\,\text{W}$ (e.g., dropping $12\,\text{V}$ to $3.3\,\text{V}$ at $300\,\text{mA} = 2.61\,\text{W}$) $\rightarrow$ **SWITCHING REGULATOR (BUCK) IS MANDATORY!**

### Step 3: Junction Temperature & Thermal Limit Audit
Calculate junction temperature at worst-case ambient temperature ($T_A = 50^\circ\text{C}$):
$$T_J = T_A + (P_D \times \theta_{JA})$$

- If $T_J \ge 125^\circ\text{C} \rightarrow$ **CRITICAL VIOLATION! Component will enter thermal shutdown or burn.**
- If $85^\circ\text{C} < T_J < 125^\circ\text{C} \rightarrow$ **WARNING: High thermal stress.** Requires thermal vias, larger copper plane heat-sink, or switching regulator.
- Target Safe Design: $T_J \le 85^\circ\text{C}$.

### Step 4: Trace Width & Current Capacity (IPC-2152)
For standard $1\,\text{oz}$ copper ($35\,\mu\text{m}$ thickness) with an allowable temperature rise $\Delta T = 10^\circ\text{C}$:
- **External Trace:** $\approx 0.5\,\text{mm}$ ($20\,\text{mil}$) width per $1.0\,\text{A}$ of current.
- **Internal Trace (4-layer):** $\approx 1.0\,\text{mm}$ ($40\,\text{mil}$) width per $1.0\,\text{A}$ of current (less convection heat dissipation).
- **Vias for High Current:** Standard $0.3\,\text{mm}$ drill via carries approximately $1.2\text{--}1.5\,\text{A}$. For currents $\ge 2\,\text{A}$, place multiple parallel vias (e.g., 2 to 4 vias) to reduce parasitic inductance and spreading resistance.
- Include a current safety margin; use copper pours (polygons) instead of single tracks for
  high-current paths (battery charging, DC-DC inductors, motor drivers).

### Step 5: Power & Thermal Layout Placement Rules
1. **Decoupling placement:** Place each decoupling capacitor as close as possible to its IC power
   pin; use short, wide traces/pour and place the ground via directly next to the capacitor pad
   (minimizes loop inductance, which otherwise makes the capacitor ineffective at high frequency).
   A $100\,\text{nF}$ ceramic per $V_{DD}$ pin is the schematic baseline; layout placement is what
   makes it work.
2. **Thermal paths:** For regulators and power stages, follow the datasheet's recommended layout:
   sufficient copper area on the tab/exposed pad plus a thermal-via array (or specified vias) to
   inner/bottom copper planes. Recalculate $T_J$ with the datasheet $\theta_{JA}$ for the actual
   copper area — insufficient heat dissipation causes thermal shutdown and system resets.
3. **Hot loops:** Minimize switching-regulator hot-loop area (see
   [power-thermal-formulas.md](./references/power-thermal-formulas.md)) and follow the
   manufacturer's recommended layout.

---

## Detailed References

- [Power & Thermal Formulas and Package Theta Table](./references/power-thermal-formulas.md)
- [Schematic Review Checklist](../schematic-review-audit/references/checklist-schematic-audit.md)
