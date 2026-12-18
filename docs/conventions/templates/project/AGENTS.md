# {{project}} — agent notes

Hardware project repo (not `hardware-workbench`).

- `hwb.yaml` — adapters, EDA git policy, visualizer path
- Vocabulary: `hardware-workbench/GLOSSARY.md`
- Conventions: `hardware-workbench/docs/conventions/`
- Routing: `hardware-workbench/docs/agents/agent-routing.md` (section B)

Skills: `hardware-workbench`, `hardware-datasheet`, `hardware-pin-bridge`, `hardware-bom-order`, `hardware-eda-sync`, `bredbord-visualization`.

Commands: `hwb validate`, `hwb status`, `hwb prime`, `hwb context`, `hwb bom export/import`, `hwb order attach`, `hwb bredbord audit`, `hwb schematic plan/emit/explain`.

MCP (`bredbord-compile`): circuit tools (`circuits_list`, `circuit_read`, `circuit_write`, `netlist_lvs`, `netlist_compile`) + project workflow tools (`hwb_validate`, `hwb_status`, `hwb_context`, `hwb_prime`, `hwb_bom_*`, `hwb_order_attach`, `hwb_bredbord_audit`, `hwb_schematic_*`, `hwb_adapter_*`, `hwb_datasheet_fetch`, `hwb_project_new`); human-only locks/gates stay human.
