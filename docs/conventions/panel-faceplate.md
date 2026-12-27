# Panel / faceplate stack-up & product-alignment gate

Applies whenever a design has a faceplate, panel, enclosure front, or any THT/panel component
passing through a board/panel stack. **Mandatory on every PCB/panel review and design pass** — a
render or a cleared DRC does not prove mechanical fit.

For the artwork on the panel, use the [hardware-faceplate-design skill](../../.agents/skills/hardware-faceplate-design/SKILL.md).

## 1. Datasheet stack-up proof (before routing/ordering)

For **every** component that passes through or sits under the faceplate, open the vendor datasheet
and record exact dimensions (do not estimate from 3D previews):

- **Height before the panel**: body/shoulder height above the PCB seating plane, including the
  square body that cannot pass through the panel hole.
- **Bushing / thread**: diameter, thread pitch, length above the body shoulder, and panel thickness
  range/maximum; check nut/thread engagement above the faceplate top.
- **Shaft / actuator**: shaft length and diameter/flat (knobs), actuator diameter, travel, bushing
  height, panel cutout diameter and tolerance.
- **Other under-faceplate parts**: jack/DC body height and plug axis, LED/light-pipe length,
  electrolytic/DIP height, standoff/screw lengths.
- **Stack math**: write the arithmetic (`PCB top + standoff = faceplate bottom`,
  `faceplate bottom + faceplate thickness = faceplate top`) and compare against each body height,
  required thread/nut engagement, and shaft protrusion for the chosen knob.
- **Hole tolerance**: hole must clear the **bushing/hole** nominal plus assembly tolerance/plating
  (e.g. cutout Ø12.2 +0.2/−0 → faceplate Ø12.5; pot shaft 6 mm → Ø7.5); verify every hole and notch
  against the actual vendor drawing. Record dimensions and datasheet revision/hash in
  `datasheets/` + notes/spec.

**Never shrink standoffs** to “look lower” without re-running this proof: the tallest body before
the bushing/shoulder sets the minimum. If rows/components must move for UX and the PCB core blocks
them, resize the board/faceplate or move the core explicitly and re-verify DRC/routing.

## 2. Product experience & symmetry review (before/after render)

Treat the front panel as a product surface, not just labels:

- Prefer intentional **symmetry** around the panel centerline: mirrored controls (e.g. left/right
  footswitches at equal inset and same Y), matched actuator/knob families and diameters, and
  aligned rows/columns.
- Group related controls/indicators deliberately (LEDs with their button, jacks at the top edge
  with labels and notch clearance). Avoid accidental asymmetry such as a button stacked above
  status LEDs when a mirrored placement is available.
- Check label-to-hole/knob/LED/notch clearance, readability at arm's length, row spacing and
  top-edge I/O breathing room; use the top-down faceplate render as a design review instrument.
- If a UX/placement decision is material or uncertain, stop and ask focused numbered questions
  with a recommendation; record the decision.

**Read the drawing, not the CAD.** Measure a shaft axis from the pins and check both end points of the
dimension line; image-only drawings must be rendered and looked at. A spec that takes a dimension from
the CAD cannot confirm the CAD. Put axis, hole and tolerance in `panel_features` and connector openings in
`edge_connectors` of `spec/fab-constraints/<variant>.yaml`, so that `hwb pcb fab-check` compares them with
both boards ([fab-check.md](./fab-check.md)). A product render with an idealised part is no evidence.

## 3. Verification checklist (paste into reviews/notes)

- [ ] Every through-faceplate/under-faceplate part has a datasheet-backed dimension note.
- [ ] Each connector opening faces out of its board edge, and the plug fits past neighbours and faceplate.
- [ ] `hwb pcb fab-check` passes `FAB_PANEL_AXIS`, `FAB_EDGE_CONNECTOR` and `FAB_HARDWARE_COUNT` (KiCad).
- [ ] Stack arithmetic and clearances/thread engagement/shaft protrusion confirmed; no component
      body, nut, shaft or label interferes.
- [ ] Faceplate holes/notch clear nominal + tolerance; M3 NPTH clearance checked.
- [ ] Front-panel symmetry/alignment, matching controls, LED/button grouping and top I/O spacing
      reviewed on the top faceplate render.
- [ ] Design changes propagated to PCB, faceplate, BOM revision, fab outputs, schematic/docs, HEA,
      and re-rendered visualization; DRC/strict routing/validate re-run and committed.

A 3D-printed tray or case for the same variant is a separate, optional step: [enclosure.md](./enclosure.md).
