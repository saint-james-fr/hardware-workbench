# `hwb.yaml` (project manifest)

One file at the **hardware project repo root**. Agents read it before scenes 2–7.

**Strictness:** `hwb validate` checks the required keys below field by field, in code. `schemas/hwb.project.schema.json` describes the same rules for editors and other tools; nothing runs it (P2.2).

## Required keys

| Key | Type | Meaning |
| --- | --- | --- |
| `name` | string | Project slug (`demo-pedal`) |
| `mode` | `full` \| `desk` | `full` = observability tree; `desk` = circuits-only experiment |
| `adapters.schematic` | enum | `easyeda-mcp` \| `kicad` \| `skidl` \| `import-only` |
| `adapters.pcb` | enum | same |
| `visualizer.repo` | path | Absolute path to `hardware-workbench` checkout |
| `visualizer.circuits_dir` | string | Usually `circuits` |

## EDA storage (user choice)

| Key | Values | Default |
| --- | --- | --- |
| `eda.project_dir` | path | `eda/<name>` — EasyEDA folder project root containing `<name>.eprj3` + `sch/` + `pcb/` |
| `eda.git_policy` | `track` \| `ignore` \| `manifest_only` | **`ignore`** |

| Policy | Git | Use when |
| --- | --- | --- |
| **`ignore`** | Project folder (`eda/<name>/`) gitignored; **`eda/manifest.yaml` always in git** (path, hashes, session ids) | Day-to-day editing; avoids editor/disk races in git history |
| **`track`** | Whole `project_dir` committed | PROOF milestone, reproducible clone, small projects |
| **`manifest_only`** | Same as ignore but agents **never** commit exports without updating manifest | Strict audit |

User switches policy in `hwb.yaml`; `.gitignore` in the project template matches `ignore` / `manifest_only` (see `templates/project/.gitignore`).

## Optional keys

| Key | Purpose |
| --- | --- |
| `build_medium` | `breadboard` \| `perfboard` \| `pcb` — how the build is assembled; drives BOM extra/part-package rules (see [bom.md](./bom.md)) |
| `desk` | `auto` \| `skip` — project default for the bredbord 3D desk + geometry LVS. `pcb` medium derives `skip` when unset; a variant can override with `meta.layout` / `meta.desk` |
| `assembly` | Optional project default SMD strategy: `{ smd: direct \| breakout \| mixed, breakouts: [module-id, …] }` (see [modules.md](./modules.md)) |
| `revision` | Monotonic project counter (optional; git tags also OK) |
| `visualization` | Optional product-visualization adapter block (`adapter: none|blender`, `project_dir`, `output_dir`, `renderer`, `device`, `blender_path`); see [visualization.md](./visualization.md) |
| `enclosure` | Optional 3D-printed parts (`adapter: none|build123d`, `project_dir`, `python_path`, `printer`); see [enclosure.md](./enclosure.md) |
| `proof.catalog` | Path or URL to capability catalog |
| `links.firmware` | Path/URL to separate firmware repo (scene 7) |

## Variant-scoped EDA overrides (`circuits/<variant>.yaml` → `meta.eda`)

`hwb.yaml` `adapters` / `eda` are **project defaults**. A variant may carry hardware in a
different EDA by adding a `meta.eda` block to `circuits/<variant>.yaml`; each field overrides the
project default independently:

```yaml
meta:
  variant: clocker-pcb-v2-kicad
  layout: netlist
  eda:
    adapters: { schematic: kicad, pcb: kicad }   # optional, per key
    project_dir: eda/clocker-kicad               # optional
    project_name: clocker-kicad                  # optional EasyEDA index stem
    git_policy: track                            # optional
```

Effective config for a variant = `hwb.yaml` defaults merged with `meta.eda`. `hwb schematic emit
--variant <id>`, `hwb pcb emit --variant <id>` and `hwb pcb export-sync --variant <id>` (plus the
workspace overview and `/app/?variant=<id>` pages) use that effective config.

`eda/manifest.yaml` keeps the legacy top-level fields for single-EDA projects and adds a
`variants:` map keyed by variant id for multi-EDA projects:

```yaml
variants:
  clocker-pcb-v2-kicad:
    adapter: kicad
    project_dir: eda/clocker-kicad
    git_policy: track
    schematic: { source: eda/clocker-kicad/clocker-kicad.kicad_sch, revision: pcb-v2.1 }
    pcb: { source: eda/clocker-kicad/clocker-kicad.kicad_pcb, revision: draft }
    exports: []
```

Variants with `meta.eda` expect a matching `variants.<id>` entry (`hwb validate` warns when it is
missing and errors on mismatched `project_dir` / adapter / exports hashes).

### Build medium

`build_medium` is optional and only accepts `breadboard`, `perfboard`, or `pcb` (invalid values
emit `HWB_BUILD_MEDIUM_INVALID`). It records whether the build uses through-hole/breadboard-compatible
packages (DIP/SIP parts, modules, or SMD parts carried on breakout adapters) or a PCB (SMD footprints
directly). On `build_medium: pcb`, a BOM item labeled `kind: breakout` emits warning
`BOM_BREAKOUT_ON_PCB` (info when the variant declares `meta.assembly.smd: breakout|mixed`).
Unset keeps existing projects valid and is reported as an info note in
`hwb bredbord audit` (`BUILD_MEDIUM_UNSET`). Scaffold with `hwb project new --build-medium <value>` or
answer kickoff question 7; the cold-agent `hwb context` pack prints the current value.

### Desk mode + variant overrides (PCB-only & mixed projects)

Three concepts are separate:

1. **Build medium** — how the physical build is assembled (`build_medium`).
2. **Desk mode** — whether the bredbord 3D desk + geometry LVS apply (`desk: auto|skip`, or variant
   `meta.layout: desk|netlist`, `meta.desk: auto|skip`).
3. **SMD assembly strategy** — `assembly.smd: direct|breakout|mixed` + `breakouts` module ids
   (project default and per-variant `meta.assembly`).

Effective configuration for a variant resolves most-specific first:

- `effective.build_medium = variant.meta.build_medium ?? hwb.yaml build_medium`
- `effective.desk` = variant `meta.layout`/`meta.desk` → project `desk` → `pcb` medium derives
  `skip`, `breadboard`/`perfboard` derive `auto` → default `auto`.
- `effective.assembly` merges project `assembly` + variant `meta.assembly`.

So a single-medium PCB project only needs `hwb.yaml`:

```yaml
build_medium: pcb      # derives desk: skip
# desk: skip           # optional explicit default (also works without build_medium: pcb)
```

Mixed projects (e.g. Clocker perfboard + PCB variants) keep the project default and override on
the variant:

```yaml
# circuits/perfboard-v1.yaml
meta:
  layout: desk            # keep/show the desk for this variant
  build_medium: perfboard # override the project pcb default (fixes BOM_BREAKOUT_ON_PCB)
  assembly:
    smd: breakout
    breakouts: [bob-13655]
```

Variant meta also validates `meta.build_medium`, `meta.desk`, `meta.assembly` and part-level
`module: <id>` references (`VARIANT_BUILD_MEDIUM_INVALID`, `VARIANT_DESK_MODE_INVALID`,
`VARIANT_ASSEMBLY_*`, `CIRCUIT_MODULE_*`, `ASSEMBLY_BREAKOUT_MISSING`). The CLI supports
`hwb project new --build-medium pcb --desk skip --assembly-smd direct`; the workspace exposes
Kickoff/Settings/New-variant options and the Project configuration card on Home. Agents must also
ask build medium, desk/PCB-only and SMD assembly strategy during kickoff and record the answers.

## Schema

JSON Schema source: [schemas/hwb.project.schema.json](./schemas/hwb.project.schema.json) (enforced field-by-field by `hwb validate`).

## Template

Copy from `templates/project/hwb.yaml`.
