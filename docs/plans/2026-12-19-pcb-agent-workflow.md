---
title: PCB agent workflow (Scene 6)
type: plan
status: implemented
date: 2026-12-19
---

# PCB agent workflow — EasyEDA MCP lane

## Goal

Agent-driven PCB layout and fab exports with a workspace **PCB page** at parity with Schematic: status, fabrication checklist, and **Copy agent prompt**. No EasyEDA commands from the browser.

## Modes

| Mode | When | Agent focus |
| --- | --- | --- |
| **Greenfield** | No PCB source found (`.epcb2` for EasyEDA, manifest `pcb.source` / `.kicad_pcb` for KiCad) | Convert schematic → PCB, outline, place/route, DRC, export |
| **Existing PCB** | `.epcb2` / declared `.kicad_pcb` present | DRC refresh, Gerber/pick-place export, manifest sync — do not rebuild schematic |

## Gates

1. `hwb schematic emit` → **ready**
2. EasyEDA PCB doc exists (`.epcb2`)
3. PCB DRC clean (record in `eda/manifest.yaml` → `pcb.drc`)
4. Hashed exports in `pcb/versions/<revision>/` + `exports[]`
5. `hwb bom export --vendor jlcpcb` (optional order attach, human G7)

## Surfaces

| Surface | Command / UI |
| --- | --- |
| Readiness | `hwb pcb emit`, MCP `hwb_pcb_emit`, overview `pcbReadiness` |
| Plan | `spec/pcb-plan.md`, `hwb pcb plan`, MCP `hwb_pcb_plan` |
| Export ingest | `hwb pcb export-sync`, MCP `hwb_pcb_export_sync` |
| UX | `/workspace/?page=pcb`: EDA/PCB file links + reveal folder, variant-scoped files & exports, board preview, handoff prompt + checklist |
| Skills | `hardware-pcb-layout`, `hardware-eda-sync` |
| Invoke recipes | `docs/workbench/easyeda-invoke/README.md` |

## Evidence

- `eda/manifest.yaml` (`pcb.revision`, `pcb.status`, `pcb.exports`, `exports[]` sha256)
- `events/tool.jsonl` for `hwb pcb export-sync` / MCP sync
- Validation: `hwb validate`, `hwb pcb emit`

## Out of scope (catalog PRODUCT / later)

- Full `hwb eda diff` netlist vs PCB
- In-process EasyEDA MCP proxy inside HWB
- Clocker PCB until demo-pedal agent loop re-validated on this machine
