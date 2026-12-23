# Escape analysis — a board with four blockers passed every gate (2026-12-23)

**Status:** fixes landed. Board: Clocker `v2.4A-FULLSMD-EXT-JLCPCB`. Nothing was ordered.
Corrected variant: `clocker-pcb-v2.5-FULLSMD-JLCPCB`. Gate: [fab-check](../conventions/fab-check.md).

## What happened

The order bundle was marked ready: ERC 0, DRC 0, "schematic parity PASS", "coverage PASS", matching
checksums, HEA reports present, renders reviewed. An independent review then found 22 faults. Four
would have made every board unusable:

- The MIDI IN optocoupler had its ground pin on no net.
- All 8 optocouplers would have been placed 5.3 mm off their pads.
- The 9 V jack faced into the board.
- The pot shaft missed its faceplate hole by 1.5 mm.

## Why no gate saw it

Every check was green because it compared the design with itself. The faults were in the inputs, so
each generated file repeated them faithfully.

| Fault | Check that was green | Why it could not see the fault |
| --- | --- | --- |
| Floating ground pin (F1) | ERC 0 | The script typed all 294 pins `passive` and put a no-connect flag on every pin without a net. ERC had nothing left to report. |
| | Schematic parity, LVS | Schematic and board came from the same netlist, so both lacked the pin. No rule asked for a decision on undeclared pins. |
| Shifted placements (F2) | "Coverage PASS" | It compared reference names, not coordinates. The custom footprint had its origin on pad 1; stock footprints are centred, so the CPL rule "use the footprint origin" had always worked. |
| Reversed jack (F3) | DRC, render review | DRC knows no plug direction. The product render drew an idealised jack, facing the right way. |
| Pot axis (F4), direction (F7) | Stack-up spec "verified" | The drawing is image-only and was misread (5.5 mm for 7.0 mm). The spec then cited the CAD as confirmation, and the CAD had been made from the spec. |
| ZIP without drills (F5) | Checksums OK | They prove that files are unchanged, not that they are sufficient. |
| Opto rotation (F6) | Skill followed | The skill itself listed offsets from a community table, with no evidence per part. Wrong by 90° for this package. |
| Remote decoupling (F8), thin power (F12), solid ground pads (F13) | DRC 0 | DRC only checks the rules it is given; none covered these. The placement script packed capacitors into a grid by value. |
| 5 V under 4.5 V (F9), resistor ratings (F10, F11) | HEA report present | The report was about an earlier variant. Diode drops and the change from 1206 to 0805 were not recalculated. |
| Pot leg slots 0.9 mm too far out (found in v2.5) | `fab-check` PASS | See below. |
| No designators (F14), hardware short (F15), dead ports (F16), text (F18-F21) | None | Nobody owned these checks. |

## Root causes

1. **Circular evidence.** The two sides of a check had one source. This is behind all four blockers.
2. **A green result was not questioned.** Nobody asked which fault would turn it red. ERC could not
   fail at all.
3. **Status was inherited.** Changing THT to SMD changes footprints, power ratings, thermal behaviour
   and placement, but "verified", the HEA report and the footprint list were carried over.
   `footprints check` reported DIP footprints as ready for an SMD board.
4. **Skills gave answers instead of methods.** The rotation table looked like a rule, so it was applied.
   The layout checklist said "as close as possible", which cannot fail.
5. **Hidden conversions.** Pin remaps such as TO-92 to SOT-23 lived in scripts, not in reviewable files.
6. **The author signed off.** The agent that made the board also made the checks and wrote "ready".

## What changed

| Root cause | Change | Where |
| --- | --- | --- |
| 1, 5 | Datasheet facts are written down with file and page, separately from the layout, and compared with the board | `spec/fab-constraints/<variant>.yaml`, `src/harness/fab-check.ts` |
| 2 | `FAB_ERC_VACUOUS`; missing constraints fail the gate; each code has a test that breaks a good board and expects red | `tests/harness-fab-check.test.ts` |
| 3 | Per-variant constraints, footprint groups and BOM package check; bundle compared with current sources | `src/harness/footprints.ts`, `FAB_BOM_FOOTPRINT`, `FAB_BUNDLE_STALE` |
| 4 | Rotation table removed; offsets are calculated from the JLC library footprint | [jlc-library-footprints.mjs](../workbench/easyeda-invoke/jlc-library-footprints.mjs), `hardware-artifact-export` |
| 6 | `export-sync` refuses fab files while the gate fails; an independent review is required before the order | `src/harness/pcb.ts`, `AGENTS.md`, `hardware-pcb-layout` |

Two more tool faults were found on the way and fixed: `export-sync` left the old hash of a re-exported
file in the manifest, and no EasyEDA recipe could run as documented, because `invoke` rejects `export`.
`run-pcb-drc.mjs` also reported `ok: true` when DRC had not run.

## Did the gate work on the new board?

It failed several times on my own v2.5 work before it passed, among others for a wrong transistor pinout, a via
in a capacitor pad that DRC accepted, and a half-finished re-export. It did not find a weak first
version of the new power path (4.40 V with USB); the voltage budget did, once it had to be written down.

## The independent review of v2.5 found one more

The gate said PASS, and a reviewer who had not made the board still said HOLD. The snap-in slots of the pot
were 10.6 mm apart between centres. In the drawing, 10.6 mm runs between the outer edges, so the centres
are 8.8 mm apart and the legs would not have gone in. The author of v2.5 had read the same drawing to
correct the shaft axis, and kept the old slots without checking them. The gate compared only the axis.

- **Tool:** `FAB_LAND_PATTERN`. Every footprint from the project's own library needs all its pads and holes
  from the drawing. It failed on that board before the slots were moved, and passes now.
- **Rule:** when one dimension of a part was wrong, every dimension from the same source is suspect.
- **Rule:** the review stays mandatory after a PASS. This is the evidence for it.

The review also found that a 100 kΩ pull-up loses against the pull-down that the RP2040 enables in reset, so
MIDI OUT could be driven during boot. No tool checks this; it is now a question in the HEA skill.

## What can still get through

- **A wrong constraints file.** The gate trusts it. The defence is the page reference and the independent
  review; the tool only checks that a source is given, not that it is true.
- **Signal logic**: inverted outputs, optocoupler polarity, timing. Review and bench only.
- **Height and plug clearance.** Still the manual [faceplate gate](../conventions/panel-faceplate.md).
- **JLC's own placement.** The preview needs a human before payment.
- **EasyEDA boards.** The gate reads KiCad files only.

## Older boards

`v2.3-tht`, `v2.4-tht`, `v2.4-G-112x90`, `v2.4A-2L` and `v2.4A-SMD` share the floating pin and the pot
fault, and most share the reversed jack. They were left as they are by decision and must not be ordered.
