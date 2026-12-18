# Agent routing — which rules apply where

Two different workspaces show up in Hardware Workbench work. Do not mix skill sets.

## A. `hardware-workbench` (this repo)

**You are:** maintaining the visualizer, compile/LVS pipeline, MCP server, workbench docs.

| Read first | Purpose |
| --- | --- |
| `AGENTS.md` | Commands, MCP, compile pipeline |
| `GLOSSARY.md` | Shared vocabulary |
| `docs/workbench/` | Product canon (not a roadmap) |
| `docs/agents/issue-tracker.md` | GitHub Issues on this repo |

| Skills (typical) | Purpose |
| --- | --- |
| `bredbord-visualization` | Desk URLs, YAML compile loop |
| Matt Pocock: `triage`, `to-tickets`, `to-spec`, `wayfinder` | Issues on **this** GitHub repo |
| `ripwire-*`, `check-compiler-errors`, etc. | TypeScript / repo engineering |

**Not primary here:** full tape-echo BOM/schematic scenes — those live in the hardware project repo.

## B. Hardware project repos (e.g. `tape-echo`)

**You are:** spec, BOM, circuits, EDA, observability files — harness conventions, not Three.js.

| Read first | Purpose |
| --- | --- |
| Project `AGENTS.md` (from template) | Points here + conventions |
| `GLOSSARY.md` in **hardware-workbench** (clone or MCP) | Same vocabulary |
| `docs/conventions/` in **hardware-workbench** | Folder layout, gitignore vs scan, JSONL |

| Skills (typical) | Purpose |
| --- | --- |
| `hardware-workbench` | scenes, gates, observability |
| `hardware-datasheet`, `hardware-pin-bridge`, `hardware-bom-order`, `hardware-eda-sync` | Scenes 2–6 |
| `bredbord-visualization` | When editing `circuits/*.yaml` + LVS |

GitHub Issues for **tape-echo** track project work; Issues on **hardware-workbench** track the tool.

## C. Convention pack location

- **`docs/conventions/`** (in `hardware-workbench`) — normative templates for **any** hardware project tree.
- **Not** duplicated inside `AGENTS.md` — `AGENTS.md` links to `docs/conventions/` and this file.
- Per-project repo copies a thin `AGENTS.md` + `hwb.yaml` from `docs/conventions/templates/project/`.

## D. Cursor / global skills

Project skill files live under `.cursor/skills/`:

- `hardware-workbench` — project repos: scenes/gates, benchmark rule, observability, `hwb validate/context`
- `hardware-datasheet` — primary PDF fetch, sha256 sidecar, pin table, draft lock evidence
- `hardware-pin-bridge` — three-layer grounding: chip pinout ≠ breakout map ≠ netlist
- `hardware-bom-order` — BOM revisions, exports, orders, reference benchmark before parts
- `hardware-eda-sync` — EasyEDA Pro folder `.eprj3` CLI/API workflow + KiCad/SKiDL alternates
- `bredbord-visualization` — this repo's YAML netlist → desk/LVS loop

Matt Pocock skills are installed in the user’s Cursor skill path; routing above tells agents **when** to prefer hardware-* vs engineering triage.