# Hardware Workbench — agent notes

Fork of [bredbord](https://github.com/qs-1/bredbord) with a **YAML netlist → layout → LVS** pipeline
under `src/engine/compile/`, a files-first harness (`hwb` CLI + stdio MCP), and a 3D breadboard desk +
`/workspace/` project shell.

## Read first (don't ask the user to re-explain the project)

1. **[docs/plans/2026-12-18-proof-then-product-roadmap.md](docs/plans/2026-12-18-proof-then-product-roadmap.md)**
   — **the single state snapshot + execution order** (PROOF then PRODUCT, decision gates, park
   guardrails). Read §1 before choosing work; update it when state changes instead of copying status here.
2. [docs/workbench/PROJECT-BRIEF.md](docs/workbench/PROJECT-BRIEF.md) — cold-start brief, workspaces,
   division of work, locked principles, canonical doc map.
3. [GLOSSARY.md](GLOSSARY.md) — shared vocabulary (HWB, harness, visualizer, gates, locks, PROOF).
4. [ARCHITECTURE.md](ARCHITECTURE.md) — repository layout and enforced dependency rules.
5. Product canon in `docs/workbench/`: [00-global-architecture.md](docs/workbench/00-global-architecture.md),
   [product-definition.md](docs/workbench/product-definition.md),
   [catalog-review-v1.md](docs/workbench/catalog-review-v1.md) (PROOF / PRODUCT / LATER / OUT tags),
   [verification-flow-options.md](docs/workbench/verification-flow-options.md),
   [roleplay-delay-pedal-session.md](docs/workbench/roleplay-delay-pedal-session.md),
   [bredbord-fork-trim-list.md](docs/workbench/bredbord-fork-trim-list.md).
6. Hardware project conventions: [docs/conventions/README.md](docs/conventions/README.md)
   (including [hea.md](docs/conventions/hea.md), [workspace-files.md](docs/conventions/workspace-files.md),
   [bench-checklist.md](docs/conventions/bench-checklist.md)).
7. Agent routing / skills / domain: [docs/agents/agent-routing.md](docs/agents/agent-routing.md),
   [docs/agents/domain.md](docs/agents/domain.md). Work tracking is file-based (roadmap + `docs/plans/`);
   no GitHub Issues or triage labels are configured. `.scratch/` is removed.
8. Research under `docs/workbench/research/` and older brainstorms are background unless cited by ADR,
   catalog review, or product docs.
9. Agent installation/setup: [docs/workbench/agent-setup.md](docs/workbench/agent-setup.md) —
   `hardware-workbench` MCP, EasyEDA Pro official CLI/MCP + VLab extension,
   KiCad/SKiDL/`kicad-mcp-pro`, skills and smoke checks.

## How we work here

- **Read the roadmap + relevant canon first.** Work plan items one by one without re-asking when docs
  answer the question; ask only when a missing user decision would materially change the result.
- **Decision session only for a real product/technical fork** (DS tables in the roadmap). Otherwise
  execute directly; do not force a brainstorm.
- **Kickoff questions for a new hardware idea:** [docs/conventions/kickoff-questionnaire.md](docs/conventions/kickoff-questionnaire.md)
  — 5–6 questions per round, QCM tables with pros/cons/example links, recommended default with reason,
  no emojis or text walls; log answers as decisions and update spec docs (never invent answers).
- **Design first when visual:** propose/update static HTML mocks under `docs/workbench/mock/` before
  editing UI; offer layouts/mocks for the user to choose.
- **Trim only what the plan says is safe** ([trim list](docs/workbench/bredbord-fork-trim-list.md)):
  workspace is an export target, not source of truth; keep engine/compile/3D/sim/instruments.
- **When an item is done:** update the plan/roadmap snapshot and relevant docs; run `npm run typecheck`
  and `npm test` (plus `npm run build` / `npm run lvs` when relevant); keep `npm run format:check` green.
- **Product visualization (optional):** headless free Blender + Cycles path via `visualization` in `hwb.yaml` (`hwb visualization status/sync`, `docs/conventions/visualization.md`, skill `hardware-product-visualization`); EDA adapters stay separate; renders are advisory and never replace DRC/datasheet/human fit checks.
- **Creative faceplate artwork:** use the `hardware-faceplate-design` skill (`.agents/skills/hardware-faceplate-design/SKILL.md`): ask for inspiration and drafts, five true-size concepts plus a PDF, then the chosen one on the KiCad faceplate. No KiCad change before the user has picked.
- **Artifact/order-package export:** use the `hardware-artifact-export` skill (`.agents/skills/hardware-artifact-export/SKILL.md`) — drive `hwb` CLI/MCP gates/exports + EDA CLI, verify JLCPCB live stock, build the clean `~/Downloads/<name>/` order bundle with README + SHA-256 checksums. Do not rely on ad-hoc project export scripts.
- **HEA is the reference (schematic + PCB review):** load vendored skills under `docs/workbench/hea/skills/`,
  follow methodology/templates, run the audit via `hwb hea ...` / MCP `hwb_hea_status|hwb_hea_calc`,
  save reports under `reports/hea/`, fix or explicitly waive findings and rerun until clean/PO-waived.
  Advisory only: verify datasheets/vendor facts; never promote to human locks. See
  [docs/conventions/hea.md](docs/conventions/hea.md).
- **Datasheet normalization:** `hwb datasheet normalize <MPN> --file <draft.json>` writes an
  agent-authored advisory export at `datasheets/normalized/<MPN>.json` (sidecar-digest bound,
  quote/page-verified, numeric value↔quote token checks, per-category templates with explicit `gaps`;
  open custom sections/`extra` fields). `hwb datasheet template` prints expected fields/hints/skeleton;
  `hwb datasheet check`, `hwb context`, `hwb schematic explain` and `hwb validate` consume/enforce
  it (summaries/gaps in context, values/citations in explain). Never a lock and never mutates
  `locks/`; schema/workflow/validation codes in [docs/conventions/datasheets.md](docs/conventions/datasheets.md)
  and the `hardware-datasheet` skill. No in-app LLM/OCR/DB/vector pipeline — `pdftotext` + external
  agent + deterministic harness.
- **Footprint reporting rule:** report custom / verify / online / missing footprints as **Markdown
  bullet points** — one bullet per group/ref (`refs — footprint — status — required action`) — never
  prose or semicolon lists. See [docs/conventions/footprints.md](docs/conventions/footprints.md).
- **Fab check gate (mandatory for KiCad PCBs):** before placement, write the datasheet facts (file and
  page) in `spec/fab-constraints/<variant>.yaml`; `hwb pcb fab-check --variant <id> --bundle <dir>` must
  pass on the exact folder that will be uploaded. ERC 0 / DRC 0 / parity are not enough: a board with a
  floating ground pin and a reversed jack passed them all. Never waive on your own decision. See
  [docs/conventions/fab-check.md](docs/conventions/fab-check.md) and the
  [escape analysis](docs/plans/2026-12-23-fab-escape-analysis.md).
- **Independent evidence rule:** a check counts only if its two sides come from different sources (never
  CAD against a spec made from that CAD, or schematic against a board from the same netlist). "Verified"
  belongs to one variant and one revision and is never copied. The author of a board does not sign it
  off: get an independent review of the bundle before calling it ready to order. Before you trust a new
  check, break its input once and see it fail.
- **BOM ↔ PCB variant rule:** designing/editing a PCB changes the variant's BOM; never edit an old
  revision. Create a new variant-scoped revision (`hwb bom new-revision --variant <id> --reason ...`),
  link it in `eda/manifest.yaml` as `variants.<id>.schematic.bom_revision` / `pcb.bom_revision`, and
  review with `hwb bom diff`. See [docs/conventions/bom.md](docs/conventions/bom.md).
- **Git:** commit only your own files (explicit paths; never `git add -A` while another agent may have
  uncommitted work). Leave unrelated changes alone. Do not commit `dist/`, machine-local `.mcp.json`
  configs, or generated blobs unless asked.
- **Boundaries:** git files are source of truth; SQLite is optional derived; no in-app agent pipelines;
  human-only physical locks; three-layer grounding (datasheet pinout ≠ breakout map ≠ netlist) never
  collapses; do not import Three.js from `src/engine/compile/`. Architecture is enforced by
  `tests/architecture-boundaries.test.ts`.
- **Verify with tests/CLI rather than narration;** browser/preview only when the task asks for browser
  work or the user asks to see a mock/layout.

- **PCB design reviews & layouts include product/UX + placement rationale:** every PCB review/design pass must explicitly reason about product use and physical placement — pot/switch shaft orientation and shaft-center coordinates, knob/pair ergonomics and spacing, panel/faceplate alignment, jack/connector edge accessibility, standoff/stack-up height, assembly/hand-solder access, and status/debug visibility. If a placement or UX decision is uncertain or materially affects the result, stop and grill the user with focused numbered question rounds before generating the board.
- **Panel/faceplate stack-up + alignment gate (mandatory):** any faceplate/panel/enclosure front design must have a datasheet-backed stack-up proof for every through-panel/under-panel component (body height before bushing/shoulder, bushing/thread length + panel thickness/max + cutout tolerance, shaft/knob protrusion, jack/DC/LED/light-pipe/standoff heights) and exact stack arithmetic. Never shrink standoffs or holes by eyeballing a render. Also treat the front panel as a product surface: intentional symmetry/alignment around the centerline, matching control families, deliberate LED/button grouping and label clearance. Use the top faceplate render as a UX review artifact. Full checklist: [docs/conventions/panel-faceplate.md](docs/conventions/panel-faceplate.md).

## Commands

Run `npm run hwb -- --help` for the full CLI surface; `npm run --silent ops [--json]` prints the generated
MCP/CLI operation inventory (source: the registry in `src/harness/operations/`).

```bash
npm install
npm test                    # vitest suite (DOM workspace tests use happy-dom)
npm run typecheck           # src + scripts + tests
npm run build
npm run serve               # production server for dist/ + APIs (container CMD; docs/workbench/docker.md)
npm run format:check
npm run lvs -- circuits/breadboard-debug.yaml
npm run compile -- circuits/foo.yaml -o out.json
npm run hwb -- validate|context|status|prime <project-dir>
npm run hwb -- circuit list|read|write|lvs|compile ...
npm run hwb -- file read <path> --project <dir>   # project file read/write (sandboxed)
npm run hwb -- file write <path> --project <dir> --file <source>
npm run hwb -- project new <dir> --full [--schematic ... --pcb ... --git-policy ...]
npm run hwb -- parts [--json]
npm run hwb -- bom migrate|new-revision|diff|export|import ...
npm run hwb -- variant new --id <id> [--from <id>] [--copy-layout] --project <dir>
npm run hwb -- order attach <files...> --vendor <vendor> --bom-revision <rev> --project <dir>
npm run hwb -- bredbord audit|schematic plan|emit|explain|pcb plan|emit|export-sync ...
npm run hwb -- footprints check --variant <id> --project <dir>
npm run hwb -- pcb fab-check --variant <id> [--bundle <dir>] --project <dir>   # gate before any fab export/order
npm run hwb -- hea list|status|calc|template ...
npm run hwb -- adapter list|kicad-import ...
npm run hwb -- datasheet fetch|extract|normalize|check|template ...
npm run hwb -- models gaps [--project <dir>] [--json]
npm run hwb -- bench verify|sim probe --kind dcv|cont|... --red <net|REF.pin> [--black ...]
npm run hwb -- log decision|session --project <dir> ...
npm run hwb -- desk history|commit|restore|label --variant <id> --project <dir> ...
npm run mcp                 # stdio MCP for agents (config examples: .mcp.json.example / .cursor/mcp.json.example)
npm run dev                 # http://localhost:5173/ → /workspace/ (desk at /app/)
```

## Netlist YAML (breadborder syntax)

- Files in `circuits/*.yaml` (`30f`, `top+12`, parts, nets, optional `placement` / `wires`). Omit
  `placement`/`wires` to run the automatic solver; `npm run lvs` auto-places/routes and runs real
  geometry LVS. Declare `unconnected` explicitly (`PICO.*` wildcards supported).
- Part types: `pico-h`, `dip` (named desk DIP id or generic `pins: N`), `potentiometer`, `nmos-2n7000`,
  `lm78l05`, `b0505s`, `tlp-optocoupler`, `lcd-1602`, `7seg-cc`/`7seg-ca` (+ `color`), `bargraph`,
  `button`, `slide-switch`, `push-switch`, `dip-switch-4/8`, `nano`, `power`, `resistor`,
  `cap-ceramic`, `cap-electrolytic`, `led-5mm`, `diode`, off-board `jack-*`/`din5`; run `hwb parts`
  for the live list. Compile rejects YAML parts that map to a missing desk def.
- Pico compiles to desk `def: pico` and runs real firmware: MicroPython in `part.data` (inspector
  editor + serial output) or a session `.uf2`. `usbPower: false` disables USB power so an external
  5 V supply on VBUS runs it.

## Agent surface (MCP + CLI)

- **One operation registry** in `src/harness/operations/` declares each operation's description,
  input schema, annotations, safe-path/auto-log rules and handler; `scripts/hwb.ts` and
  `scripts/hwb-mcp.ts` are thin adapters. Generated inventory: [docs/workbench/mcp-tools.md](docs/workbench/mcp-tools.md)
  (regenerate with `npm run --silent ops > docs/workbench/mcp-tools.md`).
- Every MCP tool returns `structuredContent` (`{ ok, ...payload }`) plus text; `json: true` where
  supported returns pretty JSON. Mutating project writes auto-log one schema-valid `tool.run` event
  to `<project>/events/tool.jsonl` (inputs, artifact paths + sha256, exit); dry-runs and read-only
  calls do not log; repo-level circuit tools have no linked project event stream; `hwb log`/`hwb_log`
  append decisions/session events and never self-log a tool event.
- **Project authoring tools:** `hwb_project_file_read` / `hwb_project_file_write`
  (`hwb file read|write`) cover `spec/**/*.md`, `notes/notes.md`, `reports/debug-scenarios/*.yaml`
  and variant netlists under `circuits/*.yaml` (desk-pinned layouts preserved unless `layoutReset`).
  `hwb_context` includes spec contents/excerpts, notes, comments/doc locks, circuits and scenario
  progress so a cold agent can resume. `hwb_sim_probe` (`hwb sim probe`) gives an advisory headless
  DC/continuity/ohm probe using the simulator/net rules (never physical truth).
- Human-only physical-fact locks/gates are **not** exposed as MCP writes; locks are human-UI/API only.
  `hwb_validate` stays read-only; resources `bredbord://agents` and the example netlist remain.

## Repo specifics worth knowing

- **URLs:** all route/page/API URL parsing/building lives in `src/shared/urls.ts`
  ([docs/workbench/urls.md](docs/workbench/urls.md)); dev workspace `/workspace/?page=...`,
  desk `/app/?...`.
- **Workspace frontend (implemented):** `/workspace/` project shell + pure Bredbord embed + Bench page;
  files are the source of truth ([workspace-frontend.md](docs/workbench/workspace-frontend.md),
  [workspace-files.md](docs/conventions/workspace-files.md), [desk-bridge.md](docs/workbench/desk-bridge.md)).
  Notes `notes/notes.md` + `assets/notes/`; specs/comments/doc-locks/decisions/bench events; workspace
  settings in gitignored `.hwb/workspace-settings.json` (project roots, adapters, git policy,
  verification mode, author `actor`, strictness, local toolchain paths, desk history retention).
- **Desk persistence + history:** variant desk autosaves `placement`/`wires` into
  `circuits/<variant>.yaml` (`meta.layout: desk`) and the full desk into `circuits/<variant>.desk.json`;
  every change is a version in `.hwb/desk-history/<variant>/` (History drawer, live SSE, Ctrl+Z undo).
  Agents editing a desk-pinned YAML change `parts`/`nets` only and sign with `hwb desk commit`.
- **EasyEDA Pro CLI hard rule:** never launch the EasyEDA binary/CLI from a sandboxed shell; always
  run `node scripts/easyeda-cli.mjs <args...>` with full filesystem access, absolute forward-slash
  paths, `open --path <abs> --headless true`, and close sessions after use. Executable E2 fallback
  recipes live in `docs/workbench/easyeda-invoke/` (see its README).
- **Adding/replacing a component:** follow [pico-option-c-case-study.md](docs/workbench/pico-option-c-case-study.md)
  and update footprint (`src/engine/compile/layout/parts-catalog.ts`), YAML intent
  (`src/engine/compile/intent/parts-from-spec.ts`), desk registry/catalog
  (`src/engine/compile/catalog/registry.ts`, `src/engine/parts.ts`), then prove with YAML → `npm run lvs`.
- **Work tracking:** roadmap + `docs/plans/`; no issue tracker, no triage/wayfinder labels. Bench
  checklists are `reports/debug-scenarios/<id>.yaml` only. HEA wrapper skill is
  `.agents/skills/hardware-engineering-assistant/SKILL.md`.
