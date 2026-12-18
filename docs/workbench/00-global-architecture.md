---
date: 2026-12-18
topic: hardware-workbench-global-architecture
status: synthesis-after-benchmark
supersedes_tone_not_files:
  - micro/clocker/docs/brainstorms/2026-12-17-workbench-architecture-master.md
audience: product owner + future implementers
---

# Hardware Workbench — global architecture (post-benchmark)

This is the **big picture** after your review comments and the five research lanes in [research/](./research/). It is deliberately **not a roadmap** and **not a schema spec**. Those come when we attack a module.

## What this is

An **agent-first harness** for **any** hardware project: idea → spec → parts & datasheets → BOM / order → breadboard or perfboard prototype in 3D → optional KiCad / EasyEDA PCB. You iterate in language with agents; the system materializes **typed artifacts** and **checks**; you keep authority at verification steps.

- **We do not build agent pipelines inside the app.** We ship **tools** (CLI + MCP), **skills**, **rules**, and a **project tree** agents follow.
- The **only substantial UI** is a **bredbord fork**: 3D desk, schematic lens, instruments, documents panel, lock/unlock on facts, optional chat with selection context (BYO API keys).
- **Clocker** is a **reference project** (consult anytime); new ideas start **blank** — see [roleplay-product-scenes.md](./roleplay-product-scenes.md).

## Two halves

```text
┌─────────────────────────────────────────────────────────────┐
│  Harness (orchestration) — mostly docs + hwb CLI + MCP      │
│  skills · rules · project dirs · validators · event log      │
│  lives in git; agents in Cursor / Claude Code / Codex      │
└───────────────────────────┬─────────────────────────────────┘
                            │ imports / checks / attestations
┌───────────────────────────▼─────────────────────────────────┐
│  Visualizer — bredbord-compile fork (Three.js desk + sim)   │
│  enrich simulation · trim upstream social/phone/community   │
│  lock UI · docs drawer · debug checklists · point multimeter │
└─────────────────────────────────────────────────────────────┘
```

Everything else (SKiDL in product repos, KiCad files, EasyEDA sessions) is **linked**, not reimplemented.

## Storage (your pipeline comment)

**Git files are source of truth.** YAML/JSON for netlists, pinouts, breakouts, BOM, decisions (`decisions/log.jsonl`). Datasheets under `datasheets/<MPN>.pdf` with a small sidecar (URL, sha256).

**SQLite is optional and derived**, not a blocker:

- Node **≥ 24** + `node:sqlite` for a gitignored `.hwb/index.sqlite` or `~/.config/workbench/events.sqlite`: queries, checklist answers, lock records, tool audit log.
- Rebuild index from files any time. If SQLite is annoying, append-only **JSONL events** in `.hwb/` is fine v0.

Do **not** copy beads-style “SQLite is write target + sync JSONL to git” for a single-user bench.

## Harness tool surface (shape, not final names)

One **`hwb`** CLI; thin **MCP** wrapper (`workbench-mcp` or extend `bredbord-mcp`).

| Class | Examples | Who advances |
| --- | --- | --- |
| read | `status`, `parts list`, `validate` (read-only) | agent |
| workspace-write | netlist, pinout drafts, compile to desk JSON | agent via tool |
| external | push EasyEDA, export order CSV | human grant later |
| physical | “ready to power”, lock pinout | **human / visualizer only** |

Checks return **structured findings** (`code`, `ref`, expected, actual, `next_action`) — not prose-only LVS. Grounding lesson from TLP2355: **chip pinout**, **breakout map**, and **netlist** are **separate artifacts**; `validate` compares them and datasheet evidence.

MCP today (`bredbord-mcp`): **stdio works**; serves 5 circuit tools + read-only project tools (`hwb_validate`, `hwb_status`, `hwb_context`); covered by stdio integration tests (`tests/mcp-roundtrip.test.ts`). User-side Cursor registration snippet is in [mcp-proof.md](./mcp-proof.md) (not auto-installed).

## Refined gates (G0–G7, aligned to harness)

| Gate | Meaning | Agent can |
| --- | --- | --- |
| G0 | Project / brief linked | scaffold dirs |
| G1 | Spec requirements drafted | edit until human approves spec |
| G2 | **Pinout + breakout maps** extracted with datasheet refs | draft; **human locks** |
| G3 | Netlist + LVS clean **against locked maps** | compile |
| G4 | Desk published / opened in visualizer | — |
| G5 | **Bench checklist** (continuity / volts) answered in UI | draft checklist |
| G6 | First power-up | never auto |
| G7 | EDA order / PCB | only after netlist diff |

“Compare” screen is **not** the product. **Lock/unlock** on each physical fact (pin function, pad→leg), with **stale** when PDF hash or map changes.

## Verification flow (simple → rich)

See [verification-flow-options.md](./verification-flow-options.md). Default recommendation:

1. Harness retrieval: download PDF, script extract pin table + page refs.
2. Agent drafts breakout map in `40-proto/modules/`.
3. `hwb validate` deterministic cross-check.
4. Visualizer: click pin → evidence popover → **lock**.
5. Optional: TypeSafe/Jev on **text** of cited page only, to **order** human queue — not to lock.

## Visualizer (bredbord fork)

Start by **listing what we remove** from upstream — [bredbord-fork-trim-list.md](./bredbord-fork-trim-list.md). Keep engine, compile, 3D, sim, instruments.

**Killers you asked for:**

- **Current flow** on wires (new render; upstream lacks it — see research 04).
- **Pico actually simulating**: merge **upstream qs-1/bredbord** Pico (`rp2040-wasm`) — fork is behind; Clocker firmware loadable as UF2.
- **Point multimeter**: select two holes → continuity / Ω / V (much exists in engine; wire UX).
- **Imported docs**: datasheet PDF, BOM, order recap in a drawer.
- **Debug chat**: selection → parts context; agent generates checklist → you answer in multimeter panel; stored in SQLite/JSONL.

Shell UX: mock in **HTML pages** against real bredbord chrome before ripping `ui.ts` — per your shell-detail comment.

## EDA adapters (pluggable — user picks the tool)

**Do not hard-code KiCad vs EasyEDA** as the product constraint. Clocker may keep SKiDL + KiCad; a delay pedal or greenfield project may be **EasyEDA-first** if the author’s MCP flow (schematic + PCB from conversation) is the better fit.

Each adapter: import/export, netlist diff, MCP or CLI bridge when the vendor offers it. **EasyEDA Pro MCP** is **PROOF-tier** (PO 2026-12-18) — [eda-adapter-landscape.md](./eda-adapter-landscape.md). **Flux** is a **competitor** we analyze, not an HWB MCP integration — [research/06-flux-product-analysis.md](./research/06-flux-product-analysis.md). No “CI on every PR” dogma.

## Skills & rules (more than before)

Package as installable **Agent Skills** + `AGENTS.md` sections:

| Skill | Role |
| --- | --- |
| `hardware-workbench` | `hwb prime`, stages, banned patterns |
| `hardware-pin-bridge` | chip / DIP / pad vocabulary, breakout YAML |
| `hardware-datasheet` | always download, hash, pinout extract |
| `hardware-bom-order` | BOM ↔ vendor CSV |
| `hardware-eda-sync` | SKiDL → KiCad → optional EasyEDA |
| `bredbord-visualization` | desk URLs, compile loop (existing) |

Hooks (Claude/Codex) call `hwb validate` after netlist edits — **accelerator only**, not the gate.

## Modules to delegate later (no sequencing yet)

1. `hwb` CLI v0 + project tree template  
2. Pinout / breakout validators + TLP regression fixture  
3. MCP registration + CI smoke  
4. bredbord trim + merge upstream Pico  
5. Lock UI + event log  
6. Current-flow render  
7. Point multimeter UX  
8. Per-adapter EDA POCs  

## Documents map

| Path | Purpose |
| --- | --- |
| [research/README.md](./research/README.md) | Benchmark index |
| [bredbord-fork-trim-list.md](./bredbord-fork-trim-list.md) | Remove vs keep in fork |
| [mcp-proof.md](./mcp-proof.md) | MCP status & proof plan |
| [verification-flow-options.md](./verification-flow-options.md) | Datasheet session flows |
| [product-definition.md](./product-definition.md) | Features, observability, delay-pedal validation |
| [catalog-review-v1.md](./catalog-review-v1.md) | v1 tags: PROOF vs LATER (PO sign-off) |
| [roleplay-product-scenes.md](./roleplay-product-scenes.md) | Product scenes 1–4 (PO framing) |
| [roleplay-clocker-scenario.md](./roleplay-clocker-scenario.md) | Clocker file paths (appendix) |
| Clocker `docs/brainstorms/2026-12-18-workbench-synthesis.md` | Pointer for product repo |

## Open (ask again in time)

Hold-to-approve vs type-to-confirm; golden EasyEDA export in git; how human-only `verified_by` is enforced in code; first host hook parity (Cursor vs Codex).