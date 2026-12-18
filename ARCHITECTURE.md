# Hardware Workbench — repository architecture

Fork of [bredbord](https://github.com/qs-1/bredbord) reframed as **harness + visualizer** for agent-led hardware projects. Cloud community, phone, and landing apps are **not** in this repo (see upstream on GitHub).

## Layout

```text
hardware-workbench/                    (this repo; package name evolving)
├── app/                 Vite entry — 3D desk + simulator
├── embed/               Minimal desk iframe
├── src/
│   ├── engine/          Circuit + sim + compile pipeline (no Three.js)
│   ├── view/            Three.js scene
│   ├── app/             Document store, tools, simulation driver
│   ├── ui/              Desk chrome (local circuits, import, dev workspaces)
│   └── shared/          Shared utilities retained from upstream (e.g. bom.ts)
├── circuits/            YAML netlists (source of truth)
├── catalog/             Part extensions (Clocker, …)
├── scripts/             compile CLI, MCP, layout generators, Vite APIs
├── docs/workbench/      Product architecture + research benchmark
├── agent-out/           Dev desk snapshots (gitignored)
└── tests/
```

## Layers (dependency rule)

```text
ui/  app/  →  view/  →  engine/
compile/ (under engine/)  →  no view, no Three.js
```

**Harness** (CLI `npm run compile|lvs|mcp`, future `hwb`) and **visualizer** (browser) share `engine/compile/pipeline.ts`.

## Build surfaces

| Command | Output |
| --- | --- |
| `npm run dev` | `http://localhost:5173/app/` — desk + circuit library (dev API) |
| `npm run compile` / `lvs` | Headless YAML → JSON / LVS |
| `npm run mcp` | stdio MCP for agents |

Production build: **workbench + embed only** (`vite.config.ts`).

## Design docs

- [docs/workbench/00-global-architecture.md](docs/workbench/00-global-architecture.md) — product architecture
- [docs/workbench/bredbord-fork-trim-list.md](docs/workbench/bredbord-fork-trim-list.md) — what we kept vs dropped
- [docs/workbench/research/](docs/workbench/research/) — harness / EDA / sim benchmark

## Execution order

Current order + snapshot: [docs/plans/2026-12-18-proof-then-product-roadmap.md](docs/plans/2026-12-18-proof-then-product-roadmap.md).

- **Now:** close tape-echo PROOF — harness slices under `scripts/hwb.ts` + `src/harness/`,
  populated EasyEDA schematic/PCB, live evidence in `proof-ledger.md`.
- **Landed:** visualizer rework (lock/checklist UI, docs drawer, instruments) — follow-up browser
  polish, upstream **Pico** merge, full Pico emulation, SQLite index, and new feature breadth are
  **parked** until PROOF closes or the PO reorders.