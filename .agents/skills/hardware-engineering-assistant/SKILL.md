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
HEA is the **reference methodology** for pre-layout/pre-fab review; follow it and iterate on its
findings rather than substituting ad-hoc judgment.

## When to use

- Before PCB layout: run the **schematic review audit** (decoupling, strapping/reset, buses,
  floating pins vs intentional NC, logic domains, ESD/protection).
- Before JLCPCB order: run **PCB DFM** checks and review the BOM (Basic vs Extended parts is
  advisory — verify current JLCPCB data).
- For power, isolation or thermal questions: load `industrial-emc-and-isolation`,
  `power-tree-and-thermal`, `mcu-strapping-and-pinout`, `design-for-testability-dft`.

## How to run

1. `npm run hwb -- hea list` (or MCP `hwb_hea_status` / `hwb hea status --project <dir> --variant <id>`)
   lists the vendored catalog and expected report paths/status for the project variant.
2. Read the relevant skill(s) under `docs/workbench/hea/skills/<name>/SKILL.md` and their
   `references/*.md`.
3. Use report templates in `docs/workbench/hea/templates/` (`electrical-audit-template.md`,
   `dfm-report-template.md`) — or print them with `hwb hea template electrical-audit|dfm-report`.
   Save reports in **`reports/hea/`**:
   `reports/hea/<variant>-electrical-audit.md` and `reports/hea/<variant>-dfm-report.md`.
4. Run deterministic calculators via `hwb hea calc ...` / MCP `hwb_hea_calc` (or directly from
   `docs/workbench/hea/scripts/`; they print advisory text):
   - `hwb hea calc ampacity -i <A> -dt <C> -oz <oz> [--internal]`
   - `hwb hea calc cpwg -w <mm> -s <mm> -H <mm> -e <er>`
   - `hwb hea calc thermal-tj --vin <V> --vout <V> --iout <A> --pkg <pkg>`
5. Map the `easyeda_*` recipes in the HEA skills to the tools you have: the VLab MCP, the official EasyEDA
   CLI, or `kicad-cli` and netlist inspection (setup: [docs/workbench/agent-setup.md](../../../docs/workbench/agent-setup.md)).
6. **Iterate on HEA findings:** audit → fix or explicitly waive each finding with a concrete reason
   → rerun the audit and refresh the report. Do not claim the design is ready while an HEA finding is
   unaddressed or unexplained. `hwb status` / `hwb context` / `hwb schematic emit` / `hwb pcb emit`
   show report presence/staleness (`hwb hea status --json` has full detail).

## What a report must prove

- One report per variant and per revision. A report on the THT board says nothing about the SMD board.
- Start from the datasheets and the exported files, not from the generator script or an older report.
- Go through **every pin of every IC**, including unused inputs, enables and grounds, on the netlist.
  "ERC 0" is not evidence when the symbol pins are `passive` or a script sets the no-connect flags.
- Calculate the worst case for each supply rail (source minimum minus every drop, against the highest
  minimum of the loads) and for each resistor. Put the numbers in the constraints file.
- For each output of the MCU, work out the level while it is in reset or bootloader, with the internal
  pulls of that chip (the RP2040 enables a 50-80 kΩ pull-down). A 100 kΩ pull-up does not win.
- Attach the result of `hwb pcb fab-check` (KiCad), then look for what it cannot see: signal polarity
  through inverters and optocouplers, heights, plug clearance, back-feeding, creepage.
- For each check you report as passed, know which fault would have made it fail.

## Rules (HWB grounding)

- HEA is **advisory reference material + deterministic calculators** — verify every pin, rating,
  footprint, vendor, and pricing claim against datasheets/current vendor data and HWB locks.
- Never mark a lock `locked_by: human` from HEA output; tag findings
  `[VERIFIED FACT]`, `[MANUFACTURING RISK]`, `[UNVERIFIED HYPOTHESIS]` per HEA template.
- HEA's `high-speed-and-routing` references a mutating `prepare_pcb_net_constraint` call —
  treat as confirmation-gated and never run blindly.
