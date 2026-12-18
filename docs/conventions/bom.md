# BOM revisions

**Format:** YAML only in v0 (`bom/versions/<revision-id>.yaml`).

## `bom/current.yaml` (pointer, in git)

```yaml
revision: 2026-03-18-b
reason: "pedal-friendly passives after breadboard order"
since: "2026-03-18T14:00:00Z"
```

Agents create a **new file** under `versions/` and update `current.yaml` — never silently overwrite a revision file.

## Revision id

Prefer `YYYY-MM-DD-<suffix>` (e.g. `2026-03-12-a`, `2026-03-18-b`).

## Exports

`bom/exports/<vendor>-<revision>-<timestamp>.csv` — treat as **immutable** once written; reference from `events/tool.jsonl`.

## SBOM import

Alternate path (PRODUCT); normalize into a new `versions/` file with `source: import` in metadata header comment.