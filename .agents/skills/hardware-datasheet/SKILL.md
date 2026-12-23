---
name: hardware-datasheet
description: >-
  Fetch primary component datasheets into a hardware project, hash them, extract pin
  tables/page references, author the normalized datasheet export with provenance quotes,
  and prepare lock evidence. Use when verifying pinouts/ratings, creating datasheet
  sidecars, normalizing specs, or auditing stale/unsupported parts before schematic/breadboard work.
---

# Hardware datasheet & pin evidence

Always get the **manufacturer's own datasheet** (PDF) when possible; vendor product pages are a fallback. Do not invent pinouts from memory or a cheap module's silkscreen.

## Mechanical drawings and board facts

Pin tables are only half of the evidence. Before a layout, read these from the drawing of the exact
MPN and package, and write them with file and page in `spec/fab-constraints/<variant>.yaml`
([docs/conventions/fab-check.md](../../../docs/conventions/fab-check.md)): supply and ground pins,
connector opening relative to pin 1, shaft axis relative to the pins, rotation sense of a potentiometer,
minimum supply voltage, required capacitors.

- Drawings are often images without text. Render the page (`pdftoppm -f <n> -l <n> -r 200 -png`), look at
  it, and check each dimension line's two end points: hole centre, hole edge or body. Misread end points moved
  a pot axis by 1.5 mm and its mounting slots by 0.9 mm.
- Check the sum: dimensions in one direction must add up to the total length.
- Never confirm a drawing with the CAD, a render or a spec that was made from the same reading.

## Workflow

1. **Confirm MPN/package** from `bom/current.yaml` → `bom/versions/<rev>.yaml` and `hwb.yaml`.
2. **Use the harness command** when available (it validates `%PDF-`, writes the PDF and sha256 sidecar):
   ```bash
   npm --prefix /Users/maxencerobinet/code/apps/hardware-workbench run hwb -- \
     datasheet fetch <MPN> --url <official-url> --project ~/hardware-projects/<project> --note "datasheet revision/page note"
   # or from an already-downloaded PDF:
   npm --prefix /Users/maxencerobinet/code/apps/hardware-workbench run hwb -- \
     datasheet fetch <MPN> --file /path/to/<MPN>.pdf --source <official-url> --project ~/hardware-projects/<project>
   ```
   This writes `datasheets/<MPN>.pdf` (gitignored in templates) and `datasheets/<MPN>.sha256.json` (tracked).
3. **Or download manually** to `datasheets/<MPN>.pdf` (gitignored in templates; keep the file on disk).
   - Prefer official manufacturer URL; if TLS cert chain locally fails, verify the document content/title/revision before trusting a mirror. Record the canonical source URL.
4. **Hash + sidecar in git:** `datasheets/<MPN>.sha256.json`
   ```json
   {
     "mpn": "PT2399",
     "file": "datasheets/PT2399.pdf",
     "sha256": "<hex>",
     "bytes": 727622,
     "source": "https://…",
     "fetched_at": "2026-12-18T01:03:25Z",
     "note": "PT2399 V1.9 (March 2022); pinout p.3."
   }
   ```
   Compute with `shasum -a 256`/`sha256sum`; never write a placeholder hash.
5. **Extract evidence as a drafting aid** with `pdftotext -layout datasheets/<MPN>.pdf -` (or `hwb datasheet extract <MPN> --project ~/hardware-projects/<project> --pages <n>` / `extractDatasheet` once CLI wiring is present). Extraction writes candidate pin-table rows to `datasheets/extracted/<MPN>.json`; **it is not a lock** and never auto-locks or flips `stale`/`locked`. Record exact page/section for pin function, package/order info, absolute max/recommended conditions, application circuit notes.
6. **Author the normalized datasheet export** (`datasheets/normalized/<MPN>.json`, advisory only — never a lock):
   - Run `datasheet template [<category>] [--json]` first (24 categories: `op-amp`, `regulator`, `digital-potentiometer`, `audio-delay`, `switch`, `potentiometer`, `mosfet`, `bjt`, `diode`, `timer-ic`, `voltage-reference`, `switching-regulator`, `adc`, `logic-ic`, `microcontroller`, `audio-amplifier`, `optocoupler`, `relay`, `sensor`, `connector`, `capacitor`, `resistor`, `inductor`, `led`; use the template's expected fields/aliases/hints and optional skeleton). The export is an **open template**: you may add custom lowercase `snake_case` top-level parameter sections, `extra` fields on parameters/pins, `notes`, and explicit `gaps`.
   - Read the relevant PDF pages with `pdftotext -layout -f <n> -l <n> datasheets/<MPN>.pdf -` (quotes are checked against this exact layout text with whitespace/case normalization).
   - Build a draft JSON per [docs/conventions/datasheets.md](../../../docs/conventions/datasheets.md) / `docs/conventions/schemas/datasheet-normalized.schema.json`: identity (manufacturer, category, package, revision), pins + pin-table citation, and parameter lists `absolute_maximum`, `recommended_operating`, `electrical`, `mechanical` (use `[]` if absent and explain in `notes`).
   - Extract only the **important** parameters for the part's job — the category template + `docs/conventions/datasheets.md` checklist define them. Always keep `min`/`typ`/`max` separate, capture test `conditions` (temperature/supply/load/package variant), and cite `source: { page, section?, quote }` for every value (quote the full parameter/value row, not one token). **Every numeric bound must appear as a number in its cited quote**; for tolerance/unit-derived bounds set `"derived": true` and explain in `note`. **Absolute maximum ratings are stress limits, never operating points** — keep them in `absolute_maximum`, never copy them into `recommended_operating`.
   - **Completeness:** every expected template field must be extracted or explicitly acknowledged in `gaps` (`{ parameter | section, reason }`), e.g. when the datasheet has no absolute-maximum/current/power table. Silent omissions fail `DATASHEET_NORMALIZED_INCOMPLETE`; unmatched gap names warn. Untemplated categories warn but base validation still runs.
   - Omit `source` in the draft; the harness binds it to the sidecar `sha256` and stamps `generated_at`:
     ```bash
     npm --prefix /Users/maxencerobinet/code/apps/hardware-workbench run hwb -- \
       datasheet normalize <MPN> --file /path/to/<MPN>.draft.json --project ~/hardware-projects/<project>
     # iterate with --dry-run; re-check any time with:
     npm --prefix /Users/maxencerobinet/code/apps/hardware-workbench run hwb -- \
       datasheet check <MPN> --project ~/hardware-projects/<project>
     ```
   - The tool rejects errors and leaves the old export untouched (numeric value not in cited quote, template parameter missing without a gap, min ≤ typ ≤ max, recommended within matching absolute max, sidecar-digest staleness, mpn/filename mismatch, duplicate pins, quote mismatches). Weak quotes (<6 chars) warn; missing PDF/`pdftotext` or image-only pages with no extractable text layer is a single `DATASHEET_NORMALIZED_QUOTE_UNVERIFIED` warning (drawing dimensions on scanned pages remain visually transcribed and advisory). `hwb validate` checks all exports too. If the PDF was re-fetched, re-extract values/quotes and re-normalize.
   - **Consumers:** another agent gets a normalized summary (identity/counts/custom sections/gaps) from `hwb context` cold-resume output, and `hwb schematic explain` lists normalized values/citations for the refs/locks/datasheet it explains. Read the full JSON with `hwb file read datasheets/normalized/<MPN>.json --project <dir>`. Treat normalized data as advisory; fall back to the PDF for anything not covered.
   - Record gaps/limitations in `notes` rather than guessing; never invent pin functions or ratings.
7. **Draft lock only** (`locks/<ref>-<mpn>.yaml`): fill pinout map, package, `status: draft`, evidence entries pointing to the sidecar + page. Evidence entries have `type` plus optional `mpn`, `page`, `section`, `sha256_file`, `sha256` (no required `ref`): bind the digest with `sha256: <sidecar sha256>` so locked evidence is provenance-bound. You may add:
   - `quote`: verbatim text from the cited page (validated by `hwb validate` via `pdftotext -layout -f <page> -l <page>`, whitespace/case-normalized; mismatch -> `LOCK_EVIDENCE_QUOTE_MISMATCH`, tool/PDF/page absent -> warning `LOCK_EVIDENCE_QUOTE_UNVERIFIED`);
   - `pdf_page_text_sha256`: canonical hash of the cited page text (`canonicalizePdfPageText` / `pdfPageTextSha256` in `src/harness/datasheet.ts`; mismatch -> `LOCK_EVIDENCE_PAGE_HASH_MISMATCH`).
   **Do not set `locked_by: human` / `status: locked` / `pinout_sha256` / `evidence_sha256`** — human gate G2. The human lock flow writes both content-addressed hashes and appends a `lock` event to `events/locks.jsonl`. Agents never edit `events/locks.jsonl` or lock files to lock/unlock.
8. **Log** the fetch/hash/extraction/normalize in `events/tool.jsonl` (fetch/extract/normalize auto-log; a manual edit of `datasheets/normalized/*.json` is not a lock) and note any stale/contradictory source.

## Checks

- **Normalized export** (`hwb datasheet template|check`, `hwb validate`): schema fields, sidecar digest binding/staleness (`DATASHEET_NORMALIZED_STALE`/`_SOURCE_MISMATCH`/`_SOURCE_MISSING`), mpn/filename match, duplicate pins, numeric min ≤ typ ≤ max (`DATASHEET_NORMALIZED_ORDER`), numeric bounds appearing in the cited quote (`DATASHEET_NORMALIZED_VALUE_UNVERIFIED`; `derived: true` + note for derivations), template completeness with explicit gaps (`DATASHEET_NORMALIZED_INCOMPLETE`, `_GAP_UNMATCHED`, `_CATEGORY_UNTEMPLATED`), recommended bounds within matching absolute-maximum bounds (`DATASHEET_NORMALIZED_RECOMMENDED_EXCEEDS_ABS_MAX`), and quote/page matching against `pdftotext -layout` (`DATASHEET_NORMALIZED_QUOTE_MISMATCH` error, `_QUOTE_WEAK` warning; `_QUOTE_UNVERIFIED` warning when PDF/`pdftotext` absent or the page has no extractable text layer). Normalized data is advisory and never substitutes for a human lock.
- `hwb validate` checks lock shape (`ref`, `mpn`, `status`; non-empty `pinout`/`evidence` required for `status: locked`; strict ISO `locked_at` and human-only `locked_by` for `locked`), content-addressed hashes (`pinout_sha256`/`evidence_sha256`: mismatches are errors `LOCK_PINOUT_HASH_MISMATCH` / `LOCK_EVIDENCE_HASH_MISMATCH`; locked locks missing them warn `LOCK_HASH_UNBOUND`), evidence entries (`type` required; `sha256_file` must be a relative `datasheets/*.sha256.json` path inside the project; sidecar shape/MPN must match; locked evidence without `sha256` gets `LOCK_EVIDENCE_UNBOUND`; digest mismatch gets `LOCK_STALE_EVIDENCE`; quote/page-hash evidence gets `LOCK_EVIDENCE_QUOTE_UNVERIFIED` warning or `LOCK_EVIDENCE_QUOTE_MISMATCH` / `LOCK_EVIDENCE_PAGE_HASH_MISMATCH` errors; invalid/missing timestamps fail closed as stale), `events/locks.jsonl` when present (`kind: lock|unlock`, `by: human`, required fields), and lock↔circuit coverage/MPN/package (`LOCK_PINOUT_MISSING`/`EXTRA`, `LOCK_MPN_MISMATCH`, `LOCK_PACKAGE_MISMATCH`, `LOCK_PACKAGE_UNVERIFIED` for unverifiable locked DIP packages). Function labels are never inferred from net names; swapped pin functions within a covered set remain a human review risk.
- Datasheet sidecars require `mpn`, `file`, `sha256` (64-hex, case-insensitive compare), `bytes`, `source`, strict ISO `fetched_at`; sidecar `mpn` must match `<MPN>.sha256.json`; `file` must stay inside the project; on-disk PDF hash and byte length must match when the PDF exists.
- If the PDF hash changes or netlist refs/nets touching a lock change, mark the lock `status: stale` in a commit until a human re-locks. Agents never flip `stale`/`locked` automatically.
- Existing locks without `quote` remain valid with no quote warning. Unlocking returns the YAML to a clean draft; prior hashes/history stay in append-only `events/locks.jsonl`.

## Pitfalls

- Fake/reject ICs and mislabeled marketplace datasheets (especially PT2399 clones/fakes): cite genuine manufacturer docs and buy from reputable distributors.
- Pin numbering vs viewing direction (top view) and package variants (DIP/SOIC/TO-92) — record package explicitly.
- Do not trust generic “equivalent” datasheets when pinout/polarity/package differs.
- Do not turn absolute maximum ratings into operating recommendations; keep conditions/package/chip-variant qualifiers with the values, and never digitize/guess curve data (keep plots as evidence).
