# Power & Thermal Engineering Formulas and Reference Tables

This reference provides mathematical models, thermal resistance tables, and IPC-2152 ampacity guidelines.

---

## 1. Thermal Resistance by Package ($\theta_{JA}$)

Thermal resistance to ambient on a standard 2-layer FR4 board with minimal thermal relief:

| Package Type | Typical $\theta_{JA}$ ($^\circ\text{C/W}$) | Max Recommended Dissipation ($P_{max}$ at $T_A = 40^\circ\text{C}$) | Notes |
| :--- | :---: | :---: | :--- |
| **SOT-23 / SOT-23-5** | $250\text{--}300$ | $\approx 0.30\,\text{W}$ | Small LDOs (e.g. ME6211, AP2112K) |
| **SOT-89** | $100\text{--}130$ | $\approx 0.65\,\text{W}$ | Tab soldered to $100\,\text{mm}^2$ copper |
| **SOT-223** | $70\text{--}90$ | $\approx 0.90\text{--}1.10\,\text{W}$ | Classic AMS1117 with tab poured |
| **SOIC-8 (Standard)** | $120\text{--}160$ | $\approx 0.55\,\text{W}$ | No exposed thermal pad |
| **SOIC-8-EP (Exposed Pad)**| $40\text{--}50$ | $\approx 1.70\,\text{W}$ | Requires thermal vias to bottom copper |
| **DFN-8 / QFN-16 (Exposed Pad)**| $35\text{--}45$ | $\approx 1.80\text{--}2.20\,\text{W}$ | Symmetrical thermal via array ($3 \times 3$) |
| **TO-252 (DPAK)** | $40\text{--}50$ | $\approx 1.80\,\text{W}$ | High power linear / MOSFET |
| **TO-220 (Through-Hole)** | $60$ (free air) / $2\text{--}10$ (heatsink)| Up to $15\text{--}20\,\text{W}$ with aluminum heatsink | Classic power bench regulators |

---

## 2. IPC-2152 Trace Width Sizing Table

For $1\,\text{oz}$ ($35\,\mu\text{m}$) copper thickness with $\Delta T = 10^\circ\text{C}$ temperature rise at $T_A = 25^\circ\text{C}$:

| Current ($I_{RMS}$) | External Layer Trace Width | Internal Layer Trace Width | Recommended Via Count ($\varnothing 0.3\,\text{mm}$) |
| :---: | :---: | :---: | :---: |
| **$0.5\,\text{A}$** | $0.20\,\text{mm}$ ($8\,\text{mil}$) | $0.40\,\text{mm}$ ($16\,\text{mil}$) | 1 via |
| **$1.0\,\text{A}$** | $0.45\,\text{mm}$ ($18\,\text{mil}$) | $1.00\,\text{mm}$ ($40\,\text{mil}$) | 1 via |
| **$1.5\,\text{A}$** | $0.75\,\text{mm}$ ($30\,\text{mil}$) | $1.70\,\text{mm}$ ($67\,\text{mil}$) | 2 vias in parallel |
| **$2.0\,\text{A}$** | $1.10\,\text{mm}$ ($43\,\text{mil}$) | $2.50\,\text{mm}$ ($98\,\text{mil}$) | 2 vias in parallel |
| **$3.0\,\text{A}$** | $1.80\,\text{mm}$ ($71\,\text{mil}$) | $4.20\,\text{mm}$ ($165\,\text{mil}$) | 3 vias in parallel |
| **$5.0\,\text{A}$** | $3.50\,\text{mm}$ ($138\,\text{mil}$) | Polygon Pour Mandatory | 4-5 vias in array |

*Note: For battery charging circuits, DC-DC inductors, and motor drivers, always use polygon pours (copper zones) rather than single tracks.*

---

## 3. Buck Converter Input Loop Calculation

In any buck converter, the discontinuous current loop ("hot loop") comprises:
1. High-frequency input ceramic capacitor ($C_{IN}$).
2. High-side MOSFET / internal power switch.
3. Low-side synchronous MOSFET or freewheeling diode.
4. Ground return directly back to $C_{IN}$ negative terminal.

**Golden Design Rule:**  
The physical surface area enclosed by this loop determines $EMI$ radiation ($\text{Radiation} \propto I \times \text{Area} \times f^2$).  
*Place $C_{IN}$ within $1.5\,\text{mm}$ of the IC's $V_{IN}$ and $GND$ pins before connecting any other components.*
*Follow the regulator manufacturer's recommended PCB layout; keep the input-capacitor ground
return directly back to the IC's power/ground pins with a short, wide connection and no
intervening vias/traces.*
