# High-Speed Routing Rules, Length Matching & Impedance Guidelines

This reference provides concrete design constraints and mathematical guidelines for differential pairs, clock distribution, and high-frequency digital lines.

---

## 1. Differential Pair Specification Table

| Bus Standard | Target Differential Impedance ($Z_{diff}$) | Max Intra-Pair Skew ($\Delta L$) | Max Via Count | Reference Plane Requirement |
| :--- | :---: | :---: | :---: | :--- |
| **USB 2.0 Full-Speed (12 Mbps)** | $90\,\Omega \pm 15\%$ | $< 1.0\,\text{mm}$ ($40\,\text{mil}$) | 2 | Recommended continuous GND |
| **USB 2.0 High-Speed (480 Mbps)**| $90\,\Omega \pm 10\%$ | $< 0.15\,\text{mm}$ ($6\,\text{mil}$) | 0 to 2 max | Strictly unbroken solid GND |
| **CAN Bus (High Speed / FD)** | $120\,\Omega \pm 10\%$ | $< 2.0\,\text{mm}$ | 2 to 4 | Split termination with $4.7\,\text{nF}$ cap |
| **100Base-TX Ethernet (MII/RMII)**| $100\,\Omega \pm 10\%$ | $< 0.50\,\text{mm}$ ($20\,\text{mil}$) | 2 max | Solid GND; isolated under magnetics |
| **I2S / SPI High-Speed Clock** | $50\,\Omega$ single-ended | N/A (3W rule from data) | 1 max | Continuous return path |

---

## 2. Common High-Speed Design Pitfalls

### Pitfall 1: Routing over a Ground Plane Split
```
[ High-Speed Signal Trace ]  ───────►  [ IC Receiver ]
=============================       ==================== (Ground Plane)
             ^^^^ GAP / SPLIT ^^^^
```
- **Consequence:** The high-frequency return current cannot jump the gap. It detours around the perimeter of the split, creating a large current loop that radiates RF energy and creates signal ringing.
- **Fix:** Stitch planes with zero-ohm jumpers, solid copper bridge, or re-route trace over solid ground.

### Pitfall 2: Layer Switching Without Return Stitching Vias
- When a high-speed trace transitions from Top (Layer 1) to Bottom (Layer 4):
  - If Layer 2 and Layer 3 are both Ground, place a GND stitching via within $0.5\,\text{mm}$ of the signal via.
  - If Layer 2 is Ground and Layer 3 is Power ($V_{CC}$), place a high-frequency ceramic stitching capacitor ($10\text{--}100\,\text{nF}$) adjacent to the vias to provide AC return coupling.

### Pitfall 3: Sharp $90^\circ$ Corners
- $90^\circ$ sharp corners increase the local trace width by $\sqrt{2} \approx 1.414 \times W$.
- This localized width increase causes an impedance dip (capacitive discontinuity), reflecting high-frequency components of fast digital edges.
- **Fix:** Always miter corners to $45^\circ$ or use curved fillets with bending radius $R \ge 3 \times W$.

---

## 3. Recommended 4-Layer Stackup Strategy

For high-speed microcontrollers (e.g. ESP32, STM32, RP2040) on a 4-layer board:

```
Layer 1 (Top):     Signal Routing + Critical High-Speed Pairs
Layer 2 (Inner 1): Solid Unbroken Ground Plane (GND)
Layer 3 (Inner 2): Power Plane (VCC/3V3/5V) or Solid GND 2
Layer 4 (Bottom):  Signal Routing + Slow Control / Secondary GND pour
```

- High-speed signals on Layer 1 reference the continuous Ground on Layer 2.
- The dielectric spacing between Layer 1 and Layer 2 is thin ($0.1\text{--}0.2\,\text{mm}$), maximizing field containment and minimizing electromagnetic emissions.
