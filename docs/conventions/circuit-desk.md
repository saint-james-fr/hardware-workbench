# Circuit YAML ↔ bredbord desk

Hardware variants fall into three desk modes. Declare the mode in `circuits/<variant>.yaml` so `hwb validate`, `npm run lvs` / MCP `netlist_lvs`, `hwb bredbord audit`, and the workspace Bredbord page behave honestly.

## Modes

| Mode | YAML signal | Bredbord 3D desk | Geometry LVS (`lvs` / `netlist_lvs`) |
| --- | --- | --- | --- |
| **Auto** (default) | No `placement`/`wires` (netlist-only) | Auto-place on open/compile | Required — solver + real LVS |
| **Desk-pinned** | `meta.layout: desk` + `placement`/`wires` | Human layout preserved; agents edit `parts`/`nets` only | Required on reconciled geometry |
| **Skipped** (PCB-only) | `meta.layout: netlist` **or** `meta.desk: skip` | Workspace shows intentional empty state; `/app/` does not auto-place | Skipped (`LVS_DESK_SKIPPED` warning); declaration lint still runs |

`hwb.yaml` `build_medium: pcb` guides BOM/package rules; **per-variant** `meta.layout: netlist` is what skips the desk even when the same repo also has breadboard/perfboard variants (e.g. Clocker `clocker-pcb-v2`).

## When to skip the desk

Use **skipped** when:

- The variant is laid out only in EDA (KiCad / EasyEDA) and the YAML netlist is the electrical source of truth for schematic emit, BOM, and locks.
- Auto-place on a breadboard grid would fail or mislead (dense SMD-centric designs).

Keep **auto** or **desk-pinned** for breadboard/perfboard bring-up (Scene 4 bench + bredbord verification).

## Harness codes

| Code | Severity | Meaning |
| --- | --- | --- |
| `DESK_BREDBORD_SKIPPED` | info | `hwb validate` / audit: variant opts out of desk/LVS |
| `LVS_DESK_SKIPPED` | warning | `lvs` / MCP: geometry check intentionally not run |
| `DESK_SIDECAR_ON_SKIPPED` | warning | `*.desk.json` exists on a skipped variant — remove or use a desk variant |

## Agent notes

- Do not delete `meta.layout: netlist` to “fix” compile — use a breadboard variant or desk-pinned layout instead.
- Verification for skipped variants: schematic/PCB EDA artifacts, `eda/manifest.yaml` exports, locks, BOM — not bb830 placement.