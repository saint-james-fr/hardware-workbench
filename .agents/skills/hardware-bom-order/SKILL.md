---
name: hardware-bom-order
description: >-
  Manage versioned BOMs, vendor exports, and order traces in a hardware project. Use for
  creating BOM revisions, selecting benchmarked parts, DigiKey/JLCPCB exports, and attaching
  orders with line-to-ref mapping.
---

# BOM, exports & orders

## Before a BOM baseline or part change

1. Read/update the reference benchmark in `spec/` ([rule](../../../docs/conventions/benchmark.md)): named reference designs, part trade-offs, sourcing risk, rejected alternatives. **No generic placeholder parts without a benchmark.**
2. Match the variant's `bom/variants/<variant>/current.yaml` with the spec and circuit refs. Keep parts synchronized with `circuits/*.yaml` and the schematic plan.
3. Respect cost direction from the PO (e.g. harness-focus = proven quality, not luxury default).
4. **Another package is another part.** When a value moves to a smaller package, recalculate its power
   (at most 60 % of the rating in use) and put the result in `resistors` of
   `spec/fab-constraints/<variant>.yaml`. The BOM footprint must match the board (`FAB_BOM_FOOTPRINT`).
5. Count assembly hardware from the drawing, not from habit: a female-female standoff needs two screws,
   and a knob must fit the shaft diameter. List it in `hardware.required`.

## Revision workflow

Each variant owns its BOM chain under `bom/variants/<variant>/`: `current.yaml` (pointer),
`versions/<YYYY-MM-DD-suffix>.yaml`, `exports/`. Revisions and exports are immutable. Fields, legacy
migration and validation: [docs/conventions/bom.md](../../../docs/conventions/bom.md).

Paths and commands are relative to the **workbench repo** (`visualizer.repo` in `hwb.yaml`); from a project
repo, use the `hwb_*` MCP tools or `npm --prefix <workbench repo> run hwb -- …` with absolute paths.

1. `hwb bom new-revision --variant <id> --reason "..."` copies the current revision and moves the pointer.
   Edit the new file only.
2. `hwb bom diff <from> <to> --variant <id>` — check that only the intended rows changed.
3. After a PCB or footprint change, link the revision in `eda/manifest.yaml`
   (`variants.<id>.schematic.bom_revision` / `pcb.bom_revision`).
4. `hwb bom export --vendor digikey|jlcpcb --revision <rev> --variant <id>`, or
   `hwb bom import --file <supplier.csv|json> --reason "..." [--dry-run]` for a supplier file.
5. `hwb order attach <files...> --vendor <vendor> --bom-revision <rev>` writes `orders/<id>/index.yaml`.
   Resolve every `needs-human-check` mapping with the user.
6. `hwb validate`, then `hwb log decision` for the material choices (`bom.revision`, `benchmark.parts`).

## Build medium and extra components (breakouts, sockets, boards)

Before choosing parts, read `build_medium` in `hwb.yaml` (`breadboard` | `perfboard` | `pcb`; set via
kickoff Q7 or `hwb project new --build-medium`). It changes what belongs in the BOM:

- **breadboard / perfboard:** prefer DIP/SIP parts, modules (Pico, Nano, B0505S, LCD backpack), or
  SMD parts carried on a breakout/adapter (SOIC→DIP, SOT-23→DIP). Label every non-circuit row with
  `kind`: `breakout`, `module`, `socket`, `header`, `board`, `mechanical`, `consumable`.
- **pcb:** use the SMD footprint directly and do **not** carry breakout adapter rows (`kind: breakout`
  on a pcb project warns `BOM_BREAKOUT_ON_PCB`).

Use BOM item metadata: `needed_qty`, `qty` (purchased units), optional `order_qty` (must equal
`qty`), `pack_size` (e.g. BOB-13655 4-pack → `4`), `used_by`/`for_ref` (refs covered), `included_on`
(part already on a module), `note`. `validate` enforces the shape and warns `BOM_PACK_QTY_SHORT` when
`qty × pack_size < needed_qty`. Example: 6 TLP modules on BOB-13655 → `qty: 2, pack_size: 4,
needed_qty: 6, used_by: [U3..U8]`.

Before BOM baseline, check the extra checklist: breakouts/adapters, modules/daughterboards,
sockets/headers/jumpers/hookup wire, carrier board (Perma-Proto/perfboard), power/protection externals
(DC jack, switch, fuse, reverse-polarity), enclosure/panel hardware (jacks, knobs, standoffs), and
consumables/spares. Modules may have onboard parts already (`included_on`) — do not double-order.
Breakout/module pad → leg maps go in `modules/<id>.yaml` (see `docs/conventions/modules.md`), never
assumed from silkscreen order. `hwb bredbord audit` recognizes labeled extras (`BOM_EXTRA_LABELED`)
and reports unset `build_medium` as an info note (`BUILD_MEDIUM_UNSET`).

## Sourcing notes

- Genuine ICs from reputable distributors (e.g. PT2399 fakes/factory rejects are common on cheap marketplaces).
- Prefer proven reference-grade passives/connectors within budget; explicitly note accepted equivalents and where grade differs.
- Fab export (JLC PCB-only) is not a parts BOM; keep vendor format notes on the order/spec.

## Pitfalls

- Changing a revision file in place after orders/exports reference it.
- BOM refs drifting from `circuits/*.yaml` or schematic plan; update via a new revision and note the sync.
- Forgetting mechanical/protection items (jacks, footswitch, DC jack, sockets, reverse-polarity diode) in a pedal BOM.
