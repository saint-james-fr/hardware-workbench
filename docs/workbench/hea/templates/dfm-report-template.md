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
- [ ] **Thermal Reliefs:** Pads connected to large copper planes have thermal relief spokes to prevent cold solder joints.
- [ ] **Fiducial Marks:** At least 2 (preferably 3) fiducial marks on opposite corners for SMT optical alignment.
- [ ] **Tooling Holes:** At least 3 unplated tooling holes ($\varnothing 1.15$ mm or $2.0$ mm) on panel rails or board corners.
- [ ] **Silkscreen on Pads:** No silkscreen ink overlaps exposed copper pads or test points.

---

## 5. Sign-Off & Action Items

- [ ] Approve layer stackup and finish (e.g., HASL with lead / Lead-free HASL / ENIG).
- [ ] Confirm drill file export format (Excellon 2:4 or 2:5 metric).
- [ ] Verify Gerber preview in JLCPCB online viewer before payment.
