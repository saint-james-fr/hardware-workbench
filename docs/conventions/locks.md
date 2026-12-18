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
| `status` | yes | `draft` \| `locked` \| `stale` |
| `package` | no | e.g. `DIP-16` |
| `pinout` | yes | map pin number → function/net (mapping key must exist) |
| `evidence` | yes | list of evidence objects (array key must exist) |
| `locked_at` | if locked | strict ISO-8601 timestamp, e.g. `2026-12-18T08:56:23Z` |
| `locked_by` | if locked | `human` only |

**Draft vs locked empty rule:** the `pinout` mapping and `evidence` list keys are always required, but a `draft` or `stale` lock may have an empty pinout/evidence while being prepared. A `status: locked` lock must have non-empty `pinout` values (`LOCK_PINOUT_EMPTY`) and at least one evidence entry (`LOCK_EVIDENCE_EMPTY`).

## Evidence entries

Each `evidence` list item is an object with required non-empty `type` (e.g. `datasheet`), plus optional fields (not a required `ref`):

| Key | Notes |
| --- | --- |
| `type` | required; e.g. `datasheet`, `figure`, `order-info` |
| `mpn` | optional; when present must match the sidecar `mpn` and lock `mpn` |
| `page` | optional page number/string |
| `section` | optional section/table citation |
| `sha256_file` | optional relative path to the datasheet sidecar; must match `datasheets/*.sha256.json` inside the project |
| `sha256` | optional digest binding; required in practice for locked evidence (missing -> warning `LOCK_EVIDENCE_UNBOUND`) and compared case-insensitively to the sidecar `sha256` |

The referenced sidecar is parsed and validated as a JSON object with `mpn`, `file` (inside the project), `sha256` (64-hex), `bytes` (non-negative integer), `source`, and strict ISO `fetched_at`. Sidecar `mpn` must match the lock `mpn` and the evidence `mpn` when present (`LOCK_EVIDENCE_MPN_MISMATCH`). A locked lock with evidence lacking `sha256_file` gets warning `LOCK_EVIDENCE_UNHASHED`.

## Stale

When `datasheets/<mpn>.sha256.json` changes or netlist YAML edits refs/nets touching this lock, set `status: stale` in a new commit until human re-locks. Agents must not flip `stale` or `locked` automatically.

## Validation (`hwb validate`)

- Lock fields: `ref`, `mpn`, `status` (`draft` \| `locked` \| `stale`), `pinout` mapping and `evidence` list; non-empty pinout/evidence only required when `status: locked` (`LOCK_PINOUT_EMPTY`, `LOCK_EVIDENCE_EMPTY`), as described above.
- Evidence entries: objects with non-empty `type`; `sha256_file` must be a relative path matching `datasheets/*.sha256.json` and contained in the project via `path.relative()`, pointing to an existing sidecar; the sidecar shape/MPN is validated. A locked evidence entry lacking `sha256` gets warning `LOCK_EVIDENCE_UNBOUND`.
- `locked` locks need non-empty pinout string values, strict ISO-8601 `locked_at` (`LOCK_AT_FORMAT`), and `locked_by: human`.
- If the project has `circuits/**/*.yaml` files with a `parts` map, each lock `ref` must appear in at least one circuit's parts (`LOCK_REF_NOT_IN_CIRCUIT` catches stale/renamed refs).
- **Minimal lock↔circuit grounding gate (DS-3 Option B):**
  - Lock `pinout` keys must cover every pin of that `ref` used in circuit `nets` or `unconnected` (`LOCK_PINOUT_MISSING`), with no extra lock pinout keys outside those declared pins (`LOCK_PINOUT_EXTRA`; a `ref.*` unconnected wildcard accepts remaining lock pins). Both are deterministic `error` findings.
  - `mpn` must match the circuit part's `part`/`mpn` when derivable (`LOCK_MPN_MISMATCH`). `package` must match a circuit part `package`/`type: dip` + `pins: N`, or a known catalog DIP part (e.g. `PT2399` -> `DIP-16`, `TL072CP` -> `DIP-8`) (`LOCK_PACKAGE_MISMATCH`). A locked lock with a DIP part whose package still cannot be derived gets warning `LOCK_PACKAGE_UNVERIFIED`.
  - **No pin-function ↔ net-name inference:** the check never compares pinout function strings to net names. `status: stale` stays a manual/human decision; agents must not auto-flip it.
  - **Residual limitation:** the deterministic gate checks pin *coverage*, MPN, and package, not the semantic correctness of pin-function labels — a lock that swaps functions between two used pins (e.g. pin 1/pin 3) still covers the same pin set and passes. Datasheet citation + human lock review remain the grounding for function correctness.
  - **Stale detection (P2.2+):** for `status: locked`, `hwb validate` warns `LOCK_STALE_DATASHEET` when the sidecar `fetched_at` is newer than `locked_at` and `LOCK_STALE_EVIDENCE` when an evidence `sha256` differs from the sidecar digest. Timestamps are compared with strict ISO parsing; missing/invalid timestamps fail closed as stale warnings (not lexicographic compare). The visualizer registry marks stale/invalid locked locks with a reason/needs-you item. A human then reviews and re-locks.
- Datasheet sidecars themselves are validated (shape, filename/MPN match, containment, byte length and on-disk PDF hash when the PDF exists).

**Gate policy:** run `hwb validate` before compile/LVS (`netlist_lvs` / `netlist_compile` or `npm run lvs`). A lock↔circuit error must be fixed before trusting layout/LVS output.

Template: `templates/project/locks/_example.yaml`.
