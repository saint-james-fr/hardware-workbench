---
name: rf-antenna-and-wireless
description: >-
  RF front-end layout, 50Ω transmission lines, antenna matching networks, and wireless pre-compliance.
  Use this skill when designing or auditing RF circuits (Wi-Fi 2.4/5GHz, BLE, LoRa sub-GHz, GNSS/GPS),
  calculating CPWG / microstrip dimensions, verifying antenna keepout clearances, or placing via fences.
metadata:
  author: VLab Software
  version: 1.0.0
---

# RF Front-End, Antenna & Wireless Engineering Skill

This skill guides an AI agent through designing, verifying, and auditing high-frequency radio frequency (RF) circuits, printed antennas, matching networks, and RF ground return paths.

## When to Run This Skill

- When designing or auditing schematics and layouts with wireless transceivers (ESP32 Wi-Fi/BLE, nRF52/nRF53, SX1262/SX1276 LoRa, Quectel/SIMCom cellular, u-blox GNSS).
- When dimensioning $50\,\Omega$ controlled impedance RF transmission lines (Coplanar Waveguide with Ground - CPWG or Microstrip).
- When auditing PCB antenna keepout zones, ground cutouts, and chassis/enclosure proximity.
- When placing Pi ($\pi$), T, or L impedance matching networks and ground stitching via fences.
- When preparing an IoT product for pre-compliance certification (Anatel, FCC Part 15, CE RED).

---

## Tool Integration Workflow (e.g. EasyEDA MCP)

When working with an active EDA session (such as `easyeda-pro` MCP):
1. **Trace RF Nets:** Call `easyeda_trace_net` on RF output pins (e.g. `ANT`, `RF_IN`, `RF_OUT`, `LNA_IN`).
2. **Transmission Line Width & Spacing:** Call `easyeda_get_pcb_tracks` to measure trace width $W$, segment length, and clearance to neighboring copper planes $G$.
3. **Keepout Zone Audit:** Call `easyeda_get_keepouts` and `easyeda_get_copper_zones` to ensure no copper planes or traces infringe on the antenna radiating area across **all PCB layers**.
4. **Via Fence Inspection:** Call `easyeda_get_pcb_vias` along the RF trace perimeter to verify via spacing ($d \le \lambda/20$).

---

## 5-Pillar RF Engineering Protocol

```mermaid
flowchart TD
    P1["1. 50Ω Transmission Line (CPWG)"] --> P2["2. Matching Network (Pi / T / L)"]
    P2 --> P3["3. Antenna Placement & Keepout"]
    P3 --> P4["4. Ground Return & Via Fencing"]
    P4 --> P5["5. Noise Isolation & Shielding"]
```

### Pillar 1: Controlled Impedance $50\,\Omega$ Transmission Line
- **Preferred Geometry:** Coplanar Waveguide with Ground (CPWG). It provides superior field containment and reduced radiation compared to standard microstrip.
- **Reference Plane:** The layer directly beneath the RF trace must be a solid, completely unbroken Ground plane (Layer 2 in a 4-layer stackup).
- **Geometry Rules:**
  - Never route RF traces with $90^\circ$ sharp turns. Use $45^\circ$ mitered bends or continuous arc curves with radius $R \ge 3 \times W$.
  - Keep the RF line as short and straight as possible ($\le 15\,\text{mm}$ between IC and antenna/connector is optimal).
  - Avoid any layer transitions (vias) on the RF feedline. Every via adds parasitic inductance ($0.5\text{--}1\,\text{nH}$) and alters characteristic impedance. If a via is strictly necessary, place 2 symmetrical GND vias flanking it.

### Pillar 2: Impedance Matching Network ($\pi$, T, or L Topology)
- **Topology:** Always place a 3-element Pi ($\pi$) network (Shunt-C $\rightarrow$ Series-L/C $\rightarrow$ Shunt-C) or T network between transceiver RF pin and antenna.
- **Placement Order:**
  - Place the matching network as close as physically possible to the antenna feed point (within $2\text{--}3\,\text{mm}$).
  - Connect the shunt components directly to the top ground plane and drop dedicated vias to the inner Layer 2 ground plane right at the component ground pads.
- **Component Quality:**
  - Use high-Q RF ceramic capacitors (COG / NP0 dielectric, e.g. Murata GJM or GRM series). Never use X5R / X7R for RF paths!
  - Use high-frequency ceramic or wire-wound inductors (e.g. Murata LQW or Coilcraft) with Self-Resonant Frequency ($SRF$) at least $2\times$ higher than the operating band.

### Pillar 3: Antenna Placement & Multi-Layer Keepout
- **Positioning:**
  - Place PCB antennas (MIFA / IFA) or SMD chip antennas along the outermost edge or corner of the PCB.
  - The antenna radiating element must point outward into free space, away from batteries, metal enclosures, displays, and wiring harnesses.
- **Clearance & Keepouts:**
  - Strictly enforce complete copper voiding under the antenna area across **ALL layers** (Top, Inner 1, Inner 2, Bottom).
  - No copper traces, no ground pours, no power planes, **no components, no mounting screws/metal hardware**, and **no silkscreen ink** in the keepout area.
  - Keep a minimum clearance distance (typically $\ge 5\text{--}10\,\text{mm}$) between the antenna edge and external metal parts, batteries, or human hands.

### Pillar 4: RF Ground Stitching & Via Fencing
- **$\lambda/20$ Rule:** Ground vias flanking the CPWG transmission line must be spaced at a distance:
  $$d_{via} \le \frac{\lambda}{20}$$
  - For $2.4\,\text{GHz}$ Wi-Fi/BLE ($\lambda \approx 125\,\text{mm}$ in air, $\approx 60\,\text{mm}$ on FR4): $d_{via} \le 1.5\,\text{mm}$ (optimal: $1.0\,\text{mm}$).
  - For $5.8\,\text{GHz}$ Wi-Fi: $d_{via} \le 0.8\,\text{mm}$.
  - For $915\,\text{MHz}$ LoRa: $d_{via} \le 3.0\,\text{mm}$.
- **Ground Return Continuity:** The top coplanar ground pour must be continuously stitched to the primary Layer 2 ground plane on both sides of the RF feedline.

### Pillar 5: Noise Isolation & EMI Shielding Cans
- **Noisy Signal Isolation:**
  - Strictly forbid routing switching DC-DC power traces, high-speed clocks (SPI/I2S), or crystal lines within $5\,\text{mm}$ of the RF front-end.
  - Never route noisy digital traces on the layer directly beneath the RF ground plane if the ground plane is perforated by vias.
- **Shielding Can (RF Shield):**
  - For transceivers requiring modular certification (FCC ID / Anatel), place a surface-mount stamped metal shield can over the RF transceiver, matching network, and crystal oscillator.
  - Ensure the shield can frame solder pads are tied to ground with vias spaced $\le 2.0\,\text{mm}$.

---

## Detailed References

- [CPWG Tables, Stackup Geometries & Homologation Guide](./references/rf-guidelines-and-cpwg.md)
- [High-Speed Routing Skill](../high-speed-and-routing/SKILL.md)
- [Schematic Review Audit Skill](../schematic-review-audit/SKILL.md)
