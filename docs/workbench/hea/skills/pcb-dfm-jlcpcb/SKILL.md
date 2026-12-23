---
name: pcb-dfm-jlcpcb
description: >-
  Design for Manufacturing (DFM) verification and SMT optimization for JLCPCB PCB production.
  Use this skill when auditing PCB layout clearance, trace widths, via drill sizes, annular rings,
  copper pours, silkscreen legibility, or optimizing BOM components for JLCPCB SMT Basic vs Extended parts.
metadata:
  author: VLab Software
  version: 1.0.0
---

# JLCPCB PCB DFM & SMT Optimization Skill

This skill enforces Design for Manufacturing (DFM) rules and SMT assembly cost optimization specifically tailored for **JLCPCB** fabrication and assembly services.

## When to Run This Skill

- When preparing a PCB design for Gerbers generation and manufacturing.
- When running DRC audits on a PCB layout in an EDA editor.
- When optimizing a Bill of Materials (BOM) to minimize SMT feeder setup fees at JLCPCB.
- When checking via sizes, copper clearance, silkscreen overlap, and solder mask expansion.

---

## Tool Integration Workflow (e.g. EasyEDA MCP)

When working with an active EDA session (such as `easyeda-pro` MCP):
1. **DRC Execution:** Call `easyeda_run_drc` to retrieve geometry violations directly from the CAD engine.
2. **Layer Inspection:** Call `easyeda_get_pcb_layers` and `easyeda_get_board_outline` to confirm layer count and mechanical dimensions.
3. **Trace & Via Auditing:** Call `easyeda_get_pcb_tracks` and `easyeda_get_pcb_vias` to check minimum width and drill constraints.
4. **Copper Pours & Keepouts:** Call `easyeda_get_copper_zones` and `easyeda_get_keepouts` to verify copper clearance to board edges.
5. **BOM Export:** Call `easyeda_export_bom` and cross-reference components against JLCPCB component categories.

---

## JLCPCB Design Rules Quick Reference

| Feature | Budget / Standard Limit | Recommended Production Safe |
| :--- | :--- | :--- |
| **Min Trace / Space (1-2 Layers)** | $5\,\text{mil} / 5\,\text{mil}$ ($0.127\,\text{mm}$) | $6\,\text{mil} / 6\,\text{mil}$ ($0.15\,\text{mm}$) |
| **Min Trace / Space (4-6 Layers)** | $3.5\,\text{mil} / 3.5\,\text{mil}$ ($0.09\,\text{mm}$) | $5\,\text{mil} / 5\,\text{mil}$ ($0.127\,\text{mm}$) |
| **Min Via Hole (Drill)** | $0.30\,\text{mm}$ ($12\,\text{mil}$) | $0.35\,\text{mm}\text{--}0.40\,\text{mm}$ |
| **Min Via Diameter (Pad)** | $0.60\,\text{mm}$ ($24\,\text{mil}$) | $0.65\,\text{mm}\text{--}0.70\,\text{mm}$ |
| **Min Annular Ring** | $\ge 0.13\,\text{mm}$ ($5.1\,\text{mil}$) | $\ge 0.15\,\text{mm}$ ($6\,\text{mil}$) |
| **Board Edge Clearance** | $0.20\,\text{mm}$ (milled), $0.40\,\text{mm}$ (V-cut) | $\ge 0.30\,\text{mm}$ (milled), $\ge 0.50\,\text{mm}$ (V-cut) |
| **Solder Mask Dam** | $0.10\,\text{mm}$ ($4\,\text{mil}$) | $0.12\,\text{mm}$ |
| **Silkscreen Line Width** | $0.15\,\text{mm}$ ($6\,\text{mil}$) | $0.18\,\text{mm}\text{--}0.20\,\text{mm}$ |
| **Silkscreen Text Height** | $0.80\,\text{mm}$ ($32\,\text{mil}$) | $1.00\,\text{mm}$ |

---

## 4-Step DFM Audit Protocol

### Step 1: Geometry & Clearance Verification
1. **Trace Width vs Clearance:** Verify no signal trace or polygon pours fall below $5\,\text{mil}$. Check for narrow slivers in copper pours between IC pins.
2. **Via Geometry:** Enforce minimum drill $\ge 0.3\,\text{mm}$ and outer pad $\ge 0.6\,\text{mm}$. Flag any via where the annular ring drops below $0.13\,\text{mm}$.
3. **Board Edge Pull-Back:** Check that all copper polygons and traces maintain at least $0.3\,\text{mm}$ distance from the outline ($0.5\,\text{mm}$ if V-cut scoring is used).
4. **Thermal Reliefs:** Verify that SMT and THT pads connecting to ground planes use thermal spokes (4 spokes, $0.25\text{--}0.4\,\text{mm}$ width) rather than direct solid connect, to avoid heat sinking during reflow/hand soldering.
5. **Copper Islands / Dead Copper:** Verify there are no isolated (unconnected) copper islands, orphaned pour fragments, or floating copper on any layer. Delete them in the EDA, or stitch them to the correct net (usually GND) with vias; also remove acute-angle etchant traps (acid traps) where traces meet pads or pours.
6. **Trace Routing Angles (45° Rule):** Avoid $90^\circ$ and acute trace corners on **all** routed PCB traces — use $45^\circ$ mitered bends or smooth arcs (bending radius $R \ge 3 \times W$ where space allows). Sharp $90^\circ$ corners widen the trace locally ($\sqrt{2} \approx 1.414 \times W$), create an impedance discontinuity on fast edges, and are harder to etch cleanly.
7. **Via-in-Pad:** Avoid placing vias directly inside component pads — solder can wick into the
   via barrel during reflow/hand soldering, producing weak or voided joints. Place vias next to
   pads whenever possible. If via-in-pad is unavoidable (fine-pitch QFN/BGA/WLCSP), specify
   **filled and capped** (or plugged/filled) vias and account for the additional manufacturing
   cost.

### Step 2: Solder Mask & Silkscreen Integrity
1. **Silkscreen over Copper Pads:** Identify any silkscreen lines, labels, or polarity markings printed directly over exposed solder pads or test points. Solder mask will be clipped by the CAM operator or ink will contaminate the solder joint.
2. **Silkscreen Minimum Dimensions:** Text stroke width $< 0.15\,\text{mm}$ will become illegible or blurry after silkscreen printing.
3. **Solder Mask Bridge:** Ensure minimum solder mask dam of $0.1\,\text{mm}$ between fine-pitch IC pads (e.g. QFN, TSSOP) to prevent solder bridging during reflow.

### Step 3: JLCPCB SMT Assembly Optimization (Basic vs Extended Parts)
JLCPCB charges a setup fee ($\approx \$3.00\,\text{USD}$) for every **Extended Part** reel mounted on the pick-and-place machine, whereas **Basic Parts** have zero feeder setup fees.

1. **Standard Value Optimization:** For standard passives (resistors, MLCC capacitors):
   - Replace 0402 / 0603 / 0805 extended resistors with their exact Basic Part equivalent in the JLCPCB SMT library.
   - Use standard E24/E96 resistor values wherever possible.
2. **Standard Active Components:**
   - Prefer Basic LDOs (e.g., AMS1117-3.3, ME6211C33M5G).
   - Prefer Basic Diodes (e.g., 1N4148W, SS14, SS34, B5819W).
   - Prefer Basic Transistors (e.g., 2N7002, AO3400A, AO3401A, BC817, BC847).
3. **Fiducials:** Include at least two fiducial pads ($1.0\,\text{mm}$ circular copper pad surrounded by $2.0\,\text{mm}$ mask opening) diagonally across the board.

### Step 4: Tooling & Mechanical Readiness
- **Tooling Holes:** For automated SMT rails, provide at least 3 non-plated tooling holes ($\varnothing 1.15\,\text{mm}$ or $\varnothing 2.0\,\text{mm}$) near the corners or in break-away edge rails.
- **Minimum SMT Board Size:** JLCPCB SMT assembly requires a minimum board size of $50\,\text{mm} \times 50\,\text{mm}$ for single boards. If smaller, panelization with break-away tabs (stamp holes) or V-groove is required.

---

## Detailed References

- [JLCPCB Tolerances & Stackup Reference](./references/jlcpcb-tolerances-table.md)
- [DFM Pre-Flight Report Template](../../templates/dfm-report-template.md)
- [High-Speed Routing Rules](../high-speed-and-routing/references/high-speed-routing-rules.md) (90° corner impedance dip and RF/high-speed corner rules)
