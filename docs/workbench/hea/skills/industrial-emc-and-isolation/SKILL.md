---
name: industrial-emc-and-isolation
description: >-
  Galvanic isolation, creepage & clearance standards, surge immunity, and industrial fieldbus robustness.
  Use this skill when designing or auditing high-voltage barriers (IEC 62368-1 / 60664-1), optocouplers,
  digital isolators, RS-485 / CAN-bus termination, 4-20mA loops, or 3-stage surge suppression (GDT + MOV + TVS).
metadata:
  author: VLab Software
  version: 1.0.0
---

# Industrial EMC, Galvanic Isolation & Surge Immunity Skill

This skill guides an AI agent through designing, verifying, and auditing electronic hardware destined for harsh industrial environments, high-voltage equipment, and mission-critical field installations.

## When to Run This Skill

- When designing or auditing circuits operating in industrial, grid, automation, or high-voltage domains ($> 50\,\text{V}_{AC} / 120\,\text{V}_{DC}$).
- When verifying safety creepage and clearance distances across isolation barriers (IEC 62368-1, IEC 60664-1).
- When protecting interfaces against lightning surges (IEC 61000-4-5), electrical fast transients/bursts (IEC 61000-4-4), and ESD (IEC 61000-4-2).
- When laying out industrial communication buses (isolated RS-485, CAN, Profibus, Modbus, 4-20mA current loops).

---

## Tool Integration Workflow (e.g. EasyEDA MCP)

When working with an active EDA session (such as `easyeda-pro` MCP):
1. **Isolation Barrier Inspection:** Call `easyeda_get_keepouts` and `easyeda_get_copper_zones` to verify separation slots across isolation barriers.
2. **Creepage Distance Measurement:** Measure the shortest surface path between primary (hazardous) and secondary (safe SELV) copper tracks.
3. **Surge Component Sequence:** Trace the physical layout sequence from field terminal block $\rightarrow$ Primary Protector (GDT) $\rightarrow$ Coordination Element (PTC/Resistor) $\rightarrow$ Secondary Protector (TVS).
4. **Fieldbus Termination:** Call `easyeda_trace_net` on RS-485 $A/B$ or CAN $H/L$ lines to verify termination resistors ($120\,\Omega$) and fail-safe bias networks.

---

## 4 Core Pillars of Industrial Robustness

```mermaid
flowchart TD
    I1["1. Creepage & Clearance (IEC 62368-1)"] --> I2["2. Isolation Barrier Physical Milling Slots"]
    I2 --> I3["3. 3-Stage Coordinated Surge Defense"]
    I3 --> I4["4. Industrial Bus Fail-Safe & Common-Mode"]
```

### Pillar 1: Creepage & Clearance Standards
- **Clearance:** Shortest distance through air between two conductive elements. Protects against dielectric breakdown and arc-over.
- **Creepage:** Shortest distance along the surface of the insulation material. Protects against tracking caused by dust and humidity.
- **Standard Guidelines (Pollution Degree 2, Material Group IIIa):**
  - **Mains AC ($230\,\text{V}_{RMS}$):**
    - Functional insulation: $\ge 1.5\,\text{mm}$ clearance, $\ge 2.5\,\text{mm}$ creepage.
    - Reinforced / Double insulation (safe to touch): $\ge 4.0\,\text{mm}$ clearance, $\ge 6.3\text{--}8.0\,\text{mm}$ creepage!

### Pillar 2: Physical PCB Milling Slots (Milled Isolation Grooves)
- When board real estate is constrained and surface creepage cannot meet requirements, mill an unplated isolation slot (width $\ge 1.0\text{--}1.5\,\text{mm}$) directly into the FR4 underneath optocouplers, transformers, and digital isolators.
- A physical slot forces creepage to be measured through air around the slot perimeter rather than directly across the PCB surface, dramatically improving insulation ratings.
- **Rule:** Never route any copper trace across the isolation slot on ANY layer.

### Pillar 3: 3-Stage Coordinated Surge Suppression (IEC 61000-4-5)
High-energy field surges cannot be dissipated by a single TVS diode. Use a coordinated 3-stage cascade:

1. **Stage 1 (Primary High Energy):** Gas Discharge Tube (GDT) or Metal Oxide Varistor (MOV) at the connector entrance (handles kilo-Amperes, but has slower response time).
2. **Coordination Impedance:** Series PTC resettable fuse or pulse-withstanding wire-wound resistor ($2\text{--}10\,\Omega$). Prevents the fast secondary stage from clamping before the primary GDT ignites.
3. **Stage 2 (Secondary Fast Clamping):** Bidirectional Silicon TVS diode array placed immediately before the transceiver IC (clamps residual voltage within $< 1\,\text{ns}$).

### Pillar 4: Industrial Fieldbus Integrity (RS-485 & CAN)
- **Fail-Safe Biasing (RS-485):** When all nodes on a bus are idle (tri-state), floating bus lines can pick up EMI and register false UART start bits.
  - Pull line $A$ to $V_{CC}$ via $560\text{--}1\,\text{k}\Omega$.
  - Pull line $B$ to $GND$ via $560\text{--}1\,\text{k}\Omega$.
  - Terminate with $120\,\Omega$ resistor across $A$ and $B$ at the physical ends of the trunk.
- **Common-Mode Choke:** Place a common-mode choke ($> 500\,\Omega @ 100\,\text{MHz}$) on the bus input to suppress conducted common-mode electrical noise from factory drives and motors.

---

## Detailed References

- [IEC Isolation Standards, Surge Classes & Creepage Tables](./references/iec-isolation-standards.md)
- [Schematic Review Audit Skill](../schematic-review-audit/SKILL.md)
