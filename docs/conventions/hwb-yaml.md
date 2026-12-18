# `hwb.yaml` (project manifest)

One file at the **hardware project repo root**. Agents read it before scenes 2–7.

**Strictness (v0):** required keys below are **documented + enforced by convention** (agents/skills). **JSON Schema** under `schemas/hwb.project.schema.json` comes in the first implementation slice — not required for PROOF.

## Required keys

| Key | Type | Meaning |
| --- | --- | --- |
| `name` | string | Project slug (`tape-echo`) |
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
| `revision` | Monotonic project counter (optional; git tags also OK) |
| `proof.catalog` | Path or URL to capability catalog |
| `links.firmware` | Path/URL to separate firmware repo (scene 7) |

## Schema

JSON Schema source: [schemas/hwb.project.schema.json](./schemas/hwb.project.schema.json) (enforced field-by-field by `hwb validate`).

## Template

Copy from `templates/project/hwb.yaml`.