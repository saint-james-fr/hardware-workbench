---
date: 2026-12-18
topic: bredbord-fork-trim
basis: ARCHITECTURE.md + line-count survey of saint-james-fr/bredbord fork
---

# hardware-workbench fork — trim vs keep

You asked to **start from the fork**, **list what we remove**, then enrich what matters. This is that list. Removal can be phased (hide UI first, delete dead entries later).

## Keep (core value)

| Area | Paths (approx.) | Why |
| --- | --- | --- |
| Engine (no Three.js) | `src/engine/` (~5k LOC) | Netlist, document, breadboard geometry, **simulator** |
| Compile pipeline | `src/engine/compile/` (~4.6k LOC) | YAML → LVS → desk JSON |
| 3D view | `src/view/` (~9k LOC) | Desk product |
| Desk app | `src/app/` (~2.5k LOC) | Store, tools, scene-sync, simulation driver |
| Inspector / instruments UI | `src/ui/inspector.ts`, `meter`, `scope`, `dock`, `pin-trace`, `about` | Bench + compile metadata |
| Schematic lens | `src/engine/schematic/`, `schematic-view` | Verification lens, not ECAD authority |
| Circuits + MCP | `circuits/`, `scripts/hwb-mcp.ts`, `vite-*-api.ts` | Harness + dev library |
| Clocker extension | `catalog/extensions/clocker/` | Customer zero |
| Tests | `tests/compile-*`, `document`, engine sim tests | Safety net |

## Remove or demote (not hardware workbench)

| Area | Paths (approx.) | Notes |
| --- | --- | --- |
| Community / social | `src/community/`, `src/site/`, `community/`, `c/`, `u/`, `mine/`, `account/` (~3.5k+ LOC) | Supabase feeds, likes, remix — **not** traceability |
| Landing marketing | `src/landing/`, root `index.html` (~2.6k LOC) | Optional separate entry or static redirect to `/app/` |
| Phone site + embed phone | `public/m/` (~3 MB, 82 files), `scripts/build-phone.mjs`, `middleware.ts` phone routes | React-native-web mirror |
| Phone embed parity | `src/embed.ts` messaging for mobile app | Keep minimal `/embed/` only if needed for iframe |
| Supabase sync | `src/app/circuits.ts`, `src/community/sync.ts`, `account-ui` account flows | **Removed 2026-12-18**: browser circuit library (`circuits.ts`, `pictures.ts`, `save-note.ts`, localStorage autosave) deleted; project desks autosave to their files with version history (`desk-persistence.md`) |
| Examples gallery | `src/app/examples/`, Ben Eater demos in menu | Keep one debug circuit; drop gallery UX |
| 6502 / bus trace (optional) | `cpu65`, `busview`, `codepanel`, `busfollow` (~2k LOC) | Great product, not Clocker — hide behind flag or upstream-only merge |
| Nano AVR (optional) | `nano.ts`, avr8js | Keep if you still use Nano demos |

## Replace (inherited UX you dislike)

| Today | Target |
| --- | --- |
| File → workspace / `agent-out` as silent SoT | **Project → variant** + events; workspace = export only |
| My circuits / remix / share | **Hardware project list** linked to git roots (done: My circuits removed; project desk = files + History) |
| Circuit library YAML only | Library + **registered baselines** from `hwb import` |
| `compileMeta` only | **Locks**, datasheet refs, checklist state |

## Merge from upstream (enrich, don’t rewrite)

Research 04: **qs-1/bredbord** added **Pico** (`rp2040-wasm`) Dec 2025; fork merge-base is **before** that. Clocker needs Pico in sim for “current flowing” and debug.

Priority merges:

1. `src/engine/sim/pico/`, `src/app/pico/`, `src/ui/pico-screen.ts`
2. Any sim fixes from upstream since `4aba68c`
3. Defer community/landing unless you want the public site

## Effort bands

| Band | Work |
| --- | --- |
| S | Hide menu items (Community, My circuits, phone); local-first is always on |
| M | Drop extra Vite entries (`community`, `mine`, …) from dev build |
| L | Delete Supabase + phone `public/m/` from fork; shrink `package.json` scripts |

## Next step when attacking shell

HTML mocks (your request): static pages under `docs/workbench/mock/` referencing bredbord CSS tokens — project home, lock inspector, checklist + multimeter — before editing `src/ui/ui.ts` (1.6k lines).