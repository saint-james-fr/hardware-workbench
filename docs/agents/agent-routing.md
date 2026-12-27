# Agent routing — which rules and skills apply where

| You are in | Job | Start with |
| --- | --- | --- |
| **`hardware-workbench`** (this repo) | Visualizer, compile/LVS, harness, MCP, docs | `AGENTS.md` |
| **A hardware project** (has an `hwb.yaml`) | Spec, BOM, circuits, EDA, evidence | The project's `AGENTS.md`, then skill `hardware-workbench` |

`docs/conventions/` is normative for every hardware project. A project keeps only a thin `AGENTS.md` and
`hwb.yaml` (from `docs/conventions/templates/project/`) that point here through `visualizer.repo`.

## Project skills (`.agents/skills/`)

| Skill | Use it for |
| --- | --- |
| `hardware-workbench` | Any work in a project repo: resume, scenes and gates, bench scenarios |
| `hardware-datasheet` | Fetch and hash a PDF, extract pins, normalized export, draft lock evidence |
| `hardware-pin-bridge` | Chip pinout ≠ breakout map ≠ netlist; pinout or LVS mismatches |
| `hardware-bom-order` | BOM revisions, exports, imports, orders |
| `hardware-eda-sync` | EasyEDA Pro CLI, KiCad/SKiDL import, schematic wiring, EDA manifest |
| `hardware-pcb-layout` | Layout, fab-check, fab export |
| `hardware-engineering-assistant` | HEA schematic and DFM audits, calculators |
| `hardware-faceplate-design` | Faceplate or panel artwork |
| `hardware-3d-model` | Missing 3D or simulation models that an audit reports |
| `hardware-product-visualization` | Blender/Cycles product renders |
| `hardware-enclosure` | Optional 3D-printed case, tray or stand for one variant |
| `hardware-artifact-export` | The clean order package |
| `bredbord-visualization` | Netlist → LVS → desk URL, in both kinds of repo |

For the TypeScript code in this repo, use your general engineering skills with [domain.md](./domain.md).
