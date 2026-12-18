---
name: hardware-bom-order
description: >-
  Manage versioned BOMs, vendor exports, and order traces in a hardware project. Use for
  creating BOM revisions, selecting benchmarked parts, DigiKey/JLCPCB exports, and attaching
  orders with line-to-ref mapping.
---

# BOM, exports & orders

## Before a BOM baseline or part change

1. Read/update `spec/circuit-benchmark.md` ([benchmark rule](https://github.com/saint-james-fr/hardware-workbench/blob/master/docs/conventions/benchmark.md)): named reference designs, part trade-offs, sourcing risk, rejected alternatives. **No generic placeholder parts without a benchmark.**
2. Match `bom/current.yaml` revision and spec/circuit refs. Keep parts synchronized with `circuits/*.yaml` and the schematic plan.
3. Respect cost direction from the PO (e.g. harness-focus = proven quality, not luxury default).

## Revision workflow (v0 conventions)

- Create a **new file** `bom/versions/YYYY-MM-DD-<suffix>.yaml`; never overwrite/silently edit an existing revision.
- Use the harness instead of hand-copying when possible:
  ```bash
  npm --prefix /Users/maxencerobinet/code/apps/bredbord-compile run hwb -- \
    bom new-revision --reason "..." --project ~/code/hw/<project>
  npm --prefix /Users/maxencerobinet/code/apps/bredbord-compile run hwb -- \
    bom diff <from-rev> <to-rev> --project ~/code/hw/<project>
  ```
- Include `revision`, `reason`, `since`, `source`, `links` (spec/circuit/benchmark), and `items` (`ref`, `mpn`, `qty`, `description`, `footprint`, optional grade/note).
- Update `bom/current.yaml` pointer (`revision`, `reason`, `since`) — `bom new-revision` does this.
- Exports are immutable: `bom/exports/<vendor>-<revision>-<timestamp>.csv`; never edit after writing; reference them from `events/tool.jsonl`.
- Orders: `orders/<timestamp>-<vendor>/index.yaml` links order lines → BOM revision + ref/MPN/qty; bulky PDFs/CSVs stay on disk (gitignored), manifest/index in git. Resolve mapping mismatches (`needs-human-check`).
- Log material decisions in `decisions/log.jsonl` (`bom.revision`, `benchmark.parts`, etc.) and tool runs in `events/tool.jsonl`.
- **CLI:** `hwb bom export --vendor digikey|jlcpcb --revision <rev>` (immutable CSV under `bom/exports/`), `hwb bom import --file <supplier.csv|json> --reason <text> [--dry-run]` (normalizes columns, warns duplicate/unknown refs, writes new `versions/` file `source: import` + current pointer), and `hwb order attach <files...> --vendor <vendor> --bom-revision <rev>` (copies blobs to `orders/<id>/` + writes index with `mapping.status: needs-human-check`).
- Normalized supplier BOM/SBOM artifact: `bom/sbom/<project>-sbom-<bomRev>.json` (`hwb.sbom.v0`) with sources+hashes, per-ref circuit/schematic mapping (`resolved` / `resolved-placeholder` / `bom-only` / unresolved), warnings (procurement draft, BOM-only refs, placeholder equivalents, order/bench waiver), and order-mapping resolution.
- `hwb validate` checks `bom/current.yaml` resolves to an existing version, revision filename match, reason/items shape, unique refs, and positive qty.

## Sourcing notes

- Genuine ICs from reputable distributors (e.g. PT2399 fakes/factory rejects are common on cheap marketplaces).
- Prefer proven reference-grade passives/connectors within budget; explicitly note accepted equivalents and where grade differs.
- Fab export (JLC PCB-only) is not a parts BOM; keep vendor format notes on the order/spec.

## Pitfalls

- Changing a revision file in place after orders/exports reference it.
- BOM refs drifting from `circuits/*.yaml` or schematic plan; update via a new revision and note the sync.
- Forgetting mechanical/protection items (jacks, footswitch, DC jack, sockets, reverse-polarity diode) in a pedal BOM.
