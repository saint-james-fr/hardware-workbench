# Hardware Workbench

You arrive with an idea — a delay pedal, a synth module, a sensor board — and that's all you need. Describe it, answer a few kickoff questions, and Hardware Workbench turns it into a real project: specs, architecture, BOM with supplier exports, datasheet-grounded pinouts, a schematic, a routed board, bench tests, and a 3D breadboard you can actually play with. No tool-hopping, no mystery files — everything lives in clean git-tracked project files, and the workspace wraps it in one place: project pages, live schematic, interactive BOM, notes, debugging bench, and a pure fullscreen Bredbord with real circuit emulation, RP2040 firmware execution, current flow and probing. The full delay-pedal journey is proven end-to-end, from a vague idea to fab-ready artifacts.

Under the hood it's a serious hardware engine — YAML netlist → layout solver → geometry LVS → 3D/sim desk — with conventions enforced so truth stays grounded: three-layer evidence (datasheet pinout ≠ breakout map ≠ netlist), human-only locks, hashed evidence, immutable audits, automatic decision and tool logs. And it's agent-native by design, not bolted on: a CLI harness and stdio MCP server expose every workflow step (generated inventory: [docs/workbench/mcp-tools.md](docs/workbench/mcp-tools.md)), shipped skills teach agents how to work (kickoff questionnaire, BOM, EDA sync, bench verification, 3D modeling), and a cold-start brief plus resume pack means any fresh agent picks up exactly where you left off. So you bring the idea — agents research, draft, validate and build alongside you, while you keep the locks that matter and stay in control.

## Requirements

- **Node.js 24 or newer** ([nodejs.org](https://nodejs.org))
- Git and npm (npm comes with Node)

Hardware Workbench runs locally and is local-first: no account, API key, or cloud service is required. Your projects stay as plain files in folders you choose.

## Run it

```bash
git clone https://github.com/saint-james-fr/hardware-workbench.git
cd hardware-workbench
npm install
npm run dev
```

Open **http://localhost:5173/** — the workspace. Stop the server with `Ctrl+C`.

### Docker (build the image manually)

If you would rather not install Node/Python/poppler locally, build the appliance image and run it:

```bash
docker build -t hardware-workbench:local .
docker run --rm -p 127.0.0.1:5173:5173 \
  -v "$HOME/hardware-projects:$HOME/hardware-projects" \
  -e HWB_PROJECT_ROOTS="$HOME/hardware-projects" \
  -v hwb-config:/data \
  hardware-workbench:local
```

Then open `http://localhost:5173/`. The image includes the production server, `hwb` CLI, stdio MCP,
`pdftotext` and Python 3 for HEA calculators. EasyEDA Pro/KiCad desktop tooling stays on the host.
See [docs/workbench/docker.md](docs/workbench/docker.md) for Compose, CLI/MCP container usage,
volumes, permissions and limitations; MCP config example:
[`.mcp.docker.json.example`](.mcp.docker.json.example).

## Use it

### 1. Start a project

Open **Projects** and choose **New project**. Pick a new or empty folder inside your projects root, set the project name (optional, kebab-case; defaults to the folder name), choose schematic/PCB adapters and the EDA git policy (defaults come from **Settings**), then choose **Create project**.

Projects live under one or more project roots. The default root is `~/hardware-projects`. You can manage roots in **Settings → Project roots** (stored locally in `.hwb/workspace-settings.json`), or set `HWB_PROJECT_ROOTS` (separate multiple roots with `:` on macOS/Linux or `;` on Windows) to override the saved list:

```bash
HWB_PROJECT_ROOTS="/path/to/your/projects" npm run dev
```

Creating a project scaffolds the full project tree (with a `.gitignore`, ready for git): `hwb.yaml`, `AGENTS.md`, `spec/`, `bom/`, `circuits/`, `datasheets/`, `eda/`, `locks/`, `orders/`, `pcb/`, `reports/`, `decisions/`, and `events/`.

### 2. Kick off with your agent

The workspace is where you steer and verify; your coding agent does the research, drafting, and file work through the CLI/MCP and shipped skills. There is no hidden agent running inside the app.

1. On **New project**, choose **Copy kickoff prompt** and paste it into your agent.
2. Answer the short kickoff question rounds (goals, I/O, power, enclosure, constraints, open questions).
3. The agent writes the specs, decisions, and open questions into the project files. Follow along in **Home**, **Spec & decisions**, **History**, and **Artifacts** — comment, freeze docs, and make the calls that matter.

To connect an MCP client (Cursor, Claude Code, etc.) to the stdio server, copy [`.mcp.json.example`](.mcp.json.example) or [`.cursor/mcp.json.example`](.cursor/mcp.json.example) to the local ignored config and adjust the absolute paths (run `npm install` first). `npm run mcp` starts the same server from the repo root, and the project skills live under `.cursor/skills/`. The generated tool list and per-tool descriptions live in [docs/workbench/mcp-tools.md](docs/workbench/mcp-tools.md) (`npm run --silent ops`).

Full agent installation guide (Hardware Workbench MCP, EasyEDA Pro official CLI/MCP and the VLab
extension, KiCad / SKiDL / optional `kicad-mcp-pro`, skills and verification):
[docs/workbench/agent-setup.md](docs/workbench/agent-setup.md).

```json
{
  "mcpServers": {
    "hardware-workbench": {
      "command": "/absolute/path/to/hardware-workbench/node_modules/.bin/tsx",
      "args": ["/absolute/path/to/hardware-workbench/scripts/hwb-mcp.ts"]
    }
  }
}
```

### 3. Walk the workspace

Every project opens to a consistent set of pages:

- **Home** — stage-by-stage status (kickoff through release), **Needs you** human actions, recent activity, and **Copy resume prompt**.
- **Spec & decisions** — edit spec markdown with comments and doc freezes, append decisions, and copy an agent handoff prompt.
- **BOM & orders** — versioned BOMs with diffs, supplier exports (DigiKey / JLCPCB CSV), SBOM import, order attachments, and component photos/datasheet links.
- **Schematic / EDA** — the engine-drawn live schematic from your variant netlist (zoom/pan, net highlight), PDF emit/download, and an agent-driven EDA handoff prompt for EasyEDA, KiCad, or SKiDL.
- **Bredbord** — the pure fullscreen 3D desk: real circuit emulation, RP2040 MicroPython and `.uf2` firmware, current flow, parts/inspector, and probing. Layout changes autosave into the project files as versioned history (Ctrl+Z undoes an agent change).
- **Bench** — debug scenarios with step-by-step guidance, live multimeter probes/readings on the desk, and human-logged results with photos.
- **PCB & fab** — PCB revisions, manifests, and fab exports/artifacts through your chosen adapter.
- **History** — the timeline of decisions, tool runs, locks, and bench results, plus the **Copy resume prompt** action.
- **Artifacts** — searchable index of every project file.
- **Notes** — a persistent project notebook with pasted/dropped images, available on every project page.

Human-only physical facts (pinouts, breakout evidence) can only be locked by you; agents can draft evidence, but the lock stays in your hands. Everything the app writes is a plain file in the project folder — git is the source of truth.

## How it stays grounded

- **Git files are the source of truth** — specs, BOM revisions, netlists, locks, orders, and event logs live in the project folder.
- **Three-layer evidence never collapses** — datasheet pinout ≠ breakout map ≠ netlist; evidence is hashed and human-locked when it matters.
- **Auditable by default** — decisions (`decisions/log.jsonl`), tool runs (`events/tool.jsonl`), session events, locks, and bench results are append-only and traceable.
- **Built for cold resumes** — `hwb context`, the project brief, and the workspace's resume prompt let a fresh agent pick up where you left off.

## Harness CLI & MCP

Agents and power users can drive every workflow step from the CLI. Commands accept `<project-dir>` (or `--project <dir>` for project actions); run `npm run hwb -- --help` or see [docs/conventions/README.md](docs/conventions/README.md) for the full list.

| Command | Purpose |
| --- | --- |
| `npm run hwb -- project new <dir> --full` | Scaffold a new hardware project from the conventions template |
| `npm run hwb -- validate <project-dir>` | Check the project tree, BOM, locks, circuits, datasheets, and EDA conventions |
| `npm run hwb -- context <project-dir>` | Cold-agent resume pack (specs, notes, comments/doc locks, decisions, open questions, BOM, locks, circuits, bench/scenarios, recent tool runs) |
| `npm run hwb -- file read <path> --project <dir>` / `file write <path> …` | Sandboxed project spec/notes/bench-scenario/variant-netlist read/write |
| `npm run hwb -- status <project-dir>` | Gates, needs-you items, and next step |
| `npm run hwb -- prime <project-dir>` | Skills + project state primer |
| `npm run hwb -- bom new-revision / diff / export / import` | Versioned BOMs and supplier exports |
| `npm run hwb -- schematic plan / emit / explain` | Schematic readiness and file-based explanation with citations |
| `npm run hwb -- bredbord audit` | Catalog, pin, bridge, 3D/sim model-gap audit |
| `npm run compile -- <netlist.yaml> -o <out.json>` | Compile a YAML netlist to desk JSON |
| `npm run lvs -- <netlist.yaml>` | Real layout-vs-schematic check on the netlist |
| `npm run hwb -- sim probe --kind dcv --red <net|REF.pin> [--black …]` | Advisory headless circuit probe (simulator + net rules; physical measurements remain authoritative) |
| `npm run hwb -- ops [--json]` | Print the generated MCP/CLI operation inventory |
| `npm run mcp` | Start the stdio MCP server (inventory in [docs/workbench/mcp-tools.md](docs/workbench/mcp-tools.md)) |
| `npm run serve` | Standalone production server for built `dist/` (also the Docker `CMD`) |

## Repository docs

- Product definition: [docs/workbench/product-definition.md](docs/workbench/product-definition.md)
- Product architecture: [docs/workbench/00-global-architecture.md](docs/workbench/00-global-architecture.md)
- Hardware project conventions: [docs/conventions/README.md](docs/conventions/README.md)
- Agent guide: [AGENTS.md](AGENTS.md)
- Repo layout: [ARCHITECTURE.md](ARCHITECTURE.md)
- Glossary: [GLOSSARY.md](GLOSSARY.md)

## Lineage

Simulator and compile pipeline derive from [qs-1/bredbord](https://github.com/qs-1/bredbord).
