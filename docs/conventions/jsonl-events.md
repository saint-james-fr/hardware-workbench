# JSONL events (required fields)

Append-only files under `decisions/` and `events/` (`events/locks.jsonl` is written by human lock/unlock and is optional for existing projects). **One JSON object per line.** UTF-8, no trailing commas.

**Strictness:** agents must include **required** keys; optional keys encouraged. JSON Schema `$defs` for every stream live in [schemas/jsonl-events.schema.json](./schemas/jsonl-events.schema.json) and match `hwb validate` checks (P2.2).

**Write discipline:** every harness writer goes through `appendJsonlRecord` in `src/harness/jsonl.ts`. Existing bytes are never rewritten; if the file lacks a trailing newline, one is inserted before the new line. Appends take a short-lived hidden sibling lock (`events/.bench.jsonl.lock`) so the dev server, CLI and MCP server cannot interleave lines (stale locks older than 5 s are reclaimed; `HWB_JSONL_LOCK=0` disables locking). `fsync` is opt-in per append (`{ fsync: true }` or `HWB_JSONL_FSYNC=1`) for crash-durable logs.

## Common (all streams)

| Key | Required | Type | Notes |
| --- | --- | --- | --- |
| `ts` | yes | ISO-8601 UTC | e.g. `2026-12-19T00:49:00Z` |
| `kind` | yes | string | Event type within stream |
| `scene` | no | int 1–7 | Product scene |
| `by` | no | `human` \| `agent` \| `tool` (`events/locks.jsonl` requires `human`) |
| `actor` | no | string ≤ 80 chars: configured human author name from workspace settings (display only; never replaces the `by` role) |
| `via` | no | `agent`: an agent recorded this line for a person (`by: human` through MCP; decisions and session lines) |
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
| `resolved` | no | bool; `true` closes an open question |
| `ref` | no | `ts` of the question that a `resolved: true` line closes |

A question (`kind: open_question` or `needs_you: true`) is never edited. Close it with a new line:
`hwb log session --kind answer --body "6.35 mm" --resolved --ref <ts>` (`hwb_log` with `ref`); `hwb status` prints
the `ref` of each open question. Without a `ref`, the line closes the question that has the same `body`.

## `events/bench.jsonl`

| Key | Required | Notes |
| --- | --- | --- |
| `step` | yes | int or string id |
| `result` | yes | `pass` \| `fail` \| `skip` |
| `by` | no | `human` \| `agent` \| `tool` (human UI writes `human`) |
| `measurement` | no | object, e.g. `{"net":"AUDIO_R","v_dc":4.95}` |
| `selection` | no | object; selected refs/nets/holes when logged on the Bench page |
| `seeded` | no | bool (seed rows are PO-waived, not live) |
| `note` | no | string |
| `images` | no | `string[]` project image paths under `assets/` (pasted/dropped bench step photos) |
| `scenario` | no | string scenario id (workspace bench scenarios) |
| `probes` | no | object/array of probe targets |

Comments (`events/comments.jsonl`) may also carry an optional `images: string[]` array of project
image paths attached from the workspace composer. Extra keys remain tolerated by the validator
schemas, and image paths are validated by the workspace write API before append.

Projects created with `hwb project new` / the workspace start with an empty `decisions/log.jsonl` (no seeded decision). Example decision line:

```json
{"ts":"2026-12-19T00:49:00Z","kind":"decision","scene":1,"by":"human","topic":"architecture","decision":"...","refs":["spec/goals.md"]}
```

## `events/locks.jsonl`

Append-only lock/unlock provenance, written by the human lock flow (`setProjectLock` in the harness). Never rewrite or delete prior lines; history preserves earlier lock hashes after a file is unlocked. Projects that predate this stream remain valid without the file; when present every line is validated.

| Key | Required | Notes |
| --- | --- | --- |
| `ts` | yes | Strict ISO-8601 UTC timestamp (the human lock/unlock time) |
| `kind` | yes | `lock` \| `unlock` |
| `ref` | yes | Locked ref, e.g. `U2` |
| `mpn` | yes | Manufacturer part number, e.g. `PT2399` |
| `locked` | yes | boolean; must be `true` for `kind: lock`, `false` for `kind: unlock` |
| `by` | yes | `human` only (agents never lock physical facts) |
| `pinout_sha256` | no | 64-hex canonical pinout hash (present on lock events; preserved on unlock events when known) |
| `evidence_sha256` | no | 64-hex canonical evidence hash (present on lock events; preserved on unlock events when known) |
| `reason` | no | Short reason for lock/unlock when provided |
| `note` | no | Optional human note |
| `scene` | no | int 1–7 (common optional field) |
| `seeded` | no | bool; seed/backfill rows are labeled, never claimed live |

Example:

```json
{"ts":"2026-12-18T08:56:23Z","kind":"lock","ref":"U2","mpn":"PT2399","locked":true,"pinout_sha256":"<64-hex>","evidence_sha256":"<64-hex>","by":"human","note":"datasheet p.3 pinout confirmed"}
```
