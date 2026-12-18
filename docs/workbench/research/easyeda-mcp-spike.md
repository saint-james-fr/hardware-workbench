---
date: 2026-12-19
topic: easyeda-pro-mcp
status: spike-complete
host: macOS (darwin)
client_version: 4.1.128.eafc08c8
---

# EasyEDA Pro MCP — local spike (HWB)

Validates the **PROOF-tier** adapter after updating **EasyEDA Pro** on a Mac: CLI responds, bridge connects, MCP stdio lists tools and proxies the full CLI.

## Invoke path (this machine)

| Item | Value |
| --- | --- |
| App | `/Applications/EasyEDA-Pro.app` |
| CLI binary | `/Applications/EasyEDA-Pro.app/Contents/MacOS/EasyEDA-Pro` |
| Docs name | `easyeda-pro` (international CLI / PATH wrapper; on macOS the bundle binary is `EasyEDA-Pro`) |
| Version | `4.1.128.eafc08c8` |

Bundled reference: `EasyEDA-Pro.app/Contents/Resources/docs/easyeda-cli.md`.

## Prerequisites

1. **Server / bridge running** — `doctor` must report `connected: true`:

```bash
CLI="/Applications/EasyEDA-Pro.app/Contents/MacOS/EasyEDA-Pro"
"$CLI" activate    # or leave the GUI open with the local server up
"$CLI" doctor
```

Example healthy output:

```json
{"ok":true,"value":{"endpoint":"EasyEDAProf…","connected":true,"bridgeVersion":"4.1.128.eafc08c8","versionMatch":true,"resultChannel":true}}
```

With `connected: false`, MCP still starts but `EasyEDA-Pro.call` may not reach the editor.

## MCP transport

```bash
"$CLI" --mcp --help
"$CLI" --mcp stdio
"$CLI" --mcp http --port 3030 --token <token> [--cors <origin>]
```

**Cursor / HWB stdio config (illustrative):**

```json
{
  "mcpServers": {
    "easyeda-pro": {
      "command": "/Applications/EasyEDA-Pro.app/Contents/MacOS/EasyEDA-Pro",
      "args": ["--mcp", "stdio"]
    }
  }
}
```

Initialize handshake (observed 2026-12-19): server advertises `protocolVersion` **2025-06-18**, `serverInfo.name` **EasyEDA Pro**, version **4.1.128.eafc08c8**.

## MCP surface (not a flat EDA tool list)

Only **three** MCP tools; they wrap the entire CLI:

| MCP tool | Role |
| --- | --- |
| `EasyEDA-Pro.help` | Tree of CLI command paths + summaries; optional `path` for subcommands |
| `EasyEDA-Pro.discover` | Fuzzy search (`query`, optional `limit`) |
| `EasyEDA-Pro.call` | Execute CLI: `{ "path": "doctor", "input": { … } }` (argv-style paths like `open`, `session.list`, `format.validate`) |

**Implication for HWB:** agents follow **help → discover → call**; schematic/PCB work goes through **`invoke`** (+ `doc api` / `format validate`) or disk `.eprj3` sync, not dozens of named MCP tools.

### Top-level CLI commands (from `help`, empty path)

`activate`, `open`, `stop`, `doctor`, `session`, `mode`, `invoke`, `functions`, `doc`, `format` (validate under `format`).

Same set as [cli-for-ai](https://prodocs.easyeda.com/docs/cli-for-ai.md); `--help` on the installed client is authoritative.

## HWB wiring notes

| Concern | Spike finding |
| --- | --- |
| Observability | Persist `{ok, value, logs, durationMs}` from each `call`; log MCP `tools/call` in `events/tool.jsonl` |
| Safety | CLI opens all permissions by default; harness gates order URLs and destructive session ops |
| Git artifacts | Prefer `.eprj3` folder projects + `format.validate` before open/save; avoid racing the editor on disk |
| Authority | Netlist/DRC still need live client; validator is offline |
| Proof demo | `discover` → `open` / `invoke` aligned with Insta “talk → schematic” story; exact invoke scripts not in this spike |

## Regression vs pre-update (3.2.x)

Older `EasyEDA-Pro --help` hung or was unusable from automation. **4.1.128** returns structured JSON for `doctor`, `activate`, and MCP within seconds.

## Open follow-ups

- Golden path: `open --path <demo-pedal.eprj3>` + minimal `invoke` script checked into a HWB proof repo.
- HTTP MCP + token for non-stdio agents.
- Map one harness export (netlist/BOM/Gerber) through `call` and commit under `artifacts/eda/`.

**Related:** [eda-adapter-landscape.md](../eda-adapter-landscape.md), [03-code-first-eda-and-mcp.md](./03-code-first-eda-and-mcp.md).