---
date: 2026-12-18
topic: eda-adapter-landscape
status: adapters-only
verification: prodocs.easyeda.com
---

# EDA adapters (HWB integrates these — not Flux)

HWB **adapters** connect **your git project** + harness checks to editors the **user** chooses.

**Flux** is analyzed as a **competitor product**, not an adapter: [research/06-flux-product-analysis.md](./research/06-flux-product-analysis.md).

---

## EasyEDA Pro MCP (official, desktop)

| Surface | How |
| --- | --- |
| CLI | `easyeda-pro` (macOS: `EasyEDA-Pro.app/Contents/MacOS/EasyEDA-Pro`) — sessions, `invoke`, export netlist/BOM/Gerber, DRC |
| **MCP** | `--mcp stdio` or `--mcp http --token …` (three tools: `help`, `discover`, `call` → full CLI) |

**Authority:** [For AI: EasyEDA Pro Command-Line Client](https://prodocs.easyeda.com/docs/cli-for-ai.md) — §5.5.

**Also:** [easyeda/easyeda-api-skill](https://github.com/easyeda/easyeda-api-skill).

**Harness must:** gate order URLs; `events/tool.jsonl`; export into project tree for bredbord/LVS.

**PO:** catalog **PROOF** tier.

**Local spike (2026-12-19):** `EasyEDA-Pro` **4.1.128** — run `activate` (or GUI server), then `doctor` with `connected: true`; MCP stdio verified — [research/easyeda-mcp-spike.md](./research/easyeda-mcp-spike.md).

---

## Other adapters (lane 03)

KiCad (`kicad-cli`, MCP servers), SKiDL, import-only — [03-code-first-eda-and-mcp.md](./research/03-code-first-eda-and-mcp.md).

```yaml
adapters:
  schematic: easyeda-mcp | kicad | skidl | import-only
  pcb: easyeda-mcp | kicad | skidl | import-only
```

No `flux-mcp` in HWB adapter enum unless PO explicitly reverses.
