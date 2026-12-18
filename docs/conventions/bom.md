# BOM revisions (variant-scoped)

**Format:** YAML only in v0. Each circuit variant owns its own BOM revision chain:

```text
bom/
  variants/
    <variant>/
      current.yaml                 # pointer { variant, revision, reason, since } (git)
      versions/<revision-id>.yaml  # immutable revision snapshot (git)
      exports/<vendor>-<revision>-<timestamp>.csv
```

The variant id matches `circuits/<variant>.yaml` (letters, digits, `. _ -`, max 64). A revision
stores `revision`, `variant`, `reason`, `since`, optional `previous_revision`, `links`, `source`,
`status`, and `items`. Revision ids are `YYYY-MM-DD-<suffix>` (e.g. `2026-03-18-b`). The harness
validates the shape on every path operation and rejects separators/`..`.

## Legacy migration (automatic)

Older projects used project-global `bom/current.yaml` + `bom/versions/*.yaml` + `bom/exports/*`.
`hwb bom migrate [--variant <id>]` moves them into `bom/variants/<variant>/` (variant from the file,
else the project's first circuit variant, else `prototype-v1`), stamps `variant` on revisions/current
pointer, updates order indexes with `variant`, and removes the legacy files. Migration is idempotent;
BOM reads/writes, `hwb validate`, context/status and workspace reads also run it lazily, and conflicts
refuse before overwriting anything. If the project has no circuit variant yet, a starter
`circuits/<variant>.yaml` is created.

`bom/variants/<variant>/exports/` is variant-scoped. New orders store `variant` alongside
`bom_revision`; legacy order indexes without `variant` resolve by revision.

## Harness commands

```bash
npm run hwb -- variant new --id <variant-id> [--name <label>] [--from <variant-id>] [--copy-layout] [--project <dir>]
npm run hwb -- bom migrate [--variant <id>] [--project <dir>]
npm run hwb -- bom new-revision --reason "..." [--variant <id>] [--from <rev>] [--id <rev>] [--project <dir>]
npm run hwb -- bom diff <from-rev> <to-rev> [--variant <id>] [--project <dir>]
npm run hwb -- bom export --vendor digikey|jlcpcb --revision <rev> [--variant <id>] [--project <dir>]
npm run hwb -- bom import --file <supplier.csv|json> --reason "..." [--variant <id>] [--dry-run] [--project <dir>]
npm run hwb -- order attach <files...> --vendor <vendor> --bom-revision <rev> [--variant <id>] [--project <dir>]
```

`new-revision` creates a new revision in the variant’s `versions/` (or an empty first one), copies current/`--from`, sets `previous_revision`, and updates that variant’s `current.yaml`; it refuses to overwrite. `--variant` selects the variant explicitly; otherwise the project’s first variant is used (and creating the first BOM on a fresh project also creates the starter circuit).

## Workspace UI actions

- **Variant picker + `+ New variant`** in the topbar; `Active variant` scopes BOM, Schematic, Desk and Bench. `POST /api/workspace/projects/:id/variants` creates a blank or copied variant (optionally copying desk layout) plus its `bom/variants/<id>/current.yaml`.
- **BOM page**: `New revision` modal (reason + copy-from) and `Import supplier BOM…` (separate action) both create a new revision in the active variant; list/diff/export/order attach are scoped to that variant. `POST /api/workspace/projects/:id/bom-revision`.

## Validation (`hwb validate`)

- Every variant current pointer (`bom/variants/<variant>/current.yaml`) must point to an existing revision file; `variant` fields must match their folder.
- Every `bom/variants/*/versions/*.yaml` and any legacy `bom/versions/*.yaml` are validated for filename/id shape, `revision` match, variant match, non-empty `reason`, `items` list, unique refs, non-empty MPN, positive numeric qty, optional BOM item extras (`kind`, `needed_qty`, `order_qty`, `pack_size`, `used_by`/`for_ref`, `included_on`, `note`).
- Current pointer with `revision: null` is a warning (`BOM_NOT_INITIALIZED`), not an error; fresh projects with no BOM files stay clean.

## Exports / imports / orders

Exports are immutable under `bom/variants/<variant>/exports/`; re-running the same path is refused. DigiKey is `ref,mpn,quantity,description,package`; JLCPCB is fab-only (`board,revision,quantity,layers,thickness_mm,copper_oz,color,surface,smt_assembly`). `bom import` normalizes CSV/JSON (aliases; duplicate/unknown/quantity warnings against the selected variant’s circuit refs) into `source: import` revision. `order attach` copies files under `orders/<id>/` and writes `variant`, `bom_revision`, mapped `lines` and `mapping`; vendor CSV matching is heuristic.

## Supplier BOM / SBOM artifact

Normalized supplier BOM/SBOM artifact remains `bom/sbom/<project>-sbom-<bomRev>.json` (schema `hwb.sbom.v0`); list unresolved refs explicitly and mark BOM-only refs.
