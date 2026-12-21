# {{project}} — agent notes

Hardware project repo (not `hardware-workbench`).

- `hwb.yaml` — build medium (`breadboard|perfboard|pcb`), desk mode (`desk: auto|skip`; `pcb` derives skip), optional `assembly` (`smd: direct|breakout|mixed`, `breakouts`), adapters, EDA git policy, visualizer path
- `circuits/<variant>.yaml` — optional `meta.build_medium` / `meta.layout` / `meta.desk` overrides and `meta.assembly` for mixed projects; a PCB-only variant skips the 3D desk and geometry LVS while its netlist stays authoritative for schematic/BOM/PCB (live schematic still drawn from the netlist; Bench is checklist-only without the desk)
- `visualization/` — optional Blender/Cycles product-visualization path (scripts/assets/renders + `visualization/manifest.yaml`); check `hwb visualization status --smoke`; sync rendered outputs with `hwb visualization sync` (see `hardware-workbench/docs/conventions/visualization.md`)
- `modules/<id>.yaml` — optional breakout/module pad → leg map + dimensions + source (`docs/conventions/modules.md`); parts can reference a carrier with `module: <id>`
- `bom/` — variant-scoped BOM store (label extra BOM rows with `kind`/`needed_qty`/`pack_size`/`used_by`; see `docs/conventions/bom.md`)
- Vocabulary: `hardware-workbench/GLOSSARY.md`
- Conventions: `hardware-workbench/docs/conventions/` (incl. `hea.md`, `bom.md`, `footprints.md`)
- Routing: `hardware-workbench/docs/agents/agent-routing.md` (section B)
- HEA reference: `hardware-workbench/docs/workbench/hea/` skills + templates + calculators; reports in `reports/hea/<variant>-electrical-audit.md` / `reports/hea/<variant>-dfm-report.md`; run `hwb hea list|status|calc|template` (or MCP `hwb_hea_status|hwb_hea_calc`) and iterate until findings are fixed or explicitly waived. HEA is advisory and never promotes to human locks.
- Footprint reporting rule: custom / verify / online / missing footprints must be reported as Markdown bullets (refs — footprint — status — required action), never prose/semicolon lists.
- Kickoff PO questions: `hardware-workbench/docs/conventions/kickoff-questionnaire.md` (short QCM rounds, pros/cons, links, recommended default; ask build medium, desk/PCB-only and SMD assembly strategy too; record answers with `hwb log decision` and update `hwb.yaml`/variant `meta`)
- Bench checklists: `reports/debug-scenarios/<id>.yaml` only (probes + `instrument: { kind: multimeter, mode }` + optional `expect`); contract `hardware-workbench/docs/conventions/workspace-files.md` (§ Debug scenarios) + `hardware-workbench/docs/conventions/bench-checklist.md`; human results in `events/bench.jsonl` with `scenario: <id>`. Do not create legacy `reports/bench-checklist-*.md`.

Skills: `hardware-workbench`, `hardware-engineering-assistant`, `hardware-datasheet`, `hardware-pin-bridge`, `hardware-bom-order`, `hardware-eda-sync`, `hardware-pcb-layout`, `hardware-product-visualization`, `bredbord-visualization`.

Commands: `hwb validate`, `hwb status`, `hwb prime`, `hwb context`, `hwb variant new`, `hwb bom migrate`, `hwb bom new-revision/export/import`, `hwb bom diff`, `hwb order attach`, `hwb bredbord audit`, `hwb schematic plan/emit/explain`, `hwb pcb plan/emit/export-sync`, `hwb footprints check`, `hwb hea list/status/calc/template`, `hwb datasheet fetch/extract`, `hwb adapter kicad-import`, `hwb visualization status/sync`, `hwb log decision/session`.

Auto-logging: successful mutating project CLI/MCP write actions (`bom new-revision/export/import/migrate`, `variant new`, `order attach`, `bredbord audit` report write, `pcb export-sync` non-dry-run, `adapter kicad-import` with `--out`/`out`, `datasheet fetch/extract`, `project new`, `file write`, `desk commit/restore/label`) append one schema-valid `tool.run` event to `events/tool.jsonl` with inputs, artifact paths + sha256, and exit status. Read-only commands and dry-runs do not log; `hwb log` / `hwb_log` append `decisions/log.jsonl` or `events/session.jsonl` (default `by: agent`) and do not self-log a tool event. Keep `hwb validate` clean after writes.

MCP (`hardware-workbench`): circuit tools (`circuits_list`, `circuit_read`, `circuit_write`, `netlist_lvs`, `netlist_compile`) + project read/analyze + project authoring (`hwb_project_file_read/write`, `hwb_sim_probe`, variant/BOM/order/datasheet/audit/export/desk tools) + event logging (`hwb_log`); every tool returns structuredContent. The generated tool inventory lives in the workbench repo at `docs/workbench/mcp-tools.md` (`npm run hwb -- ops`), and human-only locks/gates stay human.

BOM revisions are variant-scoped (`bom/variants/<variant>/current.yaml` + `versions/`); legacy `bom/versions/` is migrated automatically (or with `hwb bom migrate`). Each revision records `variant`; exports live under `bom/variants/<variant>/exports/` and orders record `variant` + `bom_revision`. Designing/editing a PCB changes the variant BOM: make a new revision (`hwb bom new-revision --variant <id> --reason ...`) and link it in `eda/manifest.yaml` (`variants.<id>.schematic.bom_revision` / `pcb.bom_revision`); never edit old revisions.

Desk versions: the human's breadboard desk autosaves into `circuits/<variant>.yaml` (`placement`/`wires`, `meta.layout: desk`) and `circuits/<variant>.desk.json`; every change is a version under `.hwb/desk-history/` (gitignored). When editing a desk-pinned variant, change `parts`/`nets` and leave `placement`/`wires` in place (new parts are placed around them), then sign it: `hwb desk commit --variant <id> --message "..."` (or MCP `hwb_desk_commit`). Never delete the layout to "regenerate" it.

Scene 1 kickoff files: `spec/goals.md`, `spec/signal-chain.md`, `spec/power.md`, `spec/open-questions.md`, and `spec/benchmark.md` (reference benchmark before any BOM/parts selection).
