# Workbench research (benchmark pass)

Five parallel subagent lanes, 2026-12-17/18. Read-only clones under `/tmp/hw-bench`; nothing executed from third-party repos.

| Doc | Lane | Repos (claimed) | Resources |
| --- | --- | --- | --- |
| [01-agent-harness-internals.md](./01-agent-harness-internals.md) | How coding-agent harnesses are built (tools, permissions, state, verification) | 9 | 12 |
| [02-workflow-skill-frameworks.md](./02-workflow-skill-frameworks.md) | Skills / rules / commands / directory trees for reproducible projects | 9 | 13 |
| [03-code-first-eda-and-mcp.md](./03-code-first-eda-and-mcp.md) | SKiDL, atopile, tscircuit, KiCad/EasyEDA MCP, pin/adapter models | 11 | 12 |
| [04-simulation-bench-parts.md](./04-simulation-bench-parts.md) | Pico sim, current flow, multimeter, datasheets, BOM APIs | 16 | 16 |
| [05-hitl-typed-ai-in-app-agents.md](./05-hitl-typed-ai-in-app-agents.md) | Verification sessions, lock/unlock, in-app chat, checklists | 16 | 22 |
| [06-flux-product-analysis.md](./06-flux-product-analysis.md) | **Flux as competitor product** (not HWB MCP integration) | — | Flux docs 2026-12-18 |

**Total:** ~2,660 lines (+ Flux analysis). Parent synthesis: [../00-global-architecture.md](../00-global-architecture.md).