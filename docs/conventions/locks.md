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
| `pinout_sha256` | if locked (backfilled) | content-addressed SHA-256 of the canonical pinout; written by the human lock flow |
| `evidence_sha256` | if locked (backfilled) | content-addressed SHA-256 of the canonical evidence list; written by the human lock flow |

**Draft vs locked empty rule:** the `pinout` mapping and `evidence` list keys are always required, but a `draft` or `stale` lock may have an empty pinout/evidence while being prepared. A `status: locked` lock must have non-empty `pinout` values (`LOCK_PINOUT_EMPTY`) and at least one evidence entry (`LOCK_EVIDENCE_EMPTY`).

## Content-addressed hashes

On every human lock, the harness recomputes and writes `pinout_sha256` and `evidence_sha256` alongside `locked_by`, `locked_at`, and `status: locked`. They bind the lock file to the exact pinout and citations reviewed by the human: the desk shows both on the lock card, sends them back with the signature, and the server answers 409 when the file says something else by then; `hwb validate` recomputes them whenever present.

Canonical serialization (helpers in `src/harness/lock-hashes.ts`; lowercase SHA-256 hex):

- **`pinout_sha256`**: compact JSON object of pin → function string with keys in codepoint order (`{"1":"VCC","10":"OP1-IN",...}`), no insignificant whitespace.
- **`evidence_sha256`**: each evidence entry reduced to the fixed field order `type`, `mpn`, `page`, `section`, `sha256_file`, `sha256`, `quote`, `pdf_page_text_sha256` (only fields present are included); scalar strings are trimmed and internal whitespace collapsed, `sha256`/`pdf_page_text_sha256` are lowercased, `page` is stringified. Canonical entries are sorted by their compact JSON text, serialized as a compact JSON array, then SHA-256 hashed.

Validation:

- If `pinout_sha256` or `evidence_sha256` is present and disagrees with the recomputed canonical hash, `hwb validate` emits deterministic errors `LOCK_PINOUT_HASH_MISMATCH` / `LOCK_EVIDENCE_HASH_MISMATCH` (with expected/actual digests).
- A `status: locked` lock missing either field emits warning `LOCK_HASH_UNBOUND` (with the exact expected fields/values) so pre-existing locks keep validating while the human/reviewer backfills or re-locks. A draft or stale lock should not carry invented hashes; the human lock flow adds them on lock.

## Evidence entries

Each `evidence` list item is an object with required non-empty `type` (e.g. `datasheet`), plus optional fields (not a required `ref`):

| Key | Notes |
| --- | --- |
| `type` | required; e.g. `datasheet`, `figure`, `order-info` |
| `mpn` | optional; when present must match the sidecar `mpn` and lock `mpn` |
| `page` | optional page number/string; numeric when using `quote` / `pdf_page_text_sha256` |
| `section` | optional section/table citation |
| `sha256_file` | optional relative path to the datasheet sidecar; must match `datasheets/*.sha256.json` inside the project |
| `sha256` | optional digest binding; required in practice for locked evidence (missing -> warning `LOCK_EVIDENCE_UNBOUND`) and compared case-insensitively to the sidecar `sha256` |
| `quote` | optional verbatim text from the cited `page`; checked on `pdftotext -layout -f <page> -l <page>` with whitespace/case normalization |
| `pdf_page_text_sha256` | optional SHA-256 of the canonical cited page text (trim/collapse whitespace per line, drop empty lines, join with `\n`; see `canonicalizePdfPageText` / `pdfPageTextSha256` in `src/harness/datasheet.ts`) |

The referenced sidecar is parsed and validated as a JSON object with `mpn`, `file` (inside the project), `sha256` (64-hex), `bytes` (non-negative integer), `source`, and strict ISO `fetched_at`. Sidecar `mpn` must match the lock `mpn` and the evidence `mpn` when present (`LOCK_EVIDENCE_MPN_MISMATCH`). A locked lock with evidence lacking `sha256_file` gets warning `LOCK_EVIDENCE_UNHASHED`.

### Quote + page-text evidence validation

If an evidence entry includes `quote`:

- `hwb validate` extracts the PDF page with `pdftotext -layout -f <page> -l <page> <pdf> -` (via the sidecar `file`).
- If the tool, PDF, or numeric page is unavailable, it emits warning `LOCK_EVIDENCE_QUOTE_UNVERIFIED` (grounding cannot be checked, not a hard failure for gitignored PDFs).
- Otherwise it normalizes whitespace/case (collapse whitespace runs, trim, lowercase) and checks that the quote is a substring of the page text. A missing quote is an error `LOCK_EVIDENCE_QUOTE_MISMATCH` with the evidence entry ref, page, and next action to fix the citation/page.
- If `pdf_page_text_sha256` is also present, the canonicalized page text is hashed and compared case-insensitively; a mismatch is error `LOCK_EVIDENCE_PAGE_HASH_MISMATCH` with expected/actual digests.
- Existing locks without `quote` remain valid and emit no quote warning.

Datasheet extraction (`hwb datasheet extract` / `extractDatasheet`) writes candidate pin-table rows to `datasheets/extracted/<MPN>.json` as a **drafting aid only**; it never locks or flips `stale`/`locked`. A human reviews the extracted rows/quotes against the PDF and performs the lock.

## Lock/unlock event history (`events/locks.jsonl`)

The lock YAML is the current state; **history is append-only** in `events/locks.jsonl`. Every human lock and unlock appends one JSON object:

```json
{"ts":"2026-12-18T08:56:23Z","kind":"lock","ref":"U2","mpn":"PT2399","locked":true,"pinout_sha256":"<64-hex>","evidence_sha256":"<64-hex>","by":"human","reason":"datasheet p.3 pinout confirmed"}
```

Fields: required `ts`, `kind` (`lock` \| `unlock`), `ref`, `mpn`, `locked` (boolean), `by` (`human`); optional `pinout_sha256`, `evidence_sha256`, `reason`, `note`. See [jsonl-events.md](./jsonl-events.md). The harness ensures `events/` exists and appends without rewriting previous lines. Projects without the file remain valid; when present `hwb validate` validates each line.

**Unlock semantics:** unlocking a lock returns its YAML to a clean `draft` (`status: draft`, removing `locked_by`, `locked_at`, `pinout_sha256`, `evidence_sha256`) so it behaves like any other draft and can be edited/prepared again. Provenance is **not** destroyed: the prior lock event (with its hashes) and the new `unlock` event remain in `events/locks.jsonl`, which is the append-only audit trail. Locking again writes fresh hashes and appends a new `lock` event. Agents must never edit lock files or `events/locks.jsonl` to lock/unlock physical facts.

## Stale

When `datasheets/<mpn>.sha256.json` changes or netlist YAML edits refs/nets touching this lock, set `status: stale` in a new commit until human re-locks. Agents must not flip `stale` or `locked` automatically.

## Validation (`hwb validate`)

- Lock fields: `ref`, `mpn`, `status` (`draft` \| `locked` \| `stale`), `pinout` mapping and `evidence` list; non-empty pinout/evidence only required when `status: locked` (`LOCK_PINOUT_EMPTY`, `LOCK_EVIDENCE_EMPTY`), as described above.
- Evidence entries: objects with non-empty `type`; `sha256_file` must be a relative path matching `datasheets/*.sha256.json` and contained in the project via `path.relative()`, pointing to an existing sidecar; the sidecar shape/MPN is validated. A locked evidence entry lacking `sha256` gets warning `LOCK_EVIDENCE_UNBOUND`. Quote/page-hash checks emit `LOCK_EVIDENCE_QUOTE_UNVERIFIED` (warning) / `LOCK_EVIDENCE_QUOTE_MISMATCH` (error) / `LOCK_EVIDENCE_PAGE_HASH_MISMATCH` (error) as above.
- Content-addressed hashes: present `pinout_sha256`/`evidence_sha256` must match recomputed canonical hashes (`LOCK_PINOUT_HASH_MISMATCH` / `LOCK_EVIDENCE_HASH_MISMATCH` errors); locked locks missing them get warning `LOCK_HASH_UNBOUND`.
- `locked` locks need non-empty pinout string values, strict ISO-8601 `locked_at` (`LOCK_AT_FORMAT`), and `locked_by: human`.
- If the project has `circuits/**/*.yaml` files with a `parts` map, each lock `ref` must appear in at least one circuit's parts (`LOCK_REF_NOT_IN_CIRCUIT` catches stale/renamed refs).
- **Minimal lock↔circuit grounding gate (DS-3 Option B):**
  - Lock `pinout` keys must cover every pin of that `ref` used in circuit `nets` or `unconnected` (`LOCK_PINOUT_MISSING`), with no extra lock pinout keys outside those declared pins (`LOCK_PINOUT_EXTRA`; a `ref.*` unconnected wildcard accepts remaining lock pins). Both are deterministic `error` findings.
  - `mpn` must match the circuit part's `part`/`mpn` when derivable (`LOCK_MPN_MISMATCH`). `package` must match a circuit part `package`/`type: dip` + `pins: N`, or a known catalog DIP part (e.g. `PT2399` -> `DIP-16`, `TL072CP` -> `DIP-8`) (`LOCK_PACKAGE_MISMATCH`). A locked lock with a DIP part whose package still cannot be derived gets warning `LOCK_PACKAGE_UNVERIFIED`.
  - **No pin-function ↔ net-name inference:** the check never compares pinout function strings to net names. `status: stale` stays a manual/human decision; agents must not auto-flip it.
  - **Residual limitation:** the deterministic gate checks pin *coverage*, MPN, and package, not the semantic correctness of pin-function labels — a lock that swaps functions between two used pins (e.g. pin 1/pin 3) still covers the same pin set and passes. Datasheet citation + human lock review remain the grounding for function correctness.
  - **Stale detection (P2.2+):** for `status: locked`, `hwb validate` warns `LOCK_STALE_DATASHEET` when the sidecar `fetched_at` is newer than `locked_at` and `LOCK_STALE_EVIDENCE` when an evidence `sha256` differs from the sidecar digest. Timestamps are compared with strict ISO parsing; missing/invalid timestamps fail closed as stale warnings (not lexicographic compare). The visualizer registry marks stale/invalid locked locks with a reason/needs-you item. A human then reviews and re-locks.
- Datasheet sidecars themselves are validated (shape, filename/MPN match, containment, byte length and on-disk PDF hash when the PDF exists).
- `events/locks.jsonl` is validated when present (`JSONL_*` required fields/types/enums; missing file is valid).

**Gate policy:** run `hwb validate` before compile/LVS (`netlist_lvs` / `netlist_compile` or `npm run lvs`). A lock↔circuit error must be fixed before trusting layout/LVS output.

Template: `templates/project/locks/_example.yaml`.
