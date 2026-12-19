---
name: hardware-pcb-layout
description: >-
  Agent-driven PCB layout and fab for HWB Scene 6: EasyEDA Pro MCP/CLI greenfield
  or existing-board sync, DRC, Gerber export, manifest hashing, JLC fab CSV.
---

# PCB layout & fab (Scene 6)

Use with **hardware-eda-sync** for EasyEDA guardrails (`easyeda-cli.mjs`, full FS access).

## Start

1. `hwb pcb plan` → read `spec/pcb-plan.md`
2. `hwb schematic emit` must be **ready**
3. `hwb pcb emit` → copy readiness into your plan
4. Workspace **PCB page** → **Copy agent prompt** (greenfield vs existing PCB)

## EasyEDA loop (easyeda-mcp)

- Register **EasyEDA Pro MCP** (`--mcp stdio`) alongside **hardware-workbench** MCP
- `doctor` → `open --path <abs>.eprj3 --headless true` → `invoke` recipes under `docs/workbench/easyeda-invoke/`
- Iterate place/route → **PCB DRC** until clean; record `pcb.drc` in manifest
- Export Gerber + pick-place (MCP `discover` + `call`); **`hwb pcb export-sync`** into `pcb/versions/<revision>/`
- `hwb bom export --vendor jlcpcb --revision <bom-rev>`
- Log decisions + `events/tool.jsonl`; human **G7** before fab order

## KiCad / SKiDL (PRODUCT)

Adapter-specific PCB sources; same manifest + `pcb/versions/` export hashing pattern.

## Do not

- Launch EasyEDA from a sandboxed shell
- Overwrite schematic from YAML when mode is **existing PCB**
- Claim fab-ready without hashed exports in `eda/manifest.yaml`