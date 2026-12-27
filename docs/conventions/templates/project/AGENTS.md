# {{project}} — agent notes

Hardware project repo. The tools, skills and conventions are in the **workbench repo**: the
`hardware-workbench` checkout that `visualizer.repo` in `hwb.yaml` names. `docs/…` paths below are there.

Start with the `hardware-workbench` skill, then `hwb context` (resume pack) and `hwb status` (gates, next
step). Run them as `hwb_*` MCP tools with `projectDir`, or as
`npm --prefix <workbench repo> run hwb -- <command> <absolute project path>`. All operations:
`docs/workbench/mcp-tools.md`.

## Where things are

| Path | Content | Format |
| --- | --- | --- |
| `hwb.yaml` | Build medium, desk mode, adapters, EDA git policy | `docs/conventions/hwb-yaml.md` |
| `spec/` | Goals, signal chain, power, open questions, `benchmark.md`, `fab-constraints/` | `docs/conventions/kickoff-questionnaire.md`, `benchmark.md`, `fab-check.md` |
| `circuits/<variant>.yaml` | Netlist, the source of truth for schematic, BOM and PCB | `docs/conventions/circuit-desk.md` |
| `bom/variants/<variant>/` | Immutable BOM revisions, `current.yaml` pointer, exports | `docs/conventions/bom.md` |
| `modules/<id>.yaml` | Breakout pad → leg maps | `docs/conventions/modules.md` |
| `datasheets/` | PDFs (not in git), hash sidecars, normalized exports | `docs/conventions/datasheets.md` |
| `locks/` | Pin facts that a person locked | `docs/conventions/locks.md` |
| `eda/`, `pcb/versions/` | EDA project, manifest with export hashes | `docs/conventions/eda-storage.md` |
| `reports/hea/` | HEA audits (skill `hardware-engineering-assistant`) | `docs/conventions/hea.md` |
| `reports/debug-scenarios/<id>.yaml` | Bench checklists | `docs/conventions/bench-checklist.md` |
| `visualization/` | Optional product renders | `docs/conventions/visualization.md` |
| `mechanical/`, `spec/enclosures/` | Optional 3D-printed parts (skill `hardware-enclosure`) | `docs/conventions/enclosure.md` |
| `decisions/`, `events/` | Append-only logs | `docs/conventions/jsonl-events.md` |

## Rules

- Write the benchmark (`spec/benchmark.md`) before you pick parts.
- Only a person locks pin facts, does the first power-up or waives a gate.
- A changed BOM, or a PCB edit that changes parts, is a new revision
  (`hwb bom new-revision --variant <id> --reason "..."`) linked in `eda/manifest.yaml`.
- A desk layout (`meta.layout: desk`) is a person's work: change `parts`/`nets`, keep `placement`/`wires`, then
  `hwb desk commit --variant <id> --message "..."`.
- Before a board order: `hwb pcb fab-check` on the exact bundle, an HEA DFM audit, and a review by someone who
  did not make the board. A panel also needs the proof in `docs/conventions/panel-faceplate.md`.
- Report footprints as bullets: `refs — footprint — status — required action`.
- Log decisions with `hwb log decision`. Mutating `hwb` commands log themselves in `events/tool.jsonl`.
- Keep `hwb validate` clean after every write.
