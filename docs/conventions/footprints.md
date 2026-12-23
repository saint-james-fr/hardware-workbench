# Footprint readiness manifest (`spec/footprint-assignments.yaml`)

Schematic handoff must make footprint decisions explicit before PCB layout: which footprints
already exist (`ready`), which can be fetched online (`online` — LCSC/EasyEDA/URL), and which the
human must create (`create-custom` — drawing/datasheet note).

## Shape

```yaml
version: 2
variants:
  clocker-pcb-v2-kicad:
    adapter: kicad
    project_lib: eda/clocker-kicad/Clocker.pretty
  clocker-pcb-v2-easyeda:
    adapter: easyeda-mcp
    project_dir: eda/clocker-easyeda
groups:
  - refs: [U1, U2]
    mpn: SN74AHCT125DR
    kicad:
      footprint: "Package_SO:SOIC-14_3.9x8.7mm_P1.27mm"
      status: ready
      source: kicad-stock
    easyeda:
      status: online
      source: lcsc
      lcsc: C155176
      footprint: SOIC-14
  - refs: [J1, J2, J3, J4, J5]
    mpn: Switchcraft 35RAPC2AH3
    kicad: { footprint: "Clocker:Jack_Switchcraft_35RAPC2AH3_RA", status: ready, source: project-lib }
    easyeda: { status: create-custom, note: "Create THT RA mono jack footprint from Switchcraft drawing" }
```

`groups[].refs` (or a top-level `refs:` mapping) covers every ref of
`circuits/<variant>.yaml`. The EDA key is `kicad` for `kicad`/`skidl` adapters and `easyeda` for
`easyeda-mcp`.

A variant that uses other packages than the shared `groups` (THT and SMD boards of one circuit) needs its
own `variants.<id>.groups`; it replaces the shared list for that variant. Without it, the check
reports the footprints of the other board as ready. `ready` means that the file exists, not that it is
right: for a custom footprint, put the origin at the pad centroid and check pads, pin 1 and orientation
against the drawing, and enter them in `land_patterns`. `hwb pcb fab-check` tests what is on the board ([fab-check.md](./fab-check.md)).

## Status rules

| Status | Meaning | Required detail |
| --- | --- | --- |
| `ready` | Footprint exists (KiCad stock, project lib, or user library) | `footprint` or `note` |
| `online` | Fetch from LCSC / EasyEDA / URL | `lcsc` or `url` (warning if missing) |
| `create-custom` | Human must create the footprint | `note` with drawing/datasheet instruction |

## Check

```bash
hwb footprints check --project <dir> --variant <id> [--json]
```

Exit 0 only when all circuit refs have an entry for the effective variant EDA and no error
problems remain. Problems: `FOOTPRINT_FILE_MISSING`, `FOOTPRINT_FILE_INVALID`,
`FOOTPRINT_VARIANT_MISSING`, `FOOTPRINT_ADAPTER_MISMATCH`, `FOOTPRINT_CIRCUIT_MISSING`,
`FOOTPRINT_REF_UNMAPPED`, `FOOTPRINT_EDA_ENTRY_MISSING`, `FOOTPRINT_STATUS`,
`FOOTPRINT_READY_DETAIL`, `FOOTPRINT_ONLINE_SOURCE` (warning), `FOOTPRINT_CUSTOM_GUIDANCE`,
`FOOTPRINT_UNKNOWN_REF` (warning).

## Reporting rule (canonical)

When reporting custom / verify / online / missing footprints, **always use Markdown bullet
points** — one bullet per footprint group or ref with refs, footprint, status, and required
action. Do not compress them into prose or semicolon lists.

Example:

- `J1–J5` — `Switchcraft 35RAPC2AH3` — `create-custom` — create THT RA jack footprint; verify pad
  1/2/3 ↔ tip/sleeve/switch.
- `U3–U7` — `TLP2355` SSO-6 — `ready` — verify SSO-6 pad `2` is NC per datasheet.
