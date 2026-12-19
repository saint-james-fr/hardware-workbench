# Wide-Bandgap (GaN / SiC) Power Stage Design Rules

This reference provides layout recommendations, snubber formulas, and bootstrap circuit parameters.

---

## 1. Parasitic Inductance Comparison & Impact

| Parasitic Element | Acceptable Si MOSFET | Acceptable GaN FET | Failure Mode if Exceeded |
| :--- | :---: | :---: | :--- |
| **Common Source Inductance ($L_S$)** | $< 3\,\text{nH}$ | $< 0.2\,\text{nH}$ | False triggering, gate breakdown, slower switching |
| **Gate Drive Loop Inductance ($L_G$)** | $< 10\,\text{nH}$ | $< 1.5\,\text{nH}$ | High gate voltage ringing, shoot-through |
| **High-Frequency Power Loop ($L_{loop}$)**| $< 15\,\text{nH}$ | $< 2.0\,\text{nH}$ | Excessive drain-to-source $V_{DS}$ spike |

---

## 2. RC Snubber Dimensioning Protocol

When ringing on the switch node exceeds safe margins:

1. Measure or simulate the natural resonant frequency of the ringing ($f_{ring}$).
2. Add a trial capacitor $C_{add}$ across the switch until the resonant frequency drops to half ($f_{ring2} = 0.5 \times f_{ring}$).
3. Calculate circuit parasitic capacitance ($C_P$) and inductance ($L_P$):
   $$C_P = \frac{C_{add}}{3}$$
   $$L_P = \frac{1}{(2\pi f_{ring})^2 \times C_P}$$
4. Calculate characteristic impedance ($Z_0$) and set snubber resistor:
   $$R_{snub} = Z_0 = \sqrt{\frac{L_P}{C_P}}$$
5. Set snubber capacitor $C_{snub} \approx 2\text{--}3 \times C_P$.
6. Calculate resistor power dissipation:
   $$P_{snub} = C_{snub} \times V_{IN}^2 \times f_{sw}$$

---

## 3. Recommended Stackup for GaN Half-Bridge

```
Layer 1 (Top):     GaN FETs + Gate Driver + Input MLCC Decoupling
Layer 2 (Inner 1): Solid Ground Return (immediately beneath Top power loop)
Layer 3 (Inner 2): Gate Drive Returns & Slow Control Signals
Layer 4 (Bottom):  Heatsink Copper Pour + Thermal Via Array
```

*By placing the Layer 2 ground return directly below Layer 1 ($0.1\text{--}0.2\,\text{mm}$ spacing), the opposing magnetic fields of forward and return currents cancel, achieving power loop inductance $< 1.0\,\text{nH}$.*
