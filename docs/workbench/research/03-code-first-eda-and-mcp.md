---
date: 2026-12-17
lane: "03 — code-first EDA and EDA agent surfaces (MCP servers, CLIs, intermediate representations)"
repos_inspected: 11
repos_inspected_note: "Source-level reads of 11 repos (atopile, tscircuit, tscircuit/circuit-json, tscircuit/props, skidl, circuit-synth, mixelpixx/KiCAD-MCP-Server, lamaalrajih/kicad-mcp, oaslananka/kicad-mcp-pro, INTI-CMNB/KiBot, easyeda/easyeda-api-skill). README/skill-level reads of 3 more (JITx-Inc/jitx-skills, fiumaralabs/pcb-routing-benchmark, cHemingway/llm_circuitgen_tests)."
resources_read: 12
method: "Shallow clones in /tmp/hw-bench (read only, nothing installed or executed), gh api for metadata and single files, web fetch for docs. All dates are from GitHub/PyPI/doc pages on 2026-12-17."
---

# Code-first EDA and EDA agent surfaces

## TL;DR for the Workbench

No tool inspected models the thing that burned the Clocker parts: a chip in one package (TLP2355, SO-6) mounted on an adapter with a different package (BOB-13655, SOIC-8 pads to DIP-8 legs), with a pin map that has to be justified against a datasheet. Every tool has a two-level model at best: a logical pin/port and a footprint pad, joined by name/number equality (KiCad, SKiDL, circuit-synth), by explicit maps (JITX `PadMapping`, atopile `signal X ~ pin N`), or by string hints (tscircuit `port_hints`). The best existing checks only compare pin-number sets against pad-number sets (kicad-mcp-pro `lib_verify_component_contract`), which would pass a wrong-but-complete map. Two pieces are worth copying directly: JITX's agent skill rule "never write pad assignments from memory; cite the datasheet table or figure per claim", and kicad-mcp-pro's experimental evidence schema (facts are `cited` with document sha256 and location, or explicitly `unknown`/`conflicting`). On the agent surface, the mature pattern is now clear: small default tool profiles that are read-only, a default-deny allowlist for writes, and a plan → preview → apply → verify → rollback cycle with checkpoints. For the Workbench this means: own a small IR with three pin layers (chip function pin, package pad, adapter/board leg) plus a provenance record per mapping, treat KiCad (via `kicad-cli` for headless checks) and EasyEDA Pro (via its built-in CLI/MCP) as pluggable adapters that import/export and verify, and never let an adapter be the place where a pin map is invented.

## Repos

| Repo | What it is | Language | License | Last activity (default branch) |
|---|---|---|---|---|
| [atopile/atopile](https://github.com/atopile/atopile) | `.ato` circuit language + compiler + solver; layout in KiCad | Python, Zig | MIT | last main commit 2026-03-11 (`619eda7`); PyPI latest 0.15.9 (2026-09-12) |
| [tscircuit/tscircuit](https://github.com/tscircuit/tscircuit) + [circuit-json](https://github.com/tscircuit/circuit-json) + [props](https://github.com/tscircuit/props) | React/TSX for circuits; Circuit JSON IR; component prop schemas | TypeScript | MIT / ISC / MIT | all pushed 2026-12-17 (tscircuit v0.0.3369, circuit-json v0.0.573) |
| [devbisme/skidl](https://github.com/devbisme/skidl) | Python netlist DSL over KiCad libraries | Python | MIT | 2026-11-07; v3.0.0 (2026-10-16) |
| [circuit-synth/circuit-synth](https://github.com/circuit-synth/circuit-synth) | Python circuits + KiCad round-trip + Claude Code agents | Python | MIT | 2026-03-08; PyPI 0.12.1 |
| [mixelpixx/KiCAD-MCP-Server](https://github.com/mixelpixx/KiCAD-MCP-Server) | Large KiCad MCP server (264 tools) | TypeScript + Python | MIT | 2026-12-16; v2.10.0 |
| [lamaalrajih/kicad-mcp](https://github.com/lamaalrajih/kicad-mcp) | Small analysis-only KiCad MCP server (18 tools) | Python | MIT | 2025-10-17 (stale) |
| [oaslananka/kicad-mcp-pro](https://github.com/oaslananka/kicad-mcp-pro) | KiCad MCP with profiles, transactions, effect manifest | Python | AGPL-3.0 | 2026-12-17; v4.32.1 |
| [INTI-CMNB/KiBot](https://github.com/INTI-CMNB/KiBot) | YAML-driven KiCad CI: preflights + 65 outputs | Python | AGPL-3.0 | master 2026-11-13; PyPI 1.9.1 |
| [easyeda/easyeda-api-skill](https://github.com/easyeda/easyeda-api-skill) | Agent skill + WS bridge for EasyEDA Pro extension API | JavaScript | none on GitHub API; SKILL.md says MIT | 2026-12-14; skill v1.1.105 |

### atopile

How it is built:
- `.ato` source compiles into a typed graph (Zig core under `src/faebryk/core/zig/`, Python node classes in `src/faebryk/library/`, 102 files). The build is a list of registered steps in `src/atopile/build_steps.py`: `init-build-context` → `instantiate-app` → `post-instantiation-graph-check` → `post-instantiation-setup` → `post-instantiation-design-check` → `load-pcb` → `picker` → `prepare-nets` → `post-solve-checks` → `update-pcb` → `post-pcb-checks` → artifacts (`bom`, `glb`, `step`, `mfg-data`, `manifest`, `variable-report`, `power-tree`, `datasheets`).
- Pin model: `src/faebryk/library/Lead.py` says "A lead is the connection from a component package to the footprint pad". `is_lead.find_matching_pad()` matches lead name to pad name by default, or by regex (`can_attach_to_pad_by_name`), or to any free pad (`can_attach_to_any_pad`); no match raises `LeadPadMatchException`.
- Generated part files carry provenance as traits. Example `examples/i2c/parts/Texas_Instruments_TCA9548APWR/Texas_Instruments_TCA9548APWR.ato`:
  - `is_auto_generated<system="ato_part", source="easyeda:C130026", date=..., checksum=...>` ("If you want to manually change it, remove the trait")
  - `is_atomic_part<manufacturer, partnumber, footprint=*.kicad_mod, symbol=*.kicad_sym, model=*.step>` with all three files vendored next to the `.ato`
  - `has_part_picked::by_supplier<supplier_id="lcsc", supplier_partno="C130026">`
  - `has_datasheet_defined<datasheet="https://lcsc.com/datasheet/...C130026.pdf">`
  - pins as `signal SDA ~ pin 23`. The pin map comes from the EasyEDA/LCSC symbol, not from a datasheet check.
- Value assertions solved by a constraint solver (`examples/equations/*.ato`): `assert my_vdiv.output.reference.voltage within 3.3V +/- 10%`.
- Custom checks: `src/faebryk/library/implements_design_check.py` with stages `POST_INSTANTIATION_GRAPH_CHECK`, `..._SETUP`, `..._DESIGN_CHECK`, `POST_SOLVE`, `POST_PCB`.
- Drift guard: in `update_pcb` (`build_steps.py` ~line 703), `config.build.frozen` compares the original and regenerated `.kicad_pcb` (UUID-insensitive) and fails with "Built as frozen, but layout changed", writing `.original.kicad_pcb` and `.updated.kicad_pcb`.
- MCP: `src/atopile/mcp/` (FastMCP, stdio or streamable HTTP), launched by a hidden `ato mcp` command (`src/atopile/cli/cli.py:215`). 9 tools: `build_project`, `search_and_install_jlcpcb_part`, `install_package`, `verify_package`, `inspect_library_module_or_interface`, `get_library_modules_or_interfaces`, `inspect_package`, `find_packages`, `find_project_from_filepath`. No read-only profile; `build_project` returns a Python traceback string as `logs`.
- Status: main has no commits since 2026-03-11, PyPI stops at 0.15.9, and docs.atopile.io now says "The docs live in the editor now" and shows a different syntax (`.Blinky: @type { ... }`, `&=`). One benchmark README calls the open CLI line "effectively end-of-life" and points to a 0.16 enterprise product (unverified beyond those two pages).

Steal: lead/pad as separate objects with explicit matching rules; `is_auto_generated` with source, date and checksum on generated part files; vendoring symbol/footprint/3D next to the part; frozen-layout CI check; staged design checks; a `datasheets` build artifact.

Avoid: depending on atopile as a runtime adapter (open line stalled, language changing); coarse MCP tools that return tracebacks instead of structured findings.

### tscircuit (tscircuit, circuit-json, props)

How it is built:
- Code is TSX (`<chip>`, `<resistor>`, `<trace from="R1.pin2" to="net.OUT"/>`); `@tscircuit/core` turns it into Circuit JSON; `tsci build` writes `circuit.json`.
- Circuit JSON (`tscircuit/circuit-json/src/`) is a flat array of typed, zod-validated elements grouped by domain folder: `source/`, `schematic/`, `pcb/`, `cad/`, `simulation/`, `drawing/`, `datasheet/`, `system_block/`. Errors and warnings are elements in the same array (`source/source_pin_must_be_connected_error.ts`, `pcb/pcb_courtyard_overlap_error.ts`, `source/source_component_pins_underspecified_warning.ts`).
- Logical pin: `source/source_port.ts` has `name`, `pin_number`, `port_hints[]`, `source_component_id`, merged with `properties/source_pin_attributes.ts` (typed flags: `is_input`, `must_be_connected`, `provides_power`, `requires_voltage`, `do_not_connect`, `needs_external_pullup`, `should_have_decoupling_capacitor`, ...).
- Component: `source/base/source_component_base.ts` has `manufacturer_part_number`, `supplier_part_numbers`, `are_pins_interchangeable`, `internally_connected_source_port_ids`.
- Datasheet link: `source/source_datasheet.ts` = `{manufacturer_part_number, datasheet_pdf_urls[]}`. Separate `datasheet/` family (`datasheet_block_pin`, `datasheet_block_pinout` with `view: top|bottom`, `outline: dip|small_outline`) is for *authoring* datasheets as output (`docs/authored-datasheets.md`), not for ingesting vendor ones.
- Physical side: `pcb/pcb_port.ts` points at `source_port_id` with x/y/layers; `pcb_smtpad` and `pcb_plated_hole` carry `port_hints[]` and an optional `pcb_port_id`. Pads attach to ports by hint strings such as `"pin1"`.
- Props (`tscircuit/props lib/components/`): `chip.ts` has `pinLabels`, `pcbPinLabels`, `internallyConnectedPins`, `externallyConnectedPins`, `noConnect`, `pinCompatibleVariants`; `datasheetUrl` sits in `lib/common/layout.ts`. `mountedboard.ts` is the closest thing to a breakout board: a daughterboard with `pinLabels`, `mountOrientation: faceDown|faceUp`, `boardToBoardDistance`. `breakout.ts` is a PCB routing fanout region, not a breakout board. `stampboard.ts` models castellated modules. No breadboard/perfboard concept.
- Agent surface: a skill, not an MCP server (`npx skills add tscircuit/skill`; repo pushed 2026-12-15). CLI: `tsci build`, `tsci check netlist|placement|routing` ("under development"), `tsci check pcb-style` (exit 1 on issues), `tsci export -f kicad_sch|kicad_pcb|readable-netlist|specctra-dsn|...`, `tsci build --kicad-project`, `tsci import --jlcpcb`. Footprints can be referenced as `footprint="jlcpcb:C2040"` or `"kicad:Resistor_SMD/R_0402_1005Metric"`. Only community MCP servers exist (e.g. charlielockyer-rice/tscircuit-mcp, 3 stars, last push 2025-07).

Steal: flat, typed, schema-validated JSON IR with stable ids and per-domain element families; diagnostics as first-class elements in the same document; typed pin electrical attributes; a `source_datasheet` element keyed by MPN.

Avoid: string-hint matching (`port_hints`) as the only link between logical pin and pad; assuming the KiCad export round-trips cleanly (see the routing benchmark below: 3/8 tscircuit → KiCad runs passed the KiCad gate).

### SKiDL

How it is built:
- `src/skidl/part.py` (`Part(lib, name, footprint=...)`), `net.py`, `bus.py`, `interface.py`; `pin.py` defines `Pin` with number, names/aliases, function (`pin_types`) and a drive/receive model (`pin_drives` IntEnum: NOCONNECT, NONE, PASSIVE, PULLUPDN, ..., PUSHPULL, POWER).
- ERC in `src/skidl/erc.py` (`dflt_circuit_erc`, `dflt_part_erc`, `dflt_net_erc`) plus user assertions: `erc_assert` = `skidlbaseobj.add_erc_assertion`, which stores a Python expression string with the caller's frame and evaluates it during `ERC()`.
- Per-KiCad-version backends: `src/skidl/tools/kicad5` … `kicad10/` (`gen_netlist.py`, `gen_pcb.py`, `gen_xml.py`, `lib.py`). In 3.0.0 schematic generation moved to a separate `schematizer` package.
- Datasheet: read from the KiCad symbol property and written to the netlist (`tools/kicad9/lib.py:163`, `gen_netlist.py:177`).
- Round trip: `netlist_to_skidl` (`src/skidl/netlist_to_skidl.py`, CLI entry in `pyproject.toml`) converts a KiCad netlist into hierarchical SKiDL code. `skidl-part-search` prints pin tables.
- Pin ↔ pad: implicit KiCad convention (symbol pin number = footprint pad number). No adapter concept.
- In the llm_circuitgen_tests run, "SKiDL's schematic generator mis-connects nets on this design, so the schematic is drawn by a script and checked against the netlist."

Steal: pin electrical type + drive levels for ERC; string assertions with file/line capture (Clocker's `checks.py` already follows this idea); netlist → code converter for brownfield import.

Avoid: trusting generated schematics as source of truth; relying on implicit pin-number = pad-number for adapters.

### circuit-synth

How it is built:
- `src/circuit_synth/core/`: `component.py` (has a `datasheet` field), `pin.py` (`num`, `name`, `func`, `unit`), `circuit.py` (`to_dict` emits `{components, nets: {name: [{component, pin: {number, name, type}}]}}`).
- `src/circuit_synth/kicad/canonical.py`: canonical connection tuples `(component_index, pin, net_name, "symbol:value")` used to match Python circuits against KiCad schematics.
- `src/circuit_synth/core/source_ref_rewriter.py`: after KiCad annotates `R` → `R1`, rewrites the Python source file in place with line-based regex replacement.
- Claude integration: `.claude/agents/*.md` personas (circuit-architect, jlc-parts-finder, stm32-mcu-finder, dfm-agent, ...), `.claude/mcp_settings.json` with an empty `"mcpServers": {}`, `.claude/hooks/dangerous_command_blocker.py`. Git submodules pull in lamaalrajih/kicad-mcp, atopile, modm-devices and the Digi-Key KiCad library.
- Repo root has many status files (`BOM_AUDIT_*.md`, `ESP32_CONTRACT_FIXES.md` listing open bugs such as duplicate labels on one pin).

Steal: a canonical connection form for diffing two netlists from different tools.

Avoid: regex rewriting of user source; agent personas without deterministic checks behind them; the project has had no commits since 2026-03-08.

### mixelpixx/KiCAD-MCP-Server

How it is built:
- TypeScript MCP front end (`src/tools/*.ts`, 264 unique tool names) calls a Python process (`python/kicad_interface.py`, `python/commands/*.py`). Backend choice in `python/kicad_api/factory.py`: IPC first, SWIG fallback (`KICAD_BACKEND=ipc|swig|auto`). Exports use `kicad-cli`. Schematic edits are text/S-expression edits (`sexpdata`, `kicad-skip`); several modules note they use raw text manipulation "to avoid skip-library-induced schematic corruption" (`python/commands/datasheet_manager.py`, `dynamic_symbol_loader.py`).
- Operating modes (`src/tools/operating-mode.ts`): `KICAD_MCP_OPERATING_MODE=write` (default) | `readonly` | `manufacturing`. Readonly is a default-deny allowlist (`READ_ONLY_TOOLS`), not name prefixes; an unrecognised value fails closed to readonly; disallowed tools are hidden from `tools/list`.
- Toolboxes (`src/tools/toolboxes.ts`): `KICAD_MCP_TOOLBOXES=core` exposes 37 tools and lets the agent open categories. Notes from the source: VS Code Copilot stops at 128 tools; Claude Code can call newly opened tools only from the next user message; Claude Desktop ignores `tools/list_changed` until restart.
- `src/tools/router.ts`: an earlier single `execute_tool` gateway was removed because "indirect execution made the model hallucinate tool schemas"; a test (`tests-ts/no-stale-tool-references.test.ts`) enforces it stays gone.
- Datasheets: `enrich_datasheets` fills empty `Datasheet` fields with `https://www.lcsc.com/datasheet/<LCSC#>.pdf` from the `LCSC` property (`dry_run` supported); `get_datasheet_url`.
- Pins: `list_symbol_pins`, `batch_list_symbol_pins`, `get_component_pads`, `get_schematic_pin_locations`, `set_symbol_pin_type`. No adapter/breakout model.
- v2.10 changelog: "Board commands with no IPC route are refused while KiCad owns the board, instead of reporting success on a copy KiCad never shows"; `sync_schematic_to_board` has `dryRun`.
- Roadmap: from 2027-01-01 targets KiCad 11 and drops SWIG for IPC + `kicad-cli`. A closed-source Rust spin-off, Konnect-EDA (228 tools in 21 toolsets), is advertised in the README.

Steal: default-deny read-only allowlist with fail-closed parsing; hide tools rather than fail them; category toolboxes; refuse writes when the GUI owns the file; `dryRun` on sync.

Avoid: a 264-tool flat surface with write as default; patching S-expression text from many independent modules.

### lamaalrajih/kicad-mcp

How it is built:
- `kicad_mcp/tools/*.py`, 18 tools, all analysis: `list_projects`, `get_project_structure`, `open_project`, `validate_project`, `run_drc_check`, `get_drc_history_tool`, `extract_schematic_netlist`, `extract_project_netlist`, `analyze_schematic_connections`, `find_component_connections`, `analyze_bom`, `export_bom_csv`, `identify_circuit_patterns`, `analyze_project_circuit_patterns`, `generate_pcb_thumbnail`, `generate_project_thumbnail`, `generate_validation_report_tool`, `validate_project_boundaries_tool`.
- Netlist extraction is a regex parser over `.kicad_sch` (`kicad_mcp/utils/netlist_parser.py`, `SchematicParser`). DRC via `kicad-cli` (`utils/kicad_cli.py`). `utils/path_validator.py` restricts paths to trusted roots and KiCad extensions; `utils/secure_subprocess.py`.

Steal: a read-only analysis server is useful on its own; trusted-root path validation.

Avoid: regex parsing of KiCad files (use `kicad-cli sch export netlist`); the project has been idle since 2025-10.

### oaslananka/kicad-mcp-pro

How it is built:
- `ARCHITECTURE.md` names three channels: `kicad-cli` subprocess (exports, ERC/DRC), IPC via `kipy` (`kicad-python>=0.6,<0.10`) for the live board, and S-expression file edits (`utils/sexpr.py`, `sexpdata`). Tools carry read-only/destructive/headless metadata.
- Profiles (`docs/evidence/progressive-disclosure-profile-snapshot.json`): `default` readonly 25 tools (~2.7k tokens), `review` readonly 25, `build` write 24, `release` manufacturing 24, `expert` 398 tools (~63.5k tokens).
- `src/kicad_mcp/tool_effect_manifest.py`: per-tool contract with `effects` (read/write/create/delete), path arguments and their effects, `destructive`, `idempotent`, `supports_dry_run`, `supports_rollback`, `transaction_support`, `reviewed_source_paths`, pinned to `REVIEWED_SOURCE_SHA`.
- `src/kicad_mcp/tools/sch_transaction.py`: `sch_plan_from_spec` → `sch_preview_plan` → `sch_apply_plan` (file checkpoint + atomic `transactional_write`) → `sch_verify_plan` (connectivity + ERC) → `sch_rollback_plan`. Plans are content-addressed files `.kicad-mcp/plans/plan_<12 hex>.json`. Git checkpoints: `vcs_commit_checkpoint`, `vcs_diff_with_checkpoint`.
- `lib_verify_component_contract` (`tools/library_component_contract.py` → `models/contract_verifier.py`): symbol pin count vs footprint pad count, pin-number set vs pad-number set (FAIL on mismatch), courtyard/fab/silk completeness, 3D model (advisory), datasheet evidence (advisory, "never auto-filled"). PASS/WARN/FAIL JSON.
- `src/kicad_mcp/library/component_evidence_draft.py` (experimental, issue #946): `ComponentSourceDocument {source_id, source_locator, revision, sha256}`; `ComponentEvidenceFact {attribute, state: cited|unknown|not_applicable|conflicting, value, citations[{source_id, location}], reason}`. Validators: `cited` needs a value and a citation; `conflicting` needs ≥2 citations and a reason and forces `review_state = needs_human_review`; there is no approved state in v0.
- `models/component_contracts.py`: seed registry of known parts with required net groups (ESP32-S3-WROOM-1, ADXL355, BME280, ...).
- `sch_get_circuit_ir` (`schematic/semantic_ir.py`): components, nets, pin roles, power rails, interfaces, without geometry.
- `docs/compatibility/capability-parity.generated.md`: 65/77 programmatic KiCad 10 capabilities driven (84.4%); 4 GUI-only with no API (interactive symbol drawing, push-and-shove routing, interactive length tuning, drawing-sheet editor). `sch_swap_pins` only records intent in `.kicad-mcp/pin_swaps.json`.
- README: "not an automated sign-off authority"; SI/PI tools are closed-form (~5–10%). About 80 `src/kicad_mcp/cloud_*.py` files implement an optional cloud connector.

Steal: small read-only default profile; machine-readable effect manifest; plan/preview/apply/verify/rollback with checkpoints; the evidence-draft schema almost verbatim; an honest parity matrix with a "GUI-only, no API" column.

Avoid: AGPL if the Workbench wants to embed code; scope creep (3,168 files, cloud); treating the pin/pad number check as proof of a correct pin map. It compares sets of numbers only, so a TLP2355-on-BOB map with the right count and wrong assignment passes.

### KiBot

How it is built:
- One YAML file drives "preflights" and "outputs". JSON schema for the config at `docs/kibot_schema.json` (1.66 MB).
- 26 preflights (`kibot/pre_*.py`): `run_erc`, `run_drc`, `erc`, `drc`, `update_xml` (with `check_pcb_parity`, refused on KiCad 8 "broken API"), `check_zone_fills`, `check_fields`, `fill_zones`, `annotate_pcb`, ...
- 65 outputs (`kibot/out_*.py`): `diff` (old/new as git refs, files or variants; red/green or stats), `download_datasheets`, `bom`, `kibom`, `kicost`, `ibom`, `netlist`, `panelize`, `navigate_results`, `gerber`, `step`, `render_3d`, ...
- Dockerfiles per KiCad major (5–10) and a GitHub Action (`action.yml`).

Steal: declarative, schema-validated job config; schematic/PCB parity as a preflight; visual diff against git refs; one pinned container per KiCad major.

Avoid: using it for design; it is post-design automation and AGPL.

### EasyEDA Pro (easyeda-api-skill + built-in CLI)

How it is built:
- Skill (`SKILL.md`, 746 lines): API reference in `references/` (120 classes, 62 enums, 70 interfaces, 19 types), `scripts/bridge-server.mjs` (HTTP/WebSocket bridge on 127.0.0.1:49620–49629), and a `run-api-gateway.eext` editor extension. `POST /execute` runs arbitrary JavaScript inside the editor as `async function(eda) { ... }`.
- Built-in CLI `easyeda-pro` (desktop client ≥ v4.1.70; online edition unsupported): `open`, `session list|close|abort`, `mode query|switch`, `invoke`, `functions`, `doc api|external|format`, `format validate`, `doctor`, and `--mcp stdio|http [--token]`. Every command returns `{ok, value, logs, durationMs}`; for `invoke`, `ok:true` "only means the JavaScript ran". MCP exposes three meta-tools (`EasyEDA-Pro.help`, `discover`, `call`) that proxy the CLI (verified locally 4.1.128 — [easyeda-mcp-spike.md](./easyeda-mcp-spike.md)).
- "The CLI opens all permissions by default, so scripted code can read and write local files and access system interfaces."
- `.eprj3` folder project: `sch/<schematic>/<page>.esch2`, `pcb/<name>.epcb2`, `panel/<name>.epan2`. One record per line: `{"type","ticket","id"}||{payload}|`. Each `.esch2` embeds its own symbols/footprints/devices as `DOCHEAD` sub-documents. Two-way sync with the editor; the doc warns not to write files while the editor has the project open ("concurrent disk edits can race the editor and corrupt the project"). `easyeda-pro format validate` checks structure, required fields and cross-references.
- Netlist: `SCH_Netlist.getNetlist(type)` and BETA `setNetlist`; `ESYS_NetlistType` = Allegro, DISA, DSNET, EasyEDA, JLCEDA, PADS (no KiCad type in the API).
- Checks: `PCB_Drc.check(strict, userInterface, verbose)`, `checkDetailed()`, `SCH_Drc.check(...)`.
- Parts: `lib_Device.search()` is fuzzy and "can return near matches or community pseudo-numbers"; `getByLcscIds()` / `searchByProperties()` for exact parts.
- Ordering: `pcb_ManufactureData.getPcbOrderUrl()`, `getComponentsOrderUrl()`, `getSmtComponentsOrderUrl()` "run silently: no dialogs, DRC check skipped, confirmation auto-passed".

Steal: uniform JSON envelope; `doc api` / `doc format` discovery so agents do not guess signatures; a format validator usable without the editor; explicit readiness barriers (`waitForPersistReady`, `waitForAllDocsConsistent`) instead of sleeps; `.eprj3` as a line-diffable export target.

Avoid: arbitrary JS as the only write path (no schema per operation, no effect metadata); trusting fuzzy part search; letting ordering skip DRC. The harness must gate order URLs behind its own checks.

## Resources

1. **EasyEDA Pro, "For AI: EasyEDA Pro Command-Line Client"** — <https://prodocs.easyeda.com/docs/cli-for-ai.md> (EasyEDA/JLC; undated, mirrors client 4.1.x; fetched 2026-12-17)
   - The installed client's `--help` and `doc` output are declared authoritative over the doc itself.
   - Prefer Source APIs (`SCH_SourcePrimitiveComponent`, `SCH_SourcePin.getGeometry`); "never compute pin coordinates yourself".
   - Four distinct readiness barriers; writes are acknowledged before netlist/DRC refresh (~1 s).
   - Rules for agents include "Keep evidence. Persist the returned JSON of each step to disk" and "never close a session the user opened".
   - Ordering APIs skip DRC; the doc says to confirm with the user before opening the order page.

2. **KiCad IPC API overview** — <https://dev-docs.kicad.org/en/apis-and-binding/ipc-api/> (KiCad devs; last modified 2026-09-17)
   - Protobuf messages over NNG on a Unix socket / named pipe; each KiCad instance is a server.
   - Requests are handled on the GUI thread, so they can time out while the user is busy; clients must retry and should use one connection.
   - Protobuf surface is stable; deprecated fields survive at least one major version.

3. **KiCad IPC API, "For Add-on Developers"** — <https://dev-docs.kicad.org/en/apis-and-binding/ipc-api/for-addon-developers/> (last modified 2026-09-19)
   - KiCad 9 and 10: IPC talks only to a running GUI, PCB editor only, no plotting/export.
   - KiCad 11 adds headless IPC through `kicad-cli`, export support, and schematic editor plugins.
   - "No plans to support a standalone library for loading and manipulating KiCad files." File-level tools will keep parsing S-expressions themselves.
   - `kicad-python` is the official binding; `EnableAPILogging=1` logs every request/response.

4. **kicad-cli reference (KiCad 9.0)** — <https://docs.kicad.org/9.0/en/cli/cli.html> (KiCad docs; undated)
   - Subcommands `fp`, `jobset`, `pcb`, `sch`, `sym`, `version`.
   - `sch erc` and `pcb drc` support `--format json` and `--exit-code-violations` (exit 5 on violations); `pcb drc --schematic-parity`.
   - `sch export netlist --format kicadsexpr|kicadxml|cadstar|orcadpcb2|spice|spicemodel|pads|allegro`.
   - `jobset run` executes a saved `.kicad_jobset` (declarative outputs inside KiCad itself).

5. **tscircuit docs (llms.txt bundle)** — <https://docs.tscircuit.com/llms.txt> (tscircuit; fetched 2026-12-17)
   - AI integration is a skill (`npx skills add tscircuit/skill`), not an MCP server.
   - `tsci build` writes Circuit JSON; `tsci check netlist|placement|routing` are marked "under development"; `tsci check pcb-style` exits 1 on issues.
   - `tsci export` targets include `kicad_sch`, `kicad_pcb`, `readable-netlist`, `specctra-dsn`; `tsci build --kicad-project`.
   - Prompting guide tells users to say "use the tscircuit skill and import from JLCPCB" so the AI uses real footprints instead of placeholders.

6. **atopile docs** — <https://docs.atopile.io/atopile/essentials/packages> (atopile; fetched 2026-12-17) and **atopile vs Flux** — <https://atopile.io/compare/flux> (atopile, "checked December 8, 2026"; vendor page)
   - The docs site now redirects into an in-browser editor; the shown syntax (`@type`, `&=`, `ELEC::Stuff::LED`) differs from `.ato` in the GitHub repo.
   - Compare page claims staged routing ("critical nets or differential pairs first, with local rip-up and retry") and cloud or on-prem hosting with Free/Pro/Max plans.
   - Version control is "plain text in Git" for the design source.

7. **JITX docs: Object Relationships, landpattern/component API, Pin Assignment** — <https://docs.jitx.com/en/latest/essentials/design/object-relationships.html> (JITX; updated 2026-12-08), <https://docs.jitx.com/en/latest/api/jitx.landpattern.html>, <https://docs.jitx.com/en/latest/essentials/design/pin_assignment.html> (updated 2026-11-20)
   - Three layers: logical Port, schematic Pin, physical Pad; `SymbolMapping` (Port↔Pin) and `PadMapping` (Port↔Pad) are explicit objects.
   - Default mapping pairs ports and pads in declaration order; once any `PadMapping` exists, every port must appear; a pad belongs to at most one port (error at translation).
   - One port may map to several pads (GND + thermal pad).
   - Pin assignment (`@provide`, `require`) keeps MCU pin choice open until routing selects physical pads.

8. **JITX agent skill `jitx-component-modeler`** — <https://github.com/JITx-Inc/jitx-skills/blob/main/skills/jitx-component-modeler/SKILL.md> (JITX; repo pushed 2026-12-16)
   - "Never write dimensions, pin labels, pad assignments or an MPN from memory." The source is the manufacturer's current datasheet; sourcing-channel data is secondary.
   - "A part fact typed into the request (pin list, package, pin count) is a claim, not a source."
   - "Never read a full datasheet PDF": save it, check it starts with `%PDF-`, extract relevant pages, cite by figure/table caption, edition and page.
   - Refuses a "silent package-variant choice when the source covers more than one"; every physical pin, NC pad and thermal pad gets its own port.
   - A completion block with per-claim citations must be filled in a file (`COMPLETION.md`); "no filled block, no 'done'".

9. **Flux docs (Chat/Agent modes, Design Verification, Route with Flux)** — <https://docs.flux.ai/reference/chat---agent-mode>, <https://docs.flux.ai/reference/design-verification>, <https://docs.flux.ai/reference/route-with-flux> (Flux; undated, read via search extract 2026-12-17)
   - Agent mode covers schematic, PCB, parts ("review part properties and datasheets"), mechanical, firmware, simulation, manufacturing and ordering.
   - "Flux asks before it changes your copper, your layout rules, or moves your parts"; each proposal lists old value, new value and a recommended default.
   - Agent runs ERC/DRC, fixes, reruns and reports remaining violations; project history allows restore.
   - Source of truth is the hosted Flux project. **Update 2026-12-18:** official Flux MCP at `https://app.flux.ai/mcp` (+ `/mcp/direct`) — [docs.flux.ai/account/flux-mcp-server](https://docs.flux.ai/account/flux-mcp-server); see [eda-adapter-landscape.md](../eda-adapter-landscape.md).

10. **Quilter docs (Quickstart, Prepare your input board file, Circuit Comprehension)** — <https://docs.quilter.ai/guides/quickstart-guide> (published 2026-11-16), <https://docs.quilter.ai/using-quilter/prepare-your-input-board-file> (2025-06-04)
    - "Quilter does layout, not schematic capture… it does not fix errors, choose footprints, or draw your board outline. Garbage in, garbage out."
    - Inputs are native KiCad/Altium/Allegro/Xpedition files; requires one closed outline, pre-loaded footprints, and a netlist that matches the schematic.
    - Anything pre-placed or pre-routed inside the outline is a fixed constraint.
    - Physics constraints are detected or declared in "Circuit Comprehension" and verified by "Physics Rule Checks".

11. **"AI PCB design tools in December 2026"** — <https://summonmade.com/guides/ai-pcb-design-tools/> (Summonmade, a vendor in the list; facts checked 2026-12-14)
    - Five kinds: AI-native editors (Flux, Cherry Blossom, Trace), AI place/route (Quilter, DeepPCB), circuits as code (tscircuit, atopile, JITX, Diode/Zener), AI schematic review against datasheets (Traceformer, AllSpice DRCY), MCP servers.
    - Datasheet-backed review is a separate product category; Traceformer says it checks "datasheet and application-level issues, not electrical rule checking".
    - Altium has an early-access MCP server (schematic only, Designer 26.5+); Siemens announced an EDA agent with MCP in March 2026; KiCad 10 release notes list no AI features.
    - "No tool on this list removes the review. Check the parts against their datasheets."

12. **Benchmarks: pcb-routing-benchmark and llm_circuitgen_tests** — <https://github.com/fiumaralabs/pcb-routing-benchmark> (created 2026-12-15), <https://github.com/cHemingway/llm_circuitgen_tests> (pushed 2026-11-12)
    - Routing benchmark (one 6-layer module, 28 runs): KiCad scripts 10/10, KiCad MCP 10/10, tscircuit → KiCad 3/8 passed "no unconnected items, no DRC errors and no schematic parity issues". Gate = `kicad-cli pcb drc --severity-all --schematic-parity --format json`. Authors caution: two attempts per configuration, AI judges.
    - Circuitgen benchmark (same brief: RP2354A + opto-isolated multimeter interface, Claude Opus 5.5): active time tscircuit 3 h 11 min, atopile 1 h 46 min, SKiDL 2 h 29 min, Konnect (KiCad MCP) 3 h 33 min, plain KiCad scripting ("Fable 5.2 + KiCad") 1 h 18 min.
    - Recurrent failure points in the notes: missing symbols/footprints had to be made by hand, a DSN export bug needed a manual fix, SKiDL's schematic generator mis-connected nets.

## Comparison

| Tool | Source of truth | IR | Pin / package model | Datasheet linkage | Headless verification | Agent surface |
|---|---|---|---|---|---|---|
| atopile | `.ato` code + `ato.yaml`; layout in GUI-owned `.kicad_pcb` | Internal typed graph (not a public file format) | Lead ↔ pad, matched by name, regex or any-free-pad; `signal X ~ pin N` in part files | URL trait on part; part files record `source="easyeda:C…"` + checksum | Assertions solved at build; staged design checks; frozen-layout diff | 9-tool MCP (hidden `ato mcp`), no read-only mode |
| tscircuit | TSX code | Circuit JSON (public, zod-validated, flat array) | `source_port` (name, pin_number) → `pcb_port` → pads via `port_hints`; `mountedboard` for daughterboards | `source_datasheet` {MPN, PDF URLs}; `datasheetUrl` prop | `tsci build`, `tsci check` (partly "under development"); diagnostics as JSON elements | Skill + CLI; no official MCP |
| SKiDL | Python code | In-memory; emits KiCad netlist/XML | Pin num/name/aliases/type/drive; pad = pin number (implicit) | Passes KiCad symbol `Datasheet` field through | Built-in ERC + `erc_assert` | None (library); used by agents as code |
| circuit-synth | Python code, bidirectional with KiCad | JSON dict {components, nets[{component, pin{number,name,type}}]}; canonical tuples | KiCad symbol pins; pad = pin number | `datasheet` field on component | ERC/FMEA modules (depth unverified) | Claude Code agents/commands; no MCP server of its own |
| mixelpixx KiCAD-MCP | KiCad files (GUI-owned) | KiCad S-expr files | KiCad symbol pins / footprint pads | Builds LCSC datasheet URL from `LCSC` field | `run_erc`, `run_drc` shell out to `kicad-cli` (`python/commands/design_rules.py`, `schematic_handlers.py`) | 264 tools; write default; readonly + manufacturing modes; toolboxes |
| lamaalrajih kicad-mcp | KiCad files | Regex-parsed schematic | KiCad pins | None | DRC via kicad-cli | 18 analysis tools |
| kicad-mcp-pro | KiCad files | KiCad files + semantic circuit IR summary | Pin-number set vs pad-number set contract check | Evidence-draft schema (cited facts + doc sha256), advisory | ERC/DRC/DFM via kicad-cli; quality gates | 5 profiles (25 read-only default … 398 expert); effect manifest; transactions |
| KiBot | KiCad files | KiCad files | n/a | `download_datasheets` output | ERC, DRC, schematic/PCB parity, diffs; Docker | CLI + YAML (no MCP) |
| EasyEDA Pro | GUI project; `.eprj3` folder mirror (two-way sync) | `.esch2`/`.epcb2` JSON-line records | Device = symbol + footprint embedded per document | Device properties (LCSC id); datasheet field not inspected (unverified) | `SCH_Drc`/`PCB_Drc` need a running desktop client; `format validate` works offline | Built-in CLI + MCP (`--mcp`), arbitrary JS via `invoke`; agent skill |
| JITX (docs only) | Python code | Internal | Port ↔ Pin (`SymbolMapping`), Port ↔ Pad (`PadMapping`), explicit and validated | Skill requires per-claim datasheet citations | Python tests (`jitx.test.TestCase`), build | Skills + CLI |

## Cross-cutting patterns

1. **Two pin layers, never three.** Every model has a logical pin (port/lead/source_port) and a physical pad, and some add a schematic pin. None has a third physical layer for "the leg the user actually plugs in" when a chip sits on an adapter. tscircuit's `mountedboard` and the stampboard are the nearest (a board with its own pin labels), but they do not record which chip pin each leg reaches. Sources: atopile `Lead.py`; circuit-json `source_port.ts`/`pcb_port.ts`; JITX object relationships; tscircuit `mountedboard.ts`.

2. **Pin ↔ pad joins are mostly implicit.** KiCad, SKiDL and circuit-synth assume pin number = pad number. tscircuit joins by hint strings. atopile joins by name or regex. Only JITX makes the map an explicit, validated object (one pad per port, all ports covered). Sources: SKiDL `tools/kicad*/`, circuit-json `pcb_plated_hole.ts`, atopile `Lead.py`, JITX landpattern docs.

3. **The strongest automated pin check is numeric.** kicad-mcp-pro compares pin-number sets to pad-number sets. That catches a missing pad, not a wrong assignment. No tool compares a mapping against datasheet pin functions. Sources: `models/contract_verifier.py`; Summonmade guide (datasheet review is a separate commercial category: Traceformer, AllSpice DRCY).

4. **Datasheet linkage is a URL field; provenance discipline is emerging in agent skills.** atopile, tscircuit, SKiDL, KiCad and mixelpixx store a datasheet URL (often constructed from an LCSC number). Real provenance (document hash, revision, page/table citation, explicit unknown/conflicting) appears only in kicad-mcp-pro's experimental evidence draft and in JITX's component-modeler skill. Sources: atopile part files; `source_datasheet.ts`; `datasheet_manager.py`; `component_evidence_draft.py`; JITX skill.

5. **Generated part data is marked as generated.** atopile stamps `is_auto_generated` with source, date and checksum and asks users to remove the trait before editing by hand. That is a cheap way to tell machine output from reviewed data. Source: atopile `examples/*/parts/*.ato`.

6. **Read-only by default, write by explicit profile.** kicad-mcp-pro defaults to 25 read-only tools; mixelpixx has a fail-closed `readonly` mode built on a reviewed allowlist; EasyEDA's CLI is the opposite (all permissions open by default). Sources: profile snapshot JSON; `operating-mode.ts`; EasyEDA CLI doc.

7. **Small tool lists beat large ones, but gateways backfire.** Clients cap tools (VS Code Copilot: 128) and large catalogs cost ~63k tokens. Toolboxes/profiles help; a single `execute_tool` gateway made models invent schemas and was removed. Sources: `toolboxes.ts`, `router.ts`, kicad-mcp-pro profile snapshot.

8. **Safe edits = plan, preview, checkpoint, apply, verify, rollback.** kicad-mcp-pro stores content-addressed plans and verifies connectivity + ERC after apply; mixelpixx adds `dryRun` and refuses writes the GUI will not see; Flux asks before changing copper and shows old/new values. Sources: `sch_transaction.py`, mixelpixx v2.10 notes, Flux routing docs.

9. **Headless verification is a CLI, not an API.** KiCad 9/10 IPC needs a running GUI and covers only the PCB editor; `kicad-cli` gives JSON ERC/DRC, exit codes and schematic parity. EasyEDA DRC needs the desktop client running; only its format validator is offline. Sources: KiCad IPC add-on doc, kicad-cli doc, EasyEDA CLI doc, routing benchmark gate.

10. **Drift detection exists but is per-tool.** atopile `frozen` builds, KiBot `update_xml.check_pcb_parity` and `diff` against git refs, `kicad-cli pcb drc --schematic-parity`, circuit-synth canonical tuples. Nothing compares netlists across tools (KiCad ↔ EasyEDA). EasyEDA's netlist API has no KiCad format. Sources: `build_steps.py`, KiBot `pre_update_xml.py`, `canonical.py`, `ESYS_NetlistType.md`.

11. **Code-first tools hand off to KiCad for layout and lose fidelity on the way back.** atopile writes `.kicad_pcb`; tscircuit exports KiCad; SKiDL emits netlists. In the routing benchmark, direct KiCad scripting/MCP passed 20/20 while tscircuit → KiCad passed 3/8. Sources: benchmark README, `tsci export` docs.

12. **Folder-of-text project formats are spreading, but the GUI still owns them.** EasyEDA `.eprj3` is diffable JSON lines with two-way sync, yet the vendor says not to write it while the editor is open. KiCad files are S-expressions, and KiCad has "no plans" for a standalone file library. Sources: EasyEDA CLI doc; KiCad IPC add-on doc.

## Implications for the Hardware Workbench

**Adapter plurality.** The tools split into four roles, and an adapter can play one or more:
- *Authoring* (code is truth): SKiDL (what Clocker uses), tscircuit, atopile/JITX.
- *EDA target* (GUI-owned files): KiCad, EasyEDA Pro.
- *Verification runner*: `kicad-cli`, KiBot, EasyEDA `format validate`/DRC, the Workbench's own LVS.
- *Sourcing*: LCSC/JLC search (EasyEDA `getByLcscIds`, atopile picker, tscircuit `jlcpcb:`).

A minimal adapter interface needs: `capabilities()` (which roles, read/write, headless or GUI-required), `import()` → common IR plus diagnostics, `export(IR)` → native files with a dry-run diff, `verify()` → structured findings (severity, rule id, subject refs) with exit-code semantics, `netlist()` in a canonical form for cross-tool diffing, and a declared effect per operation (read/write/create/delete, paths touched, rollback support), in the style of kicad-mcp-pro's effect manifest.

**What the minimal common IR needs (big picture).**
- Three physical layers per part instance, not two: the *function pin* from the datasheet (name, number, electrical type), the *package pad/lead* of the actual chip package, and the *board-facing leg/hole* the user wires (DIP leg, breadboard hole). An adapter/breakout is its own part with its own pad → leg map. The chip-on-adapter relation is a composition of two maps, so a wrong map shows up as a function mismatch at the leg, not as a missing number.
- A provenance record on every mapping and every electrical fact: source document identity (URL, revision, sha256), location (table/figure/page), and state `cited | unknown | conflicting | not_applicable` (kicad-mcp-pro's evidence draft is a good start). Generated or imported mappings carry a generator stamp (atopile's `is_auto_generated` with source and checksum) until a human reviews them.
- Typed pin attributes for ERC (SKiDL drive model, circuit-json `source_pin_attributes`), explicit `unconnected` / no-connect, and internally connected pins.
- Diagnostics as data in the same document (Circuit JSON pattern), so agents read findings without scraping logs.
- Stable ids that survive tool round-trips, plus a canonical netlist form for diffing.

**What would have caught the TLP2355/BOB-13655 incident.** A check that walks each net to the leg level and compares the *datasheet function* at that leg with the intended net role (for example, "VCC net reaches leg 8; leg 8 → BOB pad 8 → TLP2355 pin 6 = VCC per datasheet Table X"). It also needs a rule that an uncited chip→adapter map blocks the "ready to build" gate. The empty-socket test passed because it tested legs, not functions.

**Which tools to integrate first.**
1. `kicad-cli` as the headless verification adapter (ERC/DRC JSON, `--schematic-parity`, netlist export). It is stable, has exit codes, and does not need a GUI on KiCad 9/10. Pin the KiCad major per project (KiBot-style container).
2. SKiDL import (already in Clocker) through the KiCad `.net`, plus `netlist_to_skidl` for brownfield projects.
3. EasyEDA Pro through its built-in `easyeda-pro` CLI/MCP, read-heavy first (open, export netlist/BOM, DRC). Treat write and order as gated operations. Use `.eprj3` only while the editor is closed.
4. Borrow, do not depend on: kicad-mcp-pro's profile/transaction/effect-manifest design (AGPL), mixelpixx's fail-closed allowlist and toolboxes (MIT), JITX skill rules for datasheet citation.
5. Keep tscircuit's Circuit JSON as a reference for IR shape (and a possible export target), not as the core IR. It lacks the adapter layer and real datasheet provenance.

**What NOT to do.**
- Do not let any EDA adapter create pin maps. Maps come from cited datasheet data and are reviewed in the Workbench IR; adapters only translate.
- Do not ship a large flat tool catalog or a generic `execute` gateway. Expose a small read-only default and named write tools with schemas.
- Do not run arbitrary-JS or file-patch writes without a plan/preview/checkpoint and a post-write verify.
- Do not let ordering bypass the Workbench gate (EasyEDA order URLs skip DRC).
- Do not treat numeric pin/pad agreement, ERC, LVS or empty-socket tests as proof of a correct pin map.
- Do not bet on atopile's open CLI as a runtime dependency.

## Open questions

1. What does `easyeda-pro --mcp` actually list in `tools/list`? Neither the skill nor the CLI doc names the tools (needs a run of the desktop client).
2. Does EasyEDA Pro import a KiCad netlist or project headlessly? The API netlist enum has no KiCad type; the GUI import path was not checked.
3. What exactly does KiCad 11's headless IPC cover (schematic reads/writes)? The add-on doc only states it was "added for KiCad 11".
4. Is atopile 0.16 closed or cloud-only, and will the `.ato` syntax on GitHub be maintained? Only a third-party README and the docs redirect suggest a break.
5. Can datasheet pin tables be extracted reliably enough to *propose* function-pin maps with citations, or must humans enter them? JITX's skill parses vendor pin files but treats PDF drawings as page-cited manual transcription.
6. Should the adapter (breakout) be a part with its own BOM line and pad → leg map, or a "mounting" relation between two parts? tscircuit's `mountedboard` hints at the second; the incident argues for explicit composition either way.
7. How should provenance survive export to KiCad/EasyEDA, which have only a single `Datasheet` field? Possibly custom symbol fields plus a sidecar file keyed by refdes.
8. Is there value in the semantic-IR approach of kicad-mcp-pro (`sch_get_circuit_ir`) for brownfield KiCad projects, as an importer into the Workbench IR?
