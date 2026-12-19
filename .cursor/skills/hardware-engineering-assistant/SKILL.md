---
name: hardware-engineering-assistant
description: >-
  HEA (Hardware Engineering Assistant) — use for pre-layout schematic electrical audits,
  MCU strapping/pinout checks, power-tree/thermal review, JLC PCB DFM review, isolation/EMC,
  testability, and deterministic ampacity/CPWG/thermal calculations. Vendored from
  VLab-Software/HEA under docs/workbench/hea/.
---

# HEA — Hardware Engineering Assistant (vendored)

Source snapshot: [`docs/workbench/hea/`](../../../docs/workbench/hea/) (MIT, upstream commit in `UPSTREAM.md`).

## When to use

- Before PCB layout: run the **schematic review audit** (decoupling, strapping/reset, buses,
  floating pins vs intentional NC, logic domains, ESD/protection).
- Before JLCPCB order: run **PCB DFM** checks and review the BOM (Basic vs Extended parts is
  advisory — verify current JLCPCB data).
- For power/isolation/thermal questions on Clocker: load `industrial-emc-and-isolation`,
  `power-tree-and-thermal`, `mcu-strapping-and-pinout`, `design-for-testability-dft`.

## How to run

1. Read the relevant skill(s) under `docs/workbench/hea/skills/<name>/SKILL.md` and their
   `references/*.md`.
2. Use report templates in `docs/workbench/hea/templates/` (`electrical-audit-template.md`,
   `dfm-report-template.md`).
3. Run deterministic calculators from `docs/workbench/hea/scripts/` (they print advisory text):
   - `calc_ampacity.py -i <A> -dt <C> -oz <oz> [--internal]`
   - `calc_cpwg.py -w <mm> -s <mm> -H <mm> -e <er>`
   - `calc_thermal_tj.py --vin <V> --vout <V> --iout <A> --pkg <pkg>`
4. When using EasyEDA Pro MCP (`@vlabsoftware/easyeda-pro-mcp`, see
   `/tmp/easyeda_mcp` upstream or `docs/workbench/eda-mcp-research` notes), map the
   `easyeda_*` tool recipes to real tools; on KiCad/official EasyEDA CLI translate the
   checks to `kicad-cli` / netlist / schematic-inspection equivalents.

## Rules (HWB grounding)

- HEA is **advisory promptware + simplified calculators** — verify every pin, rating, vendor
  and pricing claim against datasheets/current vendor data and HWB locks.
- Never mark a lock `locked_by: human` from HEA output; tag findings
  `[VERIFIED FACT]`, `[MANUFACTURING RISK]`, `[UNVERIFIED HYPOTHESIS]` per HEA template.
- HEA's `high-speed-and-routing` references a mutating `prepare_pcb_net_constraint` call —
  treat as confirmation-gated and never run blindly.
