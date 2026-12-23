# Agent routing — which rules apply where

Two different workspaces show up in Hardware Workbench work. Do not mix skill sets.

## A. `hardware-workbench` (this repo)

**You are:** maintaining the visualizer, compile/LVS pipeline, MCP server, workbench docs.

| Read first | Purpose |
| --- | --- |
| `AGENTS.md` | Commands, MCP, compile pipeline |
| `GLOSSARY.md` | Shared vocabulary |
| `docs/workbench/` | Product canon (not a roadmap) |
| `docs/workbench/agent-setup.md` | Install/register HWB MCP, EasyEDA Pro CLI/MCP + VLab extension, KiCad/SKiDL (+ optional KiCad MCP), skills |
| `docs/plans/2026-12-18-proof-then-product-roadmap.md` | Work order + single state snapshot |

| Skills (typical) | Purpose |
| --- | --- |
| `hardware-faceplate-design` | Creative faceplate artwork: five true-size concepts, then the chosen one on the KiCad faceplate |
| `hardware-product-visualization` | Headless Blender/Cycles product renders for a finished hardware revision |
| `bredbord-visualization` | Desk URLs, YAML compile loop |
| Matt Pocock: `codebase-design`, `improve-codebase-architecture`, `code-review`, `writing-for-agents` | Repo engineering / architecture reviews |
| `ripwire-*`, `check-compiler-errors`, etc. | TypeScript / repo engineering |

**Not primary here:** full demo-pedal BOM/schematic scenes — those live in the hardware project repo.

## B. Hardware project repos (e.g. `demo-pedal`)

**You are:** spec, BOM, circuits, EDA, observability files — harness conventions, not Three.js.

| Read first | Purpose |
| --- | --- |
| Project `AGENTS.md` (from template) | Points here + conventions |
| `GLOSSARY.md` in **hardware-workbench** (clone or MCP) | Same vocabulary |
| `docs/conventions/` in **hardware-workbench** | Folder layout, gitignore vs scan, JSONL; **bench debug scenarios**: `docs/conventions/workspace-files.md` (`reports/debug-scenarios/<id>.yaml`, `instrument.mode`) + `docs/conventions/bench-checklist.md` |
| `docs/conventions/hea.md` in **hardware-workbench** | HEA reference audit workflow, `reports/hea/<variant>-*.md`, CLI/MCP (`hwb hea ...` / `hwb_hea_*`) |
| `docs/workbench/agent-setup.md` in **hardware-workbench** | Agent installation: HWB MCP config, EasyEDA Pro official CLI/MCP + VLab extension, KiCad/SKiDL/`kicad-mcp-pro`, smoke tests |

| Skills (typical) | Purpose |
| --- | --- |
| `hardware-workbench` | scenes, gates, observability |
| `hardware-datasheet`, `hardware-pin-bridge`, `hardware-bom-order`, `hardware-eda-sync`, `hardware-engineering-assistant` + `hardware-pcb-layout` | Scenes 2–6; HEA is the reference for schematic/PCB audits |
| `hardware-faceplate-design` | When the user wants faceplate or panel artwork |
| `hardware-product-visualization` | When rendering/exploded/product UX review is requested |
| `hardware-artifact-export` | When the user asks to export project artifacts / build the clean order package (JLCPCB + DigiKey + firmware/docs + checksums) |
| `bredbord-visualization` | When editing `circuits/*.yaml` + LVS |

Work tracking is file-based for both this repo and its hardware projects: the roadmap + `docs/plans/` hold the plan and state. GitHub Issues and triage labels are not used; do not add issue-tracker scaffolding unless the PO re-enables it.

## C. Convention pack location

- **`docs/conventions/`** (in `hardware-workbench`, repo path on this machine: `/Users/maxencerobinet/code/apps/hardware-workbench/docs/conventions/`) — normative templates for **any** hardware project tree. Bench debug scenario contract: `/Users/maxencerobinet/code/apps/hardware-workbench/docs/conventions/workspace-files.md` (`reports/debug-scenarios/<id>.yaml`).
- **Not** duplicated inside `AGENTS.md` — `AGENTS.md` links to `docs/conventions/` and this file.
- Per-project repo copies a thin `AGENTS.md` + `hwb.yaml` from `docs/conventions/templates/project/`.

## D. Project / global skills

Project skill files live under `.agents/skills/`:

- `hardware-workbench` — project repos: scenes/gates, benchmark rule, observability, bench debug scenarios (`reports/debug-scenarios/<id>.yaml` + multimeter `instrument.mode`), `hwb validate/context`
- `hardware-datasheet` — primary PDF fetch, sha256 sidecar, pin table, draft lock evidence
- `hardware-pin-bridge` — three-layer grounding: chip pinout ≠ breakout map ≠ netlist
- `hardware-bom-order` — BOM revisions, exports, orders, reference benchmark before parts
- `hardware-artifact-export` — clean order/artifact bundle export (Gerbers/DRC, JLC SMT BOM + corrected CPL, DigiKey/external CSVs, firmware/docs/renders/source, README, SHA-256 checksums) using HWB CLI/MCP + EDA CLI; JLCPCB live-stock gate
- `hardware-eda-sync` — EasyEDA Pro folder `.eprj3` CLI/API workflow + KiCad/SKiDL alternates
- `hardware-engineering-assistant` — HEA reference audit skills/templates/calculators, `reports/hea/` reports, iteration loop
- `hardware-pcb-layout` — PCB layout/fab workflow, BOM revision linkage, HEA DFM gate
- `bredbord-visualization` — this repo's YAML netlist → desk/LVS loop + workspace/desk Bench debug scenarios + multimeter bridge

Matt Pocock skills are installed in the user’s Cursor skill path; routing above tells agents **when** to prefer hardware-* vs engineering skills (codebase-design, improve-codebase-architecture, code-review, writing-for-agents).
