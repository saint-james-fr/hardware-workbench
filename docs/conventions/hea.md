# HEA (Hardware Engineering Assistant) — reference audit workflow

HEA is the **reference methodology** for schematic and PCB pre-layout/pre-fab review in HWB.
It is vendored as an MIT snapshot under [`docs/workbench/hea/`](../workbench/hea/) (11 skills,
2 report templates, 3 deterministic calculators) and exposed to agents through the wrapper skill
[`.agents/skills/hardware-engineering-assistant/SKILL.md`](../../.agents/skills/hardware-engineering-assistant/SKILL.md).

## Rules

- **Use HEA as the reference; do not substitute ad-hoc judgment for it.** Load the relevant HEA
  skill(s), follow their methodology and templates, and iterate on the findings: run HEA audit →
  fix or explicitly waive each finding with a concrete reason → rerun until clean or PO-waived.
- **One report per variant and revision, by someone who did not make the board.** Start from the
  datasheets and exported files, and include the result of `hwb pcb fab-check`
  ([fab-check.md](./fab-check.md)). A report on another variant does not count.
- **Report footprint statuses as bullet points.** Whenever reporting custom / verify / online /
  missing footprints, use a Markdown bullet list — one bullet per footprint group or ref with
  **refs — footprint — status — required action** — never a compressed prose/semicolon list.
- **Reports are stored in `reports/hea/`:**
  - `reports/hea/<variant>-electrical-audit.md` (template `electrical-audit-template.md`;
    pre-layout / schematic review);
  - `reports/hea/<variant>-dfm-report.md` (template `dfm-report-template.md`; pre-fab / JLCPCB
    DFM + BOM review).
- **Tags:** tag findings `[VERIFIED FACT]`, `[MANUFACTURING RISK]`, `[UNVERIFIED HYPOTHESIS]` per
  HEA template. Verify every pin, rating, footprint, and vendor claim against datasheets / vendor
  drawings / current vendor data.
- **Advisory only, never human locks.** HEA output never creates or promotes a `locks/**` entry to
  `locked_by: human`; human gates stay human-only. HEA's mutating MCP recipes (e.g.
  `prepare_pcb_net_constraint`) are confirmation-gated and must never run blindly.
- **BOM/PCB loop:** when PCB/layout work changes parts, footprints, DNP, or LCSC substitutions,
  make a new **variant-scoped BOM revision** and link it in `eda/manifest.yaml` (see
  [`bom.md`](./bom.md) and [`eda-storage.md`](./eda-storage.md)).

## Commands and MCP

```bash
npm run hwb -- hea list [--json]                                  # skills/templates/calculators
npm run hwb -- hea status --project <dir> [--variant <id>] [--json]  # report paths/status/staleness
npm run hwb -- hea calc ampacity -i 1.5 -dt 10 -oz 1              # IPC-2152 trace width
npm run hwb -- hea calc cpwg -w 0.3 -s 0.2 -H 1.6 -e 4.3          # CPWG impedance
npm run hwb -- hea calc thermal-tj --vin 12 --vout 3.3 --iout 0.3 --pkg sot-223
npm run hwb -- hea template electrical-audit                      # print template
```

MCP: `hwb_hea_status` (projectDir, variant?, json?) returns the same catalog/report/staleness
status; `hwb_hea_calc` runs a deterministic calculator (`ampacity`, `cpwg`, `thermal-tj`) with
typed arguments. Read-only commands/tools do not append tool events.

`hwb status` / `hwb context` / `hwb prime` surface HEA report status and advisories, and
`hwb schematic emit` / `hwb pcb emit` print the variant HEA electrical/DFM report state. Missing or
stale reports are advisory workflow items, not validation errors.

## Skills quick index

- Schematic audit: `schematic-review-audit` (power/decoupling, MCU strapping/reset, buses, NC,
  logic domains, ESD/protection).
- Clocker-relevant: `mcu-strapping-and-pinout`, `power-tree-and-thermal`,
  `industrial-emc-and-isolation`, `pcb-dfm-jlcpcb`, `design-for-testability-dft`.
- Also vendored: `high-speed-and-routing`, `rf-antenna-and-wireless`, `battery-bms-and-power-path`,
  `power-gan-sic-and-switched-mode`, `schem2firmware-co-design`.
