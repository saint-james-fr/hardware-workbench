---
date: 2026-12-25
topic: bredbord-fork-trim
---

# What we keep from bredbord

This repo started as a fork of [qs-1/bredbord](https://github.com/qs-1/bredbord). We use its **3D breadboard
desk and simulator** and build our own harness, MCP server and project workspace on top. Anything else that
came with the fork is a candidate for deletion: if the desk, the workspace or the harness does not use it,
remove it with its styles, tests and docs.

## Kept

| Area | Paths | Why |
| --- | --- | --- |
| Circuit engine and simulator | `src/engine/` (without `compile/`, which is ours) | Runs the desk and the headless sim |
| 3D view | `src/view/` | The breadboard |
| Desk app and tools | `src/app/`, `src/ui/`, `desk/index.html` | The desk, alone at `/desk/` or framed in the workspace |
| Schematic drawing | `src/engine/schematic/` | Draws the workspace Schematic page and its PDF |
| Touch input | `src/app/tools/`, `src/ui/selection-bar.ts` | The desk on a tablet or touch laptop |
| Simulated 6502, bus trace, code editor, Nano | `src/engine/sim/`, `src/engine/busview.ts`, `src/ui/codepanel.ts`, `src/ui/busfollow.ts` | Parts of the desk's catalogue; removing them removes parts that saved circuits may use |

## Removed

| Date | What |
| --- | --- |
| 2026-12-18 | Community pages, accounts, Supabase sync, landing page, phone site, browser circuit library ("My circuits") |
| 2026-12-25 | Phone-app build script; standalone `/embed/` desk and schematic pages; phone layout; schematic overlay inside the desk (the workspace page replaces it); built-in examples and `?example=`, `?open=`; upstream media; account, share and picture styles and icons; breadboard autorouter, wire-level colours, circuit pictures, stress test, MicroPython checker |

The example circuits stay as test fixtures in `tests/fixtures/circuits/`.
