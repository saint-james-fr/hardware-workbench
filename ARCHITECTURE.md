# Hardware Workbench — repository architecture

Fork of [bredbord](https://github.com/qs-1/bredbord) reframed as **harness + visualizer** for agent-led hardware projects. Only the breadboard desk and simulator come from upstream; its community, phone, landing and embed pages are gone ([trim list](docs/workbench/bredbord-fork-trim-list.md)).

## Layout

```text
hardware-workbench/                    (this repo)
├── app/                 Page entry of the application, served at `/app/` (code: `src/workspace/`)
├── desk/                Page entry of the 3D desk, served at `/desk/` (code: `src/app/`, `src/ui/`, `src/embed/`)
├── src/
│   ├── engine/          Circuit + sim + compile pipeline (no Three.js)
│   │   └── schematic/   Pure schematic drawing, SVG/PDF emit and theme constants
│   ├── view/            Three.js scene
│   ├── app/             Desk internals: document store, tools, simulation driver
│   ├── ui/              Desk chrome (project bar, docs drawer, bench panel, local circuits, import, dev workspaces)
│   ├── workspace/       The application (project shell/pages, notes, bench, dense-view, DOM helpers)
│   ├── harness/         Node-only hwb harness core (project validate/context/status, BOM, orders, audit, datasheets, schematic, adapters, project registry)
│   │   ├── operations/  One operation registry (schemas, annotations, handlers, structured results) for CLI + MCP
│   │   └── workspace/   Workspace server split by concern (common helpers, read models, settings/projects, UI commands) behind workspace-data.ts
│   └── shared/          Pure helpers and types used by more than one layer (URLs, guards, project types, bench, settings)
├── circuits/            YAML netlists (source of truth); hardware-project mirrors under circuits/<project>/
├── catalog/             Part extensions (Clocker, …)
├── scripts/             hwb CLI, compile CLI, stdio MCP, layout generators, Vite dev APIs
├── Dockerfile           manual image build (production server + CLI/MCP)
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
| `npm run dev` | `http://localhost:5173/` → `/app/`, the application (dev APIs); 3D desk at `/desk/` |
| `npm run serve` | Standalone production server for `dist/` + APIs (`HOST`/`PORT`; container `CMD`) |
| `npm run compile` / `lvs` | Headless YAML → JSON / LVS |
| `npm run mcp` | stdio MCP for agents (generated inventory: `docs/workbench/mcp-tools.md`) |
| `npm run hwb -- validate\|context\|status\|prime\|file\|bom\|order\|bredbord\|schematic\|pcb\|footprints\|hea\|adapter\|datasheet\|models\|bench\|sim\|log\|desk\|visualization\|enclosure\|project` | Hardware Workbench harness CLI (active) |

Docker image (built manually): `docker build -t hardware-workbench:local .` — see
[docs/workbench/docker.md](docs/workbench/docker.md).

The Vite build has two pages: the application (`/app/`) and the desk (`/desk/`); `/` redirects to the application
([urls.md](docs/workbench/urls.md)).

## Design docs

- [docs/workbench/00-global-architecture.md](docs/workbench/00-global-architecture.md) — product architecture
- [docs/workbench/bredbord-fork-trim-list.md](docs/workbench/bredbord-fork-trim-list.md) — what we kept vs dropped
- [docs/COMPILE-CONSUMER.md](docs/COMPILE-CONSUMER.md) — compile and LVS from another repo
- [docs/workbench/research/](docs/workbench/research/) — harness / EDA / sim benchmark

## Execution order

Live state, phase progress and execution order are **single-sourced** in §1 of the
[PROOF-then-PRODUCT roadmap](docs/plans/2026-12-18-proof-then-product-roadmap.md). This file owns
repository layout/layers/build surfaces only; do not duplicate status snapshots here.
