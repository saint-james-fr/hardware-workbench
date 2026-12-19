---
name: design-for-testability-dft
description: >-
  Design for Testability (DFT), automated ICT test fixtures, pogo-pin mapping, and JTAG boundary scan.
  Use this skill when placing test points on PCBs, auditing bed-of-nails clearance, generating
  pogo-pin XY coordinate drills, checking test coverage, or validating JTAG IEEE 1149.1 scan chains.
metadata:
  author: VLab Software
  version: 1.0.0
---

# Design for Testability (DFT) & Manufacturing Test Skill

This skill enforces Design for Testability (DFT) rules to ensure that every fabricated circuit board can be rapidly, reliably, and automatically tested on factory In-Circuit Test (ICT) and Functional Test (FCT) bed-of-nails fixtures.

## When to Run This Skill

- When designing PCB test point strategies for mass production.
- When generating drill coordinates and netlists for automated pogo-pin test fixtures.
- When auditing test point accessibility (checking single-sided bottom access and clearance from tall components).
- When verifying JTAG / SWD Boundary Scan daisy chains (IEEE 1149.1 / 1149.6).

---

## Tool Integration Workflow (e.g. EasyEDA MCP)

When working with an active EDA session (such as `easyeda-pro` MCP):
1. **Test Point Coverage Audit:** Call `easyeda_get_schematic_nets` to identify all critical nets that require physical test point access (Power rails, Reset, Boot, UART, SWD, analog feedback).
2. **Pads and Layers:** Call `easyeda_get_pcb_pads` on test points (`TP*`) to confirm they are situated strictly on the bottom layer.
3. **Clearance to Tall Components:** Measure distances from test points to through-hole component leads or tall electrolytic capacitors.
4. **Coordinate Export:** Extract XY center coordinates of every test pad for test fixture machining.

---

## 4 Core Rules of Factory Testability

```mermaid
flowchart TD
    T1["1. Single-Sided Bottom Access"] --> T2["2. Test Pad Geometry (Ø 1.0mm)"]
    T2 --> T3["3. Pitch Spacing (≥ 1.27mm / 2.54mm)"]
    T3 --> T4["4. Tooling Hole Precision Clamping"]
```

### Rule 1: Single-Sided Test Point Placement (100% Bottom Layer)
- **Constraint:** Dual-sided ("clamshell") test fixtures cost $3\times\text{--}5\times$ more to manufacture and have significantly higher mechanical failure rates.
- **Rule:** Every single test point (`TP`), programming pad, and power measurement node must be located on the **Bottom Layer**.

### Rule 2: Test Pad Geometry & Solder Mask
- **Pad Diameter:**
  - Optimal production standard: $\varnothing 1.0\,\text{mm}$ ($40\,\text{mil}$) circular copper pad.
  - Absolute minimum for high-density boards: $\varnothing 0.8\,\text{mm}$ ($32\,\text{mil}$).
  - Never use component pins, vias (unless tenting is removed and via is filled), or connector leads as primary ICT contact points.
- **Solder Mask Opening:** Test pads must have a solder mask expansion of $\ge 0.05\,\text{mm}$ with no solder mask encroaching on the probe target.

### Rule 3: Spacing & Clearance Limits
- **Pad-to-Pad Center Pitch:** Minimum $1.27\,\text{mm}$ ($50\,\text{mil}$), recommended $2.54\,\text{mm}$ ($100\,\text{mil}$) to accommodate standard, durable $100\,\text{mil}$ pogo pins.
- **Clearance to Tall Components:** Test pads must be placed at least $2.0\,\text{mm}$ away from any SMT component and $3.5\,\text{mm}$ away from tall components ($> 5\,\text{mm}$ height, such as electrolytic caps, transformers, or heatsinks).
- **Clearance to Board Edge:** Maintain at least $3.0\,\text{mm}$ clearance from PCB edges to allow clamping gasket pressure.

### Rule 4: Precise Tooling Holes for Alignment
- The bed-of-nails fixture aligns the PCB using spring-loaded guide pins.
- **Mandatory Requirements:**
  - At least two (ideally three) non-plated tooling holes (NPTH) situated in opposite corners.
  - Recommended diameter: $\varnothing 2.00\,\text{mm} \pm 0.05\,\text{mm}$ or $\varnothing 3.175\,\text{mm}$ ($1/8$ inch).
  - Tooling hole centers must align to a global millimeter grid.

---

## Detailed References

- [DFT Test Point Rules, Fixture Coordinates & Boundary Scan Reference](./references/dft-rules-and-fixtures.md)
- [JLCPCB DFM Skill](../pcb-dfm-jlcpcb/SKILL.md)
