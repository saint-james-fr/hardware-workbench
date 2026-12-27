# HWB conventions (all hardware projects)

Normative **shape** of any hardware project repo (my-project, greenfield pedals, etc.). `hwb validate` enforces the checks below.

## Harness CLI

```bash
npm run hwb -- project new ~/hardware-projects/my-pedal --name my-pedal --full [--schematic easyeda-mcp|kicad|skidl|import-only] [--pcb ...] [--git-policy track|ignore|manifest_only]
npm run hwb -- validate ~/hardware-projects/my-project
npm run hwb -- context ~/hardware-projects/my-project        # cold-agent resume pack
npm run hwb -- context ~/hardware-projects/my-project --json
npm run hwb -- datasheet fetch PT2399 --url <official-url> --project ~/hardware-projects/my-project
npm run hwb -- datasheet fetch PT2399 --file /path/PT2399.pdf --source <url> --project ~/hardware-projects/my-project
npm run hwb -- datasheet extract PT2399 --pages 3 --project ~/hardware-projects/my-project
npm run hwb -- datasheet extract PT2399 --pages 3 --dry-run --json --project ~/hardware-projects/my-project
npm run hwb -- datasheet normalize PT2399 --file draft.json --project ~/hardware-projects/my-project
npm run hwb -- datasheet check PT2399 --project ~/hardware-projects/my-project [--json]
npm run hwb -- datasheet template op-amp [--json]   # expected fields/aliases/hints/skeleton (open template)
npm run hwb -- models gaps --project ~/hardware-projects/my-project [--json]   # 3D + sim model gaps
npm run hwb -- bench verify --project ~/hardware-projects/my-project [--json]  # advisory debug-scenario expect-range simulator cross-check
npm run hwb -- log decision --project ~/hardware-projects/my-project --topic <topic> --decision <text>
npm run hwb -- log session --project ~/hardware-projects/my-project --kind <kind> --body <text>
npm run hwb -- status ~/hardware-projects/my-project              # gates + needs-you + next step
npm run hwb -- prime ~/hardware-projects/my-project               # session primer: skills + project state
npm run hwb -- bom new-revision --reason "reason" --project ~/hardware-projects/my-project   # also creates the first revision on a fresh project
npm run hwb -- bom diff <from-rev> <to-rev> --project ~/hardware-projects/my-project
npm run hwb -- bom export --vendor digikey --revision <rev> --project ~/hardware-projects/my-project
npm run hwb -- bom export --vendor jlcpcb --revision <rev> --smt-assembly off --project ~/hardware-projects/my-project
npm run hwb -- bom import --file <supplier.csv|json> --reason "reason" --project ~/hardware-projects/my-project [--dry-run]
npm run hwb -- order attach <files...> --vendor digikey --bom-revision <rev> --project ~/hardware-projects/my-project
npm run hwb -- bredbord audit --project ~/hardware-projects/my-project [--dry-run] [--json]
npm run hwb -- schematic plan --project ~/hardware-projects/my-project
npm run hwb -- schematic emit --project ~/hardware-projects/my-project       # adapter/project readiness wrapper
npm run hwb -- schematic explain --net CLK_O --ref U2 --project ~/hardware-projects/my-project
npm run hwb -- hea list|status [--variant <id>] --project ~/hardware-projects/my-project [--json]
npm run hwb -- hea calc <ampacity|cpwg|thermal-tj> [flags]
npm run hwb -- hea template <electrical-audit|dfm-report>
npm run hwb -- adapter list
npm run hwb -- visualization status --project ~/hardware-projects/my-project --smoke [--json]
npm run hwb -- visualization sync --revision <id> --file <abs>:<kind> --project ~/hardware-projects/my-project [--json]
npm run hwb -- enclosure status|build|check --variant <id> --project ~/hardware-projects/my-project [--json]   # optional 3D-printed parts
npm run hwb -- parts [--json]                      # supported YAML part types + desk palette + sim-model availability
npm run hwb -- adapter kicad-import --file board.net --mapping mapping.json --out circuits/board.yaml --project ~/hardware-projects/my-project
```

`project new` scaffolds `hwb.yaml` (with adapter/git-policy flags), empty `decisions/log.jsonl`, and Scene-1 spec templates (`goals.md`, `signal-chain.md`, `power.md`, `open-questions.md`, `benchmark.md`); the workspace Kickoff page exposes the same options prefilled from workspace Settings.

`lvs` (`npm run lvs` / MCP `netlist_lvs`) auto-places/routes **breadboard/perfboard** netlist-only YAML and runs real geometry LVS (declaration lint is merged in). Variants with `meta.layout: netlist` or `meta.desk: skip` skip geometry LVS (`LVS_DESK_SKIPPED`); see [circuit-desk.md](./circuit-desk.md). `compile` rejects parts whose YAML type/part maps to a missing desk def instead of emitting a document the desk would silently drop. `hwb parts` lists the YAML types, desk DIP ids and simulator-model availability.

`bom export` writes immutable vendor CSVs under `bom/variants/<variant>/exports/`; `bom import` normalizes a supplier CSV/JSON into a new `bom/variants/<variant>/versions/<rev>.yaml` with `source: import` and mapping warnings (`--dry-run` previews). `order attach` copies order blobs under `orders/<id>/` and writes the index manifest (`mapping.status: needs-human-check`). `schematic explain` is file-based over circuits/locks/datasheets; `schematic emit` is a thin readiness wrapper over `hwb.yaml`/`eda/manifest.yaml` (actual emit uses the configured adapter CLI/MCP).

`validate` checks `hwb.yaml` (incl. optional `visualization` adapter block/manifest hashes and optional `build_medium` ∈ `breadboard|perfboard|pcb`), required dirs, JSONL required fields/values, each `bom/variants/<variant>/current.yaml` → revision file + per-revision shape/variant/duplicate refs/items, optional BOM item extra metadata (`kind`, `needed_qty`, `order_qty`, `pack_size`, `used_by`/`for_ref`, `included_on`, `note`; `BOM_ITEM_*`, `BOM_PACK_QTY_SHORT`, `BOM_BREAKOUT_ON_PCB`), optional `modules/*.yaml` breakout records (`MODULE_*`), lock fields (including human-only `locked_by`, evidence `sha256_file` existence, ISO `locked_at`, ref present in circuit parts when circuits exist), **minimal lock↔circuit grounding (pinout covers pins used in `nets`/`unconnected` with no extra keys, MPN/package match where derivable; no pin-function↔net-name inference; `stale` stays manual)**, **stale-lock detection against datasheet sidecars (`LOCK_STALE_DATASHEET` fetched_at newer than locked_at; `LOCK_STALE_EVIDENCE` digest mismatch)**, **circuit netlist sanity (`CIRCUIT_PIN_UNKNOWN_PART`, `CIRCUIT_PIN_MULTI_NET`, `CIRCUIT_UNCONNECTED_UNKNOWN_PART`, `CIRCUIT_PIN_CONNECTED_AND_UNCONNECTED`)**, datasheet sidecars (`datasheets/*.sha256.json` shape + on-disk PDF hash when present), **normalized datasheet exports (`datasheets/normalized/<MPN>.json`: schema, sidecar digest staleness, numeric value↔quote tokens, category-template completeness with explicit gaps, min/typ/max ordering, recommended-vs-absolute-max bounds, quote/page verification — advisory, never locks; see [datasheets.md](./datasheets.md))**, EDA manifest consistency + export manifest hashes/paths + variant BOM-link checks (`EDA_BOM_REVISION_INVALID`/`EDA_BOM_REVISION_MISSING`/`EDA_BOM_REVISION_STALE`), HEA advisory report status (in `context`/`status`/`hea status`/schematic+pcb emit), warns when no `spec/*benchmark*.md` reference pass exists, and flags dead markdown/BOM links (`DOC_LINK_MISSING`, `BOM_LINK_MISSING`) until their targets are created. JSON Schema sources live in [schemas/](./schemas/README.md). Run it before compile/LVS; full pinout-vs-netlist/LVS equivalence remains a thin-vertical follow-up.

## Doc index

| Doc | Topic |
| --- | --- |
| [hwb-yaml.md](./hwb-yaml.md) | Project manifest, required keys, **EDA git policy** (`track` \| `ignore` \| `manifest_only`) |
| [jsonl-events.md](./jsonl-events.md) | Required fields per `decisions/` / `events/` stream |
| [bom.md](./bom.md) | Variant-scoped YAML BOM revisions (`bom/variants/<variant>/current.yaml`), migration, build medium, labeled extra BOM rows (breakout/module/socket/board/...) |
| [modules.md](./modules.md) | Optional `modules/<id>.yaml` breakout/module records (pad → leg map, dimensions, source, `bom_ref`) |
| [benchmark.md](./benchmark.md) | **Reference/parts benchmark before BOM** (named designs, trade-offs, sourcing) |
| [locks.md](./locks.md) | One YAML per ref |
| [datasheets.md](./datasheets.md) | Datasheet pipeline: fetch/hash, pin-table extract, agent-authored normalized export schema + per-category checklists, validation codes |
| [eda-storage.md](./eda-storage.md) | `.eprj3` in git vs ignored + `eda/manifest.yaml` + **net-label-only schematic wiring** |
| [templates/project/](./templates/project/) | Copyable tree |
| [adapters.md](./adapters.md) | Pluggable EDA adapters (EasyEDA PROOF / KiCad-SKiDL PRODUCT / import-only) |
| [3d-models.md](./3d-models.md) | Project 3D assets (`assets/parts/*.glb` + manifest), model gaps, `hardware-3d-model` skill |
| [panel-faceplate.md](./panel-faceplate.md) | Mandatory datasheet stack-up proof for through-panel components + front-panel symmetry/alignment review checklist |
| [visualization.md](./visualization.md) | Optional headless Blender/Cycles product-visualization adapter (`visualization` in `hwb.yaml`, `hwb visualization status/sync`, hashed renders, pre-requirements) |
| [enclosure.md](./enclosure.md) | Optional 3D-printed case, tray or stand of one variant (`enclosure` in `hwb.yaml`, `spec/enclosures/<variant>.yaml`, `hwb enclosure status/build/check`) |
| [bench-checklist.md](./bench-checklist.md) | Bench debug scenarios (`reports/debug-scenarios/*.yaml`), expectations, validation codes, advisory simulator cross-check |
| [circuit-desk.md](./circuit-desk.md) | When bredbord desk / geometry LVS is required vs skipped (`meta.layout: netlist`, `meta.desk: skip`) |
| [fab-check.md](./fab-check.md) | Mandatory gate before a KiCad board order: datasheet constraints (`spec/fab-constraints/<variant>.yaml`), codes, independent evidence rule (`hwb pcb fab-check`) |
| [footprints.md](./footprints.md) | Per-EDA footprint readiness manifest (`spec/footprint-assignments.yaml`, `hwb footprints check`) |
| [hea.md](./hea.md) | HEA reference audit workflow, `reports/hea/` reports, CLI/MCP (`hwb hea ...`, `hwb_hea_*`) |
| [verification-policy.md](./verification-policy.md) | PO verification modes: full bench measurements vs desk/datasheet-analysis verification |
| [kickoff-questionnaire.md](./kickoff-questionnaire.md) | Scene-1 PO question format (short QCM rounds with pros/cons/links/recommendations), Round 1/2 banks, answer consequence map, recording procedure |

## PO decisions (delegated)

| # | Topic | Choice |
| --- | --- | --- |
| 4 | `hwb.yaml` strictness | **Commented template + required keys** now; JSON Schema in first `hwb validate` slice (`schemas/`) |
| 5 | JSONL | **Required keys documented** per stream (not full Schema yet) |
| 6 | BOM | **YAML** `bom/variants/<variant>/versions/` + `current.yaml` |
| 7 | EasyEDA tree | **User chooses** via `eda.git_policy`; default **`ignore`** + manifest in git; use **`track`** for PROOF snapshots |
| 8 | Locks | **One file per ref** (`locks/<ref>-<mpn>.yaml`) |
| 9 | Work tracking | File-based: roadmap + `docs/plans/`; **no** GitHub Issues tracker or triage labels |
| 10 | Workspace project defaults | Stored in `.hwb/workspace-settings.json`; editable in workspace Settings and prefilled on New project (`projectRoots`, `adapters`, `edaGitPolicy`, `verificationMode`, `defaultVariantName`, `authorName`, `gateStrictness`, `tools`, `retention`) |
| 11 | Verification modes | PO choice per project: physical bench measurements can be waived; datasheet-analysis review (pinout/package/evidence quote) + human lock remain required (see [verification-policy.md](./verification-policy.md)) |

## Principles

1. Git tracks intent, trace, YAML, JSONL, locks, manifests, `circuits/*.yaml`. Use the [kickoff questionnaire](./kickoff-questionnaire.md) for Scene-1 PO decisions: short numbered rounds, QCM tables with pros/cons and example links, a recommended default with reason, then log answers as decisions.
2. Bulky blobs on disk under known dirs; gitignore + **scan** + hashes in `events/tool.jsonl`.
3. Directory shells: `.gitkeep` until scene fills them.
4. One schematic+PCB adapter pair per project in `hwb.yaml`; never force one EDA across projects ([adapters.md](./adapters.md)). Product visualization is a separate optional adapter (`none` default / `blender`; [visualization.md](./visualization.md)), and so are 3D-printed parts (`none` default / `build123d`; [enclosure.md](./enclosure.md)).
5. **Benchmark before BOM**: named reference designs + part trade-offs in `spec/circuit-benchmark.md`; never pick generic placeholders by default, especially when the PO asks for “best/exceptional” (even for cheap parts).
6. **Net labels always**: wire schematics with named nets/net labels (short pin stubs / flags), never long point-to-point wire runs; one canonical net name matching the YAML netlist (PO decision).
7. **No dead links**: relative markdown links and BOM `links` must point at existing files (or public URLs/anchors); missing targets are rendered as plain text in the app and flagged by `hwb validate` until the agent creates them. Project-file links in the app use the project content endpoint, never guessed paths.
8. **3D models are agent-suggested + non-blocking**: generic shared ICs/passives use catalog models; specific/precision/mechanical/enclosure gaps are reported by `hwb models gaps`/`hwb bredbord audit` and pursued by an agent via the `hardware-3d-model` skill (`assets/parts/<ref>.glb` + manifest with traceable dims/source/license); human validates precision fit — no in-app mesh pipeline.
9. **Build medium drives extras**: declare `build_medium` (`breadboard|perfboard|pcb`) when known; on breadboard/perfboard label BOM-only extras (breakout/module/socket/header/board/mechanical/consumable) with `kind`/`needed_qty`/`pack_size`/`used_by` and record breakout pad→leg maps in `modules/<id>.yaml`; PCB builds use SMD footprints directly (no breakout rows).

## Workspace scan

| In git | Often gitignored | Indexed |
| --- | --- | --- |
| `bom/variants/<variant>/versions/*.yaml`, `bom/variants/<variant>/current.yaml` | — | git |
| `bom/variants/<variant>/exports/*.csv` | optional | scan + tool log |
| `datasheets/*.sha256.json`, `datasheets/normalized/*.json` | `datasheets/*.pdf` | scan |
| `orders/index.yaml` | order PDFs/CSVs | scan |
| `eda/manifest.yaml` | `eda/<name>/` folder project when `git_policy: ignore` | scan + MCP logs |
| `circuits/*.yaml` | — | git |
| `modules/*.yaml` (optional breakout/module pad maps) | — | git |
| `decisions/`, `events/*.jsonl` | — | git |

## Related

- `GLOSSARY.md`
- `docs/agents/agent-routing.md`
- `docs/workbench/product-definition.md`
