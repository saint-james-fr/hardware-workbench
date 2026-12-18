# HWB conventions (all hardware projects)

Normative **shape** of any hardware project repo (tape-echo, greenfield pedals, etc.). The `hwb` CLI enforces the v0 checks below; agents still follow the conventions until the gate is complete.

**Status:** convention pack **v0** + first harness thin slice (`hwb project new --full`, `hwb validate`, `hwb context`).

## Harness CLI (v0 slice)

```bash
npm run hwb -- project new ~/code/hw/my-pedal --name my-pedal --full [--schematic easyeda-mcp|kicad|skidl|import-only] [--pcb ...] [--git-policy track|ignore|manifest_only]
npm run hwb -- validate ~/code/hw/tape-echo
npm run hwb -- context ~/code/hw/tape-echo        # cold-agent resume pack
npm run hwb -- context ~/code/hw/tape-echo --json
npm run hwb -- datasheet fetch PT2399 --url <official-url> --project ~/code/hw/tape-echo
npm run hwb -- datasheet fetch PT2399 --file /path/PT2399.pdf --source <url> --project ~/code/hw/tape-echo
npm run hwb -- datasheet extract PT2399 --pages 3 --project ~/code/hw/tape-echo
npm run hwb -- datasheet extract PT2399 --pages 3 --dry-run --json --project ~/code/hw/tape-echo
npm run hwb -- models gaps --project ~/code/hw/tape-echo [--json]   # 3D + sim model gaps
npm run hwb -- bench verify --project ~/code/hw/tape-echo [--json]  # advisory typed-bench simulator cross-check
npm run hwb -- log decision --project ~/code/hw/tape-echo --topic <topic> --decision <text>
npm run hwb -- log session --project ~/code/hw/tape-echo --kind <kind> --body <text>
npm run hwb -- status ~/code/hw/tape-echo              # gates + needs-you + next step
npm run hwb -- prime ~/code/hw/tape-echo               # session primer: skills + project state
npm run hwb -- bom new-revision --reason "reason" --project ~/code/hw/tape-echo   # also creates the first revision on a fresh project
npm run hwb -- bom diff <from-rev> <to-rev> --project ~/code/hw/tape-echo
npm run hwb -- bom export --vendor digikey --revision <rev> --project ~/code/hw/tape-echo
npm run hwb -- bom export --vendor jlcpcb --revision <rev> --smt-assembly off --project ~/code/hw/tape-echo
npm run hwb -- bom import --file <supplier.csv|json> --reason "reason" --project ~/code/hw/tape-echo [--dry-run]
npm run hwb -- order attach <files...> --vendor digikey --bom-revision <rev> --project ~/code/hw/tape-echo
npm run hwb -- bredbord audit --project ~/code/hw/tape-echo [--dry-run] [--json]
npm run hwb -- schematic plan --project ~/code/hw/tape-echo
npm run hwb -- schematic emit --project ~/code/hw/tape-echo       # adapter/project readiness wrapper
npm run hwb -- schematic explain --net CLK_O --ref U2 --project ~/code/hw/tape-echo
npm run hwb -- adapter list
npm run hwb -- parts [--json]                      # supported YAML part types + desk palette + sim-model availability
npm run hwb -- adapter kicad-import --file board.net --mapping mapping.json --out circuits/board.yaml --project ~/code/hw/my-project
```

`project new` scaffolds `hwb.yaml` (with adapter/git-policy flags), empty `decisions/log.jsonl`, and Scene-1 spec templates (`goals.md`, `signal-chain.md`, `power.md`, `open-questions.md`, `benchmark.md`); the workspace Kickoff page exposes the same options prefilled from workspace Settings.

`lvs` (`npm run lvs` / MCP `netlist_lvs`) now auto-places/routes netlist-only YAML and runs real geometry LVS (declaration lint is merged in). `compile` rejects parts whose YAML type/part maps to a missing desk def instead of emitting a document the desk would silently drop. `hwb parts` lists the YAML types, desk DIP ids and simulator-model availability.

`bom export` writes immutable vendor CSVs under `bom/exports/`; `bom import` normalizes a supplier CSV/JSON into a new `bom/versions/<rev>.yaml` with `source: import` and mapping warnings (`--dry-run` previews). `order attach` copies order blobs under `orders/<id>/` and writes the index manifest (`mapping.status: needs-human-check`). `schematic explain` is file-based over circuits/locks/datasheets; `schematic emit` is a thin readiness wrapper over `hwb.yaml`/`eda/manifest.yaml` (actual emit uses the configured adapter CLI/MCP).

`validate` checks `hwb.yaml`, required dirs, JSONL required fields/values, `bom/current.yaml` → version file + per-revision shape/duplicate refs/items, lock fields (including human-only `locked_by`, evidence `sha256_file` existence, ISO `locked_at`, ref present in circuit parts when circuits exist), **minimal lock↔circuit grounding (pinout covers pins used in `nets`/`unconnected` with no extra keys, MPN/package match where derivable; no pin-function↔net-name inference; `stale` stays manual)**, **stale-lock detection against datasheet sidecars (`LOCK_STALE_DATASHEET` fetched_at newer than locked_at; `LOCK_STALE_EVIDENCE` digest mismatch)**, **circuit netlist sanity (`CIRCUIT_PIN_UNKNOWN_PART`, `CIRCUIT_PIN_MULTI_NET`, `CIRCUIT_UNCONNECTED_UNKNOWN_PART`, `CIRCUIT_PIN_CONNECTED_AND_UNCONNECTED`)**, datasheet sidecars (`datasheets/*.sha256.json` shape + on-disk PDF hash when present), EDA manifest consistency + export manifest hashes/paths, warns when no `spec/*benchmark*.md` reference pass exists, and flags dead markdown/BOM links (`DOC_LINK_MISSING`, `BOM_LINK_MISSING`) until their targets are created. JSON Schema sources live in [schemas/](./schemas/README.md). Run it before compile/LVS; full pinout-vs-netlist/LVS equivalence remains a thin-vertical follow-up.

## Doc index

| Doc | Topic |
| --- | --- |
| [hwb-yaml.md](./hwb-yaml.md) | Project manifest, required keys, **EDA git policy** (`track` \| `ignore` \| `manifest_only`) |
| [jsonl-events.md](./jsonl-events.md) | Required fields per `decisions/` / `events/` stream |
| [bom.md](./bom.md) | YAML revisions + `bom/current.yaml` |
| [benchmark.md](./benchmark.md) | **Reference/parts benchmark before BOM** (named designs, trade-offs, sourcing) |
| [locks.md](./locks.md) | One YAML per ref |
| [eda-storage.md](./eda-storage.md) | `.eprj3` in git vs ignored + `eda/manifest.yaml` + **net-label-only schematic wiring** |
| [templates/project/](./templates/project/) | Copyable tree |
| [adapters.md](./adapters.md) | Pluggable EDA adapters (EasyEDA PROOF / KiCad-SKiDL PRODUCT / import-only) |
| [3d-models.md](./3d-models.md) | Project 3D assets (`assets/parts/*.glb` + manifest), model gaps, `hardware-3d-model` skill |
| [bench-checklist.md](./bench-checklist.md) | Legacy + typed bench checklist, expected ranges, advisory simulator cross-check |
| [verification-policy.md](./verification-policy.md) | PO verification modes: full bench measurements vs desk/datasheet-analysis verification |
| [kickoff-questionnaire.md](./kickoff-questionnaire.md) | Scene-1 PO question format (short QCM rounds with pros/cons/links/recommendations), Round 1/2 banks, answer consequence map, recording procedure |

## PO decisions (delegated)

| # | Topic | Choice |
| --- | --- | --- |
| 4 | `hwb.yaml` strictness | **Commented template + required keys** now; JSON Schema in first `hwb validate` slice (`schemas/`) |
| 5 | JSONL | **Required keys documented** per stream (not full Schema yet) |
| 6 | BOM | **YAML** `bom/versions/` + `bom/current.yaml` |
| 7 | EasyEDA tree | **User chooses** via `eda.git_policy`; default **`ignore`** + manifest in git; use **`track`** for PROOF snapshots |
| 8 | Locks | **One file per ref** (`locks/<ref>-<mpn>.yaml`) |
| 9 | GitHub issues | **Not** used for convention rollout yet |
| 10 | Workspace project defaults | Stored in `.hwb/workspace-settings.json`; editable in workspace Settings and prefilled on New project (`adapters`, `edaGitPolicy`) |
| 11 | Verification modes | PO choice per project: physical bench measurements can be waived; datasheet-analysis review (pinout/package/evidence quote) + human lock remain required (see [verification-policy.md](./verification-policy.md)) |

## Principles

1. Git tracks intent, trace, YAML, JSONL, locks, manifests, `circuits/*.yaml`. Use the [kickoff questionnaire](./kickoff-questionnaire.md) for Scene-1 PO decisions: short numbered rounds, QCM tables with pros/cons and example links, a recommended default with reason, then log answers as decisions.
2. Bulky blobs on disk under known dirs; gitignore + **scan** + hashes in `events/tool.jsonl`.
3. Directory shells: `.gitkeep` until scene fills them.
4. One schematic+PCB adapter pair per project in `hwb.yaml`; never force one EDA across projects ([adapters.md](./adapters.md)).
5. **Benchmark before BOM**: named reference designs + part trade-offs in `spec/circuit-benchmark.md`; never pick generic placeholders by default, especially when the PO asks for “best/exceptional” (even for cheap parts).
6. **Net labels always**: wire schematics with named nets/net labels (short pin stubs / flags), never long point-to-point wire runs; one canonical net name matching the YAML netlist (PO decision).
7. **No dead links**: relative markdown links and BOM `links` must point at existing files (or public URLs/anchors); missing targets are rendered as plain text in the app and flagged by `hwb validate` until the agent creates them. Project-file links in the app use the project content endpoint, never guessed paths.
8. **3D models are agent-suggested + non-blocking**: generic shared ICs/passives use catalog models; specific/precision/mechanical/enclosure gaps are reported by `hwb models gaps`/`hwb bredbord audit` and pursued by an agent via the `hardware-3d-model` skill (`assets/parts/<ref>.glb` + manifest with traceable dims/source/license); human validates precision fit — no in-app mesh pipeline.

## Workspace scan

| In git | Often gitignored | Indexed |
| --- | --- | --- |
| `bom/versions/*.yaml`, `bom/current.yaml` | — | git |
| `bom/exports/*.csv` | optional | scan + tool log |
| `datasheets/*.sha256.json` | `datasheets/*.pdf` | scan |
| `orders/index.yaml` | order PDFs/CSVs | scan |
| `eda/manifest.yaml` | `eda/<name>/` folder project when `git_policy: ignore` | scan + MCP logs |
| `circuits/*.yaml` | — | git |
| `decisions/`, `events/*.jsonl` | — | git |

## Related

- `GLOSSARY.md`
- `docs/agents/agent-routing.md`
- `docs/workbench/product-definition.md`
- `docs/workbench/proof-ledger.md` (tape-echo evidence map)