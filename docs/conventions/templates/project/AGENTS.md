# {{project}} — agent notes

Hardware project repo (not `hardware-workbench`).

- `hwb.yaml` — adapters, EDA git policy, visualizer path
- Vocabulary: `hardware-workbench/GLOSSARY.md`
- Conventions: `hardware-workbench/docs/conventions/`
- Routing: `hardware-workbench/docs/agents/agent-routing.md` (section B)
- Kickoff PO questions: `hardware-workbench/docs/conventions/kickoff-questionnaire.md` (short QCM rounds, pros/cons, links, recommended default; record answers with `hwb log decision`)

Skills: `hardware-workbench`, `hardware-datasheet`, `hardware-pin-bridge`, `hardware-bom-order`, `hardware-eda-sync`, `bredbord-visualization`.

Commands: `hwb validate`, `hwb status`, `hwb prime`, `hwb context`, `hwb bom new-revision/export/import`, `hwb order attach`, `hwb bredbord audit`, `hwb schematic plan/emit/explain`, `hwb datasheet fetch`, `hwb adapter kicad-import`, `hwb log decision/session`.

Auto-logging: successful mutating CLI/MCP write actions (`bom new-revision/export/import` non-dry-run, `order attach`, `bredbord audit` report write, `adapter kicad-import` with `--out`/`out`, `datasheet fetch`, `project new`) append one schema-valid `tool.run` event to `events/tool.jsonl` with inputs, artifact paths + sha256, and exit status. Read-only commands and dry-runs do not log; `hwb log` / `hwb_log` append `decisions/log.jsonl` or `events/session.jsonl` (default `by: agent`) and do not self-log a tool event. Keep `hwb validate` clean after writes.

MCP (`bredbord-compile`, 23 tools): circuit tools (`circuits_list`, `circuit_read`, `circuit_write`, `netlist_lvs`, `netlist_compile`) + project workflow tools (`hwb_validate`, `hwb_status`, `hwb_context`, `hwb_prime`, `hwb_bom_*`, `hwb_order_attach`, `hwb_bredbord_audit`, `hwb_schematic_*`, `hwb_adapter_*`, `hwb_datasheet_fetch`, `hwb_project_new`, `hwb_log`); human-only locks/gates stay human.
