# Locks (`locks/`)

**One YAML file per locked subject** — usually one IC or connector ref (`locks/u2-pt2399.yaml`, `locks/j1-stereo.yaml`).

Why not a single index file:

- Partial **stale** when one ref’s datasheet changes
- Clearer git blame and human review
- Matches “lock this pinout” UX one component at a time

## Required fields

| Key | Required | Notes |
| --- | --- | --- |
| `ref` | yes | Schematic/board ref |
| `mpn` | yes | Manufacturer part |
| `status` | yes | `draft` \| `locked` |
| `package` | no | e.g. `DIP-16` |
| `pinout` | yes | map pin number → function/net |
| `evidence` | yes | list of `{type, ref}` — datasheet page, figure, sha256 |
| `locked_at` | if locked | ISO-8601 |
| `locked_by` | if locked | `human` |

## Stale

When `datasheets/<mpn>.sha256.json` changes or netlist YAML edits refs/nets touching this lock, set `status: stale` in a new commit until human re-locks.

## Validation (`hwb validate`)

- Lock fields: `ref`, `mpn`, `status` (`draft` \| `locked` \| `stale`), non-empty `pinout` mapping and `evidence` list.
- Evidence entries must be objects with non-empty `type`; `sha256_file` (when present) must stay inside the project and point to an existing datasheet sidecar (`datasheets/*.sha256.json`). A locked lock with evidence lacking `sha256_file` gets a warning.
- `locked` locks need non-empty pinout string values, ISO-8601 `locked_at`, and `locked_by: human`.
- If the project has `circuits/**/*.yaml` files with a `parts` map, each lock `ref` must appear in at least one circuit's parts (`LOCK_REF_NOT_IN_CIRCUIT` catches stale/renamed refs).
- Datasheet sidecars themselves are validated (shape + on-disk PDF hash match when the PDF exists).

Template: `templates/project/locks/_example.yaml`.