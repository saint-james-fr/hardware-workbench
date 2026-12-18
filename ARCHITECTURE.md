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
│   ├── ui/              Desk chrome (project bar, docs drawer, bench panel, local circuits, import, dev workspaces)
│   ├── harness/         Node-only hwb harness core (project validate/context/status, BOM, orders, audit, datasheets, schematic, adapters, project registry)
│   └── shared/          Shared helpers: bench-checklist.ts, project-links.ts, bom.ts (retained from upstream)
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
ui/  app/  →  view/  →  engine/
compile/ (under engine/)  →  no view, no Three.js
harness/  →  Node builtins + yaml only (no view, no Three.js, no ui/app)
shared/   →  pure helpers used by ui/app/tests (legacy shared/bom.ts also imports ui part metadata)
scripts/  →  CLI/MCP/Vite glue; may combine harness/ + engine/compile/pipeline.ts
```

**Harness** (`npm run hwb`, `npm run compile|lvs`, `npm run mcp`) and **visualizer** (browser) share `engine/compile/pipeline.ts`. The harness CLI is active (`scripts/hwb.ts` → `src/harness/`); `src/harness/project-registry.ts` backs the visualizer's linked-project dev API (`scripts/vite-project-api.ts`).

## Build surfaces

| Command | Output |
| --- | --- |
| `npm run dev` | `http://localhost:5173/app/` — desk + project variant bar + circuit library (dev APIs) |
| `npm run compile` / `lvs` | Headless YAML → JSON / LVS |
| `npm run mcp` | stdio MCP for agents (circuit tools + writable project workflow tools) |
| `npm run hwb -- validate\|context\|status\|prime\|bom\|order\|bredbord\|schematic\|adapter\|datasheet\|project` | Hardware Workbench harness CLI (active) |

Production build: **workbench + embed only** (`vite.config.ts`).

## Design docs

- [docs/workbench/00-global-architecture.md](docs/workbench/00-global-architecture.md) — product architecture
- [docs/workbench/bredbord-fork-trim-list.md](docs/workbench/bredbord-fork-trim-list.md) — what we kept vs dropped
- [docs/workbench/research/](docs/workbench/research/) — harness / EDA / sim benchmark

## Execution order

Current order + snapshot: [docs/plans/2026-12-18-proof-then-product-roadmap.md](docs/plans/2026-12-18-proof-then-product-roadmap.md).

- **HWB v1 PROOF VALIDATED (2026-12-18):** tape-echo is live or PO-waived across all PROOF rows
  (28-symbol / 83-net-label / 25-net EasyEDA schematic with exact JLCEDA netlist parity, routed
  2-layer PCB with clean DRC + Gerber/pick-place, tracked `eda/tape-echo/`, tag `hwb/proof/v1`,
  BOM rev D export/SBOM/audit, human lock `locks/u2-pt2399.yaml`, `hwb validate` 0/0). Evidence
  truth stays in [docs/workbench/proof-ledger.md](docs/workbench/proof-ledger.md).
- **Landed Phase 2:** P2.1 CLI parity, P2.2 JSON schemas + stale-lock/circuit validation depth,
  P2.3 MCP project workflow tools (writable except human-only locks) + skills/docs, P2.5 generic
  KiCad/SKiDL import-only adapter, P2.6 Clocker reference lane + TLP2355 grounding fixture.
  **P2.4:** design direction A-refined validated in `docs/workbench/mock/` (design-lab mocks) —
  real visualizer shell implementation pending. **P2.7** (LATER/OUT) not started.
- **Landed earlier:** visualizer rework (project ▸ variant bar, docs drawer, human lock UI,
  bench checklist, current-flow dots), Pico option c real RP2040 emulation. Follow-up browser
  polish, Pico TFT/amp/Doom extras, SQLite index, and new feature breadth are not started.