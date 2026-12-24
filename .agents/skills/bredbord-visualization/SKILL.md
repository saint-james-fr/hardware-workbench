---
name: bredbord-visualization
description: >-
  Turn a YAML netlist into a 3D breadboard or a schematic in the browser: write it, run LVS,
  compile, and give the user a desk URL that works. Use for circuit previews, `circuits/*.yaml`
  edits, LVS findings, and questions about the desk.
---

# YAML netlist → LVS → desk

Paths and commands are relative to the **workbench repo** (the `hardware-workbench` checkout; a project's
`hwb.yaml` names it in `visualizer.repo`). Netlist syntax: `AGENTS.md` there, or MCP resource
`bredbord://agents`.

## Loop

1. `hwb_parts` (CLI `npm run hwb -- parts`) — check that each part type exists.
2. Write the YAML: `circuit_write` for `circuits/` and `agent-out/`; `hwb_project_file_write` for a
   linked project's `circuits/<variant>.yaml`.
3. `netlist_lvs` (CLI `npm run lvs -- circuits/foo.yaml`) until there are no findings, or the user has
   accepted each one that is left.
4. `netlist_compile` with `deskJsonPath: agent-out/<slug>.breadboard.json` (CLI
   `npm run compile -- circuits/foo.yaml -o agent-out/<slug>.breadboard.json`). Repo and project
   netlists need no compile step: the desk compiles them on load.
5. Check that port 5173 is listening (`npm run dev` in the background if not), then give the URL.

A **PCB-only variant** has `meta.layout: netlist` (or `meta.desk: skip`). Geometry LVS answers
`LVS_DESK_SKIPPED` and the desk stays empty on purpose; show the workspace Schematic or PCB page instead.

A **desk-pinned variant** has `meta.layout: desk`: a person placed it. Change `parts`/`nets`, leave
`placement`/`wires` in place, then sign the change with `hwb desk commit`.

## Which URL

| Netlist | URL (`http://localhost:5173` + …) |
| --- | --- |
| Repo `circuits/` (also subfolders) | `/app/?circuit=clocker/clocker-breadboard-2x830` |
| Linked project variant | `/app/?project=<project>&variant=<variant>` (`&panel=docs` opens the docs drawer) |
| `public/circuits/<slug>.yaml` | `/app/?netlist=<slug>` |
| `public/circuits/<slug>.breadboard.json` | `/app/?desk=<slug>` |
| `agent-out/<slug>.breadboard.json` | `/app/`, then Menu → Open workspace → `<slug>` |
| Desk without chrome, for hosts | `/embed/` |

`/` opens the project workspace (`/workspace/`). Linked projects are found under `HWB_PROJECT_ROOTS` or
the roots in workspace Settings (default `~/hardware-projects`). All URL shapes: `docs/workbench/urls.md`.

The schematic of the open circuit is behind the **Schematic** button or the `S` key.

## Bench scenarios

Bench steps that drive the desk multimeter are `reports/debug-scenarios/<id>.yaml` in the project; the
`hardware-workbench` skill has the format.
