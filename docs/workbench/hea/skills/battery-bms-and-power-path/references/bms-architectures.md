# Battery Chemistries, Protection Thresholds & BMS Architectures

This reference details cell voltage cutoffs, balancing techniques, and power-path schematics.

---

## 1. Lithium Cell Voltage and Temperature Thresholds

| Chemistry | Nominal Voltage | Max Charge ($V_{OVP}$) | Min Discharge ($V_{UVP}$) | Max Charge Temp | Max Discharge Temp |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Li-Ion (NMC / Cobalt)** | $3.7\,\text{V}$ | $4.20\,\text{V} \pm 25\,\text{mV}$ | $2.80\text{--}3.00\,\text{V}$ | $0^\circ\text{C}$ to $45^\circ\text{C}$ | $-20^\circ\text{C}$ to $60^\circ\text{C}$ |
| **LiPo (Lithium Polymer)**| $3.7\,\text{V}$ | $4.20\,\text{V} \pm 25\,\text{mV}$ | $3.00\,\text{V}$ | $0^\circ\text{C}$ to $45^\circ\text{C}$ | $-20^\circ\text{C}$ to $60^\circ\text{C}$ |
| **High-Voltage Li-Ion (LiHv)**| $3.85\,\text{V}$ | $4.35\text{--}4.40\,\text{V}$ | $3.00\,\text{V}$ | $0^\circ\text{C}$ to $45^\circ\text{C}$ | $-20^\circ\text{C}$ to $60^\circ\text{C}$ |
| **LiFePO4 (LFP)** | $3.2\,\text{V}$ | $3.60\text{--}3.65\,\text{V}$ | $2.50\,\text{V}$ | $0^\circ\text{C}$ to $55^\circ\text{C}$ | $-20^\circ\text{C}$ to $65^\circ\text{C}$ |
| **LTO (Lithium Titanate)**| $2.4\,\text{V}$ | $2.80\,\text{V}$ | $1.50\,\text{V}$ | $-30^\circ\text{C}$ to $55^\circ\text{C}$ | $-40^\circ\text{C}$ to $65^\circ\text{C}$ |

---

## 2. Power-Path Architectures Comparison

### Architecture A: Simple Diode OR-ing (Low Efficiency)
- Uses Schottky diodes between USB $5\,\text{V}$ and Battery.
- *Drawback:* $0.3\text{--}0.5\,\text{V}$ forward diode drop produces significant heat at $2\,\text{A}$ ($0.8\,\text{W}$) and lowers effective rail voltage.

### Architecture B: P-MOSFET Ideal Diode Power-Path (Discrete)
- When USB $5\,\text{V}$ is present: Gate of P-FET is pulled high to $5\,\text{V}$ via transistor, shutting off the battery path. USB supplies system through a Schottky or second P-FET.
- When USB is disconnected: Gate of P-FET is pulled to Ground via $100\,\text{k}\Omega$ resistor, turning P-FET fully ON with ultra-low $R_{DS(on)}$ drop ($< 20\,\text{mV}$).

### Architecture C: Integrated Dynamic Power-Path (Recommended)
- Dedicated IC (e.g. TI BQ24074 / BQ25713 / MPS MP2617).
- Automatically adjusts charge current based on system load demand to prevent input adapter collapse.

---

## 3. Shunt Resistor Kelvin Connection Layout Guide

```
          Current In ────────►[ Solder Pad ] ─────────► Current Out
                                │   █████  │
                                │   SHUNT  │
                                │   █████  │
          Sense Trace (SRP) ───►[ InnerPad ]
          Sense Trace (SRN) ───►[ InnerPad ]
```

1. Route `SRP` and `SRN` on an internal signal layer sandwiched between ground planes if possible.
2. Maintain equal trace length and symmetrical via placement.
3. Keep distance from inductive switching nodes $> 8\,\text{mm}$.
