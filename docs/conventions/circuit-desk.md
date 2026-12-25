# Circuit YAML ↔ bredbord desk

Hardware variants fall into three desk modes. Declare the mode in `circuits/<variant>.yaml` so `hwb validate`, `npm run lvs` / MCP `netlist_lvs`, `hwb bredbord audit`, and the workspace Bredbord page behave honestly.

## Modes

| Mode | YAML signal | Bredbord 3D desk | Geometry LVS (`lvs` / `netlist_lvs`) |
| --- | --- | --- | --- |
| **Auto** (default) | No `placement`/`wires` (netlist-only) | Auto-place on open/compile | Required — solver + real LVS |
| **Desk-pinned** | `meta.layout: desk` + `placement`/`wires` | Human layout preserved; agents edit `parts`/`nets` only | Required on reconciled geometry |
| **Skipped** (PCB-only) | Project `desk: skip` / `build_medium: pcb`, or variant `meta.layout: netlist` / `meta.desk: skip` | Bredbord empty state; Bench checklist-only (no desk pane); `/desk/` does not auto-place | Skipped (`LVS_DESK_SKIPPED` warning); declaration lint still runs |

Effective resolution: variant `meta.layout`/`meta.desk` override project `desk`, which overrides the
medium derivation (`build_medium: pcb` → skip; `breadboard`/`perfboard` → auto; unset → auto).
Project defaults therefore declare a whole project PCB-only while mixed repos (e.g. Clocker
perfboard + PCB variants) override per variant (`meta.build_medium: perfboard`, `meta.layout: desk`).

**Skipped desk ≠ skipped netlist.** The netlist stays authoritative for schematic, BOM, locks and
PCB. The workspace live schematic viewer still draws all parts and declared net names from a
desk-skipped netlist (symbolic CircuitDoc via `compileFromYaml` without a breadboard solve); the
desk-skipped path never needs a successful bb830/perma grid placement.

## When to skip the desk

Use **skipped** when:

- The variant is laid out only in EDA (KiCad / EasyEDA) and the YAML netlist is the electrical source of truth for schematic emit, BOM, and locks.
- Auto-place on a breadboard grid would fail or mislead (dense SMD-centric designs: SMD footprints
  direct on PCB, or SMD parts on breakout adapters in a breadboard/perfboard variant with
  `meta.build_medium: perfboard`/`breadboard` and `meta.assembly`).

Keep **auto** or **desk-pinned** for breadboard/perfboard bring-up (Scene 4 bench + bredbord verification).

## Harness codes

| Code | Severity | Meaning |
| --- | --- | --- |
| `DESK_BREDBORD_SKIPPED` | info | `hwb validate` / audit: variant opts out of desk/LVS |
| `LVS_DESK_SKIPPED` | warning | `lvs` / MCP: geometry check intentionally not run |
| `DESK_SIDECAR_ON_SKIPPED` | warning | `*.desk.json` exists on a skipped variant — remove or use a desk variant |
| `VARIANT_BUILD_MEDIUM_INVALID` / `VARIANT_DESK_MODE_INVALID` | error | Invalid variant meta override |
| `VARIANT_ASSEMBLY_*` / `ASSEMBLY_BREAKOUT_MISSING` | error/warning | Invalid SMD strategy or missing `modules/<id>.yaml` |

## Agent notes

- Do not delete `meta.layout: netlist` / project skip to “fix” compile — use a breadboard variant or desk-pinned layout instead.
- The Home Project configuration card edits `hwb.yaml` (`build_medium`/`desk`/`assembly`) and variant `meta` overrides; direct URLs to Bredbord show the intentional empty state and Bench runs checklist-only.
- Verification for skipped variants: schematic/PCB EDA artifacts, `eda/manifest.yaml` exports, locks, BOM — not bb830 placement.
