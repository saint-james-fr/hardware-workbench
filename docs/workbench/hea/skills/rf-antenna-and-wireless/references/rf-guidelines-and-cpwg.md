# RF Guidelines, CPWG Calculations & Homologation Pre-Flight

This reference provides dimensions, matching component criteria, and regulatory checklists for wireless hardware.

---

## 1. 50Ω CPWG Dimensions for JLCPCB Stackups

Coplanar Waveguide with Ground (CPWG) geometry:
- $W$: Trace width
- $G$: Clearance (gap) from trace edge to coplanar top ground pour
- $H$: Dielectric substrate thickness to reference Layer 2 ground
- $\varepsilon_r$: Relative permittivity of dielectric (FR4 $\approx 4.2\text{--}4.5$)
- $T$: Copper foil thickness ($1\,\text{oz} \approx 35\,\mu\text{m} = 0.035\,\text{mm}$)

```
   Top Ground      RF Trace (W)     Top Ground
   █████████        ████████        █████████
   ─────────►|  G  |◄──────►|  G  |◄─────────
══════════════════════════════════════════════ (Dielectric H, εr)
   ██████████████████████████████████████████ (L2 Solid Ground Plane)
```

### Recommended Dimensions for $50\,\Omega \pm 10\%$

| Stackup Type | Total Thickness | Dielectric $H$ to L2 | Trace Width ($W$) | Coplanar Gap ($G$) | Target $Z_0$ |
| :--- | :--- | :--- | :--- | :--- | :---: |
| **JLCPCB 4-Layer (JLC04161H-7628)** | $1.6\,\text{mm}$ | $0.21\,\text{mm}$ | $0.35\,\text{mm}$ ($13.8\,\text{mil}$) | $0.20\,\text{mm}$ ($8\,\text{mil}$) | $50.2\,\Omega$ |
| **JLCPCB 4-Layer (JLC04161H-2313)** | $1.6\,\text{mm}$ | $0.10\,\text{mm}$ | $0.18\,\text{mm}$ ($7.1\,\text{mil}$) | $0.15\,\text{mm}$ ($6\,\text{mil}$) | $49.8\,\Omega$ |
| **JLCPCB 2-Layer Standard FR4** | $1.6\,\text{mm}$ | $1.50\,\text{mm}$ | $0.80\,\text{mm}$ ($31.5\,\text{mil}$) | $0.25\,\text{mm}$ ($10\,\text{mil}$) | $50.5\,\Omega$ |
| **JLCPCB 2-Layer Thin FR4** | $1.0\,\text{mm}$ | $0.90\,\text{mm}$ | $0.65\,\text{mm}$ ($25.6\,\text{mil}$) | $0.25\,\text{mm}$ ($10\,\text{mil}$) | $50.1\,\Omega$ |

*Note: For 2-layer boards with $1.6\,\text{mm}$ thickness, standard microstrip requires a very wide trace ($\approx 3.0\,\text{mm}$). Always prefer CPWG or 4-layer stackups for compact RF routing.*

---

## 2. Antenna Selection Decision Matrix

| Antenna Type | Typical Cost | Space Needed | Efficiency | Tuning Sensitivity | Best Use Case |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **PCB Trace (MIFA / IFA)** | $\$0.00$ (printed) | Medium ($15\times 8\,\text{mm}$) | $40\text{--}60\%$ | High (affected by case plastic & battery) | Mass-market cost-optimized products |
| **SMD Chip Antenna** | $\$0.15\text{--}\$0.60$ | Low ($3\times 1.5\,\text{mm}$) | $50\text{--}70\%$ | Moderate (requires ground clearance) | Compact wearables & IoT sensors |
| **External U.FL / IPEX** | $\$0.08$ (jack) | Very low on PCB | $> 70\%$ | Low (standard $50\,\Omega$ coaxial cable) | Enclosed metal boxes, long-range LoRa |
| **SMA / RP-SMA Connector** | $\$0.40\text{--}\$1.20$ | High (mechanical) | $> 80\%$ | Minimum (external whip/dipole antenna) | Gateways, industrial telemetry |

---

## 3. Matching Components Criteria (COG/NP0 vs High-Frequency Inductors)

To avoid signal attenuation and thermal loss at RF frequencies:

1. **Capacitors:**
   - **Dielectric:** Exclusively **C0G / NP0**.
   - **Tolerance:** $\pm 0.1\,\text{pF}$ for values $< 5\,\text{pF}$; $\pm 1\%$ for values $\ge 5\,\text{pF}$.
   - **Package:** 0402 preferred ($1.0 \times 0.5\,\text{mm}$) to minimize parasitic inductance ($L_{ESL} < 0.4\,\text{nH}$). Avoid 0805 or larger for $2.4\,\text{GHz}+$.
2. **Inductors:**
   - **Technology:** High-frequency wire-wound or multi-layer ceramic (e.g. Murata LQW15A or Sunlord SDCL).
   - **Self-Resonant Frequency ($SRF$):** Must be $> 2 \times f_{carrier}$. (For $2.4\,\text{GHz}$, choose inductors with $SRF \ge 5\text{--}6\,\text{GHz}$).

---

## 4. Wireless Homologation Pre-Flight Checklist (Anatel / FCC / CE)

Before submitting an electronic product to certified RF testing laboratories:

- [ ] **RF Line Return Continuity:** Unbroken ground directly beneath the RF trace without any plane slot.
- [ ] **Harmonic Filtering:** Low-pass filter (or tuned $\pi$-network) present between the power amplifier output and antenna to suppress the 2nd harmonic ($4.8\,\text{GHz}$) and 3rd harmonic ($7.2\,\text{GHz}$).
- [ ] **Ground Via Stitching:** Via spacing along the RF line is $\le 1.0\text{--}1.5\,\text{mm}$ to prevent substrate resonance.
- [ ] **Antenna Ground Keepout:** No copper, components, or traces on any layer beneath the antenna radiating structure.
- [ ] **DC-DC Switcher Isolation:** Switching inductor of DC-DC converter located $\ge 10\,\text{mm}$ away from RF trace and antenna.
- [ ] **Test Mode Firmware:** Transceiver firmware supports continuous wave (CW), modulated carrier, and burst test modes with adjustable output power (0 dBm, +10 dBm, max power) for lab measurement.
- [ ] **Shielding Can Mounting:** If using non-modular transceivers, PCB includes footprints for a stamped RF shield can.
