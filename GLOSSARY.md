# Hardware Workbench — glossary

Single vocabulary for agents and humans (product brainstorm + architecture). Narrative canon: `docs/workbench/product-definition.md`, `docs/workbench/00-global-architecture.md`. Research lanes are non-normative unless cited in catalog or ADR.

## Names

| Term | Meaning |
| --- | --- |
| **Hardware Workbench (HWB)** | Agent-first harness + bredbord visualizer. npm / GitHub: `hardware-workbench`. |
| **Harness** | Orchestration outside the app: active `hwb` CLI (`npm run hwb`), skills, project tree, validators, JSONL, MCP wrappers. |
| **Visualizer** | This repo: YAML → layout → LVS, Three.js desk. Not upstream community/cloud. |
| **bredbord** | Upstream lineage, and the id of the Breadboard page in URLs and files. Never shown in the UI. |
| **Breadboard** (page) | The application page that shows the 3D desk for the active variant. |
| **3D desk** | The Three.js breadboard view and simulator at `/desk/`: framed by the Breadboard and Bench pages, or alone. |
| **Hardware project** | A product repo (e.g. **demo-pedal**): spec, BOM, circuits, EDA, observability — not the visualizer repo. |

## Project modes

| Term | Meaning |
| --- | --- |
| **Full project** | Default: `hwb.yaml`, spec/BOM/orders/EDA dirs, observability from day one. |
| **Desk experiment** | Legacy netlist-YAML-only mode (no procurement trail). PO design feedback (2026-12-18) drops desk experiments from the visualizer shell — every circuit belongs to a full project. |

## Catalog tags (v1)

| Tag | Meaning |
| --- | --- |
| **PROOF** | Demonstrable on **demo-pedal** to claim HWB validation. |
| **PRODUCT** | In v1 definition; PROOF may use conventions/stubs first. |
| **LATER** | After first validation. |
| **OUT** | Not v1. |

**demo-pedal** — golden-path delay pedal (scenes 1–7). Repo: https://github.com/saint-james-fr/demo-pedal (local: `~/hardware-projects/demo-pedal`).

## Scenes

| ID | Name | Primary artifacts |
| --- | --- | --- |
| **1** | Kickoff & spec | `spec/`, `hwb.yaml`, `decisions/log.jsonl`, `events/session.jsonl` |
| **2** | BOM & procurement | `bom/versions/`, `bom/current`, `bom/exports/`, `orders/` |
| **3** | Schematic | EDA (demo-pedal: `eda/*.eprj3`), revision manifest, explain notes |
| **4** | Bredbord & verification | `circuits/*.yaml`, `datasheets/`, `locks/`, audit reports, desk JSON |
| **5** | Bench | `events/bench.jsonl`, checklists |
| **6** | PCB & fab | `pcb/versions/`, JLC/export CSV, PCB order attach |
| **7** | Firmware / rev 2 | decisions only; **no firmware build in HWB** |

**Emit before explain** (scene 3): both first-class.

## Gates (G0–G7)

| Gate | Meaning |
| --- | --- |
| **G0** | Project / brief linked |
| **G1** | Spec drafted (human approves) |
| **G2** | Pinout + breakout maps + datasheet refs (**human locks**) |
| **G3** | Netlist + LVS clean vs locks |
| **G4** | Desk in visualizer (waived when variant uses `meta.layout: netlist` — PCB-only lane; see `docs/conventions/circuit-desk.md`) |
| **G5** | Bench checklist answered |
| **G6** | First power-up — **never auto** |
| **G7** | EDA order / PCB — after netlist/DRC policy, `hwb pcb fab-check --bundle` and an independent review |

**NEEDS YOU** — human decision required (status/session convention).

## Three-layer grounding (TLP lesson)

1. **Chip pinout** (datasheet)  
2. **Breakout map** (adapter pad → leg)  
3. **Netlist** (refs/nets)  

Never collapse. `hwb validate` / `bredbord audit` cross-check all three.

## Structured findings

Checks use `code`, `ref`, `expected`, `actual`, `next_action` — not prose-only LVS.

## Tool permission classes

| Class | Who advances |
| --- | --- |
| **read** | agent |
| **workspace-write** | agent (MCP/CLI) |
| **external** | human grant (EasyEDA push, vendor export) |
| **physical** | human / visualizer only |

## EDA & bench

| Term | Meaning |
| --- | --- |
| **Adapter** | `hwb.yaml`: `easyeda-mcp`, `kicad`, `skidl`, `import-only` |
| **easyeda-mcp** | EasyEDA Pro `--mcp`; **sole PROOF adapter** on demo-pedal |
| **KiCad / SKiDL** | **PRODUCT** alternate (Clocker) |
| **Netlist YAML** | Breadborder in `circuits/` — **bredbord + LVS source of truth** |
| **LVS** | `npm run lvs`, MCP `netlist_lvs` |
| **Enclosure** | Optional 3D-printed part of one variant: spec in `spec/enclosures/`, adapter `build123d` ([enclosure.md](docs/conventions/enclosure.md)) |
| **Envelope** | Datasheet size of a part that has no 3D model in KiCad; the enclosure check uses it |

## Versioned artifacts

| Concept | Pattern |
| --- | --- |
| BOM rev | `bom/variants/<variant>/versions/<id>.yaml` + `current.yaml` |
| Export | `bom/variants/<variant>/exports/<vendor>-<bomRev>-<timestamp>.csv` (immutable) |
| Order | `orders/<timestamp>-<vendor>/` + index → BOM rev + ref |
| PCB rev | `pcb/versions/` + adapter-native tree |
| Enclosure rev | `mechanical/versions/<variant>/<revision>/` + `mechanical/manifest.yaml` (optional) |

## Observability

| File | Role |
| --- | --- |
| `decisions/log.jsonl` | Why |
| `events/tool.jsonl` | What ran (CLI/MCP, hashes) |
| `events/session.jsonl` | Interview, open questions, 3D suggestions |
| `events/bench.jsonl` | Bench steps / measurements |
| `locks/*.yaml` | Verified facts + evidence |
| **`hwb context`** | Cold-agent resume pack |

Optional: `.hwb/index.sqlite` — derived index, rebuild from files ( **LATER** ).

## Bredbord / compile (this repo)

**Intent** YAML → **Layout IR** → **Emit** desk JSON (`f30` holes). **MCP:** circuit tools `circuits_*`, `netlist_lvs`, `netlist_compile` + writable project workflow tools (`hwb_validate` stays read-only; human-only locks/gates not exposed). Dev URL: `http://localhost:5173/desk/?circuit=…` or `?project=<id>&variant=<id>`.

## Visualizer (product / research)

Current flow on wires, Pico sim, project ▸ variant bar, docs drawer, human lock UI + evidence, bench debug scenarios (Debug chat is external agent + copied selection context — no in-app chat/agent pipeline), imported datasheets. Point multimeter was removed after PO review (existing physical multimeter covers two-point probing). **3D mesh pipeline in app = OUT** (agent suggestion only).

## Agent skills

The skills in `.agents/skills/` and when to use each: `docs/agents/agent-routing.md`.

## References

| Name | Use |
| --- | --- |
| **Clocker** | Reference only |
| **Flux** | Competitor analysis — **not** HWB MCP |

## Implementation terms

| Term | Meaning |
| --- | --- |
| **Convention pack** | Cross-project layout + `hwb.yaml` + JSONL shapes (`docs/conventions/`) |
| **Circuit benchmark (reference pass)** | Pre-BOM research of named reference designs/builders + documented part trade-offs; required before BOM/parts selection, especially for “best/exceptional” asks. Output `spec/circuit-benchmark.md`; see `docs/conventions/benchmark.md` |
| **PROOF ledger** | Capability → evidence table of the demo-pedal validation (history; the roadmap has the result) |
| **Workspace scan** | Harness reads on-disk project tree; git tracks text, gitignore holds bulky blobs (see conventions) |
