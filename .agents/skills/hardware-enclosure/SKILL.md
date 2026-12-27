---
name: hardware-enclosure
description: >-
  Design, build and check an optional 3D-printed case, tray, stand or bracket for one circuit variant with the
  build123d adapter: datasheet sizes in spec/enclosures/<variant>.yaml, STEP/STL/3MF out, fail-closed fit check.
  Use when the user asks for an enclosure, 3D print, STL, case, support or holder for a project.
---

# 3D-printed enclosure

Rules, file format and check codes: `docs/conventions/enclosure.md`. Read it before you write a spec.

**It is optional.** Never turn it on, and never report its absence as a gap, unless the user asks for a printed part.
A bought enclosure (Hammond, Eurorack rails) is not this skill: see `docs/conventions/panel-faceplate.md`.

## 1. Agree on the shape

Ask, with a recommendation for each:

- Which **variant**? Holes and connectors differ between boards. One spec covers one variant.
- What holds the board, and what is the lid? (Default: a tray under the board; the faceplate PCB is the lid.)
- What must stay reachable: BOOTSEL, reset, test points, SD card, trimmers? A tray hides the underside.
- Which screws? Prefer the ones already in the BOM.
- Which printer? Without one, keep `printer.simulated: true` and say so in the report.

## 2. Turn it on

```yaml
# hwb.yaml
enclosure:
  adapter: build123d
```

`npm run enclosure:setup` in hardware-workbench installs the engine once. `hwb enclosure status` tells what is missing.
The variant needs a KiCad board in `eda/manifest.yaml` and `edge_connectors` in `spec/fab-constraints/<variant>.yaml`.

## 3. Collect the sizes

Write `spec/enclosures/<variant>.yaml`. Every size comes from a **drawing**, with its page in `source`.

- Render the drawing page and look at it. Text extraction loses which edge a dimension belongs to.
- KiCad leaves a part without a 3D model out of its STEP and says nothing. The check fails on these parts
  (`ENC_SIZE_MISSING`): give them an `envelopes` entry. Do not silence one with `no_height` unless it is really flat.
- A module on sockets is drawn flat on the board: give it a `lifts` entry.
- The plug is larger than the jack. No drawing of the cable? Take the largest usual size and set `assumed: true`.

## 4. Choose the part

- `kind: tray` covers the common case: posts under the mounting holes, walls up to the faceplate, openings cut where a
  connector or its plug crosses the wall. Neighbours of one connector type share one opening: **leave a row of jacks
  free, with no material between them.**
- `kind: script` is any other shape: a build123d file in the project, `mechanical/<name>.py`, with
  `build(scene, params)` that returns one solid. The same check applies. Use `role: separate` for a stand or a travel case.

## 5. Build and check

```bash
npm run hwb -- enclosure build --variant <id> --revision enc-YYYY-MM-DD-a --dry-run --project <dir>
npm run hwb -- enclosure build --variant <id> --revision enc-YYYY-MM-DD-a --project <dir>
npm run hwb -- enclosure check --variant <id> --project <dir>
```

MCP: `hwb_enclosure_status`, `hwb_enclosure_build`, `hwb_enclosure_check`. A passing build becomes an immutable
revision. A failing one goes to `mechanical/drafts/`, which git ignores.

- Fix the geometry or the size, not the limit. **Only a person waives a finding.**
- **Look at the part**: Enclosure page in `/app/`, or a render of `assembly.glb`. The check proves fit, not good design.
- First spec of a project: break one size on purpose (a post that is too short, a plug that is too wide) and see the
  check fail, on a copy of the project.

## 6. Hand over

- Log the shape, the screws and what is no longer reachable with `hwb log decision`.
- Report the revision, the warnings that are left (assumed plug sizes) and whether the printer is simulated.
- The sizes are nominal. A real print shrinks and corners swell: before the full part, a person prints one corner with
  one post and one opening, and tries the screw, the board and the plug.
- `ENC_STALE` after a board change means: build a new revision. Do not edit an STL.
