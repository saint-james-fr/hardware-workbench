# Hardware Workbench MCP tool inventory

Generated from `src/harness/operations` — **53 operations** (31 read-only, 22 write/workflow).

Every tool returns `structuredContent` (`{ ok, ...payload }`) plus text; pass `json: true` where supported for pretty JSON text. Mutating project writes auto-log one `tool.run` event with artifact paths + sha256 (dry-runs and read-only calls do not); repo-level circuit tools have no linked project event stream.

| Tool | Mode | CLI | Description |
| --- | --- | --- | --- |
| `circuits_list` | read | `hwb circuit list` | List YAML circuit files in circuits/ |
| `circuit_read` | read | `hwb circuit read` | Read a netlist YAML file under circuits/ or agent-out/ (repo-relative) |
| `circuit_write` | write | `hwb circuit write` | Write netlist YAML under circuits/ or agent-out/ (overwrites an existing file in those dirs). A file whose layout a human arranged on the desk (meta.layout: desk) keeps its placement/wires: edit parts/nets and leave those sections in place (new parts are placed around them on load); dropping them needs layoutReset: true. |
| `netlist_lvs` | read | `hwb circuit lvs` | Run LVS on a netlist (yaml text or repo-relative path under circuits/ or agent-out/) |
| `netlist_compile` | write | `hwb circuit compile` | Compile a netlist to bredbord CircuitDoc JSON. Always writes desk JSON to deskJsonPath or spills to agent-out/ and returns the path + summary (never the full JSON inline). |
| `hwb_parts` | read | `parts` | List supported YAML part types, desk DIP ids, desk palette parts and simulator-model availability (read-only) |
| `hwb_validate` | read | `validate` | Validate a hardware project directory with hwb conventions (read-only) |
| `hwb_context` | read | `context` | Return the cold-agent resume pack for a hardware project (read-only) |
| `hwb_status` | read | `status` | Show hardware project gates, needs-you items, and next step (read-only) |
| `hwb_prime` | read | `prime` | Session primer for a hardware project: reviewed skills + gates/next state (read-only) |
| `hwb_desk_history` | read | `hwb desk history` | Version history of a project variant desk (Google-Docs style: every desk autosave, agent commit, direct file edit and restore), newest first (read-only) |
| `hwb_desk_commit` | write (non-destructive) | `hwb desk commit` | After editing circuits/<variant>.yaml in a project, sign the current file as an agent version with what you changed (shows in the desk History as "Agent"; the open desk takes it in live and Ctrl+Z can undo it) |
| `hwb_desk_restore` | write | `hwb desk restore` | Restore a desk history version as a new current version without losing history |
| `hwb_desk_label` | write (non-destructive) | `hwb desk label` | Name (or un-name with an empty label) a desk history version |
| `hwb_project_new` | write | `hwb project new` | Scaffold a new full HWB project directory from the template (build medium, schematic/pcb adapters, eda git policy, verification mode, starter variant name and author identity options; workspace UI scaffold applies workspace settings defaults) |
| `hwb_log` | write | `hwb log` | Append a schema-valid decision (stream decision → decisions/log.jsonl) or session event (stream session → events/session.jsonl); defaults by: agent and returns the JSON event (does not self-log a tool event) |
| `hwb_project_file_read` | read | `hwb file read` | Read a text file inside a linked hardware project (project-relative path; read-only). Use project-file-write for spec/notes/bench-scenario/circuit authoring. |
| `hwb_project_file_write` | write | `hwb file write` | Write a project text file under spec/, circuits/, notes/notes.md, or reports/debug-scenarios/ (project-relative; safe-path checked; desk-pinned circuit layouts are preserved unless layoutReset is true). Auto-logs a tool.run event. |
| `hwb_bom_new_revision` | write | `hwb bom new-revision` | Create a new BOM revision for a variant copied from that variant current/--from (or empty items on first revision) and update bom/variants/<variant>/current.yaml |
| `hwb_variant_new` | write | `hwb variant new` | Create a new circuit variant (circuits/<id>.yaml + its variant-scoped BOM namespace) |
| `hwb_bom_diff` | read | `hwb bom diff` | Diff two BOM revisions (per-ref added/removed/changed fields) |
| `hwb_bom_export` | write | `hwb bom export` | Export an immutable DigiKey or JLCPCB fab-only CSV from a variant BOM revision (writes bom/variants/<variant>/exports/) |
| `hwb_bom_import` | write | `hwb bom import` | Normalize a supplier BOM/SBOM CSV or JSON into a new source:import BOM revision with warnings |
| `hwb_order_attach` | write | `hwb order attach` | Attach order files under orders/<id>/ and write a traceable index.yaml |
| `hwb_bredbord_audit` | write | `hwb bredbord audit` | Build (and normally archive) a structured bredbord audit report for a project |
| `hwb_bom_migrate` | write | `hwb bom migrate` | Migrate a legacy project-level BOM store into variant-scoped bom/variants/<variant>/ |
| `hwb_schematic_plan` | read | `hwb schematic plan` | Read spec/schematic-plan.md for a project (read-only) |
| `hwb_schematic_emit` | read | `hwb schematic emit` | Report adapter/project/index/manifest readiness for schematic emit (read-only wrapper) |
| `hwb_schematic_explain` | read | `hwb schematic explain` | File-based schematic explain over circuits/locks/datasheets with citations (read-only) |
| `hwb_pcb_plan` | read | `hwb pcb plan` | Read spec/pcb-plan.md for a project (read-only) |
| `hwb_pcb_emit` | read | `hwb pcb emit` | Report schematic gate, PCB document, and fab-export readiness (read-only) |
| `hwb_pcb_fab_check` | read | `hwb pcb fab-check` | Fail-closed KiCad fabrication gate: netlist/PCB/faceplate/firmware/bundle checks against spec/fab-constraints/<variant>.yaml (read-only) |
| `hwb_pcb_export_sync` | write | `hwb pcb export-sync` | Copy EDA export files into pcb/versions/<revision>/ and append hashed export rows to eda/manifest.yaml (KiCad fab files are refused while pcb fab-check fails) |
| `hwb_footprints_check` | read | `hwb footprints check` | Validate spec/footprint-assignments.yaml against a variant circuit and effective EDA adapter (read-only) |
| `hwb_adapter_list` | read | `hwb adapter list` | List EDA, visualization and enclosure adapter capabilities/matrices (read-only) |
| `hwb_adapter_kicad_import` | write | `hwb adapter kicad-import` | Parse a KiCad/SKiDL .net and optionally write a bredbord circuit YAML under the project (writes circuits/ only). Reports warnings, unmapped refs, and allowUnmapped parity with the CLI. |
| `hwb_datasheet_fetch` | write | `hwb datasheet fetch` | Import or fetch a datasheet PDF + sha256 sidecar for an MPN (writes datasheets/) |
| `hwb_datasheet_extract` | write | `hwb datasheet extract` | Extract pin-table candidate rows from a datasheet PDF (pdftotext -layout) into datasheets/extracted/<MPN>.json (drafting aid; human still locks evidence) |
| `hwb_datasheet_template` | read | `hwb datasheet template` | Show normalized-datasheet extraction templates per category (expected parameters, sections, aliases, hints + skeleton; open template with gaps/extra/custom sections) |
| `hwb_datasheet_normalize` | write | `hwb datasheet normalize` | Validate and write an agent-authored normalized datasheet export (datasheets/normalized/<MPN>.json): binds the sidecar sha256, checks min/typ/max ordering and quote/page provenance (advisory; never locks or mutates locks/) |
| `hwb_datasheet_check` | read | `hwb datasheet check` | Validate project normalized datasheet export(s) under datasheets/normalized/ (read-only) |
| `hwb_model_gaps` | read | `hwb models gaps` | Analyze 3D representation gaps (specific/precision/mechanical/enclosure) and unmodelled simulation parts; suggests assets + hardware-3d-model skill (read-only) |
| `hwb_bench_verify` | read | `hwb bench verify` | Advisory debug-scenario expect-range cross-check against the headless simulator/net rules (returns checks + BENCH_SIM_MISMATCH warnings; physical human results remain authoritative) |
| `hwb_sim_probe` | read | `hwb sim probe` | Headless advisory circuit probe (DC voltage, continuity or resistance) across a project net/pin pair using the simulator and conservative net rules; physical measurements remain authoritative |
| `hwb_hea_list` | read | `hwb hea list` | List the vendored HEA reference skills, report templates and deterministic calculators (read-only) |
| `hwb_hea_status` | read | `hwb hea status` | HEA advisory reference status for a project variant: catalog of vendored skills/templates/calculators, audit report paths/status/staleness, and recommended next HEA loop (read-only) |
| `hwb_hea_calc` | read | `hwb hea calc` | Run a deterministic HEA calculator (ampacity IPC-2152, cpwg impedance, thermal-tj regulator dissipation/junction temperature); read-only advisory text |
| `hwb_hea_template` | read | `hwb hea template` | Print a vendored HEA report template (electrical-audit or dfm-report) |
| `hwb_visualization_status` | read | `hwb visualization status` | Report visualization adapter configuration, free Blender/Cycles prerequisite detection, manifest and rendered-output hashes (read-only) |
| `hwb_visualization_sync` | write | `hwb visualization sync` | Copy rendered images/videos into visualization/versions/... and append hashed export rows to visualization/manifest.yaml |
| `hwb_enclosure_status` | read | `hwb enclosure status` | Report the optional 3D-printed enclosure of a variant: adapter, spec, built revision, changed or stale files (read-only, no CAD run) |
| `hwb_enclosure_check` | read | `hwb enclosure check` | Fail-closed check of a built enclosure: re-reads the exported STEP/STL and tests clashes, clearances, plug access, assembly, screws, walls and printability against the KiCad boards and spec/enclosures/<variant>.yaml (read-only) |
| `hwb_enclosure_build` | write | `hwb enclosure build` | Build the 3D-printed parts of a variant (STEP, STL, 3MF, assembly GLB), check the exported files, and keep them as an immutable hashed revision under mechanical/ only when the check passes (else mechanical/drafts/) |
