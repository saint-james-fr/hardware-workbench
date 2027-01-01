# Using the compile layer from another repo

## Option A — git dependency

Add this fork as a submodule or `package.json` dependency, then:

```bash
npm run lvs -- path/to/your/circuit.yaml
npm run compile -- path/to/your/circuit.yaml -o build/desk.json
```

Ship only YAML in your hardware repo; keep bredbord-specific extensions under
`catalog/extensions/<project>/` in the compile repo (or contribute them upstream to your fork).

## Option B — CI on the consumer

```yaml
- run: npm ci
  working-directory: tools/hardware-workbench
- run: npm run lvs -- ../hardware/circuits/clocker-debug.yaml
  working-directory: tools/hardware-workbench
```

No browser or simulator required for LVS. The `hwb.yaml` beside `circuits/` is read, so a PCB-only project skips the
geometry check. The exit code is 1 when there is an error; warnings are printed only.

## What LVS checks

The file is checked exactly as written: nothing is moved or repaired first.

| Group | Codes |
| --- | --- |
| Electrical | `open-net`, `short-circuit`, `isolation-bridge`, `nc-connected`, `joined-inside` (the part itself joins two nets) |
| Names in the YAML | `unknown-pin`, `duplicate-pin`, `unconnected-in-net` |
| Holes | `off-board` (no such hole on that board), `hole-conflict` (two leads in one hole), `pin-unplaced` |
| Part position | `row-spacing`, `center-gap`, `body-over-hole`, `lead-span-short`, `lead-span-long`, `crowded-hole` |
| Notices | `layout-reconciled` (the desk layout and the netlist no longer match), `LVS_DESK_SKIPPED` (no desk for this variant) |

## Project metadata (optional)

```yaml
meta:
  project: clocker
  board: bb830
```

Reserved for multi-board desk layout; default is one `bb830` at the origin.

## Submodule layout example

```
clocker/
  hardware/circuits/*.yaml
  tools/hardware-workbench/   # this fork
```