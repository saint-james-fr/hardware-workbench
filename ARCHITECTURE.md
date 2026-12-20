# Hardware Workbench — repository architecture

Fork of [bredbord](https://github.com/qs-1/bredbord) reframed as **harness + visualizer** for agent-led hardware projects. Cloud community, phone, and landing apps are **not** in this repo (see upstream on GitHub).

## Layout

```text
hardware-workbench/                    (this repo)
├── app/                 Vite entry — 3D desk + simulator
├── embed/               Minimal desk iframe
├── src/
│   ├── engine/          Circuit + sim + compile pipeline (no Three.js)
│   │   └── schematic/   Pure schematic drawing, SVG/PDF emit and theme constants
│   ├── view/            Three.js scene
│   ├── app/             Document store, tools, simulation driver
│   ├── ui/              Desk chrome (project bar, docs drawer, bench panel, local circuits, import, dev workspaces)
│   ├── workspace/       /workspace SPA (project shell/pages, notes, bench, dense-view, DOM helpers)
│   ├── harness/         Node-only hwb harness core (project validate/context/status, BOM, orders, audit, datasheets, schematic, adapters, project registry)
│   │   ├── operations/  One operation registry (schemas, annotations, handlers, structured results) for CLI + MCP
│   │   └── workspace/   Workspace server split by concern (common helpers, read models, settings/projects, UI commands) behind workspace-data.ts
│   └── shared/          Pure shared helpers: urls.ts, bench-checklist.ts, project-links.ts, refs.ts, pictures.ts, bom.ts
├── circuits/            YAML netlists (source of truth); hardware-project mirrors under circuits/<project>/
├── catalog/             Part extensions (Clocker, …)
├── scripts/             hwb CLI, compile CLI, stdio MCP, layout generators, Vite dev APIs
├── docs/workbench/      Product architecture + research benchmark
├── docs/conventions/    Hardware-project conventions, JSON schemas, project template
├── agent-out/           Dev desk snapshots (gitignored)
└── tests/
```

## Layers (dependency rule)

```text
workspace/  ui/  app/  →  view/  →  engine/
workspace/  may reuse ui DOM helpers + shared + engine (workspace/ is a sibling presentation layer)
compile/ (under engine/)  →  no view, no Three.js, no ui/app/harness/workspace
harness/  →  Node builtins + yaml + zod (operation schemas) + pure shared/engine; no ui/view/app/workspace
shared/   →  pure helpers; may import engine; no ui/view/app/harness/workspace
scripts/  →  CLI/MCP/Vite adapters; may combine harness/ + engine/compile/pipeline.ts
```

`tests/architecture-boundaries.test.ts` enforces the dependency rules and a cycle-free `src/` import graph.

**Harness** (`npm run hwb`, `npm run compile|lvs`, `npm run mcp`) and **visualizer** (browser) share `engine/compile/pipeline.ts`. `src/harness/operations/` is the single workflow operation module; `scripts/hwb.ts` and `scripts/hwb-mcp.ts` are thin adapters. `src/harness/project-registry.ts` backs the visualizer's linked-project dev API (`scripts/vite-project-api.ts`); `src/harness/workspace-data.ts` is the facade over the split workspace server.

## Build surfaces

| Command | Output |
| --- | --- |
| `npm run dev` | `http://localhost:5173/` → `/workspace/` project workspace (dev APIs); standalone desk at `/app/` |
| `npm run compile` / `lvs` | Headless YAML → JSON / LVS |
| `npm run mcp` | stdio MCP for agents (generated inventory: `docs/workbench/mcp-tools.md`) |
| `npm run hwb -- validate\|context\|status\|prime\|file\|bom\|order\|bredbord\|schematic\|pcb\|footprints\|hea\|adapter\|datasheet\|models\|bench\|sim\|log\|desk\|project` | Hardware Workbench harness CLI (active) |

Production build: **workbench + embed only** (`vite.config.ts`).

## Design docs

- [docs/workbench/00-global-architecture.md](docs/workbench/00-global-architecture.md) — product architecture
- [docs/workbench/bredbord-fork-trim-list.md](docs/workbench/bredbord-fork-trim-list.md) — what we kept vs dropped
- [docs/workbench/research/](docs/workbench/research/) — harness / EDA / sim benchmark

## Execution order

Current order + snapshot: [docs/plans/2026-12-18-proof-then-product-roadmap.md](docs/plans/2026-12-18-proof-then-product-roadmap.md).

- **HWB v1 PROOF VALIDATED (2026-12-18):** demo-pedal is live or PO-waived across all PROOF rows
  (28-symbol / 83-net-label / 25-net EasyEDA schematic with exact JLCEDA netlist parity, routed
  2-layer PCB with clean DRC + Gerber/pick-place, tracked `eda/demo-pedal/`, tag `hwb/proof/v1`,
  BOM rev D export/SBOM/audit, human lock `locks/u2-pt2399.yaml`, `hwb validate` 0/0). Evidence
- **Landed Phase 2:** P2.1 CLI parity, P2.2 JSON schemas + stale-lock/circuit validation depth,
  P2.3 MCP project workflow tools (writable except human-only locks) + skills/docs, P2.5 generic
  KiCad/SKiDL import-only adapter, P2.6 Clocker reference lane + TLP2355 grounding fixture.
  **P2.4:** direction A-refined workspace frontend implemented in `/workspace/` (see
  [docs/workbench/workspace-frontend.md](docs/workbench/workspace-frontend.md)); **P2.7** (LATER/OUT) not started.
- **Landed earlier:** visualizer rework (project ▸ variant bar, docs drawer, human lock UI,
  bench checklist, current-flow dots), Pico option c real RP2040 emulation. Follow-up browser
  polish, Pico TFT/amp/Doom extras, SQLite index, and new feature breadth are not started.
