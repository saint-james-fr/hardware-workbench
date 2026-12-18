---
date: 2026-12-18
topic: mcp-proof-status
---

# MCP proof status (bredbord-compile)

Your comment: *“We did not really prove MCP.”* Correct for **end-to-end product use**; partially true for **implementation**.

## What exists today

| Piece | Location | Status |
| --- | --- | --- |
| stdio MCP server | `scripts/bredbord-mcp.ts` | Implements 5 tools |
| Pipeline | `src/engine/compile/pipeline.ts` | Same as CLI |
| Write guard | `circuits/`, `agent-out/` only | Path sandbox |
| Resources | `bredbord://agents`, example netlist | Working |
| Dev desk | Circuit library API, workspaces API | Vite plugins |

### Tools

- `circuits_list`
- `circuit_read`
- `circuit_write`
- `netlist_lvs`
- `netlist_compile` (optional `deskJsonPath`)

### Smoke test (2026-12-17, Node 24)

```bash
cd bredbord-compile
npm run mcp   # stdio — used with initialize + tools/call in pipe
```

Result: `initialize` → `bredbord-compile` v0.1.0; `netlist_lvs` on `breadboard-debug.netlist.yaml` → **LVS: OK**.

## What is **not** proved

| Gap | Risk |
| --- | --- |
| Not registered in `~/.cursor/mcp.json` | You never exercised it from Cursor |
| No automated test of MCP stdio | Regressions silent |
| No `workbench_*` tools yet | Still YAML-centric, not project DB |
| No profile tiers (read vs author) | Brainstorm idea, not coded |
| Agent loop not documented as mandatory | Skills say MCP; practice was CLI + browser |

## Proof plan (documentation + light CI)

1. **Register** MCP in Cursor (cwd = bredbord-compile); one chat turn: `circuits_list` → `netlist_lvs` on Clocker YAML.
2. **Add** `tests/mcp-smoke.test.ts`: spawn `tsx scripts/bredbord-mcp.ts`, JSON-RPC `initialize` + `tools/call` `netlist_lvs`, assert exit payload contains `LVS: OK` for golden YAML.
3. **Document** golden agent loop in `docs/workbench/agent-loop.md` (write YAML → lvs → compile → open `?circuit=` URL).
4. **Later**: extend MCP with `hwb validate`, `hwb status` when CLI exists; deprecate raw `circuit_write` for layout tweaks.

## Honest summary

The **compile MCP is real and runnable**; it is **not proven in your daily Cursor setup** and **not covered by tests**. Treat “MCP works” as **P0 proof item**, not as shipped harness.