---
date: 2026-12-18
topic: flux-competitor-product-analysis
status: verified-against-flux-docs
purpose: understand the product — not HWB integration
sources:
  - https://docs.flux.ai/reference/chat---agent-mode
  - https://docs.flux.ai/account/flux-mcp-server
---

# Flux — product analysis (competitor / reference)

**PO intent (2026-12-18):** analyze what Flux **is** as a product. **Not** “wire Flux MCP into Hardware Workbench.”

Flux is the closest **single-vendor “AI hardware engineer”** to HWB’s end-to-end story. Study it for UX, scope, and positioning — then articulate what HWB does differently (files-first harness, bredbord bench, gates, multi-EDA adapters the **user** owns).

---

## Positioning

| | Flux | Hardware Workbench (target) |
| --- | --- | --- |
| Pitch | “AI hardware engineer” in one hosted app | Harness + tools + **your** git project + bredbord visualizer |
| Orchestration | Flux agent inside their cloud | **Your** agent (Cursor/Codex) + `hwb` + skills — no in-app pipeline |
| Source of truth | Hosted Flux project (+ history/restore) | **Git files** + JSONL observability; optional SQLite index |
| PCB editor | Native, AI place/route | KiCad / EasyEDA / import — **pluggable**, not one editor |
| Prototype / bench | Sim, some mechanical; not 3D breadboard-first | **Bredbord** desk, LVS, instruments, checklist debug |
| Procurement | Quotes/orders in product | Versioned BOM, DigiKey/JLC CSV, **order attach** in repo |

---

## Product surface (what they ship)

From [Chat and Agent modes](https://docs.flux.ai/reference/chat---agent-mode):

**Modes**

- **Chat** — discuss, review, plan; read project without necessarily editing.
- **Agent** — execute multi-step design work.

**Composer** — mode + capability + model; **markup** on schematic/PCB/3D before send; `/agent`, `/chat`, `/mcp` (integrations menu, not “become Flux MCP client” as HWB feature).

**Threads** — parallel workstreams (“battery charger in one thread, schematic here”); sidebar history.

**Selection-aware** — right-click component/net → Explain, Compare, Recommend replacement, Find Issues, Run ERC/DRC.

**Agent scope (breadth is the differentiator vs a “PCB only” tool)**

- Schematic: parts, nets, wires, ERC.
- PCB: stackup, rules, place, route (with **ask before copper** changes), DRC.
- Parts: search, datasheet review, create/import/publish components.
- **Mechanical** — enclosures, brackets, fit vs board (HWB defers much of this).
- **Firmware** — write/update/tests in-project (HWB links firmware repo, does not host IDE).
- **Simulation** — circuit, EM, thermal, motion (hosted compute).
- **Manufacturing** — fab files, BOM, quotes, orders.
- **Projects** — documents, assets, version restore.

---

## UX patterns worth learning (for HWB visualizer + skills, not Flux API)

1. **Confirm destructive layout edits** — old value / new value / recommended default before copper or rules change.
2. **Selection → contextual actions** — same as your scene 3 explain + scene 5 debug entry point.
3. **Threads** — map to `events/session.jsonl` + open questions, not one endless chat.
4. **Part intelligence** — search, parametrics, **datasheet Q&A with citations** (aligns with your lock/evidence model).
5. **“Ask Flux about Flux”** — docs-in-product; HWB analogue = skills + `hwb context`.

---

## Business / access model (observed in docs)

- **Hosted** — `app.flux.ai`; OAuth/API keys for external clients.
- **ACUs/credits** — agent threads and metered compute cost money; many **reads** (project, parts) positioned as free tier hooks.
- They **do** publish remote MCP for Cursor/Claude/etc. — that is **their** distribution strategy for Flux-as-backend. HWB does not need to adopt that to learn from the product.

---

## Weaknesses vs HWB thesis (where we are not trying to clone Flux)

1. **Files-first / offline / forkability** — designs live in their cloud; HWB wants demo-pedal (or any project) **in git** with full agent resume.
2. **Breadboard / perfboard prototype** — Flux is PCB-editor-centric; no bredbord-style layout+LVS harness in their story.
3. **Explicit bridge/breakout lesson** (TLP2355) — enterprise editors rarely model adapter semantics; HWB `validate` + locks is a deliberate gap fill.
4. **No vendor monolith** — user may choose EasyEDA MCP, KiCad, SKiDL; HWB orchestrates, does not replace all EDA with one UI.
5. **Observability contract** — `decisions/log.jsonl`, BOM revisions, order attach — cross-tool audit trail Flux does not center the same way.

---

## Relationship to EasyEDA MCP (what you cared about on Insta)

| | Flux | EasyEDA Pro MCP |
| --- | --- | --- |
| Model | All-in-one AI product | **Desktop EDA + MCP** driven by **your** agent |
| HWB stance | **Analyze & differentiate** | **Adapter / PROOF** — export into project, harness gates |

EasyEDA fits HWB’s “pluggable tool, files in repo” story. Flux fits “what does the market think the future looks like?”

---

## HWB catalog tag for Flux

| Item | Tag |
| --- | --- |
| Integrate Flux MCP in `hwb.yaml` | **OUT** (unless PO reverses) |
| Maintain this competitor analysis | **PRODUCT** (docs) |
| Steal UX ideas (confirm edits, selection, citations) | **PRODUCT** (visualizer/skills over time) |

---

## Open questions (product research, not build)

- How good is Flux at **import KiCad** round-trip for a real Clocker-scale board?
- Mechanical + firmware in same project — demo quality or marketing breadth?
- Datasheet citation depth vs Traceformer/AllSpice-style dedicated review tools (lane 03).

**Not open for HWB v1:** register `https://app.flux.ai/mcp` in our MCP catalog as a first-class HWB dependency.