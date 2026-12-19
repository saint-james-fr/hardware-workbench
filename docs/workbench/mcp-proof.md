---
date: 2026-12-18
topic: mcp-proof-status
status: p2.3-write-parity-logging
---

# MCP proof status (hardware-workbench)

## What exists today

| Piece | Location | Status |
| --- | --- | --- |
| stdio MCP server | `scripts/hwb-mcp.ts` | 36 tools: 5 circuit tools + 31 project workflow/event tools (18 read/analyze, 12 write/workflow, `hwb_log`), mirrors `hwb` CLI; MCP tool annotations (`readOnlyHint`/`destructiveHint`) |
| Pipeline | `src/engine/compile/pipeline.ts` | Same as CLI |
| Write guard | `src/harness/safe-path.ts` | Centralized sandbox: rejects `..`/absolute paths, checks resolved + symlink containment; repo tools stay under `circuits/` or `agent-out/`; project outputs stay under intended dirs (`reports/`, `circuits/`, `bom/exports/`, `datasheets/`, `orders/`) and never overwrite `hwb.yaml`, `locks/**`, or `eda/manifest.yaml` |
| Project tools | `hwb_*` workflow tools | Writable project workflow; **human-only physical-fact locks are NOT exposed**; BOM revision ids validated before path interpolation in CLI + MCP |
| Resources | `bredbord://agents`, example netlist | Working |
| Dev desk | Circuit library API, workspaces API, project API | Vite plugins; lock/bench mutations require a per-dev-server human-channel token injected into the served app page |
| Audit | `src/harness/audit.ts` | `bredbord audit` refuses to overwrite an archived report unless `--force` or a new `--out reports/...` path; emits `NETLIST_MISSING`, `BOM_REVISION_MISSING`, and `BOM_PROCUREMENT_UNVERIFIED` (draft BOM) findings; accepts `spec.mpn` fallback |

### Tools

**Circuit tools:** `circuits_list`, `circuit_read`, `circuit_write` (sandboxed), `netlist_lvs` (`yaml` or repo-relative `path` under `circuits/`/`agent-out/`), `netlist_compile` (`yaml` or `path`, optional `deskJsonPath`; always spills the CircuitDoc JSON to `deskJsonPath` or `agent-out/<slug>-<stamp>-<rand>.breadboard.json` and returns the path + summary, never the full JSON inline).

- Read-only tools carry `annotations.readOnlyHint: true, destructiveHint: false`; write tools carry `readOnlyHint: false, destructiveHint: true`.
- Failures (path escapes, protected outputs, invalid arguments, LVS error findings, partial unmapped imports without `allowUnmapped`) return MCP `isError: true` with actionable text; `netlist_lvs` returns `structuredContent` (`ok`, `findings`) and `netlist_compile` returns `ok`, `artifact`, part/wire counts, and `lvs` findings.
- `hwb_adapter_kicad_import` parses mapping JSON through `parseImportMapping` (flat ref/part keys or `{ "byRef": {...}, "byPart": {...} }`), reports warnings + unmapped refs in text and JSON, and supports `allowUnmapped` parity with `hwb adapter kicad-import --allow-unmapped`.

**Project read/analyze tools (18):** `hwb_parts`, `hwb_validate`, `hwb_status`, `hwb_context`, `hwb_prime`, `hwb_desk_history`, `hwb_bom_diff`, `hwb_schematic_plan`, `hwb_schematic_emit`, `hwb_schematic_explain`, `hwb_pcb_plan`, `hwb_pcb_emit`, `hwb_footprints_check`, `hwb_adapter_list`, `hwb_model_gaps`, `hwb_bench_verify`, `hwb_hea_status`, `hwb_hea_calc`.

**Project write/workflow tools (12):** `hwb_variant_new`, `hwb_bom_new_revision`, `hwb_bom_export`, `hwb_bom_import`, `hwb_order_attach`, `hwb_bredbord_audit`, `hwb_pcb_export_sync`, `hwb_adapter_kicad_import`, `hwb_datasheet_fetch`, `hwb_datasheet_extract`, `hwb_project_new`, `hwb_desk_commit`.

**Event logging tool (1):** `hwb_log` — append-only writer for `decisions/log.jsonl` (`stream: "decision"`, `topic`, `decision`, optional `scene`, `by`, `rejected`, `refs`) or `events/session.jsonl` (`stream: "session"`, `kind`, `body`, optional `scene`, `by`, `needsYou`, `resolved`). Defaults `by: "agent"`, returns the JSON event, does not self-log a `tool.run` event. CLI parity: `hwb log decision` / `hwb log session`.

Example project calls:

```json
{ "name": "hwb_validate", "arguments": { "projectDir": "~/hardware-projects/demo-pedal" } }
{ "name": "hwb_bom_export", "arguments": { "projectDir": "~/hardware-projects/demo-pedal", "vendor": "digikey" } }
{ "name": "hwb_order_attach", "arguments": { "projectDir": "~/hardware-projects/demo-pedal", "files": ["invoice.pdf"], "vendor": "digikey", "bomRevision": "2026-12-18-d" } }
{ "name": "hwb_log", "arguments": { "projectDir": "~/hardware-projects/demo-pedal", "stream": "decision", "topic": "architecture.delay", "decision": "BBD v1", "refs": ["spec/goals.md"] } }
```

### Automatic tool logging (`events/tool.jsonl`)

Mutating CLI and MCP write wrappers append **exactly one** schema-valid `tool.run` event to `<projectDir>/events/tool.jsonl` after the harness call succeeds (the harness modules themselves do not log; CLI and MCP each have their own wrapper, so an action is never double-logged):

| Action | CLI tool name | MCP tool name |
| --- | --- | --- |
| BOM revision | `hwb bom new-revision` | `hwb_bom_new_revision` |
| BOM export | `hwb bom export` | `hwb_bom_export` |
| BOM import (non-dry-run) | `hwb bom import` | `hwb_bom_import` |
| Order attach | `hwb order attach` | `hwb_order_attach` |
| Bredbord audit (report written) | `hwb bredbord audit` | `hwb_bredbord_audit` |
| KiCad import (writes `circuits/` artifact) | `hwb adapter kicad-import` | `hwb_adapter_kicad_import` |
| Datasheet fetch/import | `hwb datasheet fetch` | `hwb_datasheet_fetch` |
| Datasheet extract (writes artifact) | `hwb datasheet extract` | `hwb_datasheet_extract` |
| Project new | `hwb project new` | `hwb_project_new` |

- Event shape: `ts` (UTC ISO), `kind: "tool.run"`, `by: "tool"` (default), `tool`, `inputs` (paths/revisions/options), `outputs` (primary `artifact` + `sha256`, `artifacts` list with paths + sha256, plus counts/warnings/unmapped refs where relevant), `exit`, optional `note`. `hwb project new`/`hwb_project_new` append the event inside the newly created project.
- **Dry-runs do not log:** `bom import --dry-run` / `importBom` dryRun and `bredbord audit --dry-run` / audit `dryRun` skip the event because no file is written. `adapter kicad-import` logs only when `--out`/`out` writes a file. `audit` logs `exit: 1` when error findings are present in the written report.
- **Read-only actions do not log:** `validate`, `status`, `context`, `prime`, `bom diff`, `schematic plan/emit/explain`, `adapter list`, `circuit_read`, `circuits_list`, `netlist_lvs`. Repo-level circuit tools (`circuit_write`, `netlist_compile` writing `agent-out/`) have no linked project `events/tool.jsonl` stream and are not auto-logged.
- `hwb log` / `hwb_log` append decisions/session events only and never self-log a `tool.run` event.
- Append-only: existing lines are never rewritten; if a template seed file lacks a trailing newline the writer prepends one before the new line. Fields are validated against `docs/conventions/schemas/jsonl-events.schema.json` before append.

### Model-gap, bench and datasheet helpers (CLI + MCP)

- `hwb models gaps --project <dir> [--json]` / MCP `hwb_model_gaps` — read-only 3D + simulation model-gap analysis (`3D_GAP`, `SIM_MODEL_GAP`, `3D_ASSET_OK`, manifest warnings); points to the `hardware-3d-model` skill. See [3d-models.md](../../docs/conventions/3d-models.md).
- `hwb bench verify --project <dir> [--json]` / MCP `hwb_bench_verify` — advisory cross-check of `reports/debug-scenarios/*.yaml` `expect` ranges vs simulator/net rules (`BENCH_SIM_MISMATCH` warnings; physical human measurements remain authoritative). See [bench-checklist.md](../../docs/conventions/bench-checklist.md).
- `hwb datasheet extract <mpn> [--pages ...] [--dry-run] [--project <dir>] [--json]` / MCP `hwb_datasheet_extract` — `pdftotext -layout` pin-table candidate extraction to `datasheets/extracted/<MPN>.json`; drafting aid only, never auto-locks. Lock evidence can carry `quote`/`pdf_page_text_sha256` for deterministic quote checks.
- `hwb hea list|status|calc|template` / MCP `hwb_hea_status`, `hwb_hea_calc` — HEA advisory reference catalog/report status (skills, templates, calculators, `reports/hea/` report presence/staleness) and deterministic calculators (ampacity, cpwg, thermal-tj); read-only, no tool log. See [hea.md](../conventions/hea.md).
- New project stream `events/locks.jsonl` records append-only lock/unlock events; `hwb log decision|session` (MCP `hwb_log`) appends decisions/session events without self-logging.

### Automated smoke tests

`tests/mcp-roundtrip.test.ts` spawns `scripts/hwb-mcp.ts` over stdio and exercises:

1. `initialize` → `tools/list` includes all 36 tools (circuit + project + `hwb_log` + model-gap/bench-verify/datasheet-extract + HEA) and read/write annotations
2. `netlist_lvs` inline + by `path` on the demo-pedal prototype → `LVS: OK`; `netlist_compile` spills PT2399 + jack defs to `agent-out/` (or explicit `deskJsonPath`) and returns the path + summary; LVS error findings return `isError: true` + structured findings
3. Path traversal / absolute paths / protected outputs return `isError: true` without touching repo files; `hwb_adapter_kicad_import` rejects `hwb.yaml`, `locks/**`, `eda/manifest.yaml`, escapes, and non-`circuits/` output paths
4. `hwb_validate` / `hwb_status` / `hwb_context` on a temp project (and missing-project finding); read-only tools create no `events/tool.jsonl`
5. Write workflow on a temp project: `hwb_bom_new_revision` → `hwb_bom_diff` → `hwb_bom_export` → `hwb_bom_import` → `hwb_order_attach` → `hwb_bredbord_audit` → `hwb_adapter_kicad_import` (warnings/unmapped/`allowUnmapped`/`byPart` mapping) → `hwb_datasheet_fetch` → `hwb_log` decision/session → `hwb_project_new`; asserts one auto-logged `tool.run` event per write action with matching artifact sha256 (and none for dry-run/read-only/`hwb_log`); read-only `hwb_model_gaps` / `hwb_bench_verify` / `hwb_datasheet_extract` dry-run paths covered

Additional hardening tests live in `tests/path-safety.test.ts` (shared resolver, CLI output clobber/escape, revision-id rejection, flag/usage parsing, CLI audit overwrite refusal), `tests/project-api-auth.test.ts` (forged lock/bench requests without the dev-session token → 403; valid token works; app-page token injection), `tests/harness-cli-parity.test.ts` (audit immutability, draft procurement warning, `spec.mpn` fallback, missing-input findings, direct harness calls do not auto-log), and `tests/tool-logging.test.ts` (JSONL helpers validation/append-only, CLI `hwb log decision/session`, CLI mutating auto-log with artifact hashes, dry-run/read-only no-log, `hwb validate` passes).

Run with `npm test` (or `npx vitest run tests/mcp-roundtrip.test.ts`).

### Cursor registration

The repo ships `.cursor/mcp.json` and `.mcp.json` (stdio server; adjust absolute machine paths if relocating). For another client/manual setup add to `.cursor/mcp.json` or user `~/.cursor/mcp.json` (never commit secrets):

```json
{
  "mcpServers": {
    "hardware-workbench": {
      "command": "/Users/maxencerobinet/code/apps/hardware-workbench/node_modules/.bin/tsx",
      "args": [
        "/Users/maxencerobinet/code/apps/hardware-workbench/scripts/hwb-mcp.ts"
      ],
      "cwd": "/Users/maxencerobinet/code/apps/hardware-workbench"
    }
  }
}
```

Restart Cursor MCP, then smoke-call `circuits_list` and `hwb_status` with `{ "projectDir": "~/hardware-projects/demo-pedal" }`.

### Skills review / template sync

Local project skills under `.cursor/skills/` are the reviewed source: `hardware-workbench`, `hardware-datasheet`, `hardware-pin-bridge`, `hardware-bom-order`, `hardware-eda-sync`, `bredbord-visualization`. Install/review globally by copying/symlinking these folders into `~/.cursor/skills/` (agent does not silently edit global user config). Template `docs/conventions/templates/project/AGENTS.md` lists the current CLI/MCP surface.

### Golden agent loop

See [agent-loop.md](./agent-loop.md): write YAML → `hwb validate` / LVS → compile → open desk URL or project variant → project workflow tools (`bom export/import`, `order attach`, `bredbord audit`, `schematic explain`; mutating wrappers auto-log to `events/tool.jsonl`) → `hwb log` / `hwb_log` for decisions/questions → `hwb status` / `hwb context` for handoff.

## MCP vs CLI: write parity with human-only guards

- **Agentic workflow is writable over MCP:** BOM revisions/exports/imports, order attach, audit reports, schematic plan/explain/emit-readiness, KiCad/SKiDL import, datasheet fetch/import, and project scaffolding mirror the `hwb` CLI; both paths call the same harness modules and are covered by stdio tests.
- **Intentionally not writable via MCP:** physical-fact lock/unlock (`locks/*.yaml` human lock UI/API only; agents must never set `locked_by: human`), and validation/gate verdicts stay read-only checks. Human gates (G2 lock, first power) remain human-only.
- **Human-channel token for lock/bench mutations:** the Vite dev server generates a fresh random token per dev-server process and injects `<meta name="hwb-human-token">` only into the served app page (`/app/`). `src/ui/project-client.ts` sends it as `X-HWB-Human-Token` on `PUT /api/projects/:id/lock` and `POST /api/projects/:id/bench`. Forged local curl requests that only set `actor: 'human'` / `by: 'human'` (or a wrong/missing token) receive `403`; read-only `/api/projects` and `/content` endpoints stay unauthenticated for normal dev UX. This is a dev-session same-origin guard, not multi-user auth.
- **No silent side effects:** project tools take explicit `projectDir`; write outputs (BOM exports/reports/circuit import) are constrained inside the project and to their intended dirs; circuit repo writes stay under `circuits/` or `agent-out/`. `bredbord audit` refuses overwrite of an existing report unless `--force` (CLI) / `force: true` (MCP) or an explicit new `--out reports/...`; the CLI rejects malformed BOM revision ids early (`YYYY-MM-DD-<suffix>`).
- **Automatic write logging:** every successful mutating CLI/MCP project action appends exactly one schema-valid `tool.run` event (inputs, artifact paths + sha256, counts/warnings, exit) to `<projectDir>/events/tool.jsonl`; dry-run and read-only actions do not log; `hwb_log`/`hwb log` append decisions/session events without self-logging. See the logging policy table above.

## What is not proved / still user-side

| Gap | Status |
| --- | --- |
| Registered in the user's daily Cursor `mcp.json` | Docs + snippet provided; user must add/restart Cursor (not auto-edited) |
| Global skills installed under `~/.cursor/skills` | Local reviewed copies exist; user can copy/symlink |
| Read-only vs author profile tiers | Deferred (not coded; brainstorm idea) |
| Human-channel token strength | Dev-only token injected into the served app page; a process that deliberately fetches `/app/` from the local dev server can still read it — not a multi-user auth boundary |
| Full EDA editor MCP proxy inside hardware-workbench | Out of scope; EasyEDA has its own MCP (`EasyEDA-Pro --mcp stdio`) documented in research notes |

## Honest summary

The compile + project MCP server is **real, runnable, write-capable for the agentic workflow, auto-logs mutating writes to `events/tool.jsonl`, and is covered by stdio integration tests** (`tests/mcp-roundtrip.test.ts`). Human-only locks/gates remain outside agent MCP writes; daily Cursor registration/global skill install remain user-side setup steps documented above.
