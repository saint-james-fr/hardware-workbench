# Hardware Workbench visualizer — design brief & mock map (v2)

**Status:** validated direction implemented in static mocks (mock v2, 2026-12-18); real-code
implementation follows PO review. Feedback synthesis:
[`FEEDBACK-SYNTHESIS-2026-12-18.md`](./FEEDBACK-SYNTHESIS-2026-12-18.md) · raw round-1 annotations:
[`feedback-2026-12-18.json`](./feedback-2026-12-18.json).

## Validated direction (PO, 2026-12-18)

- **Project is the only spine.** Clocker is a normal project. Drop desk experiments, the orphaned
  original circuit library and related docs/roadmap paths.
- **One coherent design system.** Existing visualizer tokens + `src/ui` primitives, extended with
  seven **workflow stage tokens (Option A)**: Kickoff/Brief, Spec & Decisions, BOM & Orders,
  Schematic/EDA, Bredbord & Bench, PCB & Fab, Release/Proof.
  Stage (icon + hue + label), state (done/needs/blank/edited/locked/stale) and actor
  (human/agent/tool/compiler) are separate visual channels. Tokens are labels, not gates; G0–G7
  pips are removed everywhere.
- **Projects:** compact structured project cards; `New project` top-right of the page header; no
  command palette on Projects (it stays on other pages); no circuit library/desk experiments.
- **Kickoff is agent-led:** directory file picker + “Will create” scaffold preview + kickoff prompt;
  no guided interview form, no gate strip, no desk-experiment path. Agent conversation writes
  spec/decisions/events; the app structures them.
- **Global variant scope:** structured project card in the sidebar; variant selector in the top
  bar applies to every page (replaces the variants card).
- **Project home:** seven-row status table (stage, state, latest artifact, full updated time)
  replaces badge piles; reworked Needs you queue icons; compact recent activity with stage tokens
  and full date/time.
- **Spec & Decisions:** spec files and decision items are separate; decisions live centrally as
  their own item type. Inline edit/comments, `Edited` provenance, and lock/unlock-to-edit are
  prototyped. Document freeze stays distinct from physical-fact evidence locks.
- **BOM:** overall design accepted; single top-right action cluster (no duplicate actions in the
  card); subtle changed-row highlight; optional agent-populated component thumbnails with hover.
- **Schematic/EAD:** schematic rendering is not embedded; the page owns emitted artifact + netlist
  handoff + `Open in EasyEDA`; “Evidence” renamed to “Data sources”; no explain-notes or recent
  tool-run clutter. The 3D desk lives on Bredbord.
- **Bredbord & Bench:** embeds the **real existing 3D visualizer** (live iframe of the app on
  `tape-echo` / `prototype-v1`), inspector/evidence + per-component datasheet links, and Bench
  folded into an Operate tab in the same page (no separate Bench nav/page).
- **History:** compact rows with stage token + neutral actor + full date (`day hh:mm:ss`).
- **Artifacts:** plain file index with links to open files/pages/visualizer; no duplicated rich
  preview layout.
- **PCB/Fab:** accepted as-is (scene labels cleaned; stage vocabulary aligned).
- **Palette:** stays on non-Projects pages; removed on Projects.

## Pages

| Page | Purpose |
| --- | --- |
| `index.html`, `directions.html` | design-lab home + historical A–E exploration (A refined) |
| `projects.html` | project list, structured cards, New project top-right |
| `kickoff.html` | directory picker + scaffold preview + agent kickoff prompt |
| `project-home.html` | stage status table, Needs you queue, compact activity, project card |
| `spec.html` | spec file editor/comments/lock prototype + central decision items |
| `bom.html` | revisions, exports/orders, single top action cluster, optional thumbs |
| `schematic.html` | EDA handoff: artifact table, netlist excerpt, data sources |
| `bredbord.html` | real 3D visualizer embed + Verify/Operate (bench) tabs |
| `pcb.html` | PCB revision path, fab checklist, exports/orders |
| `history.html` | compact stage-token timeline + cold agent resume |
| `artifacts.html` | plain file list + open/visualize links |
| `bench.html`, `bench-multimeter.html` | redirects into `bredbord.html#operate` |

## Review protocol

- All pages deep-linkable; feedback overlay (✎ Feedback) stores comments in browser
  `localStorage` key `hwb-mock-feedback-v1`; copy markdown per page or extract the JSON directly.
- Stage tokens are not enforced order; human-only guardrails remain explicit in Needs you / locks.
- No in-app agent chat, no kickoff questionnaire, no in-app pipelines.
- Real-code implementation starts after mock v2 review; reuse tokens/primitives, no new UI framework
  unless justified.
