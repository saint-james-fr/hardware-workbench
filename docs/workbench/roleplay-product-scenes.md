---
date: 2026-12-18
topic: roleplay-product-scenes
status: po-aligned
supersedes_flow_not_delete:
  - roleplay-clocker-scenario.md
audience: product owner + implementers
---

# Product role-play — scenes 1–4 (your framing)

These scenes describe **the product**, not one customer repo. **Clocker** is a **reference project** you can open later ([micro/clocker](/Users/maxencerobinet/code/micro/clocker)); a **new idea** starts on a **blank tree / new branch** with the same framework.

Method: you speak in natural language; we **mock** harness + agent behavior and record **Have | Need** without building yet.

**Product definition (features, observability, delay-pedal validation):** [product-definition.md](./product-definition.md)

---

## Scene 1 — Idea kickoff & spec discovery

**You (examples):**

- “I have a new project: MIDI clock-ish thing, thinking Pico + isolation, perfboard first.”
- “Brainstorm with me: Rust firmware vs MicroPython, which DAC, do I need galvanic isolation?”

**Product intent:**

1. **Kick off** a project record (name, repo or branch, optional links to notes).
2. **Walk through** structured questions and brainstorms: goals, interfaces, power, environment, firmware language, key ICs, prototype strategy (breadboard vs perfboard vs PCB later).
3. Materialize **draft spec artifacts** (not one mandatory `10-spec/brief.md` — could be a small folder of markdown decisions the agent maintains).

**Framework (mock):**

```text
hwb project new midi-gate --branch feature/hwb-scaffold
  → creates/uses git branch; writes hwb.yaml + empty artifact dirs (see “Project attachment”)
  → hwb prime  # loads skills: hardware-workbench, hardware-datasheet

Agent: guided interview → writes/updates spec/*.md
  → append decisions/log.jsonl + events/session.jsonl (every choice, open question)
hwb context  # resume pack for a fresh agent session
hwb status   # gates + open questions — project-local only

NEEDS YOU: intermittent — approve direction on contentious choices (language, MCU family)
GATES: G0 ✓ after kickoff · G1 in progress while spec items remain open
```

**Observability (PO):** full trace of decisions, tool runs, and “NEEDS YOU” — see [product-definition.md](./product-definition.md#observability-cross-cutting--po-requirement).

**Have today:** Agent skills + markdown in git; no `hwb project new`, no standard interview template.

**Need:** Project scaffold ( **full project** mode), spec checklist skill, `status` + `context`, event log conventions.

---

## Scene 2 — BOM, procurement trace

**You (three entry paths — same scene, different verb):**

| Path | You say | Outcome |
| --- | --- | --- |
| **A — Generate** | “Generate a BOM from the spec / schematic plan, DigiKey-ready.” (or JLCPCB) | New **BOM revision** + **export** `bom/exports/digikey-<rev>-<ts>.csv` (or JLC) |
| **B — Integrate** | “Here’s my SBOM” (yaml/md/csv/spreadsheet) | Normalize → **new BOM revision**; flag gaps vs spec refs |
| **C — Order trace** | “I already ordered; here’s the invoice / DigiKey email / LCSC export.” | Store **immutable** `orders/<ts>-<vendor>/` + index: lines → **BOM rev** + refs |

**Product intent:**

- **Versioned BOMs** — agent creates a new revision when spec/schematic changes; `bom/current` points at active; never silent overwrite.
- Vendor CSV is an **immutable export** of a specific revision.
- **Order attach** is a first-class feature (same scene family as generate/import).

**Framework (mock):**

```text
hwb bom export --vendor digikey
hwb bom import --file vendor-sbom.csv
hwb order attach ./Downloads/digikey-12345.pdf --vendor digikey

NEEDS YOU: vendor choice; approve substitutions; confirm import mapping on ambiguous rows
```

**Have today (Clocker only, manual):** [bom.md](/Users/maxencerobinet/code/micro/clocker/hardware/perfboard/bom.md), order CSVs — illustrates path B/C, **not** required for new projects.

**Need:** BOM revision schema, DigiKey/JLC mappings, `order attach`, `bom diff`, link orders → BOM rev.

---

## Scene 3 — Schematic & understanding

**You (two modes):**

| Mode | You say | Outcome |
| --- | --- | --- |
| **Design** | “Design the electrical schematic from the spec and BOM.” | SKiDL and/or KiCad (adapter-specific); nets + refs align with BOM |
| **Explain** | “Explain this part of the schema — why is GND_ISO separate here?” | Agent reads schematic IR + spec; answers in chat; optional annotation in repo |

**Product intent:**

- **Truth source is pluggable:** SKiDL (Clocker style), KiCad import, future EasyEDA — not “everyone must use SKiDL.”
- **Emit** usually comes first in the flow; **explain** is **first-class** too (education + debug).

**Framework (mock):**

```text
hwb schematic plan          # agent proposes blocks from spec (review)
hwb schematic emit --adapter skidl|kicad
hwb schematic explain --ref U3 --net GND_ISO

NEEDS YOU: design mode — approve topology before layout; explain mode — 0 unless you challenge the answer
```

**Have today:** Clocker SKiDL + checks; bredbord **layout** YAML is downstream of electrical intent, not a substitute for schematic.

**Need:** Adapter interface in `hwb.yaml`; explain command over netlist/schematic IR; no assumption that schematic already exists for scene 1–2.

---

## Scene 4 — Bredbord fidelity & datasheet verification

**You:**

- “Prove every component is correctly represented for bredbord so we can prototype efficiently.”
- “Did you check each part against its datasheet? Do we need custom 3D assets?”

**Product intent:**

1. **Per-component attestation** — not only “LVS clean” but: footprint/symbol/pin semantics match datasheet evidence; breakout adapters (e.g. SOIC→DIP) are explicit maps.
2. **3D** — functional placement required; catalog mesh when available; **gaps → agent suggestion** (datasheet-derived or converted CAD) — no rigid in-app mesh pipeline; user may validate custom models (UX TBD).
3. **Efficient prototype** — structured findings; human **lock** on physical facts when satisfied.

**Framework (mock):**

```text
hwb datasheet fetch --from bom     # PDF + sha256 sidecar per MPN
hwb bredbord audit --netlist circuits/foo.yaml
  → for each part: catalog hit? pin map? bridge yaml? stale vs PDF hash?
  → 3D: footprint hit/miss; if miss → event suggests agent task (model create/adapt)

hwb validate   # locks + bridges + LVS (policy)
netlist_compile (MCP) when validate PASS

NEEDS YOU: lock pins/breakouts; optional validate custom 3D when agent proposed a mesh
```

**Have today:** `netlist_lvs`, parts catalog in hardware-workbench, MCP compile; Clocker YAML import is **one example circuit**, not the verification template.

**Need:** `bredbord audit`, bridge/breakout artifacts, lock store, datasheet sidecars, catalog↔MPN registry (project-level overrides).

---

## Have / need (product scenes 1–4)

| Scene | Have | Need | Owner |
| --- | --- | --- | --- |
| 1 Kickoff | Git, agent skills, brainstorm docs ad hoc | `hwb project new`, spec checklist, `status`, decisions log convention | harness |
| 2 BOM | — (Clocker manual BOM as **example**) | BOM **revisions**, vendor export, import, **order attach** | harness |
| 3 Schematic | SKiDL path (Clocker); KiCad files in some projects | Pluggable adapters, `explain`, plan→emit workflow | harness + adapters |
| 4 Bredbord proof | LVS, compile MCP, parts catalog | `audit`, datasheets, locks, bridge maps, 3D gap report | harness + visualizer catalog |

Scenes **5–7** (bench, PCB, firmware link): [roleplay-delay-pedal-session.md](./roleplay-delay-pedal-session.md).

---

## Kickoff & Clocker

**Default:** **full project** — new repo or branch, observability from scene 1. **Desk-only experiment** (YAML in visualizer only) remains allowed; not the product default.

**Clocker:** reference only — link or read-only consult; delay pedal (or any new idea) does not clone Clocker.

Details: [product-definition.md](./product-definition.md#kickoff-modes-plain-language).

---

## Appendix — Clocker as reference (optional read)

| Your old scene label | Maps to product scene |
| --- | --- |
| Enter / init clocker | 1 (B link) + consultation (C) |
| Import perfboard BOM | 2 (B/C) |
| SKiDL checks | 3 (design) + input to 4 |
| TLP bridge | 4 (breakout + lock) |

Detailed Clocker file paths: [roleplay-clocker-scenario.md](./roleplay-clocker-scenario.md) session notes (historical).