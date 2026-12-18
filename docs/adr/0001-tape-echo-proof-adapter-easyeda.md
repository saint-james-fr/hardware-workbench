# ADR-0001: tape-echo PROOF uses EasyEDA MCP only

- **Status:** accepted (2026-12-19)
- **Context:** Catalog v1 required one demonstrable EDA path for validation. KiCad/SKiDL offers stronger git/CLI surfaces for schematics and netlists; EasyEDA Pro offers the official MCP + schematic+PCB + JLC story the PO chose for the Insta-style demo.
- **Decision:** For **tape-echo** validation only, `adapters.schematic` and `adapters.pcb` are **easyeda-mcp**. KiCad and SKiDL remain **PRODUCT** alternates (Clocker). Bredbord prototype truth remains **netlist YAML + LVS**, independent of which editor produced the schematic.
- **Consequences:** PROOF evidence is `.eprj3` in git + MCP tool logs. If EasyEDA blocks progress, failures are documented (see `docs/workbench/research/easyeda-mcp-spike.md`) and the PO may reopen this ADR — not silently add a second PROOF adapter.
- **Related:** `docs/workbench/catalog-review-v1.md`, `docs/workbench/eda-adapter-landscape.md`