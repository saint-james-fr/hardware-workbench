---
date: 2026-12-19
status: implemented
audience: agents + PO
---

# Workspace frontend — implementation map (agents)

The multi-page workspace is real now: `/workspace/` is a plain TypeScript/DOM SPA around the
project tree, and `/app/` remains the single 3D engine embedded by the pure **Bredbord** page and
the **Bench** debug page.

Plan: [docs/plans/2026-12-19-frontend-workspace-implementation.md](../plans/2026-12-19-frontend-workspace-implementation.md).
File/API contracts: [docs/conventions/workspace-files.md](../conventions/workspace-files.md).
Desk embed/bridge: [docs/workbench/desk-bridge.md](./desk-bridge.md).

## Routes

Root `/` opens `/workspace/`. The old-fork root redirect to `/app/` (desk) is gone; `/app/` remains
the 3D engine/embed surface. Design-lab mock URLs (`/docs/workbench/mock/*.html`) redirect to the
real workspace routes in dev.

```
/workspace/?page=<id>&project=<projectId>&variant=<variantId>
```

| Page id | Page |
| --- | --- |
| `projects` | project cards / New project CTA (no palette, no experiments/library) |
| `kickoff` | directory path + project options (schematic/PCB adapters, EDA git policy prefilled from Settings) + scaffold preview + agent kickoff prompt + create project |
| `settings` | workspace defaults for new projects: default adapters (`easyeda-mcp`/`kicad`/`skidl`/`import-only`) + EDA git policy (`track`/`ignore`/`manifest_only`), stored in `.hwb/workspace-settings.json` (token-protected save) |
| `home` | seven-stage status table, Needs you, project card, compact activity |
| `spec` | spec file editor + comments + Edited/locked doc freeze + central decisions |
| `bom` | Spec-style revisions sidebar + main column (selected revision, diff vs previous, stable-width items table with photos + datasheet/manufacturer/DigiKey/Mouser links); separate Exports & orders tab; direct header actions (Import BOM…, Upload order…, Export DigiKey CSV, Exports ▾ menu with previous exports) |
| `schematic` | EDA manifest/handoff, artifacts, data sources |
| `bredbord` | **pure 3D desk** (full-bleed real visualizer, fullscreen, no explanatory cards) |
| `bench` | **debugging bench**: visible scenario navigator, steps/instrument guidance, logged results + live 3D desk |
| `pcb` | PCB revision/manifest/artifacts/exports |
| `history` | compact timeline + Copy resume prompt + Observability files tab |
| `artifacts` | file index with search/stage filter/sort and open links |

All other pages share the standard bounded content width; `bredbord`/`bench` use full-width desk
surfaces so page widths are consistent. URL state is deep-linkable (History API + popstate); all
URLs (workspace routes, desk embeds, API endpoints) are parsed/built in `src/shared/urls.ts` — see
[urls.md](./urls.md). Stable hooks for agents/tests: `data-page`, `data-project`, `data-variant`,
`data-testid`.

Shell context:
- Workspace-level pages (no project selected) list every discovered project in the sidebar and keep
  the active nav item in sync (`All projects` on `page=projects`, `New project` on `page=kickoff`).
- Project pages expose the global variant selector in the topbar; it applies to every page (Bredbord,
  Bench, overview, handoff prompt) and is kept in the URL as `variant=...`.
- The project card on the Projects page has an inline confirm to delete a project: the dev API moves
  the folder to `<root>/.hwb-trash/<id>-<timestamp>` (recoverable on disk; token-protected
  `DELETE /api/workspace/projects/:id`).

## Editing & parsability (files are the source of truth)

Everything the UI writes is a plain project file documented in
[`docs/conventions/workspace-files.md`](../conventions/workspace-files.md):

- **Specs**: edit markdown in `spec/**/*.md` (UI saves via token-protected workspace API and appends
  a `doc.edit` event to `events/session.jsonl`).
- **Project notes**: one notebook `notes/notes.md` with images in `assets/notes/<sha256-16>.<png|jpg|webp|gif>`;
  topbar **Notes** button (or `N`) opens a persistent side panel available on every project page
  (docked on wide normal pages, overlay on Bredbord/Bench and below 1180px). The panel has a
  rendered markdown preview + "Add note" composer and a raw **Markdown** edit mode; pasting,
  dropping or attaching an image uploads it via `POST .../assets` and inserts a relative markdown
  image link (`../assets/notes/...`).
- **Spec markdown images**: the spec doc card has Edit/Preview modes; Edit keeps the textarea with
  paste/drop/attach image support (uploads + inserts relative markdown links); Preview renders the
  markdown safely with images. The docs drawer also renders project-relative `assets/` images.
- **Comments**: append-only `events/comments.jsonl` (`{id, ts, by, doc, quote?, body, parent?, images?}`);
  the composer attaches pasted/dropped/picked images (shown as thumbnails in the thread).
- **Doc freeze**: `doc-locks.json` at project root — separate from physical `locks/*.yaml`; frozen
  docs reject UI edits with `409 DOC_FROZEN` until a human unlocks.
- **Decisions**: append-only `decisions/log.jsonl` (UI append form or agent direct append).
- **Debug scenarios**: `reports/debug-scenarios/<id>.yaml` (strict schema/parser in
  `src/shared/debug-scenarios.ts`); malformed files surface as errors and are never silently run.
  Steps may carry `instrument: { kind: multimeter, mode: dcv|acv|hz|ohm|diode|cont|ma|a }` so the
  Bench page drives the real desk multimeter dial, jack highlights and lead guides. Legacy
  `reports/bench-checklist-*.md` still works as `legacy-bench` with simple probe inference.
- **BOM workspace API**: `GET /api/workspace/projects/:id/bom?revision=<id>` returns all revision
  summaries, the selected revision (items enriched from `assets/bom/manifest.yaml` + project
  datasheets), the diff vs the previous revision, and exports/orders. Direct actions are
  token-protected: `POST /bom-export`, `POST /bom-import` (base64 data URL upload), and
  `POST /order-attach` (uploaded PDF/CSV invoice files). The BOM page mirrors the Spec layout:
  revisions in a left sidebar, selected revision + diff + items in the main column, and a separate
  Exports & orders tab; previous exports are reachable from the header menu too.
- **BOM assets**: `assets/bom/manifest.yaml` maps refs/prefixes/MPNs to project-relative part
  photos and datasheet/source links (see `docs/conventions/workspace-files.md`); items without a
  photo get a component-symbol SVG fallback, and every MPN gets a vendor search link.
- **Bench results**: `events/bench.jsonl` (`scenario?`, `step`, `result`, `measurement?`,
  `probes?`, `selection?`, `note?`, `images?`; human-only writes via token). Active-step forms
  accept pasted/dropped/picked photos (uploaded to `assets/notes/`); thumbnails render in the
  step's last result, recent event rows and diagnosis prompts.
- **Physical locks** stay human-only (`locks/*.yaml`), never exposed as agent MCP writes.

Server-side aggregation and safe writes live in `src/harness/workspace-data.ts`; the dev API plugin
is `scripts/vite-workspace-api.ts` (`/api/workspace/*`, token meta `hwb-workspace-token` injected
into `/workspace/` only). Reads are public; all mutations require `X-HWB-Workspace-Token`.

## Bredbord vs Bench

- **Bredbord** (`page=bredbord`) is the desk only: same-origin iframe
  `/app/?project=<id>&variant=<id>&embed=breadboard`, full-bleed, minimal overlay controls
  (fullscreen + open-in-new-tab) placed top-left in the embed's blank header strip so they never
  overlap the app's run/power/menu/tools/parts controls; no guide/text cards. Desk info stays
  inside the Three.js app (inspector/selection card/parts/probes/settings/shortcuts).
- **Bench** (`page=bench`) is a focused debug guide + live 3D desk:
  - **Scenario header**: labelled native Scenario select (always visible, includes progress counts),
    refresh button, title/goal, thin progress bar (`done/total passed`, failed count) and a quiet
    source line; no stacked scenario cards or pills.
  - **Procedure accordion**: compact step rows (number/check marker, title, state word) with only the
    active step expanded inline — explanation, refs, probe/instrument setup, expected value, compact
    reading + optional note form, and `Log pass` / `Log fail` / `Skip`. Logging fail also prepares
    and copies the agent diagnosis brief; the brief appears inline with a copy button. No duplicate
    active-step card or duplicated titles/status chips.
  - **Merged probe setup**: a single neutral setup block combines the multimeter dial mode, concise
    mode hint, a live **Simulated** reading row (with mode + circuit running/off state), red/black
    jack rows and logical probe targets; `Show multimeter` / `Show on desk` are quiet secondary
    actions. Physical accessible-hole alternatives (when the logical pin hole is under a part body or
    filled by its pin) appear inline under the affected probe row. Selecting an instrument step
    auto-wires the real desk meter leads to those exposed holes, turns the circuit on/running for
    voltage/frequency, turns it off for resistance/diode/continuity, and shows a safety note instead
    of parallel wiring for current modes; switching steps or clearing removes the temporary leads and
    restores the previous power state.
  - **Desk selection & recent events** are collapsed `<details>` disclosures at the bottom (selection
    updates in place with counts in the summary, copy button inside; recent events count + compact
    rows), keeping the default scroll focused on the active step.
  - Right pane is the live 3D desk `/app/?...&embed=bench` driven by the bridge so the real scene
    selects/frames parts and shows big red/black target markers centered in view. The bridge
    auto-adds/sets the real multimeter, highlights its jacks, auto-wires real temporary test leads to
    the accessible probe holes (replacing the guide tubes), drives power/running per test kind and
    streams live simulated readings back to the sidebar.
- **EDA page**: "Open ..." links to the real local project file (`.eprj3`/`.kicad_sch`/etc.) and a
  **Reveal EDA folder** action uses token-protected `POST /api/workspace/projects/:id/reveal` to
  open the folder in Finder/Explorer; it never falls back to `https://easyeda.com`.
- **Fullscreen**: both pages request fullscreen on the desk surface wrapper (not the shell);
  Esc/exit button work; `aria-pressed`/labels update.
- **App embed cleanup**: `embed=breadboard|bench` adds pre-paint classes and hides app home/name/
  project bar/saved marker/docs/bench drawers and all non-desk menu entries (New circuit, Open file,
  Import netlist YAML, Add from file, Save to file, Workspace, Circuit library, Source on GitHub);
  only Settings and Shortcuts stay in the main menu. Desk tools, parts panel, selection/inspector,
  run/power, probes/notes remain.

## Agent-instructable desk bridge

See [desk-bridge.md](./desk-bridge.md) for the full protocol and examples. In short:

- Same-origin `postMessage` types (`src/shared/desk-bridge.ts`):
  workspace → desk: `hwb:focus` (`{kind:'part',ref}` or `{kind:'probes',red,black?,instrument?}`),
  `hwb:clear`, `hwb:frame`, `hwb:frame-instrument`, `hwb:ping`; desk → workspace: `hwb:ready`,
  `hwb:selection`, `hwb:focus-applied`, `hwb:instrument-applied`, `hwb:error`.
- `window.hwbDesk` in the iframe: `focus`, `clear`, `frame`, `frameInstrument`, `selectPart`,
  `getState`, `onSelection`; `window.hwbDesk.getState()` is JSON-serializable (agents/devtools/tests).
- Focus uses **real Three.js scene objects** (`src/view/debug-overlay.ts`): glowing part boxes,
  red/black probe rings + pins at resolved holes/parts/nets, `tools.select`, `view.fit`; no HTML
  spot circles. Probe points accept `{ref, pin?}`, `{hole}`, `{net}`, and shorthand `{ref:'GND'}`.
- Selection in the 3D desk syncs to the workspace via `hwb:selection`/`onSelection`; Bench includes
  flattened selection in logged bench events.

## Accessibility & UX guarantees

- Semantic landmarks (`nav`, `main`, `aside`), skip link, breadcrumbs, `aria-current="page"`,
  visible `:focus-visible`, labeled inputs/selects/buttons, role=tablist/tab/tabpanel with keyboard
  arrows for History tabs, accessible command palette (focus trap/Escape/arrows; absent and
  disabled on Projects), live regions for toasts/status, reduced-motion CSS.
- No unsafe `innerHTML` from project file content (DOM/textContent rendering in workspace pages;
  existing docs drawer renderer unchanged).
- Responsive layout: sidebar/topbar wrap/collapse at narrow widths; desk pages stack Bench guide
  above desk below 900px; fullscreen restores full desk.

## Verification

- `tests/urls.test.ts` (all URL contracts/builders), `tests/workspace-ui.test.ts`
  (shell/router/API/artifact helpers), `tests/workspace-api.test.ts`,
  `tests/workspace-data.test.ts`, `tests/workspace-notes-ui.test.ts` (markdown images,
  attachment helpers, notes/asset wiring + docs), `tests/debug-scenarios.test.ts`,
  `tests/workspace-debug-pages.test.ts`, `tests/desk-bridge.test.ts`, `tests/embed-mode.test.ts`.
- `npx vite build` emits `workspace/index.html` + chunks.
- Browser smoke: `/workspace/` pages render with real tape-echo data; Bredbord embed hides
  workspace/docs/bench/menu-file chrome; `window.hwbDesk.focus` selects/frames parts and places
  real probe markers; Bench sends probes (`J2 tip`/`GND`) to the desk and shows fullscreen control.
