---
date: 2026-12-19
topic: mcp-proof-status
status: operations-registry-structured-results
---

# MCP proof status (hardware-workbench)

## What exists today

| Piece | Location | Status |
| --- | --- | --- |
| Operation registry | `src/harness/operations/` | **44 operations** declared once (description, zod input schema, annotations, handler, safe-path and auto-log rules) and shared by CLI + MCP. Generated inventory: [mcp-tools.md](./mcp-tools.md) (`npm run --silent ops`) — 25 read-only + 19 write/workflow. |
| stdio MCP server | `scripts/hwb-mcp.ts` | Thin adapter: registers every registry operation with its schema/annotations, returns `content` + `structuredContent: { ok, ...payload }` (+ `isError` on failures); MCP instructions include the generated count/list. |
| CLI | `scripts/hwb.ts` | Thin adapter: parses flags, calls the same operations, prints text or JSON; `npm run --silent ops [--json]` prints the inventory. |
| Pipeline | `src/engine/compile/pipeline.ts` | Same as CLI and visualizer |
| Write guard | `src/harness/safe-path.ts` + operation handlers | Centralized sandbox: rejects `..`/absolute escapes, checks resolved + symlink containment; repo tools stay under `circuits/` or `agent-out/`; project outputs stay in intended dirs and never overwrite `hwb.yaml`, `locks/**`, or `eda/manifest.yaml`. |
| Project file authoring | `hwb_project_file_read` / `hwb_project_file_write` | Project-relative, sandboxed: read any contained text file; write `spec/**/*.md`, `notes/notes.md`, `reports/debug-scenarios/*.yaml`, `circuits/*.yaml` (desk-pinned layouts preserved unless `layoutReset: true`); auto-logs writes. |
| Resources | `bredbord://agents`, example netlist | Working |
| Dev desk | Circuit library API, workspaces API, project API | Vite plugins; lock/bench mutations require a per-dev-server human-channel token injected into the served app page |
| Audit | `src/harness/audit.ts` | `bredbord audit` refuses to overwrite an archived report unless `--force` or a new `--out reports/...` path; emits `NETLIST_MISSING`, `BOM_REVISION_MISSING`, `BOM_PROCUREMENT_UNVERIFIED`; accepts `spec.mpn` fallback |

### Tools

The authoritative list lives in [mcp-tools.md](./mcp-tools.md). Groups:

- **Circuit tools (5):** `circuits_list`, `circuit_read`, `circuit_write` (refuses to drop a desk-pinned layout unless `layoutReset`), `netlist_lvs`, `netlist_compile` (spills desk JSON to `deskJsonPath` or `agent-out/`; returns path + summary, never the full JSON inline).
- **Project read/analyze:** `hwb_parts`, `hwb_validate`, `hwb_status`, `hwb_context`, `hwb_prime`, `hwb_desk_history`, `hwb_bom_diff`, `hwb_schematic_plan/emit/explain`, `hwb_pcb_plan/emit`, `hwb_footprints_check`, `hwb_adapter_list`, `hwb_model_gaps`, `hwb_bench_verify`, `hwb_sim_probe`, `hwb_hea_list`, `hwb_hea_status`, `hwb_hea_calc`, `hwb_hea_template`, `hwb_project_file_read`.
- **Project write/workflow:** `hwb_variant_new`, `hwb_bom_new_revision/export/import/migrate`, `hwb_order_attach`, `hwb_bredbord_audit`, `hwb_pcb_export_sync`, `hwb_adapter_kicad_import`, `hwb_datasheet_fetch/extract`, `hwb_project_new`, `hwb_project_file_write`, `hwb_desk_commit/restore/label`, and event logging `hwb_log`.

Notable additions:

- **`hwb_context` is a richer cold-agent pack:** spec file contents/excerpts, `notes/notes.md`, recent comments, doc locks, circuits list, parsed bench-scenario progress/counts, decisions, open questions, locks, BOM, EDA manifest, HEA status, recent tool runs/bench entries and convention findings.
- **`hwb_sim_probe`** (`hwb sim probe --kind dcv|acv|freq|cont|ohm --red <net|REF.pin> [--black …]`): advisory headless probe using the simulator + conservative net rules; returns `supported`, value/unit/source/reason/notes (continuity open represented as `open: true, value: null`), never physical truth.
- **`hwb_project_file_write`** logs one `tool.run` event with artifact + sha256; `hwb_project_file_read` is read-only.
- **Result contract:** every tool returns MCP `structuredContent` (`{ ok, ...payload }`) plus human text; `json: true` where supported returns pretty JSON text. Schema validation failures, path escapes, protected outputs, LVS errors and partial unmapped imports return `isError: true` with actionable text. Read-only tools carry `annotations.readOnlyHint: true`; human-only physical locks/gates stay outside MCP.

Example project calls:

```json
{ "name": "hwb_validate", "arguments": { "projectDir": "~/hardware-projects/demo-pedal" } }
{ "name": "hwb_project_file_write", "arguments": { "projectDir": "~/hardware-projects/demo-pedal", "path": "notes/notes.md", "content": "# Bench notes\n" } }
{ "name": "hwb_sim_probe", "arguments": { "projectDir": "~/hardware-projects/demo-pedal", "kind": "dcv", "red": "PWR_5V", "black": "GND" } }
{ "name": "hwb_bom_export", "arguments": { "projectDir": "~/hardware-projects/demo-pedal", "vendor": "digikey" } }
{ "name": "hwb_log", "arguments": { "projectDir": "~/hardware-projects/demo-pedal", "stream": "decision", "topic": "architecture.delay", "decision": "PT2399 prototype", "refs": ["spec/goals.md"] } }
```

### Automatic tool logging (`events/tool.jsonl`)

Mutating **project** operations append **exactly one** schema-valid `tool.run` event to `<projectDir>/events/tool.jsonl` inside the operation seam (never double-logged; CLI and MCP keep their historical tool names). Repo-level circuit tools (`circuit_write`, `netlist_compile`) write repo files and have no linked project event stream:

| Action | CLI tool name | MCP tool name |
| --- | --- | --- |
| BOM revision | `hwb bom new-revision` | `hwb_bom_new_revision` |
| Variant new | `hwb variant new` | `hwb_variant_new` |
| BOM export / import (non-dry-run) | `hwb bom export` / `hwb bom import` | `hwb_bom_export` / `hwb_bom_import` |
| BOM migrate (when migrated) | `hwb bom migrate` | `hwb_bom_migrate` |
| Order attach | `hwb order attach` | `hwb_order_attach` |
| Bredbord audit (report written) | `hwb bredbord audit` | `hwb_bredbord_audit` |
| PCB export sync (non-dry-run) | `hwb pcb export-sync` | `hwb_pcb_export_sync` |
| KiCad import (writes `circuits/`) | `hwb adapter kicad-import` | `hwb_adapter_kicad_import` |
| Datasheet fetch / extract (writes artifact) | `hwb datasheet fetch` / `hwb datasheet extract` | `hwb_datasheet_fetch` / `hwb_datasheet_extract` |
| Project new | `hwb project new` | `hwb_project_new` |
| Project file write | `hwb file write` | `hwb_project_file_write` |
| Desk commit / restore / label | `hwb desk commit` / `restore` / `label` | `hwb_desk_commit` / `hwb_desk_restore` / `hwb_desk_label` |

- Event shape: `ts`, `kind: "tool.run"`, `by: "tool"`, `tool`, `inputs`, `outputs` (primary `artifact` + `sha256`, `artifacts` list, counts/warnings), `exit`, optional `note`.
- **Dry-runs do not log** (`bom import --dry-run`, `bredbord audit --dry-run`, `pcb export-sync --dry-run`, `datasheet extract --dry-run`); adapter import logs only when it writes a file; read-only actions and `hwb_log`/`hwb log` (decisions/session only) never self-log. Repo-level circuit writes have no linked project stream.
- Append-only and schema-validated against `docs/conventions/schemas/jsonl-events.schema.json`. **Legacy BOM migration:** `hwb bom migrate` (lazy migration also runs on read/write/validate).

### Model-gap, bench, datasheet and HEA helpers (CLI + MCP)

- `hwb models gaps` / `hwb_model_gaps` — read-only 3D + simulation model-gap analysis (`3D_GAP`, `SIM_MODEL_GAP`, `3D_ASSET_OK`, manifest warnings) pointing to `hardware-3d-model`.
- `hwb bench verify` / `hwb_bench_verify` — advisory cross-check of `reports/debug-scenarios/*.yaml` `expect` ranges vs simulator/net rules (`BENCH_SIM_MISMATCH`; physical human results remain authoritative). `hwb sim probe` / `hwb_sim_probe` exposes the same headless engine for ad-hoc probes.
- `hwb datasheet extract` / `hwb_datasheet_extract` — `pdftotext -layout` pin-table candidate extraction to `datasheets/extracted/<MPN>.json`; drafting aid only; lock evidence carries `quote`/`pdf_page_text_sha256`.
- `hwb hea list|status|calc|template` / MCP `hwb_hea_list`, `hwb_hea_status`, `hwb_hea_calc`, `hwb_hea_template` — advisory HEA catalog/status/calculators/report templates (`reports/hea/` presence/staleness); read-only, no tool log. See [hea.md](../conventions/hea.md).
- `events/locks.jsonl` records append-only lock/unlock events; decisions/session events via `hwb log` / `hwb_log`.

### Automated smoke tests

`tests/mcp-roundtrip.test.ts` spawns `scripts/hwb-mcp.ts` over stdio and exercises:

1. `tools/list` matches the operation registry (`TOOL_NAMES`, 44 tools) with read/write annotations
2. `netlist_lvs` inline + by `path` → `LVS: OK`; `netlist_compile` spills desk JSON and returns path + summary (never full JSON); LVS errors return `isError: true` + structured findings
3. Path traversal / absolute paths / protected outputs return `isError: true` without touching repo files; KiCad import rejects protected outputs/escapes
4. `hwb_validate` / `hwb_status` / `hwb_context` on a temp project; read-only tools create no `events/tool.jsonl`
5. Write workflow: BOM revision/diff/export/import, order attach, audit, KiCad import, datasheet fetch, log decision/session, project new; asserts one auto-logged `tool.run` event per write with matching artifact sha256, and none for dry-run/read-only/`hwb_log`

Additional coverage: `tests/project-file-ops.test.ts` (project file read/write, protected paths, desk-pinned layout preservation, CLI parity), `tests/sim-probe.test.ts` (headless probe + CLI), `tests/context-pack.test.ts` (rich context pack), `tests/architecture-boundaries.test.ts` (dependency rules + cycle-free imports), `tests/workspace-pages-dom.test.ts` (workspace pages mounted through `WorkspacePageModule` with happy-dom), `tests/path-safety.test.ts`, `tests/project-api-auth.test.ts`, `tests/harness-cli-parity.test.ts`, `tests/tool-logging.test.ts`, and `tests/docs-consistency.test.ts` (generated inventory + doc drift checks).

### Cursor registration

Tracked configs are **examples only**: copy `.mcp.json.example` or `.cursor/mcp.json.example` to the gitignored local file `.mcp.json` / `.cursor/mcp.json` and adjust absolute paths. Never commit machine-local paths or secrets. Restart Cursor MCP, then smoke-call `circuits_list` and `hwb_status` with `{ "projectDir": "~/hardware-projects/demo-pedal" }`.
Full installation steps for all surfaces (local/Docker `hardware-workbench` MCP, EasyEDA Pro
official CLI/MCP + VLab extension, KiCad CLI/SKiDL + optional `kicad-mcp-pro`, skills, verification
and troubleshooting) live in [agent-setup.md](./agent-setup.md).

### Skills review / template sync

Local project skills under `.agents/skills/` are the reviewed source: `hardware-workbench`, `hardware-datasheet`, `hardware-pin-bridge`, `hardware-bom-order`, `hardware-eda-sync`, `hardware-engineering-assistant`, `hardware-pcb-layout`, `hardware-3d-model`, `hardware-faceplate-design`, `hardware-product-visualization`, `hardware-artifact-export`, `bredbord-visualization`. Install/review globally by copying/symlinking these folders into `~/.agents/skills/` (agent does not silently edit global user config). Template `docs/conventions/templates/project/AGENTS.md` points at the generated inventory instead of duplicating tool lists.

### Golden agent loop

See [agent-loop.md](./agent-loop.md): write YAML or edit project files (`hwb file read/write`) → `hwb validate` / LVS → compile → open desk URL or project variant → project workflow tools → `hwb sim probe` / `hwb bench verify` for advisory checks → `hwb log` / `hwb_log` for decisions/questions → `hwb status` / `hwb context` for handoff.

## MCP vs CLI: parity with human-only guards

- **One operation module:** CLI and MCP call the same handlers, zod schemas, path guards, result formatting and log writer. CLI-only flags (`--strict`, `--json`, `--mode`, etc.) are parsed by the CLI adapter; MCP exposes typed equivalents.
- **Intentionally not writable via MCP:** physical-fact lock/unlock (`locks/*.yaml` human lock UI/API only; agents must never set `locked_by: human`), validation/gate verdicts (read-only checks), and human gates (G2 lock, first power).
- **Human-channel token for lock/bench mutations:** the Vite dev server generates a fresh token per process and injects `<meta name="hwb-human-token">` only into `/desk/`. `src/ui/project-client.ts` sends `X-HWB-Human-Token` on lock/bench writes; forged local requests get `403`. Dev-session guard, not multi-user auth.
- **No silent side effects:** explicit `projectDir`; outputs constrained inside the project/intended dirs; circuit writes stay under `circuits/`/`agent-out/`; audit refuses overwrite without `--force`/`force: true`; revision ids validated before path interpolation.

## What is not proved / still user-side

| Gap | Status |
| --- | --- |
| Registered in the user's daily Cursor `mcp.json` | Examples provided; user must copy/configure/restart Cursor (not auto-edited) |
| Global skills installed under `~/.agents/skills` | Local reviewed copies exist; user can copy/symlink |
| Read-only vs author profile tiers | Deferred (not coded; brainstorm idea) |
| Human-channel token strength | Dev-only token injected into the served app page; not a multi-user auth boundary |
| Full EDA editor MCP proxy inside hardware-workbench | Out of scope; EasyEDA official (`EasyEDA-Pro --mcp stdio`), VLab extension, KiCad CLI and optional KiCad MCP install/registration are documented in [agent-setup.md](./agent-setup.md) |

## Honest summary

The operation registry + stdio MCP server is **real, runnable, write-capable across the agentic workflow, uniformly structured, auto-logs mutating writes, and covered by stdio + CLI + workspace DOM integration tests**. Human-only locks/gates remain outside agent MCP writes; daily Cursor registration/global skill install remain user-side setup steps.
