# Hardware Workbench visualizer — design brief & mock map

**Status:** design iteration (mocks only). Implementation follows PO decisions.
**Date:** 2026-12-19

## Goal

Give Hardware Workbench a **project-centered multi-page experience** instead of putting project
management, docs, BOM, schematic, bench and PCB on the breadboard canvas. The 3D desk stays the
**verification/operate lens**; everything else gets its own page in a shared shell.

## User stories → pages

| Story / scene | Mock page | What it proves |
| --- | --- | --- |
| S0 Projects | `projects.html` | full projects vs desk experiments; git roots visible once; needs-you count |
| S1 Kickoff | `kickoff.html` | full-project vs desk-experiment choice; guided interview → spec + decisions; scaffold preview |
| S1 Spec & decisions | `spec.html` | spec corpus, captured interview, decisions log, open questions rail, copy prompt for agent |
| S1 Project home | `project-home.html` | ranked **Needs you** queue, variants + G0–G7 gate strip, activity, project links |
| S2 BOM & orders | `bom.html` | versioned revisions (A–D), diff, immutable exports, order attach + mapping warning |
| S3 Schematic & EDA | `schematic.html` | emit-before-explain, adapter status, block plan, explain citation, netlist diff, manifest |
| S4 Bredbord & verification | `bredbord.html` | desk lens + inspector zones + lock evidence + structured audit findings; docs link out |
| S5 Bench | `bench.html` | read-only operate mode, checklist steps, typed measurement log, mismatch hand-off, G5/G6 |
| S6 PCB & fab | `pcb.html` | adapter-native PCB tree, DRC/diff checklist, JLC fab CSV, order attach |
| Cross-cutting History | `history.html` | merged timeline (decisions/tools/bench/session/locks) + cold-agent resume pack |
| Cross-cutting Artifacts | `artifacts.html` | read-only file tree + preview (audit report, locks, datasheet sidecar) |
| Design lab | `index.html`, `directions.html` | brief, page map, 5 shell direction variants (A–E), feedback overlay |

## View architecture

```text
Global shell (persistent)
├── Projects switcher · project ▸ variant · G0–G7 gates · Needs you · ⌘K palette
├── Project pages (deep-linkable URL state)
│   ├── Home (queue) · Spec · BOM · Schematic · Bredbord · Bench · PCB
│   └── Cross-cutting: History · Artifacts · (Kickoff from Projects)
└── Contextual surfaces
    ├── Desk canvas only in scene 4 (verify) + scene 5 (operate, read-only)
    └── Inspectors/rails show evidence, lock state, provenance and prompts
```

Principles applied:
- **Needs you queue** is the home page, not a dashboard.
- **One primary action per page**; docs/artifacts/history have their own pages.
- **Every state deep-linkable**; `⌘K` as escape hatch.
- **Human gates visible everywhere** (gate pips, draft/stale/locked badges, G6 never auto).
- **No in-app agent chat**; copy-selection / copy-prompt affordances hand off to external agents.
- **Files are the source of truth**; paths shown where relevant, no silent workspace SoT.

## Existing components / reuse (don't reinvent)

- Visual tokens come from `src/styles.css` (`--ink*`, `--bar`, `--card`, `--raised`, radii, shadows,
  semantic ok/warn/bad). `mock.css` mirrors these so prototypes look like the visualizer.
- Component classes map to existing primitives in `src/ui/`: `dom.ts` (`el`, `setText`), `card.ts`
  (Card rows/folds), `menus.ts` (menus/palette), `px.ts` (icons), `refs.ts`, drawers/panels.
- Implementation should factor reusable page-level components (shell, page-header, queue row,
  artifact list, timeline row, form field) on top of those helpers; **no new UI framework required**
  for the first slice. If a library is chosen later, keep the same token layer and DOM semantics.
- Real page routing can reuse existing Vite app entry with either hash routes or small server-side
  page paths; all project data already comes from `/api/projects` (see `project-registry.ts`).

## Shell directions to decide (`directions.html`)

- **A — Project hub + sidebar** (implemented in full prototype): persistent left nav + project
  switcher; best discoverability and deep links.
- **B — Command-first workspace**: top tabs + `⌘K` primary; minimal chrome, expert speed.
- **C — Scene journey**: scenes 1–7 as left stepper with gates; strongest onboarding, less flexible.
- **D — Split library / canvas**: file tree | doc/desk | inspector; best for docs/evidence, densest.
- **E — Mode-based workspaces**: Design / Verify / Operate / Ship modes; task-focused, risk of hiding
  page locations.

Recommended hybrid: **A shell + B palette + C scene grouping + E’s operate guardrails** (see
`directions.html` for comparison table).

## Review protocol

1. Open `index.html` or `directions.html`.
2. Use **✎ Feedback** (bottom-right) to annotate any element, save comments and copy markdown.
3. Pick a direction (A–E) and note page-level changes. We iterate mocks first, then implement into
   the real app only after the design is chosen.

## Constraints

- Desktop-first workbench; responsive fallback for narrow screens.
- Light theme only (matches visualizer); existing font stack tokens.
- Accessibility basics: semantic headings/links/buttons, visible focus ring, 44px touch targets
  where feasible, reduced-motion support.
- Touch, phone community/social/landing surfaces are trimmed; no dashboard/settings page in v1.
