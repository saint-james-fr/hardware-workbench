---
name: high-speed-and-routing
description: >-
  High-speed signal routing, differential pairs, impedance matching, and ground plane integrity.
  Use this skill when routing USB 2.0/3.0, differential pairs, Ethernet (MII/RMII), crystal oscillators,
  SPI/I2S clocks, switching DC-DC power loops, or designing 2-layer and 4-layer PCB ground returns.
metadata:
  author: VLab Software
  version: 1.0.0
---

# High-Speed PCB Routing & Ground Integrity Skill

This skill enforces signal integrity (SI), electromagnetic compatibility (EMC), impedance matching, and ground return path discipline during PCB trace routing.

## When to Run This Skill

- When routing high-speed differential pairs (e.g. USB 2.0/3.0, CAN-bus, HDMI, Ethernet).
- When laying out crystal oscillators, clock traces, or fast edge-rate SPI buses.
- When configuring 4-layer or 2-layer PCB stackups and assessing return path discontinuities.
- When inspecting PCB layouts for EMI radiation risks or ground bounce vulnerabilities.

---

## Tool Integration Workflow (e.g. EasyEDA MCP)

When working with an active EDA session (such as `easyeda-pro` MCP):
1. **Differential Pairs:** Call `easyeda_get_pcb_differential_pairs` and `easyeda_prepare_pcb_net_constraint` to configure differential clearance and width rules.
2. **Track Inspection:** Call `easyeda_get_pcb_tracks` to measure trace length, segment clearance, and verify bend angles ($45^\circ$ vs $90^\circ$).
3. **Via Counting:** Call `easyeda_get_pcb_vias` on high-speed nets (minimizing via count on clock and differential pairs).
4. **Length Matching:** Call `easyeda_get_pcb_length_groups` to verify intra-pair and inter-bus length matching (e.g., $D+$ vs $D-$ skew $< 0.15\,\text{mm}$).

---

## 5 Golden Rules of High-Speed Routing

```mermaid
flowchart TD
    R1["Rule 1: Unbroken Reference Plane"] --> R2["Rule 2: Controlled Differential Impedance"]
    R2 --> R3["Rule 3: Crystal & Clock Isolation (Guard Ring)"]
    R3 --> R4["Rule 4: Minimize Via Count on Critical Nets"]
    R4 --> R5["Rule 5: 3W Crosstalk Separation Rule"]
```

### Rule 1: Solid, Unbroken Ground Reference Plane
- Every high-speed trace generates an electromagnetic field whose return current flows on the nearest conductive reference plane directly beneath the trace.
- **Never cross a split in the ground plane.** Crossing a plane split forces the return current to divert hundreds of millimeters around the cut, forming an efficient loop antenna that radiates EMI and destroys signal rise times.
- **Check every signal trace against the reference plane underneath it** before fab; reroute any trace that crosses a plane gap/split. This is the highest-impact layout check.
- If a layer change is unavoidable, place a ground stitching via directly adjacent to the signal via ($\le 0.5\,\text{mm}$) to provide a low-inductance return path between planes.

### Rule 2: USB 2.0 Differential Pair Routing ($90\,\Omega \pm 10\%$)
- **Impedance Target:** $90\,\Omega$ differential impedance ($45\,\Omega$ single-ended).
- **Intra-Pair Skew:** The length difference between $D+$ and $D-$ must be strictly less than $0.15\,\text{mm}$ ($6\,\text{mil}$, corresponding to $< 5\,\text{ps}$ of time skew).
- **Routing Geometry:**
  - Route $D+$ and $D-$ strictly in parallel with uniform spacing.
  - Avoid sharp $90^\circ$ corners; use $45^\circ$ miters or smooth circular arcs.
  - Keep ESD protection TVS diodes directly at the USB receptacle before any series resistors.

### Rule 3: Crystal Oscillator Routing (Pierce Oscillator)
- **Placement:** Place the crystal or resonator as close as humanly possible to the MCU pins ($\le 5\,\text{mm}$).
- **Ground Isolation:**
  - Route a local ground guard ring surrounding the crystal and its load capacitors.
  - Connect the load capacitor ground directly to the MCU's nearest digital/analog ground pin, not into the general noisy ground pour.
  - **No external traces** may cross underneath the crystal on the top layer or the adjacent layer.

### Rule 4: Minimizing Vias & Discontinuities
- Every through-hole via introduces approximately $0.5\text{--}1.0\,\text{nH}$ of parasitic inductance and $0.3\text{--}0.5\,\text{pF}$ of parasitic capacitance.
- Target zero vias for USB pairs and clock lines wherever possible (maximum 2 vias if strictly required for layer transition).
- Maintain uniform trace width across the entire length. Do not neck down traces unless entering fine-pitch BGA pads.

### Rule 5: 3W Crosstalk Separation Rule
- For single-ended high-speed signals (e.g. SPI clock, SDIO, PWM, switching nodes):
  - Space neighboring traces by at least $3 \times W$ (center-to-center distance $\ge 3 \times$ trace width), or edge-to-edge separation $\ge 2 \times W$.
  - This reduces mutual inductive and capacitive crosstalk coupling by greater than $70\%$.

### Rule 6: Board-Edge Keepout for High-Speed Traces
- High-speed traces near the board edge have fringing fields that radiate EMI and couple into
  nearby metal/enclosures.
- Keep fast/edge-rate traces at least **3–5× the dielectric height H** (trace-to-reference-plane
  distance) away from the PCB outline, and prefer inner layers where the stackup allows.
- Do not run a high-speed trace parallel to a board edge or a plane edge for a long distance.

### Rule 7: Ground Stitching Vias
- Stitch coplanar/adjacent ground planes together with vias to keep them at the same AC potential
  and control electromagnetic noise:
  - along the board perimeter/edges (e.g. every $5\text{--}10\,\text{mm}$),
  - around high-speed traces and clocks,
  - around RF circuits and antenna feeds (via fences, see `rf-antenna-and-wireless`),
  - at every high-speed layer transition (see Rule 1).
- Stitching vias are GND-only; never stitch unrelated nets between planes.

---

## Detailed References

- [High-Speed Routing & Impedance Reference](./references/high-speed-routing-rules.md)
- [JLCPCB 4-Layer Stackup Parameters](../pcb-dfm-jlcpcb/references/jlcpcb-tolerances-table.md)
