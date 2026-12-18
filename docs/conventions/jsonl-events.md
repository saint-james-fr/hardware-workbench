# JSONL events (required fields)

Append-only files under `decisions/` and `events/`. **One JSON object per line.** UTF-8, no trailing commas.

**Strictness:** agents must include **required** keys; optional keys encouraged. JSON Schema `$defs` for every stream live in [schemas/jsonl-events.schema.json](./schemas/jsonl-events.schema.json) and match `hwb validate` checks (P2.2).

## Common (all streams)

| Key | Required | Type | Notes |
| --- | --- | --- | --- |
| `ts` | yes | ISO-8601 UTC | e.g. `2026-12-19T00:49:00Z` |
| `kind` | yes | string | Event type within stream |
| `scene` | no | int 1–7 | Product scene |
| `by` | no | `human` \| `agent` \| `tool` |
| `seeded` | no | bool; true for roleplay/seed rows (never claim live) | |

## `decisions/log.jsonl`

| Key | Required | Notes |
| --- | --- | --- |
| `topic` | yes | Short id, e.g. `architecture.delay` |
| `decision` | yes | What was chosen |
| `rejected` | no | Array of alternatives |
| `refs` | no | Paths or URLs (`spec/signal-chain.md#delay`) |

Example:

```json
{"ts":"2026-12-19T00:49:00Z","kind":"decision","scene":1,"by":"human","topic":"architecture.delay","decision":"BBD v1; MCU tap tempo deferred to rev 2","refs":["spec/goals.md"]}
```

## `events/tool.jsonl`

| Key | Required | Notes |
| --- | --- | --- |
| `tool` | yes | e.g. `netlist_lvs`, `EasyEDA-Pro.call`, `hwb bom export` |
| `exit` | no | int exit code |
| `inputs` | no | object with paths/hashes |
| `outputs` | no | object with artifact paths/hashes |
| `duration_ms` | no | number |

Example:

```json
{"ts":"2026-12-19T00:50:00Z","kind":"tool.run","scene":4,"by":"tool","tool":"netlist_lvs","inputs":{"circuit":"circuits/prototype-v1.yaml"},"outputs":{"findings":0},"exit":0}
```

## `events/session.jsonl`

| Key | Required | Notes |
| --- | --- | --- |
| `kind` | yes | `open_question`, `scene_complete`, `suggested_task`, … |
| `body` | yes | Human-readable |
| `needs_you` | no | bool |

## `events/bench.jsonl`

| Key | Required | Notes |
| --- | --- | --- |
| `step` | yes | int or string id |
| `result` | yes | `pass` \| `fail` \| `skip` |
| `by` | no | `human` \| `agent` \| `tool` (human UI writes `human`) |
| `measurement` | no | object, e.g. `{"net":"AUDIO_R","v_dc":4.95}` |
| `selection` | no | object; selected refs/nets/holes when logged from bench panel |
| `seeded` | no | bool (seed rows are PO-waived, not live) |
| `note` | no | string |

Example line: `templates/project/decisions/log.example.jsonl` (rename to `log.jsonl` when bootstrapping).