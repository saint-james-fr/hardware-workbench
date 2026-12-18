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

Template: `templates/project/locks/_example.yaml`.