# Hardware Workbench — agent notes

Fork of [bredbord](https://github.com/qs-1/bredbord) with a **YAML netlist → layout → LVS** pipeline
under `src/engine/compile/` and a 3D breadboard desk.

## Read first (don't ask the user to re-explain the project)

1. **[docs/workbench/PROJECT-BRIEF.md](docs/workbench/PROJECT-BRIEF.md)** — cold-start brief: what
   we are building, workspaces, division of work, canonical doc map, locked principles, current state.
2. **[docs/plans/2026-12-18-proof-then-product-roadmap.md](docs/plans/2026-12-18-proof-then-product-roadmap.md)**
   — **current snapshot + execution order (PROOF first, then PRODUCT), decision gates (DS-1/2/3),
   park guardrails**. Read before choosing work or planning a session; update its §1 snapshot when
   the state changes.
3. [GLOSSARY.md](GLOSSARY.md) — shared vocabulary (HWB, harness, visualizer, gates, locks, PROOF, demo-pedal).
4. [ARCHITECTURE.md](ARCHITECTURE.md) — repository layout and dependency rules.
5. Product canon in `docs/workbench/`:
   - [00-global-architecture.md](docs/workbench/00-global-architecture.md)
   - [product-definition.md](docs/workbench/product-definition.md)
   - [catalog-review-v1.md](docs/workbench/catalog-review-v1.md) (PO-signed tags: PROOF / PRODUCT / LATER / OUT)
   - [verification-flow-options.md](docs/workbench/verification-flow-options.md)
   - [roleplay-delay-pedal-session.md](docs/workbench/roleplay-delay-pedal-session.md)
   - [bredbord-fork-trim-list.md](docs/workbench/bredbord-fork-trim-list.md)
6. Brainstorms and plans: `docs/brainstorms/`, `docs/plans/` (check the roadmap first; older plans
   are historical). UI shell mocks live in `docs/workbench/mock/`.
7. Hardware project conventions: [docs/conventions/README.md](docs/conventions/README.md).
   Agent routing / skills / issue tracker: [docs/agents/agent-routing.md](docs/agents/agent-routing.md),
   [docs/agents/domain.md](docs/agents/domain.md), [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md).
   - [docs/conventions/hea.md](docs/conventions/hea.md) — HEA reference audit workflow, report paths
     (`reports/hea/<variant>-electrical-audit.md`, `reports/hea/<variant>-dfm-report.md`), rules and
     CLI/MCP commands.
8. Research (`docs/workbench/research/`) is benchmark input — non-normative unless cited by an ADR,
   catalog review, or product doc.

## Current state (snapshot 2026-12-18 15:29 CET — see roadmap §1)

- **HWB v1 PROOF VALIDATED (2026-12-18 09:56 CET):** roadmap **W1.3–W1.7** landed in order
  — DS-3 Option B lock↔circuit validate gate + tests; EasyEDA proof-only schematic verified (28
  symbols, 83 net labels/25 nets, JLCEDA netlist-export parity exact, schematic DRC 0 errors/1
  expected warning, live `CLK_O` explain with PT2399 p.3 citation); proof-only PCB routed 2-layer
  101.6×58.42 mm (28 footprints, 215 copper segments, DRC clean) with hashed Gerber/pick-place/DRC
  artifacts + JLC fab CSV from BOM rev D; real DigiKey CSV from BOM rev D + normalized SBOM
  (`bom/sbom`, 0 unresolved refs, warnings) + seeded order mapping `matched` + refreshed audit
  (`seeded:false`, BOM rev D) + TL072CP circuit/mirror sync + desk/bench-panel verification;
  `eda.git_policy: track`, `eda/demo-pedal/` committed, tag `hwb/proof/v1`. **PO closed G2 human
  lock** (`locks/u2-pt2399.yaml` = `status: locked`, `locked_by: human`, `locked_at:
  2026-12-18T08:56:23Z`; audit `PINOUT_HUMAN_LOCKED`; validate 0/0) — all PROOF rows are live or
  PO-waived and **HWB v1 PROOF is VALIDATED**. Phase 2 progress: **P2.1 CLI parity**, **P2.2 schemas + stale-lock/circuit validation depth**, **P2.3 MCP project workflow tools + skills/docs/template**, **P2.5 generic KiCad/SKiDL import-only adapter**, **P2.6 Clocker reference lane + TLP2355 grounding fixture** landed. **P2.4:** direction A-refined real workspace frontend implemented (`/workspace/`, pure Bredbord + separate Bench debug page, fullscreen, three.js debug bridge, file/API contracts); see `docs/workbench/workspace-frontend.md`. P2.7 LATER/OUT not started.
- **PO decisions recorded (2026-12-18):** DS-1 proof-only `prototype-v1.yaml` topology for
  demo-pedal PROOF (production pedal topology deferred to PRODUCT/rev-2); DS-2(a) live physical
  order/bench waived with real DigiKey export/SBOM work done; DS-2(b) `eda.git_policy: track` for
  tagged PROOF snapshot; DS-2(c) rev-2 tap-tempo confirmed; DS-3 Option B minimal lock↔circuit
  validation check implemented. Recorded in `~/hardware-projects/demo-pedal/decisions/log.jsonl`;
  seeds/waivers stay explicit.
- **Execution order:** [docs/plans/2026-12-18-proof-then-product-roadmap.md](docs/plans/2026-12-18-proof-then-product-roadmap.md)
  is the live snapshot + order: **demo-pedal PROOF validated (G2 closed); Phase 2 landed P2.1/P2.2/P2.3/P2.5/P2.6**.
  Visualizer direction A-refined is implemented in the real `/workspace/` frontend (P2.4).
- **Product canon** is `docs/workbench/` (2026-12-18 synthesis + signed catalog review). Older
  brainstorms under `~/code/micro/clocker/docs/brainstorms/` are background; newer canon supersedes
  their DB/ops/Compare-wall model (files-first source of truth, optional SQLite, lock UI not Compare).
- **Visualizer / frontend rework:** all 10 items from
  [docs/plans/2026-12-19-visualizer-rework-10-items.md](docs/plans/2026-12-19-visualizer-rework-10-items.md)
  landed — fork trim, project registry + `project ▸ variant` context bar, docs drawer, human lock UI
  + evidence, bench checklist events, pin-trace edge cases, current-flow dots. The point multimeter
  item was removed after PO review (existing physical multimeter covers two-point probing). A fuller
  **design-lab mock suite** lives in `docs/workbench/mock/` (multi-page experience prototype +
  5 shell directions A–E + feedback overlay; see `DESIGN-BRIEF.md`). Direction A-refined is
  validated (mock v3); real workspace frontend implemented in `/workspace/` (P2.4, see `workspace-frontend.md`).
- **Pico full emulation (option c) landed:** real RP2040 emulation via `rp2040-wasm@0.1.2`
  (`src/engine/sim/pico/`, `src/app/pico/host.ts`): MicroPython `main.py` from the inspector
  textarea, bundled `public/pico/micropython.uf2`, user-loaded `.uf2` (session only), real GPIO,
  ADC, serial, overvoltage checks and per-part `usbPower` (default USB; `false` = external 5 V on
  VBUS). Static option-a `sim.pins` plumbing is gone. TFT/amp/Doom extras were not ported.
- **Harness + demo-pedal delay-pedal example:** PROOF validated (G2 closed); Phase 2 P2.1 CLI parity,
  P2.2 schemas + stale-lock/circuit validation depth, P2.3 MCP writable project workflow tools + skills/docs,
  P2.5 generic KiCad/SKiDL import-only adapter, P2.6 Clocker reference lane + TLP2355 fixture landed
  (Clocker commits `ead4958`/`8272272`/`5bfa519`). Post-P2 audit remediation landed: MCP/CLI
  path sandbox, audit immutability + procurement warning, lock evidence digest binding, validation/
  schema/order depth, vendor CSV order mapping, engine sim models + current-flow cache, human-lock
  dev token channel; benchmark follow-ups landed: content-addressed lock hashes + `events/locks.jsonl`,
  auto tool logging + `hwb log`, bench debug scenarios (`reports/debug-scenarios/*.yaml`, probes/instrument/`expect`) + simulator cross-check (legacy `reports/bench-checklist-*.md` removed), datasheet pin-table
  extraction + quote evidence, 3D/sim model-gap audit + `hardware-3d-model` skill + demo-pedal 1590B
  GLB asset, fuller audit codes; `hwb/proof/v1` re-pointed to final snapshot `d43b344` (demo-pedal).
  BOM rev D is procurement-draft
  (`BOM_PROCUREMENT_UNVERIFIED` audit warning). Do not duplicate or revert another lane's work.
- **Build medium + extra BOM/module conventions (2026-12-18):** optional `hwb.yaml`
  `build_medium: breadboard|perfboard|pcb` (`hwb project new --build-medium`, MCP, kickoff Q7,
  audit `BUILD_MEDIUM`/`BUILD_MEDIUM_UNSET`); labeled BOM extras (`kind` breakout/module/socket/
  header/board/mechanical/consumable, `needed_qty`, `order_qty`, `pack_size`, `used_by`/`for_ref`,
  `included_on`, `note`, `BOM_ITEM_*`/`BOM_PACK_QTY_SHORT`/`BOM_BREAKOUT_ON_PCB`, audit
  `BOM_EXTRA_LABELED`); optional `modules/<id>.yaml` breakout/module records (`MODULE_*`,
  `docs/conventions/modules.md`). Clocker ref updated: `build_medium: perfboard`, BOM rev
  `2026-12-18-b`, `modules/bob-13655.yaml`. Tests: `tests/harness-bom-extras.test.ts`.
- **Future / background:** upstream Pico TFT/amp/Doom extras (not ported), SQLite index (LATER),
  in-app agent pipelines (OUT), custom mesh pipeline (OUT), Flux MCP (OUT).

## How we work here (agentic norms)

- Read the **roadmap** + brief + relevant canon before touching code. Follow its order and park
  guardrails; run a short **decision session only when an item has a real product/technical fork**
  (DS tables in the roadmap). If the item is clear, execute directly — do not force a brainstorm.
- Read the brief + the relevant plan/doc before touching code; the user should not need to repeat
  context. Work plan items **one by one without re-asking** when docs/plans answer the question; ask
  only when a missing user decision would materially change the result.
- **Kickoff questions for a new hardware idea:** use
  [docs/conventions/kickoff-questionnaire.md](docs/conventions/kickoff-questionnaire.md) — 5–6
  questions per round, QCM tables with pros/cons and example links, recommended default with reason,
  no emojis or text walls; log answers as decisions and update spec docs (never invent answers).
- **Design first when visual:** for shell/UI changes, propose or update static HTML mocks under
  `docs/workbench/mock/` before editing `ui.ts`; offer layouts/mocks for the user to choose.
- **Trim only what the plan says is safe** ([trim list](docs/workbench/bredbord-fork-trim-list.md)):
  upstream community/phone/gallery/account leftovers are removed/demoted; workspace is an export
  target, not source of truth; keep engine/compile/3D/sim/instruments.
- **When an item is done:** update the plan checklist/evidence and `PROJECT-BRIEF.md` / this file if the
  current state changed; run `npm run typecheck` and `npm test` (plus `npm run build` / `npm run lvs`
  when relevant); update docs for behavior/contract changes.
- **HEA is the reference (schematic + PCB review):** load the vendored HEA skills under
  `docs/workbench/hea/skills/`, follow their methodology/templates, run the HEA audit, fix or
  explicitly waive every finding with a reason, and rerun until clean or PO-waived. Save reports in
  `reports/hea/`; use `hwb hea status|list|calc|template` / MCP `hwb_hea_status|hwb_hea_calc`.
  HEA is advisory and never promotes to human locks; verify datasheets/vendor facts. See
  [docs/conventions/hea.md](docs/conventions/hea.md).
- **Footprint reporting rule:** whenever reporting custom / verify / online / missing footprints,
  use **Markdown bullet points** — one bullet per footprint group/ref (`refs — footprint — status —
  required action`) — never prose or semicolon lists. See
  [docs/conventions/footprints.md](docs/conventions/footprints.md).
- **BOM ↔ PCB variant rule:** designing/editing a PCB changes the variant's BOM; never edit an old
  revision. Create a new variant-scoped revision (`hwb bom new-revision --variant <id> --reason ...`),
  link it in `eda/manifest.yaml` as `variants.<id>.schematic.bom_revision` / `pcb.bom_revision`, and
  review with `hwb bom diff`. See [docs/conventions/bom.md](docs/conventions/bom.md).
- **Git:** commit only your own files (explicit paths, never `git add -A` while another agent may have
  uncommitted work). Leave unrelated changes alone. Do not commit `dist/` or generated blobs unless asked.
- **Boundaries:** git files are the source of truth; SQLite is optional derived; no in-app agent
  pipelines; human-only locks; three-layer grounding (datasheet pinout ≠ breakout map ≠ netlist) never
  collapses; do not import Three.js from `src/engine/compile/`.
- Verify with tests/CLI rather than narration; browser/preview only when the task asks for browser work
  or the user asks to see a mock/layout.

## Commands

```bash
npm install
npm test                    # vitest suite
npm run typecheck
npm run build
npm run lvs -- circuits/breadboard-debug.yaml
npm run compile -- circuits/foo.yaml -o out.json
npm run hwb -- validate ~/hardware-projects/demo-pedal   # project conventions check
npm run hwb -- context ~/hardware-projects/demo-pedal    # cold-agent resume pack
npm run hwb -- status ~/hardware-projects/demo-pedal     # gates / needs-you / next
npm run hwb -- prime ~/hardware-projects/demo-pedal      # skills + project state primer
npm run hwb -- project new <dir> --full [--schematic ... --pcb ... --git-policy ...]  # scaffold from template (Scene-1 specs, empty decision log)
npm run hwb -- parts [--json]                 # supported YAML part types + desk palette + sim-model availability
npm run hwb -- variant new --id <variant-id> [--from <variant-id>] [--copy-layout] --project <dir>
npm run hwb -- bom migrate [--variant <id>] --project <dir>
npm run hwb -- bom new-revision --reason "..." [--variant <id>] --project <dir>
npm run hwb -- bom export --vendor digikey --revision <rev> [--variant <id>] --project <dir>
npm run hwb -- bom import --file <csv|json> --reason "..." --project <dir> [--dry-run]
npm run hwb -- order attach <files...> --vendor <vendor> --bom-revision <rev> --project <dir>
npm run hwb -- bredbord audit --project <dir> [--dry-run] [--json]
npm run hwb -- schematic plan|emit|explain --project <dir>
npm run hwb -- pcb plan|emit|export-sync --project <dir>   # Scene 6 readiness + fab export ingest
npm run hwb -- footprints check --variant <id> --project <dir>  # per-EDA footprint readiness table
npm run hwb -- hea list|status [--variant <id>] --project <dir> [--json]  # HEA catalog + report status
npm run hwb -- hea calc <ampacity|cpwg|thermal-tj> [flags]  # deterministic HEA calculators
npm run hwb -- hea template <electrical-audit|dfm-report>   # print audit templates
npm run hwb -- adapter list
npm run hwb -- adapter kicad-import --file <net> [--mapping <json>] [--out <yaml>]
npm run hwb -- datasheet fetch <mpn> --url <url>|--file <path> [--project <dir>]
npm run hwb -- datasheet extract <mpn> [--pages 1,3] [--dry-run] [--project <dir>]
npm run hwb -- models gaps [--project <dir>] [--json]
npm run hwb -- bench verify [--project <dir>] [--json]
npm run hwb -- log decision|session --project <dir> ...
npm run hwb -- desk history|commit|restore|label --variant <id> --project <dir> ...  # desk version history
npm run mcp                                   # stdio MCP for agents
npm run dev                                   # http://localhost:5173/ → /workspace/ (desk at /app/)
```

## Netlist YAML (breadborder syntax)

- Files in `circuits/*.yaml` (`30f`, `top+12`, parts, nets, optional `placement` / `wires`).
- YAML part types: `pico-h`, `dip` (named desk DIP id, e.g. `NE555`, `74LS161`, or generic `pins: N`), `potentiometer`, `nmos-2n7000`, `lm78l05`, `b0505s`, `tlp-optocoupler`, `lcd-1602`, `7seg-cc`/`7seg-ca` (+ `color`), `bargraph`, `button`, `slide-switch`, `push-switch`, `dip-switch-4/8`, `nano`, `power`, `resistor`, `cap-ceramic`, `cap-electrolytic`, `led-5mm`, `diode`, off-board `jack-*`/`din5`; run `hwb parts` for the live list. Compile rejects YAML parts that map to a missing desk def.
- `npm run lvs` on netlist-only YAML now auto-places/routes and runs real geometry LVS (not lint-only).
- Omit `placement` and `wires` to run the automatic solver (`breadboard-debug.netlist.yaml`).
- Declare `unconnected` explicitly (`PICO.*` wildcards supported).
- Pico compiles to desk `def: pico` and runs real firmware: MicroPython saved from the inspector
  (the Pico card has an editor + serial output) or a `.uf2` loaded for the session. MicroPython code
  lives in `part.data`; `usbPower: false` on the part disables USB power so an external 5 V supply
  on VBUS runs it (its 3V3 output still regulates).

## Agent surface (MCP + CLI)

Headless pipeline: `compileFromYaml` / `lvsFromYaml` in `src/engine/compile/pipeline.ts` (no Three.js);
the desk uses the same path via `UI.importYamlText`.
MCP tools (36): circuit tools `circuits_list`, `circuit_read`, `circuit_write` (refuses to drop a
desk-pinned layout unless `layoutReset`), `netlist_lvs`,
`netlist_compile` (optional `deskJsonPath` under `circuits/` or `agent-out/`), read/analyze
`hwb_parts`, `hwb_validate`, `hwb_status`, `hwb_context`, `hwb_prime`, `hwb_bom_diff`,
`hwb_schematic_*`, `hwb_pcb_plan/emit/export_sync`, `hwb_footprints_check`, `hwb_hea_status`, `hwb_hea_calc`, `hwb_adapter_*`, `hwb_model_gaps`, `hwb_bench_verify`, `hwb_desk_history`, plus writable
project workflow tools (`hwb_variant_new`, `hwb_bom_*`, `hwb_order_attach`, `hwb_bredbord_audit`, `hwb_adapter_kicad_import`,
`hwb_datasheet_fetch/extract`, `hwb_project_new`, `hwb_log`, `hwb_desk_commit`); human-only locks/gates are not exposed as MCP writes; resources `bredbord://agents`.

**BOM revisions are variant-scoped (`bom/variants/<variant>/current.yaml` + `versions/`, exports under `bom/variants/<variant>/exports/`):** legacy project-global `bom/current.yaml` + `bom/versions/` migrate lazily on BOM read/write/validate (or `hwb bom migrate`); workspace topbar has `+ New variant`, BOM page has `New revision` + `Import supplier BOM…`; `POST /bom-revision` and `POST /variants` are token-protected; orders carry `variant` + `bom_revision`.

**Desk persistence + version history (implemented, `docs/workbench/desk-persistence.md`):** nothing is
kept in the browser. A project variant desk autosaves its layout into `circuits/<variant>.yaml`
(`placement`/`wires`, `meta.layout: desk`; the netlist only changes via **Update netlist from desk**)
and the whole desk into `circuits/<variant>.desk.json`; every change (desk `human`, `agent`,
`external` file edit, `restore`) is a version in `.hwb/desk-history/<variant>/` with a History drawer
(preview / restore / name) and live SSE updates (Ctrl+Z undoes an agent change). Agents editing a
desk-pinned YAML change `parts`/`nets` only (reconcile places new parts around the human layout) and
sign with `hwb desk commit` / `hwb_desk_commit`. Non-project desks are scratch circuits (file Save).

**URLs:** all route/page/API URL parsing + building lives in `src/shared/urls.ts` (contract: `docs/workbench/urls.md`); canonical desk params `?project=&variant=&embed=&panel=`, one-shot `?circuit=|open=|example=|netlist=|desk=|new`, legacy `board=` folded to `variant=`.
**Dev desk:** Menu → **Circuit library** reads `circuits/library.yaml`; deep link
`http://localhost:5173/app/?circuit=clocker/clocker-breadboard-2x830`.
**Workspace frontend (implemented):** `/workspace/?page=home&project=demo-pedal&variant=prototype-v1` — project shell/pages, pure fullscreen Bredbord (`/app/?...&embed=breadboard`), Bench debug page with agent scenarios + live desk bridge (`embed=bench`), file-backed spec edits/comments/doc-lock/decisions/debug scenarios (`docs/conventions/workspace-files.md`, `docs/workbench/workspace-frontend.md`, `docs/workbench/desk-bridge.md`). **Schematic page** shows the engine-drawn SVG schematic from the selected variant YAML (sheet tabs, zoom/pan, net highlight), a real local `Emit` (`POST /api/workspace/projects/:id/schematic-emit` → `reports/schematic/<variant>-schematic.pdf`), `Download PDF`, and an agent-owned EDA handoff prompt (browser never drives EasyEDA); details collapsed under Handoff & files.
**Project notes & images (implemented):** one notebook `notes/notes.md` + pasted/dropped images under `assets/notes/` (`POST /api/workspace/projects/:id/assets`), persistent Notes side panel (docked normal pages, overlay on Bredbord/Bench; topbar Notes or `N`), spec markdown Edit/Preview + paste, comment images, bench step photo attachments (`images` on `events/bench.jsonl`).
**Workspace settings:** `.hwb/workspace-settings.json` (gitignored) stores project roots (folders scanned for `hwb.yaml` projects), default adapters + EDA git policy, verification mode, default variant name, author name (`actor` on human events; `by` stays `human|agent|tool`), gate strictness (`strict` = validate warnings errors + draft locks blocked), local toolchain paths (`pdftotext`/`easyedaCli`/`kicadCli`/`skidlPython`, with detection status + install help), and desk history retention (defaults 100 versions / 90 days, `0` = unlimited); workspace **Settings** page edits them with autosave (project roots as add/remove rows with a token-protected folder-picker API `/api/workspace/fs`; verification/strictness as selectable cards; toolchain paths pre-filled from detection — SKiDL venvs under project roots + KiCad app bundles — with install help; Reset requires a second confirming click) and **New project** prefills/overrides them with the same folder picker/cards/explanation (UI + API); the sidebar keeps the Workspace nav (All projects / New project / Settings) visible on project pages, scaffold writes the starter `circuits/<variant>.yaml` + `verification.mode` decision.
**Linked hardware projects:** `/api/projects` discovers `hwb.yaml` projects under project roots from
`HWB_PROJECT_ROOTS` (env override), else **Settings → Project roots** (`.hwb/workspace-settings.json`), else
`~/hardware-projects`; deep link `?project=<project-id>&variant=<variant-id>`. The `project ▸ variant` bar
opens **Docs** (read-only docs drawer, human lock/unlock, stale hash detection) and **Bench**
(selection context, checklist, human results appended to `events/bench.jsonl`). The Pico card in
the inspector exposes power source (USB / external 5 V), MicroPython code, serial output and `.uf2`
loading.
**Design mocks:** `docs/workbench/mock/` is historical design documentation only (tested static
files); the dev server redirects mock `.html` URLs to the real `/workspace/` routes so old bookmarks
never land on stale mocks. Root `/` routes to `/workspace/` — the desk lives at `/app/` and is
embedded via `?embed=breadboard|bench`.
**EasyEDA Pro CLI (hard rule):** never launch the EasyEDA binary/CLI from a sandboxed (workspace-write) shell — it must write `~/Documents/EasyEDA-Pro/` and `~/.config/EasyEDA-Pro/`, otherwise Electron pops "File Permission Denied". Always run `node scripts/easyeda-cli.mjs <args...>` with full filesystem access; it preflights user-data writability, refuses before launch, and strips `ELECTRON_RUN_AS_NODE`/`LCEDA_RUN_AS_NODE`. Use absolute forward-slash paths, `open --path <abs> --headless true`, and close sessions after use.
**Desk tools:** Wire menu → **Current flow** animates Laplacian wire currents above 1 µA; the
existing physical multimeter handles two-point probing. `?panel=docs` opens the docs drawer after load.
**Workspace menu:** **Export to workspace…** / **Open workspace** writes `agent-out/<slug>.breadboard.json`
via `/api/workspaces` (export only; local mirror in preview builds).

## Adding or replacing a component

**Missing component in bredbord?** Start with the worked example:
[docs/workbench/pico-option-c-case-study.md](docs/workbench/pico-option-c-case-study.md) — when to
stop at footprint/static/scripted modelling, how the real Pico (option c) was ported, and how MCU
power was made explicit. Then follow the compile steps:

1. Footprint in `src/engine/compile/layout/parts-catalog.ts` (rigid/flexible).
2. YAML type handling in `src/engine/compile/intent/parts-from-spec.ts`.
3. Bredbord `def` mapping in `src/engine/compile/catalog/registry.ts`; add `PartDef` in `src/engine/parts.ts` if missing.
4. Test: load YAML → `npm run lvs` clean.

Clocker-specific notes: `catalog/extensions/clocker/`.

## Architecture

- **Intent:** YAML
- **Layout IR:** `Circuit` in `compile/layout/types.ts` (solver + LVS)
- **Emit:** `CircuitDoc` for the bredbord desk (`compile/emit/`, hole names `f30` not `30f`)

Do not import Three.js from `src/engine/compile/`.

## Agent skills & issue tracker

- **HEA (Hardware Engineering Assistant):** vendored snapshot under [docs/workbench/hea/](docs/workbench/hea/) (MIT, 11 audit/DFM/isolation/testability skills + 2 report templates + 3 deterministic calculators) with wrapper skill `.cursor/skills/hardware-engineering-assistant/SKILL.md`; **HEA is the reference** for schematic/PCB pre-layout and pre-fab review. Run it via `hwb hea ...` / MCP `hwb_hea_status` / `hwb_hea_calc`, iterate on findings, and save reports under `reports/hea/`; advisory only, verify datasheets/vendor facts, never promote to human locks. See [docs/conventions/hea.md](docs/conventions/hea.md).
- **GitHub Issues** on [saint-james-fr/hardware-workbench](https://github.com/saint-james-fr/hardware-workbench)
  (`gh issue …`); see `docs/agents/issue-tracker.md`. Local `.scratch/` is deprecated.
- Triage labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix` — see
  `docs/agents/triage-labels.md`.
- Bench checklists are `reports/debug-scenarios/<id>.yaml` only (schema: `docs/conventions/workspace-files.md`, semantics/validation: `docs/conventions/bench-checklist.md`); skills `hardware-workbench` and `bredbord-visualization` carry the exact paths and multimeter `instrument.mode` contract.
- Cursor skill for MCP + dev URLs + schematic/breadboard viz: `.cursor/skills/bredbord-visualization/SKILL.md`.
