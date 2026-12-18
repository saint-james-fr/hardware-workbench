# Schemas

JSON Schema sources for project conventions (P2.2):

- [`hwb.project.schema.json`](./hwb.project.schema.json) — `hwb.yaml` manifest shape (`name`, `mode`, `adapters`, optional `eda`, `visualizer`, `proof`, `links`, `skills`, `revision`).
- [`jsonl-events.schema.json`](./jsonl-events.schema.json) — `$defs` for `decisions/log.jsonl`, `events/tool.jsonl`, `events/session.jsonl`, `events/bench.jsonl` records (required keys + field types/enums, including `by` = `human|agent|tool`, `scene` 1..7, boolean `seeded`, object `inputs`/`outputs`, strict ISO-8601 `ts`, bench `result` enum and `selection` list).

`hwb validate` enforces the same required fields, types, and enums without requiring a schema-runtime dependency; editors/CI can also consume these files directly. Human-readable rules remain in [hwb-yaml.md](../hwb-yaml.md) and [jsonl-events.md](../jsonl-events.md). (`events/bench.jsonl` accepts the optional `selection` string list written by the visualizer bench panel and `by` field.)

Validation depth:
- JSONL schema checks: `JSONL_FIELD_MISSING`, `JSONL_FIELD_TYPE`, `JSONL_FIELD_VALUE`, strict `JSONL_TS_FORMAT`, `JSONL_PARSE`, `JSONL_NOT_OBJECT`.
- Lock grounding and evidence: `LOCK_PINOUT_MISSING` / `LOCK_PINOUT_EXTRA`, `LOCK_MPN_MISMATCH`, `LOCK_PACKAGE_MISMATCH` (known DIP catalog derivation included), `LOCK_PACKAGE_UNVERIFIED` warning for a locked lock whose DIP package cannot be derived, `LOCK_EVIDENCE_PATH` (`datasheets/*.sha256.json` contained in the project), sidecar shape/MPN checks, `LOCK_EVIDENCE_UNHASHED` / `LOCK_EVIDENCE_UNBOUND` warnings, strict timestamp comparison with fail-closed stale detection (`LOCK_STALE_DATASHEET`, `LOCK_STALE_EVIDENCE`). Registry effective status mirrors stale/invalid locks.
- Datasheet sidecars: required `mpn`, `file`, `sha256` (64-hex, case-insensitive compare), `bytes`, `source`, strict `fetched_at`; `mpn` must match `<MPN>.sha256.json`; `file` must stay inside the project; on-disk PDF hash and byte length must match when the PDF exists.
- Circuit netlist sanity: `CIRCUIT_YAML_PARSE` / `CIRCUIT_YAML_INVALID`, `CIRCUIT_PIN_UNKNOWN_PART`, `CIRCUIT_PIN_MULTI_NET` (deduped per distinct net), `CIRCUIT_UNCONNECTED_UNKNOWN_PART`, `CIRCUIT_PIN_CONNECTED_AND_UNCONNECTED` (including `ref.*` wildcard contradictions).
- Orders (`orders/*/index.yaml`): required fields, valid `bom_revision` (existing revision id/file), line ref/MPN/qty match against that BOM revision, valid mapping status; missing gitignored order blobs are intentionally not errors.
