# {{project}} — agent notes

Hardware project repo (not `hardware-workbench`).

- `hwb.yaml` — build medium (`breadboard|perfboard|pcb`, optional), adapters, EDA git policy, visualizer path
- `modules/<id>.yaml` — optional breakout/module pad → leg map + dimensions + source (`docs/conventions/modules.md`)
- `bom/` — variant-scoped BOM store (label extra BOM rows with `kind`/`needed_qty`/`pack_size`/`used_by`; see `docs/conventions/bom.md`)
- Vocabulary: `hardware-workbench/GLOSSARY.md`
- Conventions: `hardware-workbench/docs/conventions/` (incl. `hea.md`, `bom.md`, `footprints.md`)
- Routing: `hardware-workbench/docs/agents/agent-routing.md` (section B)
- HEA reference: `hardware-workbench/docs/workbench/hea/` skills + templates + calculators; reports in `reports/hea/<variant>-electrical-audit.md` / `reports/hea/<variant>-dfm-report.md`; run `hwb hea list|status|calc|template` (or MCP `hwb_hea_status|hwb_hea_calc`) and iterate until findings are fixed or explicitly waived. HEA is advisory and never promotes to human locks.
- Footprint reporting rule: custom / verify / online / missing footprints must be reported as Markdown bullets (refs — footprint — status — required action), never prose/semicolon lists.
- Kickoff PO questions: `hardware-workbench/docs/conventions/kickoff-questionnaire.md` (short QCM rounds, pros/cons, links, recommended default; record answers with `hwb log decision`)
- Bench checklists: `reports/debug-scenarios/<id>.yaml` only (probes + `instrument: { kind: multimeter, mode }` + optional `expect`); contract `hardware-workbench/docs/conventions/workspace-files.md` (§ Debug scenarios) + `hardware-workbench/docs/conventions/bench-checklist.md`; human results in `events/bench.jsonl` with `scenario: <id>`. Do not create legacy `reports/bench-checklist-*.md`.

Skills: `hardware-workbench`, `hardware-engineering-assistant`, `hardware-datasheet`, `hardware-pin-bridge`, `hardware-bom-order`, `hardware-eda-sync`, `hardware-pcb-layout`, `bredbord-visualization`.

Commands: `hwb validate`, `hwb status`, `hwb prime`, `hwb context`, `hwb variant new`, `hwb bom migrate`, `hwb bom new-revision/export/import`, `hwb bom diff`, `hwb order attach`, `hwb bredbord audit`, `hwb schematic plan/emit/explain`, `hwb pcb plan/emit/export-sync`, `hwb footprints check`, `hwb hea list/status/calc/template`, `hwb datasheet fetch/extract`, `hwb adapter kicad-import`, `hwb log decision/session`.

Auto-logging: successful mutating CLI/MCP write actions (`bom new-revision/export/import` non-dry-run, `order attach`, `bredbord audit` report write, `adapter kicad-import` with `--out`/`out`, `datasheet fetch`, `project new`) append one schema-valid `tool.run` event to `events/tool.jsonl` with inputs, artifact paths + sha256, and exit status. Read-only commands and dry-runs do not log; `hwb log` / `hwb_log` append `decisions/log.jsonl` or `events/session.jsonl` (default `by: agent`) and do not self-log a tool event. Keep `hwb validate` clean after writes.

MCP (`hardware-workbench`, 36 tools): circuit tools (`circuits_list`, `circuit_read`, `circuit_write`, `netlist_lvs`, `netlist_compile`) + project read/analyze tools (`hwb_parts`, `hwb_validate`, `hwb_status`, `hwb_context`, `hwb_prime`, `hwb_bom_diff`, `hwb_schematic_plan`, `hwb_schematic_emit`, `hwb_schematic_explain`, `hwb_pcb_plan`, `hwb_pcb_emit`, `hwb_pcb_export_sync`, `hwb_footprints_check`, `hwb_adapter_list`, `hwb_model_gaps`, `hwb_bench_verify`, `hwb_desk_history`, `hwb_hea_status`, `hwb_hea_calc`) + project write/workflow tools (`hwb_variant_new`, `hwb_bom_new_revision`, `hwb_bom_export`, `hwb_bom_import`, `hwb_order_attach`, `hwb_bredbord_audit`, `hwb_pcb_export_sync`, `hwb_adapter_kicad_import`, `hwb_datasheet_fetch`, `hwb_datasheet_extract`, `hwb_project_new`, `hwb_desk_commit`) + event logging (`hwb_log`); human-only locks/gates stay human.

BOM revisions are variant-scoped (`bom/variants/<variant>/current.yaml` + `versions/`); legacy `bom/versions/` is migrated automatically (or with `hwb bom migrate`). Each revision records `variant`; exports live under `bom/variants/<variant>/exports/` and orders record `variant` + `bom_revision`. Designing/editing a PCB changes the variant BOM: make a new revision (`hwb bom new-revision --variant <id> --reason ...`) and link it in `eda/manifest.yaml` (`variants.<id>.schematic.bom_revision` / `pcb.bom_revision`); never edit old revisions.

Desk versions: the human's breadboard desk autosaves into `circuits/<variant>.yaml` (`placement`/`wires`, `meta.layout: desk`) and `circuits/<variant>.desk.json`; every change is a version under `.hwb/desk-history/` (gitignored). When editing a desk-pinned variant, change `parts`/`nets` and leave `placement`/`wires` in place (new parts are placed around them), then sign it: `hwb desk commit --variant <id> --message "..."` (or MCP `hwb_desk_commit`). Never delete the layout to "regenerate" it.

Scene 1 kickoff files: `spec/goals.md`, `spec/signal-chain.md`, `spec/power.md`, `spec/open-questions.md`, and `spec/benchmark.md` (reference benchmark before any BOM/parts selection).
