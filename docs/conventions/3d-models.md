# 3D models & simulation model gaps (project assets)

3D modeling is **agent-suggested, non-blocking** work (see
[product-definition.md](../workbench/product-definition.md#3d-representation-agent-suggested--early-definition)).
There is **no in-app mesh pipeline**: an agent researches/models a mesh outside the app and attaches
it to the project tree with provenance. The `hardware-3d-model` skill is the agent workflow.

## Asset location and naming

Attach models under the project:

| Scope | Path | Example |
| --- | --- | --- |
| Per reference | `assets/parts/<ref>.glb` | `assets/parts/J1.glb`, `assets/parts/X1.glb` |
| Type-shared | `assets/parts/<type>.glb` | `assets/parts/jack-6.35mm.glb` |
| Enclosure | `assets/parts/enclosure-<model>.glb` | `assets/parts/enclosure-1590b.glb` |

`.glb` is preferred; `.gltf` is recognized. Extensions are matched case-insensitively. A project
asset suppresses the corresponding `3D_GAP`; files found by naming still work without a manifest
(backwards compatible), but registering them in the manifest is recommended.

## Manifest — `assets/parts/manifest.yaml`

Optional but recommended. Missing manifest is not an audit error. Format:

```yaml
assets:
  - id: enclosure-1590b
    path: assets/parts/enclosure-1590b.glb      # project-relative, or relative to assets/parts/
    ref: ENCLOSURE.1590B                        # optional: circuit ref or ENCLOSURE.<MODEL>
    type: enclosure                             # optional: part type or enclosure
    source_url: https://www.hammfg.com/...      # provenance URL (drawing/CAD/product page)
    license: CC-BY-4.0                          # license/attribution terms
    dimensions_mm: [112, 60.5, 31]              # [x, y, z] mm from traceable source
    units: mm
    origin: center-bottom                       # placement/mating datum description
    scale: 1.0
    sha256: <64-character hex digest of the asset file>
    modeler: agent                              # agent or human
    date: 2026-12-19
    validated_by_human: false                   # only a human sets true
    notes: simplified shell; mounting holes omitted; human to validate fit
```

`assets` is the canonical list (the validator also accepts `models`/`parts` or a top-level list).
Fields are validated when present; partial entries are allowed (the asset still suppresses gaps).
Malformed YAML/shape, paths outside `assets/parts/`, duplicate paths, missing files, malformed
`sha256`/field types, or a sha256 mismatch emit **audit warnings** (never errors) — fix them before
relying on the asset.

## Provenance and validation rules

- **Never invent mechanical dimensions.** Cite the manufacturer drawing/datasheet/CAD source. Use
  millimetres, record origin/scale, and note approximations in `notes`.
- **License/attribution:** record `source_url` and `license`; respect vendor terms. Wikimedia/
  product photos are visual references only — do not derive precise dimensions from perspective
  photos.
- **Human validation:** enclosure fit, panel drilling, connector placement, and other precision
  parts require human validation. Only a human sets `validated_by_human: true` (or locks evidence);
  agents leave it `false` and never claim a model is validated.
- **Events/decisions:** record material modeling choices in `decisions/log.jsonl` and work runs in
  `events/session.jsonl` / `events/tool.jsonl` (append-only; see
  [jsonl-events.md](./jsonl-events.md)).

## Audit behavior (`hwb bredbord audit`)

`analyzeModelGaps(projectDir)` (`src/harness/model-gaps.ts`) inspects the circuit netlist, project
spec/docs/decisions, model assets, manifest, and the simulator's modeled part set (no Three.js
imports). Audit adds model findings at info/warning level — **non-blocking, no errors**:

| Code | Severity | Meaning |
| --- | --- | --- |
| `3D_GAP` | info | Missing/approximate 3D model worth agent work. `priority: high` = enclosure/mechanical/precision/custom/unknown def; `medium` = placeholder jack/connector; generic shared DIPs/passives/LEDs/basic regulators are skipped. `asset_hint` points at `assets/parts/...glb`; `next_action` references `hardware-3d-model` + this manifest. |
| `SIM_MODEL_GAP` | info | Part type has no simulator model (`unmodelled_part` diagnostic; e.g. `LM78L05`, `TL072CP`, `OPA2134PA`, `PT2399`), grouped by type with refs. Non-blocking; optional datasheet-based model research/proposal in `src/engine/sim`. |
| `3D_ASSET_OK` | info | A project `.glb`/`.gltf` is present (manifest-registered or filename-recognized); notes whether sha256 is verified and whether `validated_by_human` is true. |
| `3D_ASSET_MANIFEST_INVALID` | warning | Manifest YAML/shape is unreadable or lacks an `assets` list. |
| `3D_ASSET_MANIFEST_ENTRY` | warning | A manifest entry is not a mapping. |
| `3D_ASSET_MANIFEST_FIELD` | warning | Present field has the wrong type/shape (e.g. `sha256` not 64 hex, `validated_by_human` not boolean, `dimensions_mm` not 3 positive numbers). |
| `3D_ASSET_MANIFEST_PATH` | warning | Asset path is outside `assets/parts/` or not `.glb`/`.gltf`. |
| `3D_ASSET_MANIFEST_MISSING_ASSET` | warning | Manifest lists a file that is missing on disk. |
| `3D_ASSET_MANIFEST_DUPLICATE` | warning | Same asset path listed more than once. |
| `3D_ASSET_HASH_MISMATCH` | warning | Declared `sha256` differs from the on-disk asset digest. |

Related info codes on complete projects include `OFFBOARD_OK` (off-board jack/connector handling)
and archived proof-report codes (`ANALOG_TOPOLOGY_PROOF_ONLY`, `MPN_ALIGNED_TL072CP`,
`EDA_SCHEMATIC_VERIFIED_PROOF_ONLY`, `EDA_PCB_ROUTED_DRC_CLEAN`,
`ORDER_SEEDED_HISTORICAL_MATCHED`, `BENCH_SEEDED_WAIVED`, `REV2_DECISION_CONFIRMED`,
`BOM_ONLY_NOT_IN_PROOF_NETLIST`); they are informational and do not change audit exit codes.

## Related

- Workflow skill: [.cursor/skills/hardware-3d-model/SKILL.md](../../.cursor/skills/hardware-3d-model/SKILL.md)
- Template manifest: [templates/project/assets/parts/manifest.yaml](./templates/project/assets/parts/manifest.yaml)
- Product definition: [docs/workbench/product-definition.md](../workbench/product-definition.md)
