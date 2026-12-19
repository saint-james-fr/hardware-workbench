# EasyEDA / `.eprj3` storage

Controlled by `hwb.yaml` → `eda.git_policy` (see [hwb-yaml.md](./hwb-yaml.md)).

## Always in git

`eda/manifest.yaml` — even when the project tree is gitignored:

```yaml
project_dir: eda/demo-pedal
git_policy: ignore
adapter: easyeda-mcp
last_opened_session: null
exports:
  - ts: "2026-12-19T00:00:00Z"
    kind: gerber
    path: pcb/versions/2026-03-25/gerbers.zip
    sha256: "…"
easyeda:
  bridge_version: "4.1.128.eafc08c8"
```

**EasyEDA folder project layout (`.eprj3`):** project root folder `eda/<name>/` contains the index `<name>.eprj3` plus `sch/<schematic>/<sheet>.esch2`, `pcb/<pcb>.epcb2`, and optional `panel/`. Set `eda.project_dir` to the project root folder (`eda/<name>`); point the editor at `eda/<name>/<name>.eprj3` with `--path`.

Agents append export rows from MCP `call` responses and `events/tool.jsonl`.

### Variant-keyed manifest (`variants:` map)

When variants use different EDAs (or different EDA project folders), add a `variants:` map keyed
by variant id to `eda/manifest.yaml`. Each entry carries its own `adapter`, `project_dir`,
`project_name` (optional EasyEDA index stem), `git_policy`, `schematic`, `pcb` and `exports`:

```yaml
project_dir: eda/clocker          # legacy default / fallback
git_policy: track
variants:
  clocker-pcb-v2-kicad:
    adapter: kicad
    project_dir: eda/clocker-kicad
    git_policy: track
    schematic: { source: eda/clocker-kicad/clocker-kicad.kicad_sch, revision: pcb-v2.1, bom_revision: 2026-12-19-b }
    pcb: { source: eda/clocker-kicad/clocker-kicad.kicad_pcb, revision: draft, bom_revision: 2026-12-19-b }
    exports: []
  clocker-pcb-v2-easyeda:
    adapter: easyeda-mcp
    project_dir: eda/clocker-easyeda
    project_name: clocker-easyeda
    git_policy: track
    schematic: { source_netlist: circuits/clocker-pcb-v2-easyeda.yaml, revision: 2026-12-19-a, bom_revision: 2026-12-19-c }
    exports: []
```

Top-level fields remain valid for projects/variants without an entry. `hwb pcb export-sync
--variant <id>` updates only `variants.<id>.exports`/`.pcb`; `hwb validate` checks each entry's
hashes, project dir and adapter against the effective variant config. `schematic.bom_revision` /
`pcb.bom_revision` link the variant EDA stage to a revision in that variant's own
`bom/variants/<variant>/versions/` chain — see [`bom.md`](./bom.md#bom--pcb--eda-variant-workflow).
`hwb validate` errors when a declared BOM revision is malformed/missing in the variant chain and
warns when it is stale relative to the variant's current BOM.

## Schematic wiring convention: net labels always

**PO decision: net labels are the standard wiring style — always.**

- Wire every schematic connection with **named nets / net labels**, not long point-to-point wire runs.
- Place parts on a readable grid; give each connected pin a short stub (or net-label primitive) whose net name exactly matches the YAML netlist net (`GND`, `PWR_9V`, `PWR_5V`, `AUDIO_IN`, `DELAY_WET`, …). Use one canonical name per net; never alias (`AGND` vs `GND`) unless the netlist does.
- Power/ground use named net labels or flags; avoid routing power rails as wires across the page.
- EasyEDA Pro API: `sch_PrimitiveWire.create([[x,y,stubX,stubY]], '<NET>')` creates a net-labeled stub; `sch_PrimitiveComponent.createNetFlag('Ground'|'Power', '<NET>', x, y)` is also acceptable for power/ground.
- Verification evidence: compare schematic net-label names + pin counts against the circuit YAML netlist (e.g. demo-pedal P1: 25 nets / 83 pins exact match), and log it in `events/tool.jsonl`.
- Net-label wiring satisfies the schematic wiring requirement for PROOF and PRODUCT; only netlist parity verification, DRC, PCB layout and exports remain separate gates.

## Validation (`hwb validate`)

- `project_dir` / `git_policy` must agree with `hwb.yaml` when set.
- `exports` must be a list; each entry requires non-empty `ts`, `kind`, `path`, and a 64-hex `sha256`.
- Export paths must stay inside the project; a missing file raises a warning (`EDA_EXPORT_MISSING`), and an on-disk hash mismatch raises an error (`EDA_EXPORT_HASH_MISMATCH`).

## Policies in practice

| Policy | Developer experience |
| --- | --- |
| **ignore** (default) | Edit in EasyEDA GUI; disk sync; git sees manifest + exports in `pcb/`, not live `.eprj3` churn |
| **track** | Full folder in git; commit at milestones; heed vendor warning about concurrent disk edits |
| **manifest_only** | Same as ignore; CI/agents refuse mystery files not listed in manifest |

## demo-pedal default

`ignore` + manifest — switch to `track` for a tagged PROOF snapshot when you want a reproducible `.eprj3` commit. **demo-pedal DS-2(b) (2026-12-18): `track` accepted for the tagged PROOF snapshot `hwb/proof/v1` (apply during W1.5).**
