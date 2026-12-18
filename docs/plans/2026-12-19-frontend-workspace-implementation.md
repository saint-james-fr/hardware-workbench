---
title: Frontend workspace implementation — project shell, pure Bredbord, debug bench
type: feat
status: done-2026-12-19
date: 2026-12-19
---

# Frontend workspace implementation

Source of truth for this pass: PO feedback on mock v3 (2026-12-18/19) + validated design
([`docs/workbench/mock/DESIGN-BRIEF.md`](../workbench/mock/DESIGN-BRIEF.md),
[`BREDBORD-INTERACTION-CONTRACT.md`](../workbench/mock/BREDBORD-INTERACTION-CONTRACT.md)).
This plan moves from static mocks into the real frontend. It is intentionally split into
parallel workstreams with disjoint file ownership.

## 0. PO requirements for this pass

1. **Workspace shell + pages are real**: projects, kickoff, project home, spec & decisions, BOM,
   schematic/EDA, Bredbord, Bench, PCB, history, artifacts; project is the only spine; global
   variant scope; stage tokens; no desk experiments/circuit library palette on Projects.
2. **Bredbord is the pure 3D desk**: full-width/fullscreen real visualizer, no explanatory text
   cards around it; project/variant navigation lives in the workspace shell; all desk info stays
   inside the Three.js visualizer/inspector/selection UI. Embedded chrome/menu is cleaned up:
   no New circuit/Open file/Import/Add/Save/Workspace/Circuit library/Source-on-GitHub entries,
   no app project bar; keep desk tools, parts panel, selection/inspector, probes/run controls,
   Settings/Shortcuts (and only those menu entries).
3. **Debug integration is real, not a fake circle overlay**: Bredbord exposes a native bridge in
   the Three.js app (same-origin `postMessage` + `window.hwbDesk`) so another page can select/frame
   components, highlight parts/nets/holes and show real red/black probe markers at exact hole
   coordinates in the 3D scene; selection in the desk syncs back. The mock's HTML spot circles are
   replaced by real scene objects (`DebugOverlay`). Probes/multimeter remain the app's real
   instruments; debug steps drive the real scene. Clicking/selecting in 3D updates the debug view.
4. **Bredbord and Bench are separate pages with consistent shell widths**:
   - `/workspace/?page=bredbord` = **Bredbord**: full-bleed live 3D desk, fullscreen button,
     minimal shell header/actions, no guide text.
   - `/workspace/?page=bench` = **Bench** (debug focus): agent-authored debug scenarios / checklist
     experience, step-by-step probe placement and reading logging, linked to a live real 3D desk
     via the bridge; mismatch handoff/prompt; separate from the pure desk page.
   All other pages use the standard bounded workspace content width; Bredbord/Bench are full-width
   surfaces (`content--wide`/`content--desk`) so widths don't mismatch.
5. **Fullscreen**: Bredbord (and Bench desk surface) can enter browser fullscreen on the desk
   surface; a visible exit control + Esc work; shell chrome is not part of the fullscreen element.
6. **Accessible, editable, parsable, agent-instructable**:
   - Semantic HTML/ARIA/visible focus/skip link/keyboard support, stable `data-page` /
     `data-project` / `data-variant` attributes and deep-linkable URL state.
   - Files remain the source of truth and are all editable by agents directly: specs, decisions,
     comments, doc freezes, debug scenarios, bench events. New workspace API mirrors this with
     human-channel writes (token-protected) and documented schemas.
   - New docs explain routes, APIs, file schemas and bridge messages so an agent can inspect,
     edit and instruct the UI from files/CLI.
7. **No new UI framework**: reuse existing visualizer tokens and DOM helpers; the workspace is a
   plain TypeScript/DOM SPA entry under `workspace/`, and `/app/` stays the single 3D engine.

## 1. Architecture

```
/workspace/?page=<id>&project=<projectId>&variant=<variantId>
  workspace/index.html (Vite MPA entry)
  src/workspace/
    main.ts / router.ts / shell.ts / api.ts / ui.ts / types.ts
    pages/{projects,kickoff,home,spec,bom,schematic,pcb,history,artifacts,bredbord,bench}.ts
    workspace.css + debug.css (tokens mirror src/styles.css; a11y/state styles)
  /app/?project=...&variant=...&embed=breadboard|bench  (iframe, live 3D desk)
    src/embed/bridge.ts + src/embed/embed.css + src/view/debug-overlay.ts
    + native embed class/menu cleanup + window.hwbDesk + postMessage

scripts/vite-workspace-api.ts  -> /api/workspace/* (new namespace, own human token)
src/harness/workspace-data.ts  -> server aggregation + safe file writes
src/shared/workspace-types.ts  -> client-safe types shared by API + UI
src/shared/desk-bridge.ts      -> desk ↔ workspace message/focus protocol types
src/shared/debug-scenarios.ts  -> YAML debug scenario parser/validator + bench merge helper
```

Existing `/api/projects` read endpoints remain for project summaries/details/content; existing
`/app` keeps its own auth token. Workspace mutations use `/api/workspace/*` with a per-server token
injected into `/workspace/` HTML (`<meta name="hwb-workspace-token">`, header
`X-HWB-Workspace-Token`). Workspace pages never mutate files without that token. All writes are
contained to project roots; no path traversal.

## 2. Data / file contracts

### 2.1 Workspace view data (new API, read)

- `GET /api/workspace/projects/:id/overview` → `WorkspaceOverview`:
  project detail/summary + variant + seven stage rows (`stage,state,latest,updated,href`),
  recent activity, merged history events (decisions/session/tool/bench/locks/docs edits), artifact
  file index (path/group/kind/bytes/updatedAt/stage/url), BOM parsed current revision (if
  available), EDA/schematic/PCB manifest summaries and doc-lock state.
- `GET /api/workspace/projects/:id/spec` → spec docs content + decisions + comments + doc locks.
- `GET /api/workspace/projects/:id/bench` → debug scenarios (parsed from
  `reports/debug-scenarios/*.yaml`, falling back to legacy `reports/bench-checklist-*.md`) merged
  with `events/bench.jsonl` results, plus current selection/priors if present.

### 2.2 File contracts (agent-editable, parsable)

- **Debug scenarios**: `reports/debug-scenarios/<id>.yaml` (documented in
  `docs/conventions/workspace-files.md`):
  ```yaml
  id: j2-right-output
  title: Right output missing — J2 tip open
  created_by: agent
  goal: Find why the right output is silent without changing the layout.
  selection: [J2, U4]
  steps:
    - step: 2
      title: Check J2 tip continuity
      explain: An open jack tip is a common cause of missing right output.
      refs: [J2, U4]
      probes:
        red: { ref: J2, pin: tip }
        black: { ref: GND }
      expected: beep / < 50 Ω
  ```
  `probes` points accept `{ref, pin?, hole?}` or `{net}`; labels/free text are rendered accessibly.
  Unknown/malformed records produce structured parser errors and are not executed silently.
  Legacy `reports/bench-checklist-*.md` stays readable and becomes a single fallback scenario.
- **Comments** (human/frontend + agent-readable): append-only `events/comments.jsonl` records
  `{ts, by:'human'|'agent', doc, quote?, body, parent?}`.
- **Doc freeze** (separate from physical-fact locks): `doc-locks.json` at project root:
  `{version:1, locks: { "spec/goals.md": {locked:true, by:"human", at:"ISO", note?} }}`.
- **Doc edits**: write the existing markdown file directly via API (`PUT .../spec?path=...`), append
  a `doc.edit` line to `events/session.jsonl` with path/by/ts so agents can audit; `.md` files stay
  plain markdown for agents. Decisions log remains append-only JSONL; UI can append a decision
  record (`POST /api/workspace/projects/:id/decisions`) with `supersedes?`.
- **Bench results**: `events/bench.jsonl`; workspace API appends human results with optional
  `scenario` + probe/measurement/note/selection fields (kept compatible with existing bench
  validation; step may be number or string).
- **Kickoff scaffold**: `POST /api/workspace/scaffold` creates a project with `createProject()`
  under an allowed project root (safe path check, empty/nonexistent dir); no guided form.

### 2.3 Desk embed bridge contract

Message types (`src/shared/desk-bridge.ts`) + `window.hwbDesk` API:

```ts
type ProbePoint = { ref: string; pin?: string | number; hole?: string } | { net: string };
type DeskFocus =
  | { kind: 'part'; ref: string }
  | { kind: 'probes'; red: ProbePoint; black?: ProbePoint }
  | { kind: 'clear' };

// workspace -> desk (iframe postMessage or window.hwbDesk)
{ type: 'hwb:focus', focus: DeskFocus }
{ type: 'hwb:clear' }
{ type: 'hwb:frame', ref?: string }
{ type: 'hwb:ping' }
// desk -> workspace
{ type: 'hwb:ready', projectId: string|null, variantId: string|null }
{ type: 'hwb:selection', selection: { refs: string[]; nets: string[]; holes: string[] } }
{ type: 'hwb:focus-applied', focus: DeskFocus }
```

`window.hwbDesk` exposes the same methods (`focus`, `clear`, `frame`, `selectPart`,
`getState`, `onSelection`) for agent/debug tooling. Real Three.js implementation:
- `DebugOverlay` draws real 3D highlight geometry in the scene overlay (glowing part box/rings;
  red/black probe rings/pins at exact resolved hole coordinates; optional net path highlight).
- `focusPart` selects/frames using existing tools/view (`tools.select`, `view.fit`); selection
  syncs back to workspace; component focus/isolate uses the same scene (cameras/highlights actual
  Three.js, no HTML spot circles).
- Probe markers resolve `ref/pin/hole/net` against the live `CircuitDoc`; invalid targets are
  reported without crashing. No fake DOM overlays.
- `embed=breadboard|bench` adds an `embed` class before first paint; collapses non-desk chrome and
  menu entries; exposes an accessible, keyboard-usable surface; fullscreen is handled by the
  workspace desk surface (browser Fullscreen API) with exit control.

## 3. Page behavior

- **Projects**: project cards from `/api/projects`; New project top-right; no palette; no
  experiments/library.
- **Kickoff**: path/folder input + scaffold preview + copy agent kickoff prompt + create project via
  scaffold API; agent-led, no form interview/gates.
- **Project home**: structured project card, seven-stage status table, Needs you queue, project
  details, compact activity with full timestamps; global variant in topbar.
- **Spec & decisions**: separate spec file list / central decision items; read/edit markdown via
  API, inline comments from `events/comments.jsonl`, Edited/locked/frozen state (`doc-locks.json`),
  lock/unlock to edit, append decision; copy agent handoff.
- **BOM**: current revision/items from project BOM files if parseable + revisions/exports/orders
  from project docs; actions are explicit/copyable; no duplicate action controls.
- **Schematic/EDA & PCB**: artifact/manifest summaries, EasyEDA/EDA path/link, data sources,
  exports/orders; schematic rendering stays in EasyEDA, not embedded.
- **History**: compact merged event timeline with stage tokens/actors/full dates; Copy resume
  prompt top-right; Observability files tab reusing the row/table layout; no right rail.
- **Artifacts**: plain file index with working search, stage filter, sort, open/content links.
- **Bredbord**: pure 3D desk page; fullscreen; shell header only; embeds
  `/app/?project=...&variant=...&embed=breadboard`; no guide/text cards; accessible iframe label.
- **Bench**: separate debugging page; scenario picker (agent-authored), guided step list,
  probe/measurement UI, mismatch handoff, selection log; live desk iframe (`embed=bench`) driven by
  bridge; fullscreen desk surface; results appended via workspace API; accessible and editable
  through files.

## 4. Workstreams & file ownership (parallel subagents)

| Workstream | Owner | Files (exclusive) | Deliverable |
| --- | --- | --- | --- |
| **WS-A API/data** | subagent A | `src/shared/workspace-types.ts`, `src/shared/debug-scenarios.ts`, `src/harness/workspace-data.ts`, `scripts/vite-workspace-api.ts`, `vite.config.ts`, `tests/workspace-*.test.ts`, `tests/debug-scenarios.test.ts`, `docs/conventions/workspace-files.md` | Read/write workspace API + token auth + safe paths + debug scenario parser + tests; vite entry/plugin |
| **WS-B workspace shell/pages** | subagent B | `workspace/index.html`, `src/workspace/main.ts`, `router.ts`, `shell.ts`, `api.ts`, `ui.ts`, `workspace.css`, `pages/{projects,kickoff,home,spec,bom,schematic,pcb,history,artifacts}.ts`, `tests/workspace-ui.test.ts` | Shell + pages using API contracts; accessible; consistent widths; no external deps |
| **WS-C Bredbord/Bench pages** | subagent C | `src/workspace/pages/bredbord.ts`, `src/workspace/pages/bench.ts`, `src/workspace/debug.css` | Pure Bredbord page (fullscreen, iframe embed, no text cards) + Bench debugging page driving bridge/API |
| **WS-D desk embed/bridge** | subagent D | `app/index.html`, `src/main.ts`, `src/boot.ts`, `src/embed/**`, `src/view/debug-overlay.ts`, `src/shared/desk-bridge.ts`, `src/app/tools/tools.ts` (only bridge/minimal), `src/app/scene-sync.ts` (only if needed), `tests/desk-bridge.test.ts`, `tests/embed-mode.test.ts`, `docs/workbench/desk-bridge.md` | Native embed chrome/menu cleanup, fullscreen-friendly surface, real Three.js focus/highlight/probe overlay, selection sync, window.hwbDesk + postMessage, tests |
| **Lead** | root | plan doc, integration, shared contract files, final docs/README/roadmap, commits, final QA | Integrate, run typecheck/tests/build, browser smoke, resolve conflicts, commit own files |

Rules for all subagents:
- Work in `/Users/maxencerobinet/code/apps/hardware-workbench`; **do not commit**; **never touch files
  outside your owned list**; preserve existing uncommitted changes by other lanes (especially
  `src/ui/*`, `src/harness/project*.ts`, `scripts/vite-project-api.ts`, docs already modified); if a
  change outside your ownership is needed, report it instead of editing.
- Read this plan and relevant existing files before coding. Reuse existing tokens/helpers; no new
  dependency/framework.
- Run `npm run typecheck` and focused tests (`npx vitest run <your tests>`) or full `npm test` if
  safe; report failures caused by other concurrent lanes distinctly.
- Report exact files changed, API/bridge endpoints implemented, tests run, and any integration
  assumptions/blockers.

## 5. Acceptance / verification

1. `npm run typecheck`, `npm test`, `npm run build` pass.
2. `/workspace/` works for demo-pedal: projects → home → spec edit/comment/freeze → BOM/schematic/PCB
   → history/artifacts → Bredbord pure/fullscreen → Bench scenario → logs event to
   `events/bench.jsonl` (test temp project; avoid mutating demo-pedal unless intended).
3. Desk embed: no removed menu entries / project bar; Bredbord has no extra guide text; fullscreen
   works; bridge focus/probe/selection uses actual Three.js objects and updates under orbit/zoom.
4. Debug scenarios parse/validate with tests; API token auth and path-safety tests pass; all new
   UI elements keyboard accessible with labels/focus/aria.
5. Docs: workspace route/API/file contracts and desk bridge documented for agents; docs updated
   with implementation evidence.

## 6. Non-goals in this pass

- No SQLite, no in-app agent chat/pipelines, no auto-lock, no topology redesign, no external
  design/UI framework, no removal of existing app features outside embed cleanup.
- Existing uncommitted lanes (harness hardening/auth/project links) are preserved and built upon,
  not reverted.


## 7. Implementation evidence (2026-12-19)

- **Workspace SPA**: `workspace/index.html`, `src/workspace/**` (shell/router/API client/UI/CSS,
  all 11 pages; spec edit/comments/doc-lock/decisions; artifacts search/filter/sort; history tabs;
  Bredbord pure full-bleed + Fullscreen API; Bench guided debug + live desk bridge).
- **API/data**: `scripts/vite-workspace-api.ts`, `src/harness/workspace-data.ts`,
  `src/shared/workspace-types.ts`, `src/shared/debug-scenarios.ts`; token-protected human writes;
  `/api/workspace/projects/:id/content` for all artifact links incl. PCB/doc-locks; legacy bench
  checklist gains refs/probe inference; docs `docs/conventions/workspace-files.md`.
- **Desk embed/bridge**: `src/embed/**`, `src/view/debug-overlay.ts`, `app/index.html`,
  `src/main.ts`, `src/boot.ts`, `src/app/tools/tools.ts`; native `embed=breadboard|bench` classes,
  chrome/menu cleanup (Settings/Shortcuts only), real Three.js part/probe overlay (no HTML circles),
  selection sync, `window.hwbDesk` + same-origin postMessage, fullscreen-compatible surface; docs
  `docs/workbench/desk-bridge.md`.
- **Agent/PO docs**: `docs/workbench/workspace-frontend.md` (routes/file editing/agent recipes/
  accessibility), plan + brief/roadmap updates.
- **Tests**: workspace/desk focused suites (`workspace-ui`, `workspace-api`, `workspace-data`,
  `debug-scenarios`, `workspace-debug-pages`, `desk-bridge`, `embed-mode`, `mock-suite`) =
  **93 passed**; `npm run typecheck` and `npm run build` pass; browser smoke verified all 11 routes,
  Bredbord embed/menu cleanup, real probe/part focus + fullscreen, and Bench sending J2 tip/GND
  probes to the real 3D desk.
