# PCB DFM & Manufacturing Pre-Flight Report

**Project Name:** {{PROJECT_NAME}}  
**Revision:** {{REVISION}}  
**Date:** {{DATE}}  
**Auditor:** Hardware Engineering Assistant (HEA)  
**Target Fabricator:** JLCPCB (Standard Process)  
**Overall Status:** {{STATUS_BADGE}} <!-- 🟢 PASSED | 🟡 PASSED WITH WARNINGS | 🔴 FAILED -->

---

## 1. Executive Summary

| Parameter | Measured Value | JLCPCB Standard Limit | Evaluation |
| :--- | :--- | :--- | :---: |
| **Layer Count** | {{LAYER_COUNT}} | 2 / 4 / 6 Layers | {{LAYER_STATUS}} |
| **Board Dimensions** | {{BOARD_WIDTH}} x {{BOARD_HEIGHT}} mm | Max 400 x 500 mm | {{DIM_STATUS}} |
| **Min Trace Width** | {{MIN_TRACE_WIDTH}} mil / mm | $\ge 5$ mil ($0.127$ mm) | {{TRACE_STATUS}} |
| **Min Trace Spacing** | {{MIN_TRACE_SPACING}} mil / mm | $\ge 5$ mil ($0.127$ mm) | {{SPACE_STATUS}} |
| **Min Via Drill** | {{MIN_VIA_DRILL}} mm | $\ge 0.30$ mm | {{DRILL_STATUS}} |
| **Min Annular Ring** | {{MIN_ANNULAR_RING}} mm | $\ge 0.13$ mm (5 mil) | {{ANNULAR_STATUS}} |
| **Min Solder Mask Dam** | {{MIN_MASK_DAM}} mm | $\ge 0.10$ mm (4 mil) | {{MASK_STATUS}} |
| **Min Silkscreen Width**| {{MIN_SILK_WIDTH}} mm | $\ge 0.15$ mm (6 mil) | {{SILK_STATUS}} |

---

## 2. Critical Findings & DRC Violations

### 🔴 Blocker Issues (Must Fix Before Order)
*None reported.* <!-- Or list issues with net name, coordinates and resolution -->

### 🟡 Warnings & DFM Improvements
* **{{WARNING_TITLE}}**: {{WARNING_DESCRIPTION}}  
  *Net / Location:* `{{LOCATION}}`  
  *Recommendation:* {{RECOMMENDATION}}

---

## 3. JLCPCB SMT Assembly & BOM Optimization

### Component Classification Breakdown
* **Total Components:** {{TOTAL_COMPONENTS}}
* **JLCPCB Basic Parts:** {{BASIC_PARTS_COUNT}} (Zero setup fee)
* **JLCPCB Extended Parts:** {{EXTENDED_PARTS_COUNT}} (~$3.00 USD setup fee per unique reel)
* **Estimated Feeder Setup Cost:** ${{ESTIMATED_FEEDER_COST}} USD

### BOM Optimization Suggestions
| Reference | Current Part Number | Class | Recommended Basic Alternative | Potential Savings |
| :--- | :--- | :--- | :--- | :--- |
| `{{REF}}` | `{{CURRENT_MPN}}` | Extended | `{{BASIC_MPN}}` | -$3.00 setup fee |

---

## 4. Copper & Fabrication Heuristics Check

- [ ] **GND Plane Continuity:** Solid reference plane beneath signal layers without major slots.
- [ ] **Reference Plane Splits:** No signal trace crosses a split/gap in its underlying reference plane; return-stitching vias present at unavoidable layer changes.
- [ ] **Decoupling Placement:** Decoupling capacitors placed close to IC power pins with short, wide connections and ground vias next to the capacitor pads.
- [ ] **High-Speed Board-Edge Keepout:** Fast/edge-rate traces kept away from the board edge ($\ge 3\text{--}5\times$ dielectric height); inner layers preferred.
- [ ] **Ground Stitching Vias:** Ground planes stitched along board edges, around high-speed/RF paths, and at layer transitions.
- [ ] **Switching Hot Loops:** Regulator input-capacitor/switch/ground loop minimized; input capacitor close to the regulator; vendor layout followed.
- [ ] **Antenna Keepout:** Antenna keep-out zone respected on all layers — no copper, components, mounting hardware, or silkscreen.
- [ ] **Power Sizing:** Power traces/vias sized for maximum current with margin; copper pours and parallel vias used for high-current paths.
- [ ] **Thermal Paths:** Hot components have sufficient copper area and datasheet-recommended thermal vias; $T_J$ verified.
- [ ] **Test Points:** Accessible copper test pads for power rails, buses, programming, and debug signals.
- [ ] **Via-in-Pad:** No vias in component pads; if unavoidable, filled and capped vias specified (cost accounted).
- [ ] **Copper Islands / Dead Copper:** No isolated/unconnected copper islands or orphan pour fragments on any layer (deleted or stitched to the proper net with vias); no acute-angle etchant traps.
- [ ] **Thermal Reliefs:** Pads connected to large copper planes have thermal relief spokes to prevent cold solder joints.
- [ ] **Trace Routing Angles:** No $90^\circ$ or acute trace corners — $45^\circ$ miters or smooth arcs ($R \ge 3 \times W$) on all routed traces.
- [ ] **Fiducial Marks:** At least 2 (preferably 3) fiducial marks on opposite corners for SMT optical alignment.
- [ ] **Tooling Holes:** At least 3 unplated tooling holes ($\varnothing 1.15$ mm or $2.0$ mm) on panel rails or board corners.
- [ ] **Silkscreen on Pads:** No silkscreen ink overlaps exposed copper pads or test points.

---

## 5. Sign-Off & Action Items

- [ ] Approve layer stackup and finish (e.g., HASL with lead / Lead-free HASL / ENIG).
- [ ] Confirm drill file export format (Excellon 2:4 or 2:5 metric).
- [ ] Verify Gerber preview in JLCPCB online viewer before payment.
