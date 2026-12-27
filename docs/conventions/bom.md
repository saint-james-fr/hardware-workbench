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

- **Variant picker** in the topbar, with **New variant…** as its last option; `Active variant` scopes BOM, Schematic, Desk and Bench. `POST /api/workspace/projects/:id/variants` creates a blank or copied variant (optionally copying desk layout) plus its `bom/variants/<id>/current.yaml`.
- **BOM page**: `New revision` modal (reason + copy-from) and `Import supplier BOM…` (separate action) both create a new revision in the active variant; list/diff/export/order attach are scoped to that variant. `POST /api/workspace/projects/:id/bom-revision`.

## Validation (`hwb validate`)

- Every variant current pointer (`bom/variants/<variant>/current.yaml`) must point to an existing revision file; `variant` fields must match their folder.
- Every `bom/variants/*/versions/*.yaml` and any legacy `bom/versions/*.yaml` are validated for filename/id shape, `revision` match, variant match, non-empty `reason`, `items` list, unique refs, non-empty MPN, positive numeric qty, optional BOM item extras (`kind`, `needed_qty`, `order_qty`, `pack_size`, `used_by`/`for_ref`, `included_on`, `note`).
- Breakout-extra rules use the **effective per-variant** build medium (`variant meta.build_medium` overrides project `build_medium`) and declared `meta.assembly.smd`. A `kind: breakout` row warns `BOM_BREAKOUT_ON_PCB` only when the variant is effectively `pcb` without a declared breakout/mixed assembly; declaring `meta.assembly: { smd: breakout|mixed, breakouts: [...] }` downgrades it to info. Mixed repos (Clocker) set `meta.build_medium: perfboard` on the perfboard variant so its BOB rows stay valid.
- Current pointer with `revision: null` is a warning (`BOM_NOT_INITIALIZED`), not an error; fresh projects with no BOM files stay clean.

## Exports / imports / orders

Exports are immutable under `bom/variants/<variant>/exports/`; re-running the same path is refused. DigiKey is `ref,mpn,quantity,description,package`; JLCPCB is fab-only (`board,revision,quantity,layers,thickness_mm,copper_oz,color,surface,smt_assembly`). `bom import` normalizes CSV/JSON (aliases; duplicate/unknown/quantity warnings against the selected variant’s circuit refs) into `source: import` revision. `order attach` copies files under `orders/<id>/` and writes `variant`, `bom_revision`, mapped `lines` and `mapping`; vendor CSV matching is heuristic.

## BOM ↔ PCB / EDA variant workflow

The circuit **variant** owns its BOM (`bom/variants/<variant>/...`) **and** its EDA/PCB variant
(`circuits/<variant>.yaml` → `eda/manifest.yaml` `variants.<variant>`). Designing or editing a PCB
commonly changes the BOM (parts, footprints, DNP, LCSC/EasyEDA library substitutions, jack/connector
choices), so:

1. Never edit an existing revision file. Make a **new revision for that variant**:
   `hwb bom new-revision --variant <variant> --reason "<what changed and why>" --project <dir>`.
2. Update the changed items in the new revision (or use `hwb bom import`), keep `links` pointing at
   the circuit/schematic/EDA revision, and let `current.yaml` point at the new revision.
3. Link the variant schematic and/or PCB to the BOM revision in `eda/manifest.yaml`:
   `variants.<variant>.schematic.bom_revision` / `variants.<variant>.pcb.bom_revision`.
4. `hwb validate` checks that declared links resolve to a revision in the **same variant's** BOM
   chain (`EDA_BOM_REVISION_INVALID` / `EDA_BOM_REVISION_MISSING`) and warns when the declared
   link is stale relative to the variant's current BOM (`EDA_BOM_REVISION_STALE`).
5. Use `hwb bom diff <old> <new> --variant <variant>` to review the PCB-driven BOM delta before
   ordering/fab.

Other variants' BOMs are untouched: each variant maintains its own revision chain, orders, and
exports. This is the standard way to handle PCB edits such as EasyEDA LCSC substitutions — make a
new BOM revision, not a silent edit or a project-global BOM change.

## Supplier BOM / SBOM artifact

Normalized supplier BOM/SBOM artifact remains `bom/sbom/<project>-sbom-<bomRev>.json` (schema `hwb.sbom.v0`); list unresolved refs explicitly and mark BOM-only refs.
