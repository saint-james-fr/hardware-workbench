---
date: 2026-12-18
topic: mcp-proof-status
status: p2.3-landed
---

# MCP proof status (bredbord-compile)

## What exists today

| Piece | Location | Status |
| --- | --- | --- |
| stdio MCP server | `scripts/bredbord-mcp.ts` | 8 tools: 5 circuit + 3 project-level (read-only) |
| Pipeline | `src/engine/compile/pipeline.ts` | Same as CLI |
| Write guard | `circuits/`, `agent-out/` only | Path sandbox on circuit write/compile outputs |
| Project tools | `hwb_validate`, `hwb_status`, `hwb_context` | Read-only over any project dir (`~/code/hw/tape-echo` supported) |
| Resources | `bredbord://agents`, example netlist | Working |
| Dev desk | Circuit library API, workspaces API | Vite plugins |

### Tools

- `circuits_list` — list YAML circuits in this repo
- `circuit_read` — read a circuit YAML
- `circuit_write` — write YAML under `circuits/` or `agent-out/`
- `netlist_lvs` — LVS findings on YAML text
- `netlist_compile` (optional `deskJsonPath`) — compile YAML to desk JSON
- `hwb_validate` — `hwb validate` conventions + DS-3/target checks for a project dir (`json` option)
- `hwb_status` — gates / needs-you / next step markdown or JSON (`json` option)
- `hwb_context` — cold-agent resume pack markdown or JSON (`json` option)

Example project call:

```json
{ "name": "hwb_validate", "arguments": { "projectDir": "~/code/hw/tape-echo" } }
{ "name": "hwb_status", "arguments": { "projectDir": "~/code/hw/tape-echo", "json": true } }
```

### Automated smoke tests

`tests/mcp-roundtrip.test.ts` spawns `scripts/bredbord-mcp.ts` over stdio and exercises:

1. `initialize` → `tools/list` includes circuit + project tools
2. `netlist_lvs` on the tape-echo prototype → `LVS: OK`
3. `netlist_compile` → `Circuit: tape-echo`, PT2399 + jack defs present
4. `hwb_validate` / `hwb_status` / `hwb_context` on a temp project (and missing-project finding)

Run with `npm test` (also `npx vitest run tests/mcp-roundtrip.test.ts`).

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

### Skills review / template sync (2026-12-18)

Local project skills under `.cursor/skills/` are the reviewed source: `hardware-workbench`, `hardware-datasheet`, `hardware-pin-bridge`, `hardware-bom-order`, `hardware-eda-sync`, `bredbord-visualization`. Install/review globally by copying/symlinking these folders into `~/.cursor/skills/` (agent does not silently edit global user config). Template `docs/conventions/templates/project/AGENTS.md` now lists the current CLI/MCP surface.

### Golden agent loop

See [agent-loop.md](./agent-loop.md): write YAML → `hwb validate` / LVS → compile → open desk URL or project variant → `hwb status` / `hwb context` for handoff.

## Why project tools are read-only (MCP vs CLI)

- The circuit MCP tools include `circuit_write` (path-sandboxed to `circuits/` and `agent-out/`) because authoring netlist YAML is the daily circuit loop.
- Project-level tools are **read-only analysis**: `hwb_validate`, `hwb_status`, `hwb_context`. This was the P2.3 scope (`hwb validate/status`) and avoids letting a chat tool silently mutate audit-trail files (`decisions/`, `events/`, `bom/versions/`, `orders/`, locks).
- Mutations stay explicit CLI commands (`hwb bom export/import`, `hwb order attach`, `hwb bredbord audit`, `hwb schematic ...`, adapter CLI/MCP) with human review/logging and human-only lock rules; they are not hidden behind an agent MCP call. If project write tools are added later, they should mirror the CLI workflows plus explicit write guards and human-gate checks.

## What is not proved / still user-side

| Gap | Status |
| --- | --- |
| Registered in the user's daily Cursor `mcp.json` | Docs + snippet provided; user must add/restart Cursor (not auto-edited) |
| Global skills installed under `~/.cursor/skills` | Local reviewed copies exist; user can copy/symlink |
| Read-only vs author profile tiers | Deferred (not coded; brainstorm idea) |
| Full EDA editor MCP proxy inside bredbord-compile | Out of scope; EasyEDA has its own MCP (`EasyEDA-Pro --mcp stdio`) documented in research notes |

## Honest summary

The compile + project MCP server is **real, runnable, and covered by stdio integration tests** (`tests/mcp-roundtrip.test.ts`). Daily Cursor registration/global skill install remain user-side setup steps documented above.
