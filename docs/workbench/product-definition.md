---
date: 2026-12-18
topic: hardware-workbench-product-definition
status: catalog-signed-2026-12-19
audience: product owner + agents
related:
  - roleplay-product-scenes.md
  - 00-global-architecture.md
---

# Hardware Workbench — product definition (not a roadmap)

This document **defines what the product is**: scenes, capabilities, observability, and a **concrete validation story**. It does **not** sequence implementation work.

**Reference project:** [Clocker](/Users/maxencerobinet/code/micro/clocker) — consult anytime; **not** the template for new ideas.

**Validation objective (north star):** walk a **delay pedal** from **idea → spec → versioned BOM → schematic → bredbord prototype → PCB artifacts**, using everything HWB is meant to offer, with **full trace** so any agent can resume cold.

---

## Kickoff modes (plain language)

You asked what “A vs D” meant — only two ways people start:

| Mode | What you mean | What HWB does |
| --- | --- | --- |
| **Full project** | “I have a new product idea; track the whole journey.” | New repo or branch, `hwb.yaml`, spec/BOM/orders/schematic dirs, **observability log** from day one. This is the **default product**. |
| **Desk experiment** | “Skip paperwork; just try a layout on the breadboard.” | Legacy netlist YAML + compile/MCP in the visualizer repo only — **no** procurement trail; not the full HWB story. |

**Your direction:** default **full project** + **full observability** (decisions, tool runs, human approvals, exports, locks). **PO design feedback (2026-12-18):** project is the only spine — desk experiments are dropped from the visualizer shell (legacy mode only) and never replace the project record.

---

## Observability (cross-cutting — PO requirement)

Agents must resume without chat memory. **Git files are source of truth;** the event stream is the **narrative + index**.

| Stream | Role | Example events |
| --- | --- | --- |
| `decisions/log.jsonl` | **Why** — human/agent choices, alternatives rejected, links to spec sections | `spec.mcu = stm32` · `rejected: esp32` · `by: human` |
| `events/tool.jsonl` (or unified log) | **What ran** — CLI/MCP, inputs/outputs hashes, exit codes | `hwb bom export` · `artifact: bom/exports/digikey-2026-03-12.csv` |
| `events/session.jsonl` | **Interview / brainstorm** — prompts, open questions, `NEEDS YOU` | `scene: 1` · `open: enclosure size` |
| `locks/*.yaml` | **Verified facts** — pinout, breakout, with evidence refs + pdf sha256 | `status: locked` · `evidence: datasheet p.4` |
| Git commits | **Milestones** — optional tags `hwb/bom/v3` aligned with BOM revisions |

Optional `.hwb/index.sqlite` (rebuildable) — **queries only**, not the write target.

**Product capability:** `hwb prime` / `hwb context` returns a **structured resume pack** (last decisions, open questions, active BOM revision, schematic revision, last validate, dirty gates).

---

## Versioned artifacts (not “one BOM”)

Projects **evolve**. BOMs and schematics are **versioned in time**, not overwritten silently.

| Concept | Behavior |
| --- | --- |
| **Project revision** | Optional `project.yaml` `revision: 7` or git tags; spec sections can cite `since: rev 5`. |
| **BOM lineage** | `bom/versions/` or `bom/v2026-03-12T1430Z.yaml` + `bom/current` pointer (symlink or manifest field). Agent **creates new BOM revision** when spec/schematic changes; diffs vs previous. |
| **Exports** | `bom/exports/digikey-<bomRev>-<timestamp>.csv` — immutable once generated. |
| **Orders** | `orders/<timestamp>-<vendor>/` — attach PDF/CSV; index links **order line → BOM rev + ref** (may differ from latest BOM if you ordered an older rev). |
| **Schematic** | Same pattern: `schematic/versions/` tied to adapter (EasyEDA, SKiDL, KiCad, import-only). Emit **before** explain is the usual flow; explain can target any revision. |

**Product capability:** `hwb bom new-revision --reason "added PT2399"` · `hwb bom diff` · `hwb order attach` references explicit BOM rev.

---

## Product scenes (summary)

Detail and mock dialogue: [roleplay-product-scenes.md](./roleplay-product-scenes.md).

| Scene | Purpose |
| --- | --- |
| **1** | Idea kickoff, guided spec/brainstorm, decisions logged |
| **2** | BOM generate (JLC/DigiKey CSV) · import SBOM · attach orders |
| **3** | Schematic **emit** (from spec+BOM) · **explain** (first-class) |
| **4** | Bredbord fidelity: datasheet audit, locks, LVS/compile; **3D suggestions** (agent-driven, see below) |

**Scene 3 PO note:** **emit before explain** in typical flow; both are product features — no strict priority war.

---

## 3D representation (agent-suggested — early definition)

**Not** an in-app pipeline. **Not** a blocker for functional prototype by default.

| Layer | Expectation |
| --- | --- |
| **Functional** | Breadboard/perfboard compile, correct pins/nets — **required** for scene 4 pass. |
| **Catalog mesh** | Use bredbord parts catalog when MPN maps to existing def: detailed/procedural models for mechanical/specific parts (`jack`, `din5-midi`, `tlp-optocoupler` BOB, `pico`, `nano`, pots, switches, displays, etc.) and generic shared models for basic DIP ICs/passives — shared designs need no custom mesh. |
| **Gap signal** | `hwb bredbord audit` reports **missing or approximate** 3D (`3D_GAP`, info) and unmodelled simulation parts (`SIM_MODEL_GAP`, info; non-blocking), scanning circuit parts + spec/docs/decisions + `assets/parts/` + manifest. High priority: enclosure/mechanical/precision/custom/unknown defs; medium: placeholder jacks/connectors; generic shared ICs/passives are skipped. Attached assets suppress gaps (`3D_ASSET_OK`); manifest problems are non-blocking warnings. |
| **Agent follow-up** | Separate skill/agent (`hardware-3d-model`) may: research vendor CAD/STEP/photos + datasheet dimensions (record source/license), adapt CAD/STEP, simplify mesh for Three.js, or model procedurally from drawings — **suggested work**, tracked in events. Attach under project `assets/parts/<ref>.glb` / `<type>.glb` / `enclosure-<model>.glb` with `assets/parts/manifest.yaml` provenance (`source_url`, `license`, `dimensions_mm`, `sha256`, `validated_by_human`, …); convention in [3d-models.md](../conventions/3d-models.md). |
| **Human** | Validate custom model when accuracy/fit matters (enclosure, jack placement); only a human sets `validated_by_human: true` or locks evidence — UX TBD. |

High-level desk fidelity is enough for v0 product story; polish is **optional depth**.

---

## Feature catalog (capabilities to define the product)

Use as a checklist for “does HWB offer X?” — **unordered**.

### Scene 1 — Kickoff & spec

- [x] `hwb project new` (full project mode)
- [ ] Guided brainstorm / interview skill (open questions → spec files)
- [x] **Circuit/parts reference benchmark** (`spec/circuit-benchmark.md`) before BOM/parts selection — named designs, brands, sourcing risk, rejected alternatives ([conventions/benchmark.md](../conventions/benchmark.md)); live on demo-pedal, `hwb validate` warns `BENCHMARK_MISSING`
- [x] `decisions/log.jsonl` append on every material choice (live on demo-pedal; convention + skills)
- [x] `hwb status` — gates + open questions + **no Clocker assumptions**
- [x] `hwb prime` — session primer (skills + project state)
- [x] `hwb context` — agent resume pack
- [ ] Link external notes (URLs, PDFs) into observability index

### Scene 2 — BOM & procurement

- [x] BOM **revision** create / diff / set current
- [x] `hwb bom export` — **DigiKey** CSV format
- [x] `hwb bom export` — **JLCPCB** CSV format
- [x] `hwb bom import` — SBOM normalize + warnings
- [x] `hwb order attach` — invoice/export PDF/CSV → project index
- [x] Trace: order line ↔ BOM revision ↔ schematic ref

### Scene 3 — Schematic

- [x] Pluggable schematic adapter (`easyeda-mcp` | `skidl` | `kicad` | `import-only` in `hwb.yaml`)
- [x] `hwb schematic plan` → human review → **emit**
- [x] `hwb schematic explain` (ref, net, block) with citations
- [x] Schematic revision lineage + link to BOM revision (`eda/manifest.yaml` links schematic revision ↔ BOM rev + export hashes on demo-pedal)

### Scene 4 — Bredbord & verification

**User story (PCB-only project/variant):** As a builder with a project that never touches a breadboard (SMD design) I declare it once — `hwb.yaml` `build_medium: pcb` (derives `desk: skip`) or explicit `desk: skip` — and new variants inherit it; in a mixed project (e.g. Clocker perfboard + SMD PCB variants) I override per variant (`meta.build_medium: perfboard`, `meta.layout: desk`). The netlist stays authoritative for schematic, BOM, locks and PCB: the live schematic viewer still draws all parts/nets from it, Bredbord shows an intentional empty state (nav hidden), Bench is checklist-only (no desk iframe), Home CTA points to PCB & fab, and the Home Project configuration card / Kickoff / Settings / New-variant dialog edit build medium, desk mode and SMD assembly (`direct|breakout|mixed`, `breakouts` + `modules/<id>.yaml`, part `module:` links). SMD on SparkFun-style BOB breakouts is a breadboard/perfboard variant with `meta.assembly.smd: breakout` and BOM `kind: breakout` extras, not a PCB-only mode (`docs/conventions/circuit-desk.md`, `docs/conventions/modules.md`). Agents also ask these build-configuration questions during kickoff and record the answers as decisions.

- [x] `hwb datasheet fetch` — PDF + sha256 sidecar per MPN
- [x] `hwb bredbord audit` — catalog, pins, bridges, stale vs PDF
- [ ] Per-component attestation + structured findings
- [x] Human **lock** on physical facts (human-only `locks/*.yaml` + visualizer lock UI; demo-pedal `locks/u2-pt2399.yaml` locked by human)
- [x] `hwb validate` before `netlist_compile` / LVS (policy)
- [x] 3D gap report → agent task suggestion (not automatic mesh pipeline; audit `3D_GAP`/`SIM_MODEL_GAP`/`3D_ASSET_OK` + session suggestion logged on demo-pedal)
- [x] 3D modeling workflow skill + conventions (`hardware-3d-model` skill, `docs/conventions/3d-models.md`, `assets/parts/manifest.yaml` provenance/validation, skip generic shared ICs/passives, human validates precision/fit)
- [ ] Open desk JSON / circuit library URL from project

### Cross-cutting

- [x] MCP + CLI parity for read/write classes (circuit tools + writable project workflow tools mirror the CLI; physical-fact locks and human gates remain human-only and are not exposed as agent MCP writes; `hwb_validate` stays read-only)
- [x] Skills package (`hardware-workbench`, datasheet, BOM, bredbord viz, …)
- [x] No in-app agent pipelines (orchestration outside visualizer; agents drive via CLI/MCP/skills)
- [ ] Optional SQLite index rebuilt from JSONL + git

### Scenes 5–7 (product — see role-play)

| Scene | Purpose |
| --- | --- |
| **5** | Bench debug: checklist from selection, measurements logged, fix trace |
| **6** | PCB: emit layout adapter, fab BOM (JLC), `eda diff`, attach PCB order |
| **7** | Firmware / rev-2 scope: link repo, decisions only — not duplicate IDE |

Walkthrough: [roleplay-delay-pedal-session.md](./roleplay-delay-pedal-session.md)

---

## Validation objective — delay pedal (golden path story)

**Start:** “I want a guitar delay pedal — bucket-brigade or digital, stereo I/O, tap tempo, 9 V DC.”

**End (definition of “HWB validated” for v1 product story):**

| Artifact | Exists in project git |
| --- | --- |
| Spec | Goals, signal chain, power, interfaces, mechanical constraints |
| Decisions | MCU/DSP choice, delay architecture — full `decisions/log.jsonl` |
| BOM rev | At least two revisions (e.g. prototype vs pedal-friendly passives) + DigiKey **or** JLC export |
| Order trace | Optional attached order matching a BOM rev |
| Schematic rev | Emitted (adapter of choice) + explain used at least once on a net/block |
| Datasheets | Fetched + hashed for non-trivial ICs |
| Bredbord | Netlist YAML, LVS clean after locks, desk JSON compiled |
| Audit | `bredbord audit` report archived; locks on at least one critical IC pinout |
| Bench | At least one debug session logged (`events/bench.jsonl`) with checklist |
| PCB | Versioned PCB tree via **chosen adapter**; **demo-pedal PROOF** = EasyEDA Pro MCP (schematic + PCB in `.eprj3`); JLC fab export + optional PCB order attach |
| Rev 2 | Tap-tempo MCU **decision logged**; firmware scene 7 may stay deferred |
| Observability | New agent runs `hwb context` and continues without prior chat |

Clocker remains a **parallel reference**; delay pedal walkthrough: [roleplay-delay-pedal-session.md](./roleplay-delay-pedal-session.md) (scenes 1–7).

---

## PO sign-off snapshot (2026-12-18)

| Topic | Decision |
| --- | --- |
| Default kickoff | **Full project** + observability |
| BOM | **Versioned**; exports/orders timestamped and linked |
| Schematic | **Emit** usual before **explain**; both in product |
| 3D | Agent-suggested; user validation when custom; not blocking pipeline v0 |
| Clocker | Reference only; blank page for new ideas |
| Catalog review | **Signed** [catalog-review-v1.md](./catalog-review-v1.md); demo-pedal PROOF adapter = EasyEDA MCP |
| EDA | Pluggable; **PROOF** = EasyEDA-only on demo-pedal; KiCad/SKiDL depth = **PRODUCT** (not gating validation) |
| Bench vs EDA | Bredbord/LVS uses **YAML netlist**; EasyEDA owns schematic+PCB artifacts, not the prototype layout source |
