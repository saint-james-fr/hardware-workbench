---
date: 2026-12-18
topic: mcp-proof-status
status: p2.3-write-parity
---

# MCP proof status (bredbord-compile)

## What exists today

| Piece | Location | Status |
| --- | --- | --- |
| stdio MCP server | `scripts/bredbord-mcp.ts` | 5 circuit tools + 17 project workflow tools (read + write, mirrors `hwb` CLI) |
| Pipeline | `src/engine/compile/pipeline.ts` | Same as CLI |
| Write guard | `circuits/`, `agent-out/` for repo circuit writes; project tools constrain outputs inside the passed project | Path sandbox |
| Project tools | `hwb_*` workflow tools | Writable project workflow; **human-only physical-fact locks are NOT exposed** |
| Resources | `bredbord://agents`, example netlist | Working |
| Dev desk | Circuit library API, workspaces API | Vite plugins |

### Tools

**Circuit tools:** `circuits_list`, `circuit_read`, `circuit_write` (sandboxed), `netlist_lvs`, `netlist_compile` (optional `deskJsonPath`).

**Project read/analyze tools:** `hwb_validate`, `hwb_status`, `hwb_context`, `hwb_prime`, `hwb_bom_diff`, `hwb_schematic_plan`, `hwb_schematic_emit`, `hwb_schematic_explain`, `hwb_adapter_list`.

**Project write/workflow tools:** `hwb_bom_new_revision`, `hwb_bom_export`, `hwb_bom_import`, `hwb_order_attach`, `hwb_bredbord_audit`, `hwb_adapter_kicad_import`, `hwb_datasheet_fetch`, `hwb_project_new`.

Example project calls:

```json
{ "name": "hwb_validate", "arguments": { "projectDir": "~/code/hw/tape-echo" } }
{ "name": "hwb_bom_export", "arguments": { "projectDir": "~/code/hw/tape-echo", "vendor": "digikey" } }
{ "name": "hwb_order_attach", "arguments": { "projectDir": "~/code/hw/tape-echo", "files": ["invoice.pdf"], "vendor": "digikey", "bomRevision": "2026-12-18-d" } }
```

### Automated smoke tests

`tests/mcp-roundtrip.test.ts` spawns `scripts/bredbord-mcp.ts` over stdio and exercises:

1. `initialize` → `tools/list` includes circuit + project tools
2. `netlist_lvs` on the tape-echo prototype → `LVS: OK`; `netlist_compile` → PT2399 + jack defs
3. `hwb_validate` / `hwb_status` / `hwb_context` on a temp project (and missing-project finding)
4. Write workflow on a temp project: `hwb_bom_new_revision` → `hwb_bom_diff` → `hwb_bom_export` → `hwb_bom_import` → `hwb_order_attach` → `hwb_bredbord_audit` → `hwb_adapter_kicad_import` → `hwb_datasheet_fetch` → `hwb_project_new`

Run with `npm test` (or `npx vitest run tests/mcp-roundtrip.test.ts`).

### Cursor registration (manual, per user/session)

Add to project `.cursor/mcp.json` or user `~/.cursor/mcp.json` (never commit secrets):

```json
{
  "mcpServers": {
    "bredbord-compile": {
      "command": "/Users/maxencerobinet/code/apps/bredbord-compile/node_modules/.bin/tsx",
      "args": [
        "/Users/maxencerobinet/code/apps/bredbord-compile/scripts/bredbord-mcp.ts"
      ],
      "cwd": "/Users/maxencerobinet/code/apps/bredbord-compile"
    }
  }
}
```

Restart Cursor MCP, then smoke-call `circuits_list` and `hwb_status` with `{ "projectDir": "~/code/hw/tape-echo" }`.

### Skills review / template sync

Local project skills under `.cursor/skills/` are the reviewed source: `hardware-workbench`, `hardware-datasheet`, `hardware-pin-bridge`, `hardware-bom-order`, `hardware-eda-sync`, `bredbord-visualization`. Install/review globally by copying/symlinking these folders into `~/.cursor/skills/` (agent does not silently edit global user config). Template `docs/conventions/templates/project/AGENTS.md` lists the current CLI/MCP surface.

### Golden agent loop

See [agent-loop.md](./agent-loop.md): write YAML → `hwb validate` / LVS → compile → open desk URL or project variant → project workflow tools (`bom export/import`, `order attach`, `bredbord audit`, `schematic explain`) → `hwb status` / `hwb context` for handoff.

## MCP vs CLI: write parity with human-only guards

- **Agentic workflow is writable over MCP:** BOM revisions/exports/imports, order attach, audit reports, schematic plan/explain/emit-readiness, KiCad/SKiDL import, datasheet fetch/import, and project scaffolding mirror the `hwb` CLI; both paths call the same harness modules and are covered by stdio tests.
- **Intentionally not writable via MCP:** physical-fact lock/unlock (`locks/*.yaml` human lock UI/API only; agents must never set `locked_by: human`), and validation/gate verdicts stay read-only checks. Human gates (G2 lock, first power) remain human-only.
- **No silent side effects:** project tools take explicit `projectDir`; write outputs (BOM exports/reports/circuit import) are constrained inside the project; circuit repo writes stay under `circuits/` or `agent-out/`.

## What is not proved / still user-side

| Gap | Status |
| --- | --- |
| Registered in the user's daily Cursor `mcp.json` | Docs + snippet provided; user must add/restart Cursor (not auto-edited) |
| Global skills installed under `~/.cursor/skills` | Local reviewed copies exist; user can copy/symlink |
| Read-only vs author profile tiers | Deferred (not coded; brainstorm idea) |
| Full EDA editor MCP proxy inside bredbord-compile | Out of scope; EasyEDA has its own MCP (`EasyEDA-Pro --mcp stdio`) documented in research notes |

## Honest summary

The compile + project MCP server is **real, runnable, write-capable for the agentic workflow, and covered by stdio integration tests** (`tests/mcp-roundtrip.test.ts`). Human-only locks/gates remain outside agent MCP writes; daily Cursor registration/global skill install remain user-side setup steps documented above.
