# IEC Isolation Standards, Creepage Tables & Surge Ratings

This reference provides exact dimensions and protection topologies for industrial certification.

---

## 1. Creepage & Clearance Distance Tables (IEC 62368-1 / IEC 60664-1)

Assumptions: Pollution Degree 2, Material Group IIIb (standard FR4, $CTI < 175$):

| Working Voltage ($V_{RMS}$ / $V_{DC}$) | Basic Clearance | Basic Creepage | Reinforced Clearance | Reinforced Creepage |
| :--- | :---: | :---: | :---: | :---: |
| **$50\,\text{V}$** | $0.2\,\text{mm}$ | $0.6\,\text{mm}$ | $0.4\,\text{mm}$ | $1.2\,\text{mm}$ |
| **$120\,\text{V}$** | $0.5\,\text{mm}$ | $1.2\,\text{mm}$ | $1.0\,\text{mm}$ | $2.4\,\text{mm}$ |
| **$250\,\text{V}$ (Mains EU/BR)** | $1.5\,\text{mm}$ | $2.5\,\text{mm}$ | $3.0\,\text{mm}$ | $5.0\text{--}6.3\,\text{mm}$ |
| **$400\,\text{V}$ (3-Phase Industrial)**| $2.5\,\text{mm}$ | $4.0\,\text{mm}$ | $5.0\,\text{mm}$ | $8.0\,\text{mm}$ |
| **$1000\,\text{V}$ (Solar PV / Inverters)**| $5.5\,\text{mm}$ | $10.0\,\text{mm}$ | $11.0\,\text{mm}$ | $20.0\,\text{mm}$ |

*Note: In presence of an unplated routed slot through the board, the creepage distance is measured around the slot opening rather than straight across.*

---

## 2. IEC 61000-4-x Immunity Testing Levels

| Standard | Phenomenon | Test Level 3 (Standard Industrial) | Test Level 4 (Severe Industrial) | Typical Defense |
| :--- | :--- | :---: | :---: | :--- |
| **IEC 61000-4-2** | Electrostatic Discharge (ESD) | $\pm 6\,\text{kV}$ Contact / $\pm 8\,\text{kV}$ Air | $\pm 8\,\text{kV}$ Contact / $\pm 15\,\text{kV}$ Air | Low-capacitance TVS array |
| **IEC 61000-4-4** | Electrical Fast Transient (EFT) | $\pm 2\,\text{kV}$ on Power / $\pm 1\,\text{kV}$ on I/O | $\pm 4\,\text{kV}$ on Power / $\pm 2\,\text{kV}$ on I/O | Common-mode choke + Ferrite |
| **IEC 61000-4-5** | Surge (Lightning / Switching) | $\pm 1\,\text{kV}$ Line-Line / $\pm 2\,\text{kV}$ Line-GND | $\pm 2\,\text{kV}$ Line-Line / $\pm 4\,\text{kV}$ Line-GND | GDT + MOV + Resistor + TVS |

---

## 3. Coordinated 3-Stage Surge Circuit Schematic

```
 Terminal Block
     (L/A) ───┬──────────────────[ PTC / 10Ω ]─────────┬────────► Transceiver
              │                                        │
             [GDT] (Gas Tube)                        [TVS] (Fast Clamping)
              │                                        │
     (N/B) ───┴──────────────────[ PTC / 10Ω ]─────────┴────────► Transceiver
              │
           [Spark Gap to PE (Chassis Earth)]
```
