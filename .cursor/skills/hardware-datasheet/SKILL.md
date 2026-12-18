---
name: hardware-datasheet
description: >-
  Fetch primary component datasheets into a hardware project, hash them, extract pin
  tables/page references, and prepare lock evidence. Use when verifying pinouts, creating
  datasheet sidecars, or auditing stale/unsupported parts before schematic/breadboard work.
---

# Hardware datasheet & pin evidence

Always get the **manufacturer's own datasheet** (PDF) when possible; vendor product pages are a fallback. Do not invent pinouts from memory or a cheap module's silkscreen.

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
6. **Draft lock only** (`locks/<ref>-<mpn>.yaml`): fill pinout map, package, `status: draft`, evidence entries pointing to the sidecar + page. Evidence entries have `type` plus optional `mpn`, `page`, `section`, `sha256_file`, `sha256` (no required `ref`): bind the digest with `sha256: <sidecar sha256>` so locked evidence is provenance-bound. You may add:
   - `quote`: verbatim text from the cited page (validated by `hwb validate` via `pdftotext -layout -f <page> -l <page>`, whitespace/case-normalized; mismatch -> `LOCK_EVIDENCE_QUOTE_MISMATCH`, tool/PDF/page absent -> warning `LOCK_EVIDENCE_QUOTE_UNVERIFIED`);
   - `pdf_page_text_sha256`: canonical hash of the cited page text (`canonicalizePdfPageText` / `pdfPageTextSha256` in `src/harness/datasheet.ts`; mismatch -> `LOCK_EVIDENCE_PAGE_HASH_MISMATCH`).
   **Do not set `locked_by: human` / `status: locked` / `pinout_sha256` / `evidence_sha256`** — human gate G2. The human lock flow writes both content-addressed hashes and appends a `lock` event to `events/locks.jsonl`. Agents never edit `events/locks.jsonl` or lock files to lock/unlock.
7. **Log** the fetch/hash/extraction in `events/tool.jsonl` and note any stale/contradictory source.

## Checks

- `hwb validate` checks lock shape (`ref`, `mpn`, `status`; non-empty `pinout`/`evidence` required for `status: locked`; strict ISO `locked_at` and human-only `locked_by` for `locked`), content-addressed hashes (`pinout_sha256`/`evidence_sha256`: mismatches are errors `LOCK_PINOUT_HASH_MISMATCH` / `LOCK_EVIDENCE_HASH_MISMATCH`; locked locks missing them warn `LOCK_HASH_UNBOUND`), evidence entries (`type` required; `sha256_file` must be a relative `datasheets/*.sha256.json` path inside the project; sidecar shape/MPN must match; locked evidence without `sha256` gets `LOCK_EVIDENCE_UNBOUND`; digest mismatch gets `LOCK_STALE_EVIDENCE`; quote/page-hash evidence gets `LOCK_EVIDENCE_QUOTE_UNVERIFIED` warning or `LOCK_EVIDENCE_QUOTE_MISMATCH` / `LOCK_EVIDENCE_PAGE_HASH_MISMATCH` errors; invalid/missing timestamps fail closed as stale), `events/locks.jsonl` when present (`kind: lock|unlock`, `by: human`, required fields), and lock↔circuit coverage/MPN/package (`LOCK_PINOUT_MISSING`/`EXTRA`, `LOCK_MPN_MISMATCH`, `LOCK_PACKAGE_MISMATCH`, `LOCK_PACKAGE_UNVERIFIED` for unverifiable locked DIP packages). Function labels are never inferred from net names; swapped pin functions within a covered set remain a human review risk.
- Datasheet sidecars require `mpn`, `file`, `sha256` (64-hex, case-insensitive compare), `bytes`, `source`, strict ISO `fetched_at`; sidecar `mpn` must match `<MPN>.sha256.json`; `file` must stay inside the project; on-disk PDF hash and byte length must match when the PDF exists.
- If the PDF hash changes or netlist refs/nets touching a lock change, mark the lock `status: stale` in a commit until a human re-locks. Agents never flip `stale`/`locked` automatically.
- Existing locks without `quote` remain valid with no quote warning. Unlocking returns the YAML to a clean draft; prior hashes/history stay in append-only `events/locks.jsonl`.

## Pitfalls

- Fake/reject ICs and mislabeled marketplace datasheets (especially PT2399 clones/fakes): cite genuine manufacturer docs and buy from reputable distributors.
- Pin numbering vs viewing direction (top view) and package variants (DIP/SOIC/TO-92) — record package explicitly.
- Do not trust generic “equivalent” datasheets when pinout/polarity/package differs.
