# JLCPCB Manufacturing Tolerances & Capabilities Table

This reference specifies exact fabrication limits and recommendations for standard 1, 2, and 4-layer boards at JLCPCB.

---

## 1. PCB Geometry & Clearances

| Parameter | 2-Layer Standard | 4-Layer Standard | 6-Layer Standard |
| :--- | :--- | :--- | :--- |
| **Minimum Trace Width** | $5\,\text{mil}$ ($0.127\,\text{mm}$) | $3.5\,\text{mil}$ ($0.09\,\text{mm}$) | $3.5\,\text{mil}$ ($0.09\,\text{mm}$) |
| **Minimum Trace Spacing** | $5\,\text{mil}$ ($0.127\,\text{mm}$) | $3.5\,\text{mil}$ ($0.09\,\text{mm}$) | $3.5\,\text{mil}$ ($0.09\,\text{mm}$) |
| **Minimum Via Drill (Hole)** | $0.30\,\text{mm}$ ($12\,\text{mil}$) | $0.20\,\text{mm}$ ($8\,\text{mil}$) | $0.20\,\text{mm}$ ($8\,\text{mil}$) |
| **Minimum Via Pad (Diameter)**| $0.60\,\text{mm}$ ($24\,\text{mil}$) | $0.45\,\text{mm}$ ($18\,\text{mil}$) | $0.45\,\text{mm}$ ($18\,\text{mil}$) |
| **Minimum Annular Ring** | $\ge 0.13\,\text{mm}$ ($5.1\,\text{mil}$) | $\ge 0.125\,\text{mm}$ ($5\,\text{mil}$) | $\ge 0.125\,\text{mm}$ ($5\,\text{mil}$) |
| **PTH Drill Tolerance** | $\pm 0.08\,\text{mm}$ | $\pm 0.08\,\text{mm}$ | $\pm 0.08\,\text{mm}$ |
| **NPTH Drill Tolerance** | $\pm 0.05\,\text{mm}$ | $\pm 0.05\,\text{mm}$ | $\pm 0.05\,\text{mm}$ |

---

## 2. Solder Mask & Silkscreen Tolerances

| Parameter | Standard Limit | Recommended Safe |
| :--- | :--- | :--- |
| **Solder Mask Opening Expansion** | $0.05\,\text{mm}$ ($2\,\text{mil}$) | $0.05\,\text{mm}$ ($2\,\text{mil}$) |
| **Solder Mask Dam (Green)** | $0.10\,\text{mm}$ ($4\,\text{mil}$) | $0.12\,\text{mm}$ |
| **Solder Mask Dam (Black / White)**| $0.12\,\text{mm}$ ($4.8\,\text{mil}$) | $0.15\,\text{mm}$ |
| **Silkscreen Line Width** | $0.15\,\text{mm}$ ($6\,\text{mil}$) | $0.20\,\text{mm}$ ($8\,\text{mil}$) |
| **Silkscreen Character Height** | $0.80\,\text{mm}$ ($32\,\text{mil}$) | $1.00\,\text{mm}$ ($40\,\text{mil}$) |
| **Silkscreen to Solder Pad Distance**| $0.15\,\text{mm}$ ($6\,\text{mil}$) | $0.20\,\text{mm}$ ($8\,\text{mil}$) |

---

## 3. Standard 4-Layer Stackup (`JLC04161H-7628`)

Default economical 4-layer stackup ($1.6\,\text{mm}$ total thickness, $1\,\text{oz}$ copper):

```
Layer 1: Top Copper        - 0.035 mm (1 oz)
Dielectric 1 (Prepreg 7628)- 0.210 mm
Layer 2: Inner Copper 1    - 0.0175 mm (0.5 oz)
Core (FR4 Core)            - 1.065 mm
Layer 3: Inner Copper 2    - 0.0175 mm (0.5 oz)
Dielectric 2 (Prepreg 7628)- 0.210 mm
Layer 4: Bottom Copper     - 0.035 mm (1 oz)
```

*Note: For controlled impedance ($50\,\Omega$ single-ended or $90\,\Omega$ differential USB), use JLCPCB impedance calculator with the exact chosen stackup code.*

---

## 4. JLCPCB SMT Pick-and-Place Rules

- **Minimum Component Pitch:** $0.5\,\text{mm}$ (lead pitch) or $0.65\,\text{mm}$ for BGA balls.
- **Minimum Component Footprint:** 0402 ($1.0\,\text{mm} \times 0.5\,\text{mm}$). Hand soldering recommended for 0201 unless using advanced SMT.
- **Panelization Rails:** When board edge is $< 50\,\text{mm}$, add $5\,\text{mm}$ breakaway edge rails with at least 3 fiducials and 3 tooling holes ($\varnothing 1.15\,\text{mm}$).
