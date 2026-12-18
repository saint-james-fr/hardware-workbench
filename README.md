# Hardware Workbench

Agent-first **harness** (YAML netlist → LVS → MCP/CLI) plus a **3D breadboard desk** (bredbord engine + simulator).

- Product architecture: [docs/workbench/00-global-architecture.md](docs/workbench/00-global-architecture.md)
- Repo layout: [ARCHITECTURE.md](ARCHITECTURE.md)
- Agents: [AGENTS.md](AGENTS.md)

## Run locally

Node **24+**.

```bash
npm install
cp .env.example .env   # VITE_LOCAL_ONLY=true recommended
npm run dev
```

Open **http://localhost:5173/app/** — Circuit library (dev), netlist import, workspaces.

## Harness commands

| Command | Purpose |
| --- | --- |
| `npm run compile -- circuits/foo.yaml -o agent-out/foo.breadboard.json` | Desk JSON |
| `npm run lvs -- circuits/foo.yaml` | Layout vs schematic (non-zero if findings) |
| `npm run mcp` | stdio MCP for Cursor / Claude Code |
| `npm run hwb -- project new <dir> --full` | Scaffold a hardware project from conventions template |
| `npm run hwb -- validate <project-dir>` | Check project tree/JSONL/BOM/locks/EDA conventions |
| `npm run hwb -- context <project-dir>` | Cold-agent resume pack (markdown or `--json`) |

## Tests

```bash
npm test
npm run typecheck
```

## Lineage

Simulator and compile pipeline derive from [qs-1/bredbord](https://github.com/qs-1/bredbord).