# HWB conventions (all hardware projects)

Normative **shape** of any hardware project repo (tape-echo, greenfield pedals, etc.). The `hwb` CLI will enforce this later; agents follow it now.

**Status:** convention pack **v0** (2026-12-19).

## Doc index

| Doc | Topic |
| --- | --- |
| [hwb-yaml.md](./hwb-yaml.md) | Project manifest, required keys, **EDA git policy** (`track` \| `ignore` \| `manifest_only`) |
| [jsonl-events.md](./jsonl-events.md) | Required fields per `decisions/` / `events/` stream |
| [bom.md](./bom.md) | YAML revisions + `bom/current.yaml` |
| [locks.md](./locks.md) | One YAML per ref |
| [eda-storage.md](./eda-storage.md) | `.eprj3` in git vs ignored + `eda/manifest.yaml` |
| [templates/project/](./templates/project/) | Copyable tree |

## PO decisions (delegated)

| # | Topic | Choice |
| --- | --- | --- |
| 4 | `hwb.yaml` strictness | **Commented template + required keys** now; JSON Schema in first `hwb validate` slice (`schemas/`) |
| 5 | JSONL | **Required keys documented** per stream (not full Schema yet) |
| 6 | BOM | **YAML** `bom/versions/` + `bom/current.yaml` |
| 7 | EasyEDA tree | **User chooses** via `eda.git_policy`; default **`ignore`** + manifest in git; use **`track`** for PROOF snapshots |
| 8 | Locks | **One file per ref** (`locks/<ref>-<mpn>.yaml`) |
| 9 | GitHub issues | **Not** used for convention rollout yet |

## Principles

1. Git tracks intent, trace, YAML, JSONL, locks, manifests, `circuits/*.yaml`.
2. Bulky blobs on disk under known dirs; gitignore + **scan** + hashes in `events/tool.jsonl`.
3. Directory shells: `.gitkeep` until scene fills them.
4. One schematic+PCB adapter pair per project in `hwb.yaml`.

## Workspace scan

| In git | Often gitignored | Indexed |
| --- | --- | --- |
| `bom/versions/*.yaml`, `bom/current.yaml` | — | git |
| `bom/exports/*.csv` | optional | scan + tool log |
| `datasheets/*.sha256.json` | `datasheets/*.pdf` | scan |
| `orders/index.yaml` | order PDFs/CSVs | scan |
| `eda/manifest.yaml` | `.eprj3` when `git_policy: ignore` | scan + MCP logs |
| `circuits/*.yaml` | — | git |
| `decisions/`, `events/*.jsonl` | — | git |

## Related

- `GLOSSARY.md`
- `docs/agents/agent-routing.md`
- `docs/workbench/product-definition.md`