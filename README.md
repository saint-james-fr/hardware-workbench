# Hardware Workbench

![Hardware Workbench product render](docs/screenshots/hero-render.jpg)

You arrive with an idea — a delay pedal, a synth module, a sensor board — and that's all you need. Describe it, answer a few kickoff questions, and Hardware Workbench turns it into a real project: specs, architecture, BOM with supplier exports, datasheet-grounded pinouts, a schematic, a routed board, bench tests, and a 3D breadboard you can actually play with. No tool-hopping, no mystery files — everything lives in clean git-tracked project files, and the workspace wraps it in one place: project pages, live schematic, interactive BOM, notes, debugging bench, product renders, fab gate, and a pure fullscreen Bredbord with real circuit emulation, RP2040 firmware execution, current flow and probing.

Under the hood it's a serious hardware engine — YAML netlist → layout solver → geometry LVS → 3D/sim desk → optional Blender/Cycles product renders — with conventions enforced so truth stays grounded: three-layer evidence (datasheet pinout ≠ breakout map ≠ netlist), human-only locks, hashed evidence, immutable revisions, fail-closed fab checks, automatic decision and tool logs. And it's agent-native by design, not bolted on: a CLI harness and stdio MCP server expose the same 53 operations (generated inventory: [docs/workbench/mcp-tools.md](docs/workbench/mcp-tools.md)), shipped skills under [`.agents/skills/`](.agents/skills/) teach agents how to work, and a cold-start brief plus resume pack means any fresh agent picks up exactly where you left off. So you bring the idea — agents research, draft, validate and build alongside you, while you keep the locks that matter and stay in control.

## Screenshots

| Workspace home: project configuration, stage status, needs-you queue | Schematic / EDA: netlist-drawn multi-sheet schematic |
| --- | --- |
| ![Workspace Home](docs/screenshots/workspace-home.png) | ![Schematic / EDA](docs/screenshots/schematic.png) |

| Bredbord: fullscreen 3D desk with live emulation and LVS OK | Renders: hashed product renders and drafts, filtered by variant |
| --- | --- |
| ![Bredbord 3D desk](docs/screenshots/bredbord-desk.png) | ![Renders gallery](docs/screenshots/renders.png) |

| BOM & orders: variant-scoped revisions, diffs, supplier exports | PCB & fab: KiCad files, manifests, DRC/ERC and exports |
| --- | --- |
| ![BOM & orders](docs/screenshots/bom-orders.png) | ![PCB & fab](docs/screenshots/pcb-fab.png) |

## Requirements

- **Node.js 24 or newer** ([nodejs.org](https://nodejs.org))
- Git and npm (npm comes with Node)

Hardware Workbench runs locally and is local-first: no account, API key, or cloud service is required. Your projects stay as plain files in folders you choose. External tooling (KiCad, EasyEDA Pro, Blender, `pdftotext`) is optional and only needed for the steps that use it — see [docs/workbench/agent-setup.md](docs/workbench/agent-setup.md).

## Run it

```bash
git clone https://github.com/saint-james-fr/hardware-workbench.git
cd hardware-workbench
npm install
npm run dev
```

Open **http://localhost:5173/**: it goes to the application at `/app/`. Stop the server with `Ctrl+C`.

The application shows the 3D breadboard desk inside each project. The same desk also opens alone, full
screen, at **http://localhost:5173/desk/**, for circuits that belong to no project.

### Without the dev server, or on another computer

```bash
npm run build
HWB_PROJECT_ROOTS="$HOME/hardware-projects" npm run serve   # http://127.0.0.1:5173/
```

`npm run serve` is the same application and APIs without Vite. Run it on the machine that has the project
files and open it from elsewhere through an SSH tunnel; it has no login, so do not put it on an open port.
See [Run it on another computer](docs/workbench/docker.md#run-it-on-another-computer).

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

Open **Projects** and choose **New project**. Pick a new or empty folder inside your projects root, set the project name (optional, kebab-case; defaults to the folder name), choose the **build medium** (breadboard, perfboard or PCB), schematic/PCB adapters and the EDA git policy (defaults come from **Settings**), then choose **Create project**.

Projects live under one or more project roots. The default root is `~/hardware-projects`. You can manage roots in **Settings → Project roots** (stored locally in `.hwb/workspace-settings.json`), or set `HWB_PROJECT_ROOTS` (separate multiple roots with `:` on macOS/Linux or `;` on Windows) to override the saved list:

```bash
HWB_PROJECT_ROOTS="/path/to/your/projects" npm run dev
```

Creating a project scaffolds the full project tree (with a `.gitignore`, ready for git): `hwb.yaml`, `AGENTS.md`, `spec/`, `bom/`, `circuits/`, `datasheets/`, `eda/`, `locks/`, `orders/`, `pcb/`, `reports/`, `decisions/`, and `events/`.

**Build medium and assembly are first-class configuration:** a project default lives in `hwb.yaml` (`build_medium`, `desk`, `assembly`), and each variant can override it in `circuits/<variant>.yaml` (`meta.build_medium`, `meta.desk`, `meta.assembly`). Breadboard/perfboard variants may place SMD parts on breakout carriers (`modules/<id>.yaml` pad → leg maps); PCB-only variants skip Bredbord and Bench and use direct SMD footprints from `spec/footprint-assignments.yaml`. The Home page shows the effective configuration and lets you edit it.

### 2. Kick off with your agent

The workspace is where you steer and verify; your coding agent does the research, drafting, and file work through the CLI/MCP and shipped skills. There is no hidden agent running inside the app.

1. On **New project**, choose **Copy kickoff prompt** and paste it into your agent.
2. Answer the short kickoff question rounds (goals, I/O, power, enclosure, constraints, open questions).
3. The agent writes the specs, decisions, and open questions into the project files. Follow along in **Home**, **Spec & decisions**, **History**, and **Artifacts** — comment, freeze docs, and make the calls that matter.

To connect an MCP client (Cursor, Claude Code, etc.) to the stdio server, copy [`.mcp.json.example`](.mcp.json.example) or [`.cursor/mcp.json.example`](.cursor/mcp.json.example) to the local ignored config and adjust the absolute paths (run `npm install` first). `npm run mcp` starts the same server from the repo root, and the project skills live under [`.agents/skills/`](.agents/skills/). The generated tool list and per-tool descriptions live in [docs/workbench/mcp-tools.md](docs/workbench/mcp-tools.md) (`npm run --silent ops`).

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

- **Home** — stage-by-stage status (kickoff through release), project build-medium/assembly configuration, **Needs you** human actions, recent activity, and **Copy resume prompt**.
- **Spec & decisions** — edit spec markdown with comments and doc freezes, append decisions, and copy an agent handoff prompt.
- **BOM & orders** — variant-scoped BOM revisions with diffs, supplier exports (DigiKey / JLCPCB CSV), SBOM import, order attachments, and component photos/datasheet links.
- **Schematic / EDA** — the engine-drawn live schematic from your variant netlist (multi-sheet, zoom/pan, net highlight), PDF emit/download, and an agent-driven EDA handoff prompt for EasyEDA, KiCad, or SKiDL.
- **Bredbord** — the pure fullscreen 3D desk: real circuit emulation, RP2040 MicroPython and `.uf2` firmware, current flow, parts/inspector, and probing. Layout changes autosave into the project files as versioned desk history (Ctrl+Z undoes an agent change).
- **Bench** — debug scenarios with step-by-step guidance, live multimeter probes/readings on the desk, and human-logged results with photos.
- **PCB & fab** — variant-scoped PCB revisions, manifests, schematic/PCB handoff, DRC/ERC results, fab-check status, and fab exports/artifacts through your chosen adapter (EasyEDA Pro, KiCad, SKiDL).
- **Renders** — a read-only gallery of hashed Blender/Cycles product renders from `visualization/manifest.yaml` plus unsynced working previews: variant/kind/source filters, synced/unverified/draft/missing/hash-mismatch badges, and a keyboard-navigable lightbox with copied path/sha256.
- **Enclosure** — optional: the printed parts of the active variant in 3D, what the check measured, and the STL/3MF/STEP files.
- **History** — the timeline of decisions, tool runs, locks, and bench results, plus the **Copy resume prompt** action.
- **Artifacts** — searchable index of every project file.
- **Notes** — a persistent project notebook with pasted/dropped images, available on every project page.

Human-only physical facts (pinouts, breakout evidence) can only be locked by you; agents can draft evidence, but the lock stays in your hands. Everything the app writes is a plain file in the project folder — git is the source of truth.

## What's in the box

- **Design & evidence grounding** — kickoff questionnaire, versioned specs and decisions, benchmark-before-parts, variant-scoped BOMs, three-layer pinout/breakout/netlist evidence, and human-only locks.
- **Normalized datasheets** — fetch PDFs with sha256 sidecars, extract pin tables, and author validated `datasheets/normalized/<MPN>.json` exports bound to the source digest: min/typ/max, test conditions, page + quote provenance, category templates across 24 common categories, explicit gaps, and completeness checks (`hwb datasheet normalize|check|template`). Advisory only — never a lock and never mutates `locks/`.
- **HEA advisory audits** — the vendored Hardware Engineering Assistant (11 skills, 2 report templates, 3 deterministic calculators: IPC-2152 ampacity, CPWG impedance, thermal junction temperature) for pre-layout schematic audits and pre-fab JLCPCB DFM review, with reports tracked under `reports/hea/`.
- **Panel / faceplate gates** — datasheet-backed stack-up proofs and front-panel symmetry/alignment review before generating a faceplate or enclosure.
- **Fail-closed fab check** — `hwb pcb fab-check` compares a KiCad board, schematic, BOM, firmware and upload bundle against datasheet-sourced constraints in `spec/fab-constraints/<variant>.yaml`: pin maps, supply pins, decoupling distance, land patterns, edge connectors, panel axes, resistor power, rail budgets, track widths, polarity marks, CPL rotation, firmware GPIO. `pcb export-sync` refuses Gerber/drill/CPL files while it fails; the output bundle is checked again for ZIPs, CPL, BOM CSV and checksums. See [docs/conventions/fab-check.md](docs/conventions/fab-check.md).
- **Independent evidence rule** — a check counts only when its two sides come from different sources; "verified" belongs to one variant and revision and the author of a board never signs it off. Design reviews go to `reports/hea/`.
- **Product visualization** — an optional, pluggable headless **Blender + Cycles** adapter (`visualization.adapter: blender` in `hwb.yaml`) renders hero, exploded, top-faceplate and detail shots from verified KiCad GLB exports. `hwb visualization status|sync` tracks hashes in `visualization/manifest.yaml` with immutable, variant-scoped revisions; the workspace **Renders** gallery surfaces them.
- **3D-printed enclosure (optional)** — `enclosure.adapter: build123d` in `hwb.yaml` makes a case, tray or stand for one variant as code. `hwb enclosure build|check` compares the exported STEP/STL with the KiCad board, the datasheet sizes and the plugs, and keeps a hashed revision only when it passes ([enclosure.md](docs/conventions/enclosure.md)).
- **Order-package export** — the `hardware-artifact-export` skill drives the harness gates plus EDA CLI to assemble a clean `~/Downloads/<name>/` order bundle with README and SHA-256 checksums, and verifies live JLCPCB stock.
- **Agent-native harness** — 53 CLI/MCP operations, 13 shipped skills (kickoff, BOM, datasheet, EDA sync, PCB layout, faceplate design, 3D model, product visualization, 3D-printed enclosure, artifact export, HEA, pin bridge, desk), cold-start `context`/`prime`/`status` packs, and append-only decision/tool logs.
- **3D + simulation desk** — breadboard/PCB 3D layout, netlist compile + geometry LVS, circuit emulation, RP2040 MicroPython/`.uf2` firmware, current flow, and probe instruments.

## How it stays grounded

- **Git files are the source of truth** — specs, BOM revisions, netlists, locks, orders, and event logs live in the project folder.
- **Three-layer evidence never collapses** — datasheet pinout ≠ breakout map ≠ netlist; evidence is hashed and human-locked when it matters.
- **Independent evidence & immutable revisions** — checks need independent sources, fab files are gated fail-closed, BOM variants are versioned, visualization revisions are write-once, and old revisions are never edited.
- **Auditable by default** — decisions (`decisions/log.jsonl`), tool runs (`events/tool.jsonl`), session events, locks, and bench results are append-only and traceable.
- **Built for cold resumes** — `hwb context`, the project brief, and the workspace's resume prompt let a fresh agent pick up where you left off.

## Harness CLI & MCP

Agents and power users can drive every workflow step from the CLI. Commands accept `<project-dir>` (or `--project <dir>` for project actions); run `npm run hwb -- --help` or see [docs/conventions/README.md](docs/conventions/README.md) for the full list.

| Command | Purpose |
| --- | --- |
| `npm run hwb -- project new <dir> --full` | Scaffold a new hardware project from the conventions template |
| `npm run hwb -- validate <project-dir>` | Check the project tree, BOM, locks, circuits, datasheets, EDA and visualization conventions |
| `npm run hwb -- context <project-dir>` | Cold-agent resume pack (specs, notes, comments/doc locks, decisions, open questions, BOM, locks, circuits, bench/scenarios, HEA, render state, recent tool runs) |
| `npm run hwb -- file read <path> --project <dir>` / `file write <path> …` | Sandboxed project spec/notes/bench-scenario/variant-netlist read/write |
| `npm run hwb -- status <project-dir>` | Gates, needs-you items, and next step |
| `npm run hwb -- prime <project-dir>` | Skills + project state primer |
| `npm run hwb -- bom new-revision / diff / export / import` | Versioned BOMs and supplier exports |
| `npm run hwb -- datasheet fetch / extract / normalize / check / template` | Datasheet PDF + sha256 sidecar, pin extraction, validated normalized export, category templates |
| `npm run hwb -- schematic plan / emit / explain` | Schematic readiness and file-based explanation with citations |
| `npm run hwb -- pcb plan / emit / fab-check / export-sync` | PCB readiness, fail-closed fab gate, and hashed export sync |
| `npm run hwb -- footprints check --variant <id> --project <dir>` | Validate footprint assignments against the variant circuit and EDA adapter |
| `npm run hwb -- variant new --id <id> [--from <id>]` | Create a variant with optional layout copy |
| `npm run hwb -- bredbord audit` | Catalog, pin, bridge, 3D/sim model-gap audit |
| `npm run hwb -- hea list / status / calc / template` | HEA reference catalog, report status, calculators and templates |
| `npm run hwb -- visualization status / sync` | Blender/Cycles adapter status, hashed render sync |
| `npm run hwb -- enclosure status / build / check` | Optional 3D-printed parts of a variant (build123d) |
| `npm run hwb -- bench verify` / `sim probe --kind dcv --red <net\|REF.pin>` | Advisory scenario cross-check and headless circuit probe (physical measurements remain authoritative) |
| `npm run hwb -- desk history / commit / restore / label` | Variant desk version history and agent commit signing |
| `npm run compile -- <netlist.yaml> -o <out.json>` | Compile a YAML netlist to desk JSON |
| `npm run lvs -- <netlist.yaml>` | Real layout-vs-schematic check on the netlist |
| `npm run hwb -- ops [--json]` | Print the generated MCP/CLI operation inventory |
| `npm run mcp` | Start the stdio MCP server (inventory in [docs/workbench/mcp-tools.md](docs/workbench/mcp-tools.md)) |
| `npm run serve` | Standalone production server for built `dist/` (also the Docker `CMD`) |

## Repository docs

- Product definition: [docs/workbench/product-definition.md](docs/workbench/product-definition.md)
- Product architecture: [docs/workbench/00-global-architecture.md](docs/workbench/00-global-architecture.md)
- Hardware project conventions: [docs/conventions/README.md](docs/conventions/README.md)
- Fab-check gate & escape analysis: [docs/conventions/fab-check.md](docs/conventions/fab-check.md), [docs/plans/2026-12-23-fab-escape-analysis.md](docs/plans/2026-12-23-fab-escape-analysis.md)
- Product visualization & Renders: [docs/conventions/visualization.md](docs/conventions/visualization.md), [docs/workbench/product-visualization.md](docs/workbench/product-visualization.md)
- Datasheets, HEA, panel stack-up: [docs/conventions/datasheets.md](docs/conventions/datasheets.md), [docs/conventions/hea.md](docs/conventions/hea.md), [docs/conventions/panel-faceplate.md](docs/conventions/panel-faceplate.md)
- Agent guide: [AGENTS.md](AGENTS.md)
- Repo layout: [ARCHITECTURE.md](ARCHITECTURE.md)
- Glossary: [GLOSSARY.md](GLOSSARY.md)

## Lineage

Simulator and compile pipeline derive from [qs-1/bredbord](https://github.com/qs-1/bredbord).
