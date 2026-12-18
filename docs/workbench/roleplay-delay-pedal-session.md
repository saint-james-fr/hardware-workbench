---
date: 2026-12-18
topic: roleplay-delay-pedal
status: draft-session
parent: product-definition.md
---

# Role-play session — “analog delay pedal” (scenes 1–7)

Interactive mock for product validation. **Not implementation.** Gaps feed feature catalog review later.

Project mock name: **`demo-pedal`** · repo: `~/hardware-projects/demo-pedal` (branch `main`).

---

## Scene 1 — Idea kickoff & spec discovery

**You:** I want a guitar delay pedal — warm repeats, stereo in/out if possible, tap tempo, runs on 9 V like my other pedals. Breadboard first, proper pedal PCB later.

**Framework:**

```text
hwb project new demo-pedal --full
hwb prime
events/session.jsonl + decisions/log.jsonl opened
```

**Agent (guided Q&A — mock):**

| Topic | Question | Your answer (session) |
| --- | --- | --- |
| Architecture | BBD (PT2399-style) vs digital DSP? | **BBD for v1 tone**; OK to add MCU only for tap tempo later (rev 2 decision). |
| I/O | Mono or stereo? | **Stereo TRS in + dual out**; dry path can share ground rules with analog pedagogy. |
| Bypass | True bypass or buffered? | **True bypass** relay or DPDT — decide in schematic (open in spec). |
| Power | 9 V DC, current budget? | **Center-negative barrel**; target &lt; 100 mA for BBD chain. |
| Controls | Knobs / switches | Time, feedback, mix; **tap tempo** switch; optional modulation later = out of v1. |
| Enclosure | Known box? | **1590B** rough target; mechanical = note only until PCB. |
| Firmware | Language? | **No firmware v1**; if tap tempo → **rev 2** might be bare STM32 — log as future. |
| Prototype surface | Breadboard vs perfboard? | **Breadboard** for audio path; breadboard power from 9→9V regulator module. |

**Artifacts (mock writes):**

- `spec/goals.md` — musician-facing goals
- `spec/signal-chain.md` — guitar in → buffer → delay cell → mix → out (stereo fork noted)
- `spec/power.md` — 9 V, isolation from digital future-proofing
- `spec/open-questions.md` — bypass implementation, LFO mod deferred
- `decisions/log.jsonl` — lines for BBD v1, stereo, true bypass TBD, no FW v1
- `events/session.jsonl` — scene 1 complete, 2 open questions

```text
hwb status
  G0 ✓  G1 ○ (open: bypass topology, stereo coupling caps)
  NEEDS YOU: 0 (defaults accepted) — optional confirm bypass before scene 3
hwb context → resume pack written
```

**Gaps:** `hwb project new`, interview skill template, `status`/`context`.

---

## Scene 2 — BOM (generate · revise · export · order)

### 2a — Generate from spec (BOM rev `2026-03-12-a`)

**You:** Generate a DigiKey BOM for breadboard prototype — PT2399 family, op-amps, 9 V regulator, jacks, pots.

**Framework:**

```text
hwb bom new-revision --reason "v1 breadboard audio chain"
  → bom/versions/2026-03-12-a.yaml
  → bom/current → 2026-03-12-a
events/tool.jsonl: bom generate, refs linked to spec/signal-chain.md#delay-cell
```

**Mock highlights (not real MPNs):** PT2399 delay line + support caps, TL072 buffers, 9V LDO/reg module, stereo jacks, 16 mm pots, film caps for audio, resistor kit line items flagged.

```text
hwb bom export --vendor digikey --revision 2026-03-12-a
  → bom/exports/digikey-2026-03-12-a-20260312T1500Z.csv
```

### 2b — Revise (BOM rev `2026-03-18-b`)

**You:** Swap TL072 for lower-noise part; add analog-style filtering network from brainstorm.

**Agent:** diff spec → new revision.

```text
hwb bom new-revision --from 2026-03-12-a --reason "noise + tone network"
hwb bom diff 2026-03-12-a 2026-03-18-b
```

### 2c — Integrate SBOM (alternate path — not played live)

**You:** (alternate) Here’s my spreadsheet from another build.  
→ `hwb bom import` → **new revision**, warnings on unmapped refs.

### 2d — Order attach

**You:** I ordered yesterday; here’s the DigiKey CSV + invoice PDF.

```text
hwb order attach ./Downloads/Invoice-8842.pdf ./Downloads/8842.csv \
  --vendor digikey --bom-revision 2026-03-18-b
  → orders/2026-03-19-digikey/
  → events/tool.jsonl + index: line 3 → R7, MPN, qty
```

```text
NEEDS YOU: 1 if CSV refs don’t match schematic refs yet (mapping table)
```

**Gaps:** revision schema, DigiKey/JLC exporters, `order attach`, `bom diff`.

---

## Scene 3 — Schematic emit & explain

**Adapter (catalog PROOF):** `demo-pedal` targets **EasyEDA Pro MCP** (`hwb.yaml` → `easyeda-mcp`). Mock below still shows **SKiDL** as an alternate **PRODUCT** path (Clocker-style).

### 3a — Plan → emit

**You:** Design the electrical schematic from spec and BOM rev B.

```text
hwb schematic plan → human-readable block diagram in spec/
# you skim → approve

# PROOF path (EasyEDA):
hwb schematic emit --adapter easyeda-mcp --bom-revision 2026-03-18-b
  → eda/demo-pedal.eprj3/ (two-way sync) + schematic revision manifest
events/tool.jsonl: EasyEDA-Pro.call / invoke traces + export hashes

# Alternate PRODUCT path (SKiDL → KiCad files):
# hwb schematic emit --adapter skidl --bom-revision 2026-03-18-b
#   → schematic/versions/2026-03-20-skidl-v1.net + .kicad_sch (generated)
```

### 3b — Explain

**You:** Why is the delay cell clock pin on a separate net from the buffer output?

```text
hwb schematic explain --net CLK_O --ref U2
```

**Agent (mock answer):** PT2399 VCO pin needs local decoupling and isolation from audio output swing; cite `spec/signal-chain.md` + datasheet pin function — suggests annotation file `schematic/notes/clk-isolation.md`.

```text
decisions/log.jsonl: accepted annotation (no lock yet — scene 4)
```

**Gaps:** schematic adapters, `plan`/`emit`/`explain`, schematic revision ↔ BOM revision link.

---

## Scene 4 — Bredbord fidelity & verification

**Truth for the bench:** `circuits/*.yaml` + LVS/compile — not the EDA editor’s native sch format. Audit inputs = **BOM rev + netlist YAML** (optionally cross-check hashes against EasyEDA export).

**You:** Prove this is safe to prototype on bredbord; check datasheets; what about 3D?

```text
hwb datasheet fetch --bom-revision 2026-03-18-b
  → datasheets/<MPN>.pdf + .sha256.json sidecars

hwb bredbord audit --bom-revision 2026-03-18-b --netlist circuits/demo-pedal/prototype-v1.yaml
  # optional: --eda-export eda/demo-pedal.eprj3 (hash compare only)
  → reports:
     U2 PT2399: catalog def exists? pin map vs datasheet p.N — NEED LOCK
     J1 stereo jack: bredbord jack type — OK
     RV1 pot: footprint flexible — OK
     3D: jack mesh catalog OK; PT2399 DIP — catalog OK; **1590B enclosure N/A** (not on desk)

events/tool.jsonl: audit report archived under reports/bredbord-audit-2026-03-20.json

Agent suggestion (3D): optional task — simplified 1590B shell mesh for desk scale check (not blocking)
  → events/session.jsonl: suggested_task 3d-enclosure-mock

YOU: lock PT2399 pinout after reading PDF
  → locks/u2-pt2399.yaml

hwb validate → PASS
netlist_compile → circuits/demo-pedal/prototype-v1.yaml
  → open http://localhost:5173/app/?circuit=demo-pedal/prototype-v1
```

**Gaps:** `datasheet fetch`, `bredbord audit`, locks, validate gate, project-local circuits prefix, 3D suggestion event type.

---

## Scene 5 — Bench debug (prototype bring-up)

**You:** Breadboard built — no output on right channel, left works.

```text
# In visualizer: select J2, U4, nets AUDIO_R*
hwb bench session start --checklist generated
```

**Agent:** reads selection + schematic + spec → proposes checklist:

1. DC bias at U4 pin 3 (expect ~4.5 V)  
2. Continuity J2 tip → U4 input net  
3. Cold solder on stereo sleeve ground  

**You:** answer measurements in the bench panel (mock) or paste values from your external agent conversation → stored:

```text
events/bench.jsonl: step 1 PASS, step 2 FAIL → reflow J2 sleeve
decisions/log.jsonl: "right channel fix = jack ground"
```

**NEEDS YOU:** measurements on anything &gt; 12 V or mains — N/A here (9 V box).

**Gaps:** checklist schema, `events/bench.jsonl`, selection→context for external agent skill, no in-app agent chat/pipeline (external agent reads copied selection context + human answers stored); point multimeter removed after PO review (physical multimeter covers it).

---

## Scene 6 — PCB & fabrication

**You:** Layout pedal PCB for 1590B; I’ll order PCB from JLC later.

```text
# PROOF path (same EasyEDA project as scene 3):
hwb eda emit --adapter easyeda-mcp --from-schematic eda/demo-pedal.eprj3
  → pcb in-repo via .eprj3 sync + pcb/versions manifest
# human placement in EasyEDA GUI — out of band; tool log captures exports

hwb eda diff --adapter easyeda-mcp  # or adapter DRC before order
hwb bom export --vendor jlcpcb --revision 2026-03-18-b --smt-assembly off
  → bom/exports/jlcpcb-pcb-fab-only-....csv

You: attach JLC order confirmation
  → hwb order attach ... --kind pcb-fab

# Alternate PRODUCT path (KiCad):
# hwb eda emit --adapter kicad --from-schematic schematic/versions/2026-03-20-skidl-v1
#   → pcb/versions/2026-03-25-kicad/
```

**Decision logged:** v1 PCB = **through-hole friendly** where possible for hand solder.

**Gaps:** easyeda-mcp harness wrapper, `eda diff`, JLC export profile, order attach `kind` field.

---

## Scene 7 — Firmware & long-term trace (optional branch)

**You (rev 2):** Add tap tempo with STM32.

```text
decisions/log.jsonl: rev2-scope tap-tempo MCU
hwb project link ./firmware  # separate repo or subdir
spec/firmware.md: STM32, no audio DSP — only tempo PLL into PT2399 VCO (architecture TBD)

# Scene 7 mock stops at planning — emit firmware tree not HWB core v1
events/session.jsonl: firmware deferred; PCB v1 analog-only shipped
```

**Gaps:** `hwb project link` firmware repo, cross-link flash commands in observability only.

---

## Session gap rollup (for catalog review)

| Scene | New / emphasized capabilities |
| --- | --- |
| 1 | `project new --full`, interview, `context`, session events |
| 2 | BOM revisions, diff, DigiKey export, **order attach** |
| 3 | schematic plan/emit/explain, revision linkage |
| 4 | datasheet fetch, bredbord audit, locks, validate, 3D **suggestion** event |
| 5 | bench checklist, bench events, selection context for external agent (no in-app chat/multimeter) |
| 6 | EasyEDA MCP emit/diff (PROOF), JLC export, PCB order attach |
| 7 | firmware link + rev2 decision (scope boundary) |

## Next step

Catalog review: mark each row **in v1 product story / later / cut** — then optionally re-run scene 1 live in chat with your own pedal twists.