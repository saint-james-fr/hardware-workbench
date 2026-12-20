---
date: 2026-12-18
topic: repo-layout-after-reinit
---

# Repo layout (clean basis)

Fresh git history from **2026-12-18**. Upstream bredbord remains at [qs-1/bredbord](https://github.com/qs-1/bredbord).

**Canonical repo architecture:** [ARCHITECTURE.md](../../ARCHITECTURE.md) — current tree
(`src/engine/`, `src/view/`, `src/app/`, `src/ui/`, `src/workspace/`, `src/harness/`
(`operations/`, `workspace/`), `src/shared/`, `scripts/`,
`docs/workbench/`, `docs/conventions/`, `tests/`), dependency rules (`ui/app → view → engine`,
no Three.js in `engine/compile/`, `src/harness/` Node-only) enforced by
`tests/architecture-boundaries.test.ts`, and build surfaces. This page is a
short historical pointer after the clean re-init.

## Active tree (summary)

| Path | Role |
| --- | --- |
| `src/engine/` | Simulator + `compile/` pipeline |
| `src/view/`, `src/app/`, `src/ui/` | Desk (project ▸ variant bar, docs drawer, bench panel, local circuits; no cloud sync) |
| `src/workspace/` | `/workspace/` project shell/pages + DOM test seam (`WorkspacePageModule`) |
| `src/harness/` | Node-only harness core behind `hwb` CLI + dev project API; `operations/` is the single CLI/MCP registry; `workspace/` is the split workspace server behind `workspace-data.ts` |
| `src/shared/` | Pure shared helpers (`urls.ts`, `bench-checklist.ts`, `project-links.ts`, `refs.ts`, `pictures.ts`, `bom.ts`) |
| `circuits/`, `catalog/` | Netlists + Clocker extensions |
| `scripts/` | `hwb` CLI, MCP, compile CLI, layout generators, Vite dev APIs |
| `docs/workbench/` | Product canon + research; `docs/conventions/` hardware-project conventions + schemas/template |
| `tests/` | Vitest suite |

## Dropped from this repo

Upstream community UI, Supabase sync, phone `public-m`, landing/marketing pages — use upstream bredbord if you need them.

## Vite entries

`index.html` (redirect to `/workspace/`), `workspace/`, `app/`, `embed/` — see [vite.config.ts](../../vite.config.ts).

## Current state pointers

- HWB v1 PROOF validated (demo-pedal); Phase 2 P2.1/P2.2/P2.3/P2.5/P2.6 landed; P2.4 real
  workspace frontend implemented in `/workspace/`; P2.7 not started — see the
  [roadmap](../plans/2026-12-18-proof-then-product-roadmap.md).
- `hwb` CLI is active (`npm run hwb -- …`); package name is `hardware-workbench`.
