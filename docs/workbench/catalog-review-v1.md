---
date: 2026-12-18
topic: catalog-review-v1
status: signed-po-2026-12-19
validates: roleplay-delay-pedal-session.md
---

# Catalog review — v1 product vs delay-pedal proof

**Purpose:** Tag every capability so we know what “HWB v1” means vs what comes later. **Not an implementation order.**

**Legend**

| Tag | Meaning |
| --- | --- |
| **PROOF** | Must be demonstrable on the **demo-pedal** walkthrough to call validation done |
| **PRODUCT** | In v1 product definition; **PROOF** may use manual/agent convention first |
| **LATER** | Agreed capability; explicitly after first validation |
| **OUT** | Not pursuing for v1 (desk experiment may still exist) |

**How to use:** PO marks disagreements in **[review/index.html](./review/index.html)** → `review/comments.json`; when clean, set `status: signed` in frontmatter.

---

## Cross-cutting & observability

| Capability | Tag | PROOF notes |
| --- | --- | --- |
| Full project kickoff (repo + `hwb.yaml` + dirs) | PROOF | `demo-pedal` tree exists in git |
| Desk-only experiment (YAML in visualizer only) | PRODUCT | Superseded by PO design feedback (2026-12-18): project is the only spine; no desk-experiment path in the visualizer shell (legacy mode only), not part of PROOF |
| `decisions/log.jsonl` | PROOF | Every major scene 1–7 choice |
| `events/tool.jsonl` | PROOF | Every `hwb *` / MCP compile |
| `events/session.jsonl` | PROOF | Open questions + interview |
| `events/bench.jsonl` | PROOF | Scene 5 session |
| `locks/*.yaml` | PROOF | At least PT2399 (or chosen IC) |
| `hwb context` resume pack | PROOF | Cold agent reads and continues |
| `hwb status` (gates, open Q) | PRODUCT | PROOF: markdown checklist OK if CLI stub |
| `hwb prime` (skills load) | PRODUCT | PROOF: documented skill list in `hwb.yaml` |
| External URL/PDF index | LATER | |
| `.hwb/index.sqlite` | LATER | JSONL enough for PROOF |

---

## Scene 1 — Kickoff

| Capability | Tag | PROOF notes |
| --- | --- | --- |
| `hwb project new --full` | PROOF | Scaffold template |
| Guided interview skill | PROOF | Agent produces `spec/*.md` |
| Link Clocker read-only | PRODUCT | Optional consult; not in PROOF |

---

## Scene 2 — BOM

| Capability | Tag | PROOF notes |
| --- | --- | --- |
| BOM revision create + `current` pointer | PROOF | Rev A + Rev B in role-play |
| `hwb bom diff` | PRODUCT | PROOF: `git diff` or manual diff acceptable |
| Export DigiKey CSV | PROOF | One immutable export file |
| Export JLCPCB CSV (parts) | LATER | Fab export in scene 6 covers PCB |
| `hwb bom import` (SBOM) | PRODUCT | Alternate path; skip in PROOF if unused |
| `hwb order attach` (parts) | PROOF | Invoice + CSV folder under `orders/` |
| Order line ↔ BOM rev ↔ ref | PROOF | Index manifest (yaml/json) |

---

## Scene 3 — Schematic

| Capability | Tag | PROOF notes |
| --- | --- | --- |
| Adapter flag in `hwb.yaml` | PROOF | One adapter works end-to-end |
| SKiDL emit | PRODUCT | **or** KiCad import-only if faster |
| KiCad native emit | LATER | Unless adapter = kicad for PROOF |
| `schematic plan` | PRODUCT | PROOF: agent markdown plan in spec/ |
| `schematic emit` | PROOF | Versioned net/sch artifact |
| `schematic explain` | PROOF | One net/ref Q with citation file |
| Schematic rev ↔ BOM rev link | PROOF | Metadata in version manifest |

---

## Scene 4 — Bredbord

| Capability | Tag | PROOF notes |
| --- | --- | --- |
| `datasheet fetch` + sha256 sidecar | PROOF | Key ICs |
| `bredbord audit` report (archived) | PROOF | JSON findings |
| Structured findings schema | PROOF | Same codes as architecture doc |
| Human lock | PROOF | File-based v0 |
| `validate` before compile/LVS | PROOF | Policy enforced in agent skill at minimum |
| `netlist_lvs` + `netlist_compile` (MCP) | PROOF | **Have today** |
| 3D gap → suggestion event | PRODUCT | PROOF: one line in session.jsonl |
| Custom mesh pipeline in app | OUT | Agent-suggested only |
| Project `circuits/` + desk URL | PROOF | `?circuit=demo-pedal/...` |

---

## Scene 5 — Bench

| Capability | Tag | PROOF notes |
| --- | --- | --- |
| Checklist generation from selection | PROOF | Agent-generated steps |
| Log measurements / outcomes | PROOF | `events/bench.jsonl` |
| Point multimeter in visualizer | OUT | Removed after PO review — existing physical multimeter covers two-point probing (PROOF: typed values in log OK) |
| In-app debug chat | OUT | Not pursued — no in-app chat/agent pipeline; external agent + copied selection context |

---

## Scene 6 — PCB

| Capability | Tag | PROOF notes |
| --- | --- | --- |
| Versioned PCB artifacts in tree (adapter-native) | PROOF | Folder under `pcb/versions/` — format follows `hwb.yaml` adapter |
| KiCad PCB emit path | PRODUCT | Clocker-style / optional; not required if adapter = EasyEDA |
| `eda diff` netlist vs PCB | PRODUCT | PROOF: adapter DRC + decision log OK (KiCad or EasyEDA) |
| JLC PCB fab CSV export | PROOF | One export file |
| `order attach` (PCB fab) | PRODUCT | Optional in PROOF |
| EasyEDA Pro MCP (`easyeda-pro --mcp`) → schematic + PCB | **PROOF** (PO 2026-12-18) | **demo-pedal** golden path; see [eda-adapter-landscape.md](./eda-adapter-landscape.md) |
| Flux MCP integration in HWB | **OUT** | Competitor analysis only — [research/06-flux-product-analysis.md](./research/06-flux-product-analysis.md) |
| Flux product analysis (docs) | **PRODUCT** | UX/positioning reference, not wiring their MCP |

---

## Scene 7 — Firmware / rev 2

| Capability | Tag | PROOF notes |
| --- | --- | --- |
| Rev-2 decision in `decisions/log.jsonl` | PROOF | Tap tempo / MCU |
| `hwb project link` firmware repo | PRODUCT | PROOF: URL/path in hwb.yaml |
| Build/flash inside HWB | OUT | Firmware repo stays separate |

---

## Harness vs visualizer split (ownership)

| Layer | PROOF must include |
| --- | --- |
| **Harness** (`hwb`, skills, project tree, BOM, validate, logs) | Scenes 1–3, 2, 4 validate, 5–7 logs |
| **Visualizer** (hardware-workbench) | LVS, compile, desk, selection for bench (minimal) |

---

## Sign-off checklist (PO)

- [x] Tags reflect intent (defaults above; UI deltas in `review/comments.json` if saved)
- [x] **PROOF** set achievable — one EDA adapter end-to-end on **demo-pedal** (EasyEDA); harness stubs OK where catalog says PRODUCT
- [x] **OUT** cuts accepted (in-app mesh pipeline, Flux MCP, firmware build in HWB)
- [x] Frozen for **implementation shaping** when PO requests (convention pack → PROOF ledger → thin verticals)

**PROOF adapter rule (2026-12-19):** `demo-pedal` uses **`hwb.yaml` `adapters.schematic` + `adapters.pcb` = easyeda-mcp** for validation. SKiDL/KiCad remain **PRODUCT** paths (Clocker, alternates). Bredbord/LVS stays YAML-first regardless of EDA editor.

---

## After sign-off — guided next phase

1. **Convention pack** — JSONL schemas, `hwb.yaml` template, folder layout for `demo-pedal` (no full CLI). **Done v0** (`docs/conventions/`).
2. **PROOF ledger** — one markdown table: capability → demo evidence path. **Seeded** in the historical proof ledger (removed with the internal example project); as of W1.3–W1.7 close-out (2026-12-18) demo-pedal PROOF is **validated** — every row live or PO-waived.
3. **Implementation shaping** — **now sequenced** in the
   [PROOF-then-PRODUCT roadmap](../plans/2026-12-18-proof-then-product-roadmap.md) (requested
   2026-12-18): **close demo-pedal PROOF before PRODUCT breadth**; this catalog remains the tag
   source of truth, not the order. **Started**: `hwb project new --full`, `hwb validate`,
   `hwb context`, `hwb datasheet fetch`, `hwb bom new-revision`/`diff`; at the time demo-pedal
   PROOF was still mostly seeded/partial (historical). **Current:** PROOF validated 2026-12-18;
   Phase 2 P2.1–P2.3/P2.5/P2.6 landed; P2.4 direction A-refined validated in mocks, shell
   implementation pending; P2.7 not started.