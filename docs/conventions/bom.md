# BOM revisions

**Format:** YAML only in v0 (`bom/versions/<revision-id>.yaml`).

## `bom/current.yaml` (pointer, in git)

```yaml
revision: 2026-03-18-b
reason: "pedal-friendly passives after breadboard order"
since: "2026-03-18T14:00:00Z"
```

Agents create a **new file** under `versions/` and update `current.yaml` — never silently overwrite a revision file.

## Harness commands (v0 thin slice)

```bash
npm run hwb -- bom new-revision --reason "lower-noise op-amps" --project ~/code/hw/my-project
npm run hwb -- bom new-revision --reason "..." --from 2026-12-18-d --id 2026-12-18-e --project ~/code/hw/my-project
npm run hwb -- bom diff 2026-12-18-d 2026-12-18-e --project ~/code/hw/my-project
```

`new-revision` copies the current (or `--from`) revision's items/links into a new date-prefixed file, sets `previous_revision`, and updates `bom/current.yaml`; it refuses to overwrite an existing revision. `diff` prints per-ref added/removed/changed fields.

## Validation (`hwb validate`)

- `bom/current.yaml` must point to an existing `bom/versions/<id>.yaml`.
- Each revision file: YAML parses to an object, `revision` matches its filename, non-empty `reason`, `items` is a list; each item has non-empty `ref` and `mpn`, positive numeric `qty` when present, and refs are unique.

## Revision id

Prefer `YYYY-MM-DD-<suffix>` (e.g. `2026-03-12-a`, `2026-03-18-b`); the harness enforces that shape.

## Exports / imports / orders (CLI)

```bash
npm run hwb -- bom export --vendor digikey --revision <rev> [--project <dir>]
npm run hwb -- bom export --vendor jlcpcb --revision <rev> [--smt-assembly off] [--project <dir>]
npm run hwb -- bom import --file <supplier.csv|json> --reason <text> [--id <rev>] [--dry-run] [--project <dir>]
npm run hwb -- order attach <files...> --vendor <vendor> --bom-revision <rev> [--kind parts|pcb-fab] [--project <dir>]
```

`bom export` writes `bom/exports/<vendor>-<revision>-<timestamp>.csv` — treat as **immutable** once written (existing path is refused); reference from `events/tool.jsonl`. DigiKey export is `ref,mpn,quantity,description,package`; JLCPCB is the fab-only profile (`board,revision,quantity,layers,thickness_mm,copper_oz,color,surface,smt_assembly`). `bom import` accepts CSV (ref/designator, mpn/manufacturer part, quantity/qty, description, package/footprint columns, common aliases) or JSON (array or `{items:[...]}`), emits duplicate/unknown-ref/missing-circuit-ref/quantity warnings, and creates a new revision with `source: import` (updates `bom/current.yaml`; `--dry-run` does not write). `order attach` copies order blobs under `orders/<id>/` and writes `index.yaml` with `mapping.status: needs-human-check` until vendor lines are mapped.

## Supplier BOM / SBOM artifact + import

Normalized supplier BOM/SBOM artifact: `bom/sbom/<project>-sbom-<bomRev>.json` — schema `hwb.sbom.v0` with `sources` (BOM + vendor export + circuit/schematic hashes), normalized `items` (ref/mpn/qty/description/package + circuit/schematic mapping + supplier SKU/verification state), `warnings` (procurement draft, BOM-only refs, placeholder equivalents, order/bench waiver), and `order_mapping_resolution`. Resolve every BOM ref to circuit/schematic or explicitly mark `bom-only`; list unresolved refs explicitly (target 0 in PROOF).

`hwb bom import` CLI (supplier CSV/JSON → new `bom/versions/<rev>.yaml` with `source: import` in metadata header comment, column normalization, duplicate/unknown/ambiguous-ref warnings) is implemented in P2.1; PROOF used the normalized artifact above when no external supplier SBOM existed in the DS-2a waived physical-order path.
