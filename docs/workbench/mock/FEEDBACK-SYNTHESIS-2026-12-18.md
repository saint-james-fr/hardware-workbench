---
date: 2026-12-18
status: analysis-for-validation
scope: frontend / multi-page visualizer design-lab feedback
source: feedback-2026-12-18.json (22 annotations + overall direction)
---

# Design-lab feedback — synthesis before the next mock iteration

**Do not implement yet.** This document validates the reading of the PO annotations collected in
the design-lab mock suite before touching the prototypes or the real visualizer. Raw data:
[`feedback-2026-12-18.json`](./feedback-2026-12-18.json) (22 comments across 11 pages + one overall
direction note, stored in browser `localStorage` key `hwb-mock-feedback-v1`).

## 1. The direction in one paragraph

The product is **project-first, agent-first, and file-backed**. There is no parallel “desk
experiment” product: every circuit belongs to a project, with a global variant scope. The app does
not simulate an agent chat or a kickoff questionnaire; real discussion happens with an agent, and
the app/harness turns outcomes into structured files (spec, decisions, BOM, reports, logs) that stay
inspectable, editable/commented, and lockable. The UI is a **project workspace + verification lens**:
project status at a glance, files and decisions you can collaborate on, a schematic page that hands
off to EasyEDA, and the **real 3D visualizer on the Bredbord page**. A single canonical set of workflow
step tokens (icon + colour + label) should carry project status, activity, history and artifacts.

## 2. What the 22 annotations actually say (grouped)

| Theme | Annotations | Reading |
| --- | --- | --- |
| **Project is the only spine** | #1, #3, #5 (docs/roadmap cleanup) | Drop “Desk experiments”, the original bredbord circuit library and orphan paths. Always work from a project. The PO explicitly allows bending the original app to this model. |
| **Projects landing** | #2, #4 | “Start something” is a top-right header CTA, not a card in the grid. Project selector/header needs to be a bigger, structured card — not one mangled metadata string. |
| **Kickoff is agent conversation, not a form** | #5–#8 | Remove guided kickoff interview form and the obscure G0–G7 gate strip. Keep the scaffold preview (“Will create”) and a directory file picker. Discussion goes through an agent; the app structures the resulting spec/decisions/events afterwards. |
| **Project home = status snapshot** | #9–#12 | Replace the badge pile with a **table**: each element/stage, done/check or blank/needs action, where we are at. Rework queue icons. Variant selector becomes a **global top toggle/filter**. Activity needs icon/colour **stage tokens** and must be much less crowded. |
| **One workflow/stage token system** | #9, #12, #14, #21 | Define canonical stages from brainstorm → spec → BOM → schematic/EDA → bredbord → bench → PCB/fab (exact set to validate) with icon + colour + label, applied across project home, history, artifacts and status tables. |
| **Spec vs decisions, and editable collaboration** | #13, #14 | Separate spec files from decision items; decisions need a proper central presentation, not a right-rail/random card. Specs/flows/decisions should support inline comments, edits and comments visible to agents, with an **edited** provenance marker; freeze with lock/unlock-to-edit. |
| **BOM** | #14 | Overall design accepted. Fix decision presentation; move duplicate actions (new revision, DigiKey CSV export) to a single top-level action area; highlighted rows optional; component thumbnails/hover are a nice-to-have if the agent can populate them. |
| **Schematic = EDA handoff** | #15–#17 + overall direction | Do not try to make the schematic page a schematic renderer. Its job is schematic/netlist artifacts and a link to open in EasyEDA. “Explain notes” is unclear (agent vs mine) and “Evidence” is the wrong word; recent tool runs are not needed here. |
| **Bredbord = real 3D visualizer + inspector** | #18 + overall direction | Inspector is fine; the existing proper 3D visualization belongs here. Show a datasheet per component (useful in the parts/inspector surface), not just in an Evidence card elsewhere. |
| **Bench** | #19 | Idea is good; should be more incorporated into the actual Bredbord design; deferred/rework later. |
| **PCB** | #20 | Accepted for now. No structural change requested. |
| **History** | #21 | Much more compact; full date with day + hour/min/sec; stage colour/icon tokens. |
| **Artifacts** | #22 | Too redundant with earlier experiences. Simplify to a file list + links to open/visualize in the app. |

### Overall direction note (verbatim intent)

> “I don't know if I want to visualize schematics here on this page, it's not interesting. I think the
> main idea of this page is to have schematics/netlist and link to open in EasyEDA. Bredbord
> inspector is fine but where is the proper existing 3D visualization if not in Bredbord.”

Reading: **Schematic page = schematic/netlist handoff to EasyEDA; Bredbord page = the actual
existing 3D desk**, not a mock replacement.

## 3. Proposed direction to validate

### 3.1 Shell — modified Direction A, not a hybrid mode system

Keep **Direction A (project hub + sidebar)** but simplify it around the project spine:

- **Top bar:** structured project selector card (name, mode, current BOM rev, git path/collapsed
  meta) + **global variant selector** beside it (applies to every page). No variants card on project
  home.
- **Sidebar:** Home, Spec & decisions, BOM, Schematic/EDA, Bredbord, Bench, PCB, History, Artifacts.
- **Projects page:** Projects title + `New project` top-right CTA; project cards; no Desk experiments,
  no Circuit library, no command palette.
- **Remove from all mock pages:** G0–G7 pips/gate strips and the guided-kickoff form. Replace with
  stage tokens + a status table; keep human gates only where meaningful later (not as obscure pips).
- **Palette:** not on Projects/landing. Keep a decision open on whether ⌘K survives on dense pages at
  all; Direction B was not chosen and the PO says it has nothing to do on Projects.

### 3.2 Canonical workflow step tokens (needs PO validation)

Proposal for the shared token set (icon + semantic colour + label). It should be applied consistently
to status tables, activity rows, history, artifacts, and decision cards:

1. **Idea / Kickoff** — brief, conversation, initial scaffold
2. **Spec & Decisions** — goals, architecture, open questions, decision log
3. **BOM & Orders** — parts, revisions, exports, sourcing
4. **Schematic / EDA** — netlist, EasyEDA artifact, DRC/parity
5. **Bredbord / Verify** — layout, LVS/audit, 3D desk, locks
6. **Bench / Operate** — checklist, measurements (integrate into Bredbord later)
7. **PCB / Fab** — layout, DRC, Gerber/pick-place, JLC export
8. **Release / Firmware** — or fold into stage 7 / cross-cutting? (validate)

Colour language should be calmer than generic red/green status: stage hue identifies the step;
separate **state token** (done ✓ / needs you / blank / locked / stale / edited) sits on top. Do not
mix “stage colour” and “status colour” in the same channel.

### 3.3 Project home: replace badges with a status table

- Rows = project elements/stages; columns = stage token + state (✓ or blank/needs you) + latest
  artifact/last activity + link.
- Fold git path, adapter, last activity into secondary metadata (or the project header card), not
  loose badges.
- Keep **Needs you** queue as the human-action centrepiece; rework icons to the same token language.
- Recent activity: compact rows with stage icon/colour + full timestamp (day + hh:mm:ss) + short
  message; link to History for everything.

### 3.4 Kickoff: scaffold, not interview

- Page = **directory picker** + **Will create** scaffold preview + a concise “what happens next”
  prompt to start the kickoff conversation with the agent.
- No guided form fields, no gate strip, no desk experiment path.
- Real repo constraints to validate later: browser cannot silently write to arbitrary local dirs;
  needs a server-side picker/known roots or an explicit project-root flow. Mock should show the
  intent, real implementation needs a decision.

### 3.5 Spec & decisions: separate, central, collaborative

- Split page into two clear areas (to validate exact layout):
  - **Spec files** list + document view;
  - **Decisions** as a distinct central/timeline component (not a cramped side card), with linked
    stage, state, edited/locked indicators.
- Collaboration layer to prototype: inline comment/feedback and direct edit on specs/flows/decisions,
  visible **Edited** marker/provenance, and **lock / unlock to edit** (freeze).
- Important distinction to define before building: existing **lock** locks physical facts with
  datasheet evidence (human-only); docs/spec/decision **freeze** may be a related but distinct state.
  Do not collapse fact locks and doc freeze into one opaque badge.
- BOM/decision presentation should reuse the same decision component.

### 3.6 Page-by-page changes for mock v2

- **Projects:** header CTA top-right; structured project card; remove Desk experiments/Circuit
  library; no command palette.
- **Kickoff:** directory picker; Will create scaffold; remove interview + gates + desk experiments;
  add agent-kickoff next-step framing.
- **Project home:** status table; global variant selector in top bar; reworked Needs-you icons;
  compact activity with stage tokens; no gate strip.
- **Spec & decisions:** separate spec files and decisions; central decisions component; add
  comment/edit/edited/lock states to prototype.
- **BOM:** same overall layout; single top action cluster for New revision + Export DigiKey CSV;
  consistent decision presentation; optional row thumbnail/hover experiment; keep highlighted row
  only if justified.
- **Schematic:** strip embedded schematic lens and recent tool runs; make it an EDA handoff page
  (artifact/netlist summary + Open in EasyEDA, adapter/revision status, source references renamed
  away from “Evidence”); clarify/remove unexplained “Explain notes”.
- **Bredbord:** embed/represent the **real 3D visualizer** in this page; keep inspector; surface a
  datasheet link per component; carry locks/audit next to it; Bench later folds into this design.
- **History:** compact rows; full dates (day + hh:mm:ss); stage icons/colours.
- **Artifacts:** plain file list + open/view links; remove redundant rich preview layout.
- **Bench / PCB:** Bench deferred but keep placeholder; PCB accepted as-is.

## 4. Decisions needed before editing mocks

1. **Clocker access:** if Desk experiments/Circuit library are removed, should Clocker become a
   normal project (with `hwb.yaml` / registered root) or stay dev-only via deep links? This blocks
   deleting those surfaces cleanly.
2. **Variant selector:** confirm global top switch applies across all pages and replaces the
   Variants card; project + variant two-level selector in top bar.
3. **Stage token taxonomy:** confirm the stage list in §3.2 (does Kickoff/Brainstorm stand alone? is
   Release/Firmware its own token?).
4. **Docs collaboration scope:** should mock v2 prototype inline edit + comments + Edited + lock/unlock
   for spec/flow/decisions, and should doc freeze be visually distinct from fact locks?
5. **Schematic vs Bredbord:** confirm Schematic becomes a thin EDA handoff page (no schematic
   rendering) and Bredbord hosts the real 3D visualizer; keep “Data sources / References” wording?
6. **Palette:** remove ⌘K everywhere, or only from Projects?
7. **Bench:** keep the current mock only as a placeholder or leave it out of the next pass until
   folded into Bredbord? (PO said rework later.)

## 5. Explicitly not doing in this pass

- No real-code changes to `src/ui/` yet.
- No deleting circuit library / files until the Clocker-access decision is settled.
- No inventing final workflow gate names or colours beyond the token proposal above.


## 6. PO validation (2026-12-18)

1. **Clocker:** promote to a **normal project** (not dev-only/orphan circuit library).
2. **Design system:** one coherent system; reuse existing tokens/primitives (and a library only if it
   pulls its weight). Stage tokens become a small extension of the existing token layer.
3. **Stage taxonomy:** open — walkthrough requested before mock v2; see the proposal below.
4. **Docs collaboration:** **yes** — prototype inline edit, comments, Edited marker, lock/unlock;
   keep doc freeze visually/semantically distinct from physical-fact human locks.
5. **Schematic vs Bredbord:** **confirmed** — Schematic is a thin EDA handoff (artifacts/netlist +
   Open in EasyEDA; “Evidence” renamed to data sources/references); Bredbord hosts the real 3D
   visualizer; Bench is folded into that Bredbord view.
6. **Command palette:** remove **only on Projects**; keep elsewhere.
7. **Bench:** fold into the **real Bredbord view** (mock v2 must show the actual existing 3D desk,
   not a placeholder, and expose operate/bench inside it). PCB remains accepted.

### Stage token proposal (walkthrough — pending PO choice)

Three separate channels so colours stay honest and screens stay calm:

- **Stage** = where in the workflow (icon + hue + label)
- **State** = what is true there (done ✓ / blank / needs you ! / edited / locked / stale)
- **Actor** = who produced it (human / agent / tool / compiler — small neutral label, not a
  competing colour channel)

Candidate tokens: **Kickoff / Idea**, **Spec & Decisions**, **BOM & Orders**, **Schematic / EDA**,
**Bredbord & Bench**, **PCB & Fab**, **Release / Proof**. Open question: keep all seven, or fold
Kickoff into Spec and Release into PCB/Fab (five core workflow tokens)? Stage tokens are labels, not
gates: they never force linear order, and G0–G7 pips are removed.


## 7. Mock v2 implementation (Option A approved)

PO approved **Option A (seven stage tokens)** and the proposal; mock v2 now implements the
validated direction:

- `projects.html`: structured project cards (demo-pedal + Clocker normal project), New project
  top-right, no palette, no desk experiments/circuit library.
- `kickoff.html`: directory file picker + Will-create scaffold + agent kickoff prompt; interview
  form and gate strip removed.
- `project-home.html`: seven-row stage status table, reworked Needs-you icons, global variant top
  bar selector, compact activity with full timestamps, structured project card.
- `spec.html`: spec files vs central decision items; contenteditable document, inline comment
  thread + composer, Edited state, interactive lock/unlock-to-edit.
- `bom.html`: duplicate in-card actions removed, top-right action cluster, optional component
  thumbnails/hover, subtle highlight legend.
- `schematic.html`: thin EDA handoff (artifact table, netlist excerpt, Open in EasyEDA, Data
  sources); explain notes / tool runs / embedded schematic removed.
- `bredbord.html`: **live iframe of the real visualizer** on `demo-pedal`/`prototype-v1`, inspector
  + per-component datasheets + audit findings, and Bench folded into an Operate tab.
- `bench.html` → redirect to `bredbord.html#operate`; `history.html` compact full-date rows;
  `artifacts.html` plain file index; `pcb.html` accepted content carried over with stage labels.
- `index.html` / `DESIGN-BRIEF.md` updated; mock-suite tests extended to lock the v2 decisions.

Stage token proposal is now the implementation spec (see mock.css `.stage-token` and the v2
section). Design doc freeze remains semantically distinct from physical-fact evidence locks.


## 8. Round 2 feedback (mocks v2 review, 2026-12-18 14:02–14:07)

Five new annotations (total 27 in the browser storage snapshot, saved to `feedback-2026-12-18.json`):

1. **Bredbord — embed is ok, nesting is not:** the real visualizer embed is fine, but the page has
   card-in-card-in-card layouts; flatten it. Anything that belongs outside the desk or is handled
   outside (project/variant selection, docs, bench, workspace, circuit library) must be extracted
   from the embedded app chrome.
2. **Bredbord — make desk and guide communicate:** parts/panels below + 3D board must be one
   connected experience. The app's own inspector/parts panel is useful and should not be duplicated;
   what lives below should be things that can only live there, especially agent-generated debug
   scenarios/bench checklists linked to physical multimeter probing: visualize exactly where to place
   probes, highlight the target component/path, and make checklist/inspection drive the 3D
   representation (and vice versa). Not just frontend — an interaction/data contract between the
   agentic checklist/inspection and the 3D desk.
3. **Bredbord — component-only 3D + guided experience:** show a 3D view of just the selected
   component using the same models as the main desk; the page is currently too technical and not
   guided — design for debugging, validation and exploring a circuit to build a prototype.
4. **History:** move cold agent resume to a single top-right Copy resume prompt button and remove
   the right column; make Observability files a tab inside History reusing the same table/rows.
5. **Artifacts:** add filtering, sorting and search to the file list.

### Mock v3 response (implemented)

See also [BREDBORD-INTERACTION-CONTRACT.md](./BREDBORD-INTERACTION-CONTRACT.md) for the real-app bridge/scenario schema.


- **Bredbord & bench → guided Bredbord workspace:** full-width live 3D desk (no nested cards),
  embedded app cleaned to the desk-only surface (project/variant/docs/bench/workspace/circuit library
  stripped; real implementation gets a native embed mode); below it a single flat guided guide
  with **Explore / Debug scenario / Validate** modes: component explorer with component-only 3D
  focus + datasheet, agent-authored debug scenario with step-by-step probe placement/multimeter
  logging + "Show on desk" spotlight, and guided human evidence lock review. Keep one active step
  visible at a time instead of technical tables.
- Document the real-app interaction contract: bench/debug scenario file format → desk highlight/
  focus/probe markers; component selection ↔ guide selection; component-only 3D uses the existing
  part models.
- **History:** single column; Copy resume prompt in page header; Observability files tab.
- **Artifacts:** functional search, stage filter and sort toolbar over the same file list.


## 9. Mock v3 implementation notes (round 2 addressed)

- **History:** single column, no right rail; `Copy resume prompt` is the top-right action; added
  `Observability files` tab reusing the history row/table layout.
- **Artifacts:** working search, stage filter and sort controls over the existing file list
  (client-side in `mock.js`; data attributes on rows).
- **Bredbord & bench:** flat desk surface (live real 3D embed, outside app chrome hidden) + single
  guided guide shell with **Explore / Debug scenario / Validate** modes:
  - Explore: plain-language part navigator + component-only 3D focus + locate-on-desk spot.
  - Debug scenario: agent-created 5-step scenario, one active guided step, probe instructions,
    reading input, mismatch handoff, live desk focus/probe spots; bench operate folded into this.
  - Validate: guided human evidence review + datasheet link (local verified PT2399 PDF) instead of
    the technical inspector/datasheet card stack.
- Interaction contract and file schema documented in
  [BREDBORD-INTERACTION-CONTRACT.md](./BREDBORD-INTERACTION-CONTRACT.md).
- Still mock-only: iframe cleanup uses a same-origin injected stylesheet and spot coordinates are
  approximate; real implementation must use native embed mode + scene selection/highlight APIs and
  the existing part models for component-only 3D.
