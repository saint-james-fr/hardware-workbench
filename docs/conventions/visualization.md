# Product visualization adapter (Blender / Cycles)

Product visualization is an **optional, pluggable adapter** independent from the schematic/PCB EDA
pair (`adapters.schematic` / `adapters.pcb`). It is never forced; existing projects default to
`visualization.adapter: none`. When enabled, product renders are produced by free headless
**Blender + Cycles** scripts from the verified EDA outputs and synced into the project with hashes.

## Adapter matrix

| Adapter | Role | Headless | Notes |
| --- | --- | --- | --- |
| `none` | Visualization | no | Default; no external render adapter configured. |
| `blender` | Visualization | yes | Free Blender CLI (`--background --python`) + Cycles/EEVEE; scripts import KiCad GLB/STEP exports; harness detects the executable and tracks hashed renders. |

`hwb adapter list` prints both the EDA and visualization matrices (`--json` returns
`{ adapters, visualizationAdapters }`).

## Project configuration (`hwb.yaml`)

```yaml
visualization:
  adapter: blender          # none (default) | blender
  project_dir: visualization
  output_dir: visualization/renders
  renderer: cycles          # cycles (recommended) | eevee
  device: cpu               # cpu (headless-safe default) | gpu | auto
  blender_path: /opt/homebrew/bin/blender # optional; auto-detected otherwise
```

Variant overrides may live under `circuits/<variant>.yaml` → `meta.visualization` (same keys).
Precedence is default → `hwb.yaml` → variant meta. A `visualization.adapter: blender` block without
`project_dir`/`output_dir` defaults to `visualization` and `visualization/renders`. Both must stay inside
the project and outside `locks/`; `sync` refuses anything else.

## Project layout

```text
visualization/
  README.md                         # project-specific scene/render notes
  scripts/                          # headless Blender scripts (agent-authored)
  assets/                           # GLB/STEP/blend inputs & intermediate scenes
  renders/                          # latest working previews (optionally renders/<variant>/...)
  versions/<variant>/<revision>/    # immutable hashed outputs synced by harness
  manifest.yaml                     # adapter/revision/exports (ts, kind, path, sha256)
```

`visualization/manifest.yaml` (variant-keyed when multiple variants render):

```yaml
adapter: blender
variants:
  prototype-v4-single:
    adapter: blender
    project_dir: visualization
    revision: viz-2026-12-21
    renders:
      hero: visualization/versions/prototype-v4-single/viz-2026-12-21/hero.png
    exports:
      - ts: 2026-12-21T15:15:00.000Z
        kind: hero
        path: visualization/versions/prototype-v4-single/viz-2026-12-21/hero.png
        sha256: "<64-hex>"
        revision: viz-2026-12-21
```

## Harness operations (CLI + MCP)

```bash
# read-only: adapter/config, Blender version/executable, headless smoke, manifest hashes/freshness
npm run hwb -- visualization status --project ~/hardware-projects/my-project --smoke
npm run hwb -- visualization status --variant <id> --project ~/hardware-projects/my-project --json

# write: copy rendered outputs into visualization/versions/... and append hashed exports
npm run hwb -- visualization sync --project ~/hardware-projects/my-project \
  --variant <id> --revision <id> \
  --file /absolute/path/hero.png:hero \
  --file /absolute/path/exploded.png:exploded
```

MCP tools: `hwb_visualization_status`, `hwb_visualization_sync`. `sync` (non-dry-run) auto-logs one
`tool.run` event with artifact paths + sha256. `hwb validate` warns on missing hashed files and
errors on hash mismatches (`VISUALIZATION_EXPORT_MISSING` / `VISUALIZATION_EXPORT_HASH_MISMATCH`) and on
export paths that leave the project (`VISUALIZATION_EXPORT_OUTSIDE_PROJECT`),
mirroring EDA export-manifest checks.

## Variant association rules

- **Generate/sync with the owning variant:** pass `--variant <id>` and it must match an existing
  `circuits/<id>.yaml` (unknown ids, `library`, or path-like ids are rejected). Variant exports are
  written only under `versions/<variant>/<revision>/` and `manifest.yaml` → `variants.<id>`. Omit
  `--variant` only for deliberately project-wide renders (root scope, `versions/<revision>/`);
  those are never shown under a variant scope.
- **Immutable revisions:** a `<variant>/<revision>` directory (or manifest revision) is write-once.
  Re-syncing identical files/kinds/sha256 is an idempotent no-op (`unchanged: true`); different
  content, extra files/kinds, duplicate `destName`/`kind`, or a reused revision is rejected — use a
  new `--revision` id. Unreadable existing manifests fail closed instead of being overwritten.
- **Working previews (drafts):** drafts are linked to a variant when they live under a
  variant-specific `meta.visualization.output_dir` override or a `<output_dir>/<variant>/...`
  folder (e.g. `visualization/renders/prototype-v4-single/hero.png`). Shared previews directly in
  `visualization/renders/` stay project-wide/unscoped and appear only under **All variants**.
- **Read/validation association:** manifest scope (`variants.<id>`) is authoritative; legacy
  root-scope exports under `versions/<variant>/<revision>/` are associated by path with a warning.
  Path/scope mismatches warn (`VISUALIZATION_RENDER_VARIANT_MISMATCH`), manifest scopes with no
  matching circuit variant warn (`VISUALIZATION_MANIFEST_UNKNOWN_VARIANT`), and `visualization
  status --variant <missing>` warns (`VISUALIZATION_VARIANT_UNKNOWN`).

## Workspace render gallery (`/app/?page=renders`)

The workspace **Renders** page is a read-only gallery over the same files (no new render truth, no
writes): `overview.renders` scans `visualization/manifest.yaml` (root exports and `variants.<id>`
scopes, including legacy `renders` maps), verifies sha256 against disk, lists unsynced working
previews from `visualization.output_dir`, and surfaces missing files/hash mismatches as warnings.
The page filters strictly by variant (**This variant** shows only entries associated with the
active variant; project-wide entries require **All variants**) plus kind/source/search, and opens
images/videos in a lightbox with copied path/sha256. Variant-association warnings are surfaced in
the manifest warnings panel. Manifest, image and video files under `visualization/`
are readable through the workspace content route and listed in Artifacts under the `visualization`
group. Renders stay advisory: datasheet stack-up proofs, DRC and human fit checks remain
authoritative.

## Rules

- **Separate from EDA adapters:** never replace or silently switch `easyeda-mcp`/`kicad`/`skidl`.
  Blender is for product visualization; KiCad/EasyEDA stay the schematic/PCB truth.
- **Render sources come from the project:** import KiCad GLB/STEP exports or files under the project
  `visualization/assets/`; do not hand-edit generated PCB geometry into renders.
- **Record provenance and limitations:** scripts/scenes are source; note custom/simplified geometry
  (knobs, jacks, actuators, labels) in the project `visualization/README.md` and decisions log.
- **Human validation for physical fit:** renders are not mechanical validation; panel cutouts,
  tolerance, actuator heights, connector clearance and knob fit require datasheet/human checks.
- **Headless-safe default:** use `device: cpu` on macOS/CI until GPU headless is verified; Metal
  Cycles can crash in some headless Blender builds (e.g. 5.3.1 on Apple Silicon, crash in
  `MTLBinaryArchive`/`MetalKernelPipeline::compile`) — CPU is reliable. If GPU is required, set
  `CYCLES_METAL_DISABLE_BINARY_ARCHIVES=1` before rendering.
- **No huge unmanaged binaries in git by default:** prefer scripts + hash-synced outputs; commit
  scene assets only when the project's git policy allows it (see `eda-storage.md` for analogous
  hashed-export rules).

## Pre-requirements

See [agent-setup.md § Blender / Cycles](../workbench/agent-setup.md)
for install/verification and the [hardware-product-visualization skill](../../.agents/skills/hardware-product-visualization/SKILL.md)
for the agent workflow. `hwb project new --visualization blender` scaffolds the optional config and
`visualization/` folder.
