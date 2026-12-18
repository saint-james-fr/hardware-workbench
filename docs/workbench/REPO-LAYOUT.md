---
date: 2026-12-18
topic: repo-layout-after-reinit
---

# Repo layout (clean basis)

Fresh git history from **2026-12-18**. Upstream bredbord remains at [qs-1/bredbord](https://github.com/qs-1/bredbord).

## Active tree

| Path | Role |
| --- | --- |
| `src/engine/` | Simulator + `compile/` pipeline |
| `src/view/`, `src/app/`, `src/ui/` | Desk (local circuits only; no cloud sync) |
| `circuits/`, `catalog/` | Netlists + Clocker extensions |
| `scripts/` | MCP, compile CLI, layout generators |
| `docs/workbench/` | Architecture + research |

## Dropped from this repo

Upstream community UI, Supabase sync, phone `public-m`, landing/marketing pages — use upstream bredbord if you need them.

## Vite entries

Only `index.html` (redirect), `app/`, `embed/` — see [vite.config.ts](../../vite.config.ts).

## Suggested follow-ups

1. Rename directory `bredbord-compile` → `hardware-workbench` on disk (optional).
2. Add remote + push when GitHub repo is created.