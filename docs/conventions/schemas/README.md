# Schemas

JSON Schema sources for project conventions (P2.2):

- [`hwb.project.schema.json`](./hwb.project.schema.json) — `hwb.yaml` manifest shape (`name`, `mode`, `adapters`, optional `eda`, `visualizer`, `proof`, `links`, `skills`, `revision`).
- [`jsonl-events.schema.json`](./jsonl-events.schema.json) — `$defs` for `decisions/log.jsonl`, `events/tool.jsonl`, `events/session.jsonl`, `events/bench.jsonl` records (required keys + field types/enums).

`hwb validate` enforces the same required fields and enums without requiring a schema-runtime dependency; editors/CI can also consume these files directly. Human-readable rules remain in [hwb-yaml.md](../hwb-yaml.md) and [jsonl-events.md](../jsonl-events.md).

Validation depth added in P2.2:
- stale-lock detection (`LOCK_STALE_DATASHEET` when datasheet sidecar `fetched_at` is newer than `locked_at`; `LOCK_STALE_EVIDENCE` when evidence digest mismatches sidecar; registry effective status also reports stale)
- circuit netlist sanity (`CIRCUIT_PIN_UNKNOWN_PART`, `CIRCUIT_PIN_MULTI_NET`, `CIRCUIT_UNCONNECTED_UNKNOWN_PART`, `CIRCUIT_PIN_CONNECTED_AND_UNCONNECTED`)
