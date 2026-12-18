# HWB conventions (all hardware projects)

Normative **shape** of a hardware project repo (tape-echo and future products). Implementation of `hwb` CLI comes later; agents and humans follow these paths now.

**Status:** convention pack v0 (in progress). Product story: `docs/workbench/product-definition.md`.

## Principles

1. **Git tracks intent and trace** — spec, YAML, JSONL, locks, small sidecars (sha256 refs), versioned BOM/schematic manifests, `circuits/*.yaml`.
2. **Bulky or vendor blobs** may live on disk under known dirs but stay **gitignored**; the harness **scans** the tree and records paths + hashes in `events/tool.jsonl` (and later `.hwb/index.sqlite` if added).
3. **Directory shells** use `.gitkeep` so empty stages exist in git; content fills in per scene.
4. **One PROOF adapter per project** in `hwb.yaml` (tape-echo: `easyeda-mcp`).

## Workspace scan (your model)

| In git | On disk, often gitignored | Indexed by |
| --- | --- | --- |
| `bom/versions/*.yaml`, `bom/current` | — | git + scan |
| `bom/exports/*.csv` | optional ignore if huge | scan + hash in tool log |
| `datasheets/*.sha256.json` | `datasheets/*.pdf` | scan finds PDF if present |
| `orders/index.yaml` (manifest) | `orders/**/**.pdf`, raw vendor CSV copies | scan |
| `eda/manifest.yaml` | `.eprj3` editor tree (optional ignore while iterating) | scan + EasyEDA MCP logs |
| `circuits/*.yaml` | — | git |
| `events/*.jsonl`, `decisions/*.jsonl` | — | git |

**PO rule of thumb:** if losing the file would break audit / reorder / PROOF demo, keep a **hash + path** in git even when the blob is ignored.

Templates: `templates/project/` (added in convention pack pass).

## Related

- `GLOSSARY.md` — vocabulary  
- `docs/agents/agent-routing.md` — which repo + skills  
- `docs/adr/0001-tape-echo-proof-adapter-easyeda.md`