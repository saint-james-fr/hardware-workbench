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

## Exports

`bom/exports/<vendor>-<revision>-<timestamp>.csv` — treat as **immutable** once written; reference from `events/tool.jsonl`.

## Supplier BOM / SBOM artifact + import

Normalized supplier BOM/SBOM artifact: `bom/sbom/<project>-sbom-<bomRev>.json` — schema `hwb.sbom.v0` with `sources` (BOM + vendor export + circuit/schematic hashes), normalized `items` (ref/mpn/qty/description/package + circuit/schematic mapping + supplier SKU/verification state), `warnings` (procurement draft, BOM-only refs, placeholder equivalents, order/bench waiver), and `order_mapping_resolution`. Resolve every BOM ref to circuit/schematic or explicitly mark `bom-only`; list unresolved refs explicitly (target 0 in PROOF).

`hwb bom import` CLI (supplier CSV/JSON → new `bom/versions/<rev>.yaml` with `source: import` in metadata header comment, column normalization, duplicate/unknown/ambiguous-ref warnings) is a **Phase 2 follow-up** (P2.1/P2.7); PROOF uses the normalized artifact above and logs a precise follow-up when no external supplier SBOM exists (DS-2a waived physical-order path).
