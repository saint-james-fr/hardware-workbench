---
title: PROOF then PRODUCT — state snapshot & roadmap
type: roadmap
status: active
date: 2026-12-18
audience: product owner + every agent session
---

# PROOF then PRODUCT — snapshot & roadmap

**Purpose:** this is the **execution order** and the **live state snapshot** for Hardware Workbench
now that product canon and the v1 catalog are signed. It does not replace canon; it tells every
agent what to do next, what must be decided first, and how to tell whether work is following the
strategy. Update **§1 Snapshot** at the end of each work session; keep evidence truth in
the proof ledger.

**One-line direction:** finish the **demo-pedal PROOF** (live evidence, not seeds) before adding
more PRODUCT features. Visualizer breadth is already ahead of PROOF; park new features until PROOF
closes or the PO explicitly reorders.

---

## 0. Doc precedence (why things felt confusing)

Read in this order when two documents disagree:

| Rank | Document | Role |
| --- | --- | --- |
| 1 | [docs/plans/2026-12-18-proof-then-product-roadmap.md](./2026-12-18-proof-then-product-roadmap.md) (this file) | **What to do now**, in what order, and which decisions gate it. Living snapshot. |
| 2 | [catalog-review-v1.md](../workbench/catalog-review-v1.md) + the adapter decision | Tag truth (`PROOF` / `PRODUCT` / `LATER` / `OUT`) and demo-pedal adapter decision. Frozen unless PO changes it. |
| 3 | [docs/conventions/](../conventions/README.md) | Normative project-tree, BOM, JSONL, lock, EDA, benchmark shapes. |
| 4 | [product-definition.md](../workbench/product-definition.md), [00-global-architecture.md](../workbench/00-global-architecture.md), [roleplay-delay-pedal-session.md](../workbench/roleplay-delay-pedal-session.md) | What the product is and the validation story — **not** a sequence. |
| 5 | the proof ledger | **Evidence truth**: each PROOF row is `live`, `implemented`, `seeded`, `partial`, or `open`. A `seeded` row is not validation. |
| 6 | [PROJECT-BRIEF.md](../workbench/PROJECT-BRIEF.md), [AGENTS.md](../../AGENTS.md), [GLOSSARY.md](../../GLOSSARY.md), [agent-routing.md](../agents/agent-routing.md) | Cold-start context and pointers. |
| — | Older brainstorms (Clocker `docs/brainstorms/2026-12-17-*`), research lanes under `docs/workbench/research/`, archived plans | Background only. Several older Clocker brainstorms describe a DB/ops/Compare-wall model that newer canon replaced with **files-first source of truth**, optional derived SQLite, and **lock/unlock + evidence popover** (not a permanent Compare wall). |

**Rule:** if two docs conflict, follow the higher rank and log the conflict/fix in the same commit.
Do not create a new brainstorm when the answer already exists in ranks 1–5.

---

## 1. Snapshot — 2026-12-18 09:56 CET (HWB v1 PROOF VALIDATED; G2 closed by PO)

> **Latest — 2027-01-01 full code review and its fixes (asked by the PO, branch `review-fixes`):** 242 findings. Fixed first:
> desk edits that could be lost, LVS repairing a file before checking it, bad PCB exports shown as good, drafts lost on a page
> change, files reachable outside their project. Removed: the Bench panel of the desk, the Docs drawer (only Locks is left),
> `hwb bom migrate`, the SKiDL interpreter setting, the Pico worker mode. An agent asks before it edits a frozen doc, and a
> decision it records for a person carries `via: agent`. Not done on purpose: the 3-board Clocker perfboard is not regenerated,
> and CI does not run the enclosure geometry test.
>
> **Latest — 2026-12-27 redesign of the workspace pages (asked by the PO, branch `ui-redesign`):** the same page header, menus,
> tabs, sizes and icons on every page; shorter texts; repeated cards, buttons and chips removed; a project menu in the sidebar;
> long lists show their first rows; the phone layout works. Tests that only searched the source for words are gone. Checked in
> the browser in both themes and at 1280, 820 and 390 px wide; the PO has not reviewed it yet.
>
> **Latest — 2026-12-27 optional 3D-printed enclosures (asked by the PO):** new adapter `enclosure: none | build123d`, one spec per
> variant, `hwb enclosure status|build|check` (CLI and MCP), skill `hardware-enclosure`, an Enclosure page
> ([enclosure.md](../conventions/enclosure.md)). First part: a tray for Clocker v2.6 with its faceplate as the lid. The printer is
> simulated: nothing has been printed, and the plug sizes are assumptions.
>
> **Latest — 2026-12-27 Gerbers in 3D and dark theme (asked by the PO):** the PCB & fab page shows the variant's Gerber zips in a
> bundled, unmodified copy of VisualGerber (`public/gerber-viewer/`, MIT, works offline). A button in the
> top bar switches the app, the desk and the viewer between light and dark. Checked in the browser with both
> Clocker v2.5 zips, in both themes; the PO has not reviewed the look yet.
>
> **Latest — 2026-12-25 routes, production server and UX pass (branch `repo-audit-cleanup`):** the application
> is at `/app/` and the 3D desk at `/desk/`; old `/workspace/` and desk links redirect
> ([urls.md](../workbench/urls.md)). `npm run serve` stays: it runs the built app and its file APIs without a dev
> server; it has no login, so other computers reach it through a tunnel, a VPN or a proxy with a login
> ([docker.md](../workbench/docker.md)). The desk now checks the wiring on screen, not only the saved file,
> shows each wiring error on the board when it is picked, and asks before it drops unsaved work. All pages share one navigation, dialog, focus style and long-text rule.
> Open: bench instrument steps add "Desk details" versions to History; the server does not check the Host header.
>
> **Latest — 2026-12-25 repository audit (branch `repo-audit-cleanup`):** dead code, broken phone tooling and
> duplicated helpers removed; dependencies updated (`npm audit` clean); harness writers no longer edit the
> shared file cache, which could report a lock that was never saved; the dev-server APIs share one token and
> request helper; agent instructions rewritten with one home per rule. Unused bredbord code removed
> (standalone embed pages, phone layout, in-desk schematic, examples, media, account styles):
> [trim list](../workbench/bredbord-fork-trim-list.md). The workspace, harness and MCP are unchanged.
>
> **Latest — 2026-12-23 fab-check gate and escape analysis landed:** an independent
> review of a Clocker SMD bundle that had passed ERC, DRC, parity, coverage and HEA found four blockers
> (floating ground pin, pad-1 CPL positions, reversed jack, off-axis pot). New fail-closed
> `hwb pcb fab-check` / `hwb_pcb_fab_check` compares KiCad boards and order bundles with datasheet facts in
> `spec/fab-constraints/<variant>.yaml`; `pcb export-sync` refuses fab files while it fails. Per-variant
> footprint groups, a JLC library recipe for CPL rotations, an independent-review rule, and updated skills
> and conventions. Also fixed: stale hashes after a second `export-sync`, and EasyEDA recipes that
> `invoke` could not run. Cause and remaining gaps:
> [2026-12-23-fab-escape-analysis.md](./2026-12-23-fab-escape-analysis.md). Not covered: EasyEDA boards.
>
> **Latest — 2026-12-22 workspace page-load performance pass landed:** isolated worktree profiling
> against real projects (clocker ~494 MB / 7,248 files, dub-multi-fx ~379 MB / 1,083 files,
> step-sequencer) took cold clocker workspace pages from **13–18 s** to **~150–200 ms** ready
> (SPA nav 41–108 ms) without changing project data. Root causes fixed: UI endpoints ran
> `buildContext`/`validateProject` (normalized-datasheet `pdftotext` spawns) on every read, shell and
> page fetched `overview` twice, discovery re-scanned all roots per call, YAML re-parsed per overview,
> settings re-spawned tool probes, and Tiptap/ProseMirror rode the main bundle. Added light UI
> project detail, stat-keyed caches (project summaries, text/YAML/JSONL, hashes, PDF page text,
> tool detection + warm), shared shell/page overview request, ETag `304` content revalidation, and
> lazy notes/editor chunks (workspace main JS 560 KB → 48 KB / 16 KB gzip). Details + measurements:
> [2026-12-22-workspace-page-load-performance.md](./2026-12-22-workspace-page-load-performance.md).
>
> **Latest — 2026-12-22 render variant association + sync rules hardened:** `hwb visualization sync
> --variant <id>` now requires an existing circuit variant, rejects duplicate destName/kind,
> immutable revisions (identical re-sync is an idempotent no-op, changed content/extra files are
> rejected) and unreadable manifests; root-scope `--variant` omission is explicitly project-wide.
> `overview.renders` associates manifest exports by scope/path (legacy root `versions/<variant>/...`
> with warning), links drafts via variant-scoped output dir/`renders/<variant>/...`, and the
> Renders gallery variant scope is strict (project-wide entries only under All variants). Added
> `VISUALIZATION_MANIFEST_UNKNOWN_VARIANT` / `VISUALIZATION_RENDER_VARIANT_MISMATCH` validation and
> status warnings; docs/skill/sync rules updated.
>
> **Latest — 2026-12-21 datasheet normalized-export tooling + verification/consumers added:** cherry-picked
> from the Datasheet Intelligence brainstorm as **tools/instructions only, no in-app model/OCR/DB service**:
> `hwb_datasheet_normalize` (`hwb datasheet normalize <MPN> --file <draft.json> [--dry-run]`) validates an
> agent-authored open-template normalized export (`datasheets/normalized/<MPN>.json`), binds it to the
> tracked sidecar sha256, checks schema/min-typ-max ordering/recommended-vs-absolute-max, quote/page
> provenance against `pdftotext -layout`, **numeric bounds appearing in the cited quote** (`derived: true` +
> note for tolerance/unit derivations), and **category-template completeness with explicit `gaps`**
> (`hwb_datasheet_template` prints expected fields/aliases/hints/skeleton for op-amp/regulator/digital-pot/
> audio-delay/switch/potentiometer); custom lowercase snake_case sections + `extra` fields are open.
> `hwb_datasheet_check` and `hwb validate` enforce project-wide; consumers wired: `hwb context` includes
> normalized identity/counts/gaps summaries, `hwb schematic explain` lists normalized values/citations;
> workspace files index the JSON under `datasheets/` and `hwb file read` works. Advisory only — never locks;
> `pdftotext` + external agent + deterministic TS validation; Docling/Mistral OCR/LLM extraction/Postgres/
> pgvector/LangGraph/curve digitization intentionally skipped. Schema
> (`docs/conventions/schemas/datasheet-normalized.schema.json`), workflow + checklists/validation codes in
> `docs/conventions/datasheets.md`, `hardware-datasheet` skill updated, 49 operations. Six real drafts
> (TL072CP/LM78L05/MCP41050/PT2399/FS5700/RD901F) pass the stricter validation against dub-multi-fx PDFs.
> Template catalog expanded to **24 categories** (added mosfet, bjt, diode, timer-ic, voltage-reference,
> switching-regulator, adc, logic-ic, microcontroller, audio-amplifier, optocoupler, relay, sensor,
> connector, capacitor, resistor, inductor, led; optional fields supported), with aliases
> sanity-checked against 19 iconic sample datasheets fetched to the ignored temp folder
> `agent-out/datasheet-tools/agent-out/datasheet-samples/` (NE555, TL431, ADS1115, LM386, 74HC595,
> BSS138, 2N7000, LM2596, ATmega328P, 1N4148, 1N4007, PN2222A, BC547, 4N25, SRD-05VDC-SL-C, BME280,
> CUI PJ-102A; not committed).
>
> **Latest — 2026-12-21 panel/faceplate stack-up & alignment gate added:** mandatory datasheet-backed
> stack proof for every through-panel/under-panel component and product-surface symmetry/alignment
> review (`docs/conventions/panel-faceplate.md`, AGENTS hard rule, PCB-layout/product-visualization/
> workbench skills, project template). Enforced after the FS5700/Alpha faceplate stack check and
> TAP/BYPASS symmetry feedback.
>
> **Latest — 2026-12-21 workspace render gallery landed:** new **Renders** page
> (`/workspace/?page=renders`) shows `visualization/manifest.yaml` exports (variant-keyed or root,
> synced/unverified/missing/hash-mismatch) plus unsynced drafts in a filterable gallery with a
> keyboard-navigable lightbox; `overview.renders` read model, `visualization/` content serving and
> Artifacts/docs-drawer group; static mock `docs/workbench/mock/renders.html`.
>
> **Latest — 2026-12-21 product-visualization adapter landed:** optional headless Blender/Cycles
> visualization path (`visualization` in `hwb.yaml`, `hwb visualization status/sync`, hashed
> `visualization/manifest.yaml`, `hardware-product-visualization` skill, `docs/conventions/visualization.md`,
> `docs/workbench/product-visualization.md`, `docs/workbench/agent-setup.md` Blender pre-requirements,
> `hwb project new --visualization blender`). EDA adapters remain independent; 46 tools
> (`hwb_visualization_status`, `hwb_visualization_sync`).
>
> **Latest — 2026-12-19 architecture + agent-surface audit remediation landed:**
> - **Gates:** CI triggers on `master`; Prettier baseline is green; machine-local `.mcp.json` /
>   `.cursor/mcp.json` are gitignored with `.example` files; `.scratch/` removed; active `scripts/`
>   are typechecked.
> - **Tracking:** GitHub triage/wayfinder scaffolding (docs + labels) removed — work tracking is
>   file-based in this roadmap + `docs/plans/`.
> - **Agent surface:** CLI + MCP collapsed onto one operation registry (`src/harness/operations/`,
>   44 tools, uniform `structuredContent`); added `hwb_project_file_read/write` (`hwb file`),
>   `hwb_sim_probe` (`hwb sim probe`), `hwb_desk_restore/label`, `hwb_hea_list/template`,
>   `hwb_bom_migrate`; `hwb_context` now includes spec contents, notes, comments/doc locks,
>   circuits and scenario progress.
> - **Architecture:** `workspace-data.ts` split by concern behind a facade; pure refs/PDF/SVG
>   helpers moved to `shared/` + `engine/schematic/`; sim shared types moved to a leaf module
>   (zero cycles); dependency rules + cycle-free imports enforced by
>   `tests/architecture-boundaries.test.ts`.
> - **Workspace tests:** happy-dom adapter mounts pages through `WorkspacePageModule` (BOM, Bench,
>   Spec, Settings); BOM/Spec/Bench view-model helpers extracted.
> - **EDA recipes:** EasyEDA Pro E2 fallbacks codified as tested `.mjs` recipes under
>   `docs/workbench/easyeda-invoke/`.
> - **Docs:** `AGENTS.md` shrunk to durable rules + pointers; status single-sourced here; tool
>   inventory generated at `docs/workbench/mcp-tools.md` (`npm run hwb -- ops`); stale counts and
>   P2.4 "pending" claims removed.

> History: polling window 02:25 → 02:48 CET; Pico option c 02:54 CET; PO decision session 09:27 CET
> recorded DS-1/DS-2/DS-3 + net-label wiring; serial PROOF chain W1.3–W1.7 executed 09:34–09:50 CET;
> PO closed G2 human lock at 09:56 CET → **HWB v1 PROOF validated**. Details in §1.6.

### 1.1 Verdict

**HWB v1 PROOF VALIDATED (2026-12-18 09:56 CET).** Agent-side demo-pedal PROOF close-out is complete
and the PO closed G2 human lock: `locks/u2-pt2399.yaml` is `status: locked`, `locked_by: human`,
`locked_at: 2026-12-18T08:56:23Z` (PT2399 DIP-16 pinout matches datasheet p.3). Every PROOF row is
live or explicitly PO-waived; `hwb validate` 0/0; cold-agent resume #2 logged; tag `hwb/proof/v1`
pushed.

- **W1.3 grounding gate:** DS-3 Option B minimal deterministic lock↔circuit check implemented in
  `hwb validate` + tests/docs (`LOCK_PINOUT_MISSING`/`EXTRA`, `LOCK_MPN_MISMATCH`,
  `LOCK_PACKAGE_MISMATCH`; no pin-function↔net-name inference; stale stays manual).
- **W1.4 schematic live (proof-only):** EasyEDA P1 has 28 symbols + 83 net labels across 25 nets;
  JLCEDA netlist export corroborates exact 25-net/83-pin parity; schematic DRC 0 errors / 1 expected
  warning (single-pin `LPF1_OUT`); format validate 0 errors; live `CLK_O` explain cites PT2399
  datasheet p.3; artifacts + sha256 in `reports/schematic/`, `eda/manifest.yaml`,
  `events/tool.jsonl`.
- **W1.5 PCB/fab live (proof-only):** 2-layer 101.6×58.42 mm 1590B-friendly board, 28 footprints,
  215 copper segments, auto-route 24/25 nets (single-pin `LPF1_OUT` none); PCB DRC 0 errors /
  0 warnings (strict gate true); Gerber zip + pick-and-place + DRC report in
  `pcb/versions/2026-12-18-proof-v1/`; JLC fab CSV from current BOM rev D; **DS-2(b) applied:
  `eda.git_policy: track`, `eda/demo-pedal/` committed, tag `hwb/proof/v1`**.
- **W1.6 BOM/order/audit/desk live:** real DigiKey CSV from BOM rev D (38 rows); normalized SBOM
  `bom/sbom/demo-pedal-sbom-2026-12-18-d.json` (38 items: 28 resolved, 10 bom-only, 0 unresolved,
  5 warnings; precise `hwb bom import` Phase 2 follow-up logged); seeded historical order mapping
  `matched` against BOM rev B (live physical order/bench PO-waived, seeds stay labeled); circuit +
  visualizer mirror synced to TL072CP; audit refreshed `seeded:false` / BOM rev D / 12 findings;
  desk compile 28 parts/55 wires 0 findings, LVS OK, bench selection/checklist panel verified;
  rev-2 confirmed.
- **W1.7 close-out:** every proof-ledger row updated with evidence links; fresh-process `hwb context`
  cold-agent resume #2 logged (0 convention findings; G2 was the only then-open NEEDS YOU and is
  now closed); `npm run typecheck` pass; `npm test` 63 files / 553 tests passed (1 file /
  2 tests skipped); `hwb validate` 0/0; `LVS: OK`; validation summary archived at
  `reports/validation-summary-2026-12-18.md`; both repos and tag pushed.
- **G2 closed (PO human action, 2026-12-18 08:56:23Z):** `locks/u2-pt2399.yaml` = `status: locked`,
  `locked_by: human`, `locked_at`; audit `PINOUT_DRAFT_ONLY` → `PINOUT_HUMAN_LOCKED`; validate green.
  Remaining honest non-blocking warning: `BOM_PROCUREMENT_UNVERIFIED` (BOM rev D draft/generic MPNs;
  no physical order in v1 PROOF). Phase 2 PRODUCT hardening: P2.1/P2.2/P2.3/P2.5/P2.6 landed;
  P2.4 direction A-refined real workspace frontend implemented (`/workspace/`, pure Bredbord fullscreen + Bench debug + three.js bridge + file APIs; `workspace-frontend.md`); P2.7 not started.
- **Phase 2 progress (P2.1/P2.2/P2.3/P2.5/P2.6 landed; MCP project workflow write-parity + second-pass done):** P2.1 harness CLI parity (`bom export/import`, `order attach`, `bredbord audit`, `schematic plan/emit/explain`, `status`, `prime`; `tests/harness-cli-parity.test.ts`); P2.2 JSON schemas + stale-lock detection (`LOCK_STALE_DATASHEET`/`LOCK_STALE_EVIDENCE`) + circuit netlist sanity checks (`CIRCUIT_*`; tests); P2.3 MCP project workflow tools mirror CLI read+write (`hwb_validate`/`status`/`context`/`prime`, `hwb_bom_*`, `hwb_order_attach`, `hwb_bredbord_audit`, `hwb_schematic_*`, `hwb_adapter_*`, `hwb_datasheet_fetch`, `hwb_project_new`; stdio integration tests); human-only physical-fact locks/gates remain human-only and are NOT exposed as agent MCP writes; Cursor registration docs + golden agent loop + template sync; P2.5 `hwb adapter list`/`kicad-import` generic KiCad/SKiDL import-only path with `docs/conventions/adapters.md` + tests; P2.4 direction A-refined real workspace frontend implemented (`/workspace/`; `docs/workbench/workspace-frontend.md`, `docs/plans/2026-12-19-frontend-workspace-implementation.md`); P2.6 Clocker reference lane committed (`ead4958`/`8272272`/`5bfa519`) + TLP2355 grounding fixture landed; P2.7 LATER/OUT not started.
- **Frontend:** Pico option c landed earlier via PO reorder; design-lab direction A-refined is
  validated in mocks (`DESIGN-BRIEF.md`); real workspace frontend implemented (`workspace-frontend.md`) — no new visualizer
  feature breadth touched in this chain.
- **Workspace settings expansion (2026-12-18):** workspace Settings now edits `.hwb/workspace-settings.json` (gitignored) for project roots, adapters/EDA git policy, new-project defaults (verification mode recorded as initial `verification.mode` decision, default starter variant `circuits/<variant>.yaml`, author identity `actor` on human events while `by` stays `human|agent|tool`), gate strictness (`strict` = validate warnings become errors + draft locks block), machine-local toolchain paths with detection/status + install help (`pdftotext`, EasyEDA Pro executable, `kicad-cli`, SKiDL Python), and desk history retention (defaults 100 versions / 90 days; newest + named kept). Wired through workspace Settings/New project UI, scaffold/kickoff, `hwb project new`/`hwb log` flags, workspace API, desk API/CLI/MCP; docs updated (`workspace-files.md`, `workspace-frontend.md`, `jsonl-events.md`, `verification-policy.md`, `desk-persistence.md`). **Open follow-up:** default BOM export vendor preference (DigiKey/JLCPCB — both vendor CSVs already supported by `hwb bom export --vendor` and the BOM page) tracked as P2.8.
- **Clocker reference lane:** committed (`ead4958` TLP2355 pinout fix docs, `8272272` bring-up/HTML
  pages, `5bfa519` vendored BOM assets); unrelated `.vscode/settings.json` + untracked
  `docs/brainstorms/` left untouched (do not mix into HWB commits).
- **Build medium + extra BOM/module conventions (2026-12-18):** optional `hwb.yaml`
  `build_medium: breadboard|perfboard|pcb` (manifest schema/validation + `hwb project new
  --build-medium` + MCP + kickoff Q7 + `hwb context`/audit notes); labeled BOM extras
  (`kind: breakout|module|socket|header|board|mechanical|consumable`, `needed_qty`, `order_qty`,
  `pack_size`, `used_by`/`for_ref`, `included_on`, `note`) with validation codes
  (`BOM_ITEM_*`, `BOM_PACK_QTY_SHORT`, `BOM_BREAKOUT_ON_PCB`) and audit split
  (`BOM_EXTRA_LABELED` vs unlabeled BOM-only info); optional `modules/<id>.yaml` breakout/module
  record convention (`MODULE_*` codes, docs/conventions/modules.md) separate from locks/netlist.
  BOM page keeps the extra metadata for grouping/diff. Clocker reference updated:
  `build_medium: perfboard`, BOM rev `2026-12-18-b` labeling BOB1/BRD1/SOCK1 (+`A1` module), and
  `modules/bob-13655.yaml` pad→leg record. Tests: `tests/harness-bom-extras.test.ts`.
- Strong adherence throughout: canon/conventions, benchmark-before-BOM, EasyEDA-only PROOF adapter,
  evidence honesty (seeds labeled, PO waivers explicit, G2 human lock closed by PO then validated),
  Git-files source of truth, human-only locks, tests/typecheck gate.

### 1.2 Workspaces, HEADs, verification

| Repo / workspace | State at snapshot | Notes |
| --- | --- | --- |
| `~/code/apps/hardware-workbench` (hardware-workbench) | `8b2bf67` + this benchmark/3D-model commit on top; pushed/origin synced | `npm run typecheck` pass; `npm test` pass (**83 passed / 1 skipped files; 759 passed / 2 skipped tests** in working tree incl. concurrent lane tests); `hwb validate ~/hardware-projects/demo-pedal` **0 errors / 0 warnings**; `hwb context` 0 findings, no open NEEDS YOU; `npm run lvs -- circuits/demo-pedal/prototype-v1.yaml` **LVS: OK**. |
| `~/hardware-projects/demo-pedal` | `d43b344` (content-addressed lock hashes + `events/locks.jsonl` backfill + 1590B GLB asset/manifest); pushed/origin synced; tag `hwb/proof/v1` → `d43b344` (re-pointed final validated snapshot; initial W1.5 pointer `d710f3a` historical) | 26 decisions (11 seeded labeled `seeded:true` + 15 live incl. G2 human lock + 3D enclosure model decision), 56 tool lines (8 seeded + 48 live), 32 session lines (14 seeded + 18 live), 5 bench lines seeded/PO-waived, 1 `events/locks.jsonl` lock backfill; BOM rev A→D current D (draft); EasyEDA P1 proof-only 28 symbols/83 net labels/25 nets + netlist export parity + schematic DRC 0 errors/1 expected warning; PCB routed proof-only 28 footprints/215 segments/DRC clean; tracked `eda/demo-pedal/`; 7 hashed manifest exports; audit `seeded:false` BOM D + `PINOUT_HUMAN_LOCKED`; SBOM/DigiKey/validation summary; **U2 lock locked/human/2026-12-18T08:56:23Z (G2 closed), evidence digest-bound + content-addressed**; `assets/parts/enclosure-1590b.glb` + manifest (`validated_by_human:false`); validate 0/0. |
| `~/code/micro/clocker` (reference only) | `5bfa519` (P2.6 commits `ead4958`, `8272272`, `5bfa519`); local-only repo (no remote configured); unrelated `.vscode/settings.json` + untracked `docs/brainstorms/` left untouched | Reference project, not HWB product; TLP2355 BOB-13655 lesson regression-pinned in workbench fixture. |
| Agent lanes | **Serial PROOF chain W1.3–W1.7 complete; HWB v1 PROOF validated (G2 closed).** Phase 2 P2.1/P2.2/P2.3/P2.5/P2.6 landed; post-P2 audit remediation landed (path sandbox, audit immutability/procurement warning, lock digest binding, validation/schema/order depth, CSV order mapping, engine sim models/current-flow cache); P2.4 real workspace frontend implemented (`/workspace/`, Bredbord/Bench/bridge); P2.7 not started. | |

Landed during the session: W1.3 lock↔circuit gate (`c6c5d36`/`e622b27`); W1.4 schematic
netlist/DRC/live explain (`0bca0c3`/`1045dab`); W1.5 PCB/fab + tracked snapshot/tag
(`fab27d5`/`d710f3a`); W1.6 DigiKey/SBOM/order/audit/MPN sync (`840bf8d`/`db7257e`); W1.7
close-out docs/evidence (`this commit`, final SHAs in §1.6).

### 1.3 PROOF status by scene (see proof-ledger for the authoritative row table)

| Area | State now | Remaining to be `live` |
| --- | --- | --- |
| Cross-cutting observability | **Live:** scaffold; decisions 26 lines (11 seeded labeled `seeded:true` + 15 live incl. DS-1/2/3 + net-label + explain + G2 lock + 3D enclosure model); tool 56 (8 seeded + 48 live incl. audit/datasheet/hash-binding/backfill/model verification); session 32 (14 seeded + 18 live); bench 5 seeded/PO-waived; `events/locks.jsonl` lock history; auto CLI/MCP tool logging + `hwb log`; `hwb context` live + cold-agent resume #2 fresh process logged; seeds explicitly labeled | None |
| Scene 1 — Kickoff/spec | Specs **live** (PO-synced 2026-12-18: DS-1 proof-only topology, 3PDT, 1590B, TL072CP default, rev-2 STM32 confirmed; seeded origin noted); benchmark live; interview skill present; project scaffold live (`hwb project new` tested) | None |
| Scene 2 — BOM/orders | BOM rev A–D (current D, procurement-draft) with `hwb bom new-revision`/`diff` live/tested + real C→D diff logged; **real DigiKey CSV from rev D live** (`bom/exports/digikey-2026-12-18-d-20261218T084631Z.csv`, 38 rows, seeded A/B preserved); **normalized SBOM live** (`bom/sbom/demo-pedal-sbom-2026-12-18-d.json`, 0 unresolved, 5 warnings, `hwb bom import` follow-up logged); order historical seed/PO-waived with **mapping status matched** to BOM rev B | None (P2.1 `hwb bom export/import` CLI implemented; no live physical order by DS-2a) |
| Scene 3 — Schematic | **Live (proof-only):** EasyEDA P1 28 symbols + 83 net labels/25 nets exact parity corroborated by JLCEDA netlist export; schematic DRC 0 errors/1 expected warning; format validate 0 errors; live `CLK_O` explain cites PT2399 p.3; manifest rev↔BOM D + 3 export hashes; tracked snapshot/tag | None |
| Scene 4 — Bredbord/verification | Datasheets live; MCP LVS/compile live; circuit+mirror byte-identical synced to **TL072CP**; compile 28 parts/55 wires 0 findings + LVS OK; **validate live** incl. DS-3 lock↔circuit gate + EDA export hashes; **audit refreshed `seeded:false` / BOM D / 12 findings (1 warning BOM_PROCUREMENT_UNVERIFIED + 11 info incl. `PINOUT_HUMAN_LOCKED`)**; lock **locked/human/2026-12-18T08:56:23Z (G2 CLOSED)**; 3D suggestion seeded non-blocking; bench selection/checklist panel verified | None (production topology review deferred PRODUCT/rev-2) |
| Scene 5 — Bench | Checklist + 5 steps **seeded / PO-waived** (DS-2a waives live physical bench); seeds stay labeled; project registry + bench selection/checklist panel verified live against demo-pedal | None (no live physical bench this cycle by DS-2a) |
| Scene 6 — PCB | **Live (proof-only):** routed 2-layer 101.6×58.42 mm board, 28 footprints, 215 copper segments, 24/25 nets (single-pin `LPF1_OUT` none), PCB DRC 0/0 strict gate true, format validate 0 errors; Gerber zip + pick-and-place + DRC artifacts in `pcb/versions/2026-12-18-proof-v1/` with sha256 in manifest/tool log; JLC fab CSV from BOM rev D live; **DS-2(b) applied: track + committed + tag `hwb/proof/v1`** | None |
| Scene 7 — Firmware/rev 2 | Decision **confirmed / live (DS-2c)**: STM32 candidate, tempo PLL into PT2399 VCO, separate firmware repo, no firmware build in HWB | None |

### 1.4 Adherence scorecard

| Principle / doc | Status | Evidence / action |
| --- | --- | --- |
| Git files are source of truth; SQLite optional derived | **Followed** | All artifacts + tracked `eda/demo-pedal/` + hashes in git trees; no SQLite work; `agent-out/` scratch only. |
| No in-app agent pipelines | **Followed** | Visualizer has no agent chat/pipeline; agents drive via CLI/MCP/skills; bench UI records human actions. |
| Emit before explain (scene 3) | **Followed** | Proof-only schematic emitted + netlist-export/DRC verified; live `CLK_O` explain with datasheet p.3 citation logged. |
| Three-layer grounding never collapses | **Followed; G2 closed** | Datasheets + sidecars, human-locked U2 pinout (`locked_at 2026-12-18T08:56:23Z`), DS-3 Option B deterministic lock↔circuit validate gate with tests, schematic netlist-export parity + DRC; no pin-function↔net-name inference; Clocker TLP2355 lesson preserved. |
| Catalog tags / PROOF-first | **Followed** | All work maps to roadmap W1.3–W1.7; visualizer feature breadth stayed parked during the PROOF chain (direction A-refined validated after; workspace shell implemented in P2.4). |
| EasyEDA sole PROOF adapter | **Followed** | EasyEDA Pro 4.1.128 used for schematic + PCB + netlist/DRC/Gerber/pick-place; no KiCad fallback in demo-pedal. |
| Bredbord/LVS YAML-first | **Followed** | `circuits/prototype-v1.yaml` + mirror byte-identical (TL072CP), compile 28 parts/55 wires 0 findings + LVS OK + MCP round-trip. |
| Fork trim | **Followed** | Visualizer rework item 2 + `tests/rework-trim.test.ts`; no new visualizer features. |
| Benchmark before BOM | **Followed** | `spec/circuit-benchmark.md` live; `BENCHMARK_MISSING` warning; rev C/D benchmark-driven; PO cost decisions logged; DS-1 deferred optional LED/filters. |
| Human-only locks / first power | **Followed; G2 closed** | `locks/u2-pt2399.yaml` locked by human (`locked_at: 2026-12-18T08:56:23Z`) after PO explicit confirmation; `hwb validate` rejects non-human locked_by and passes cleanly; audit `PINOUT_HUMAN_LOCKED`; first power remains human-only. |
| Evidence honesty (`seeded` ≠ live) | **Followed** | Seeded order/bench stay labeled/PO-waived; audit refreshed `seeded:false`; BOM procurement draft warning explicit; no seeded row claimed live; G2 human lock closed by PO with real fields before marking “HWB v1 PROOF validated”. |
| Observability / cold-agent resume | **Live** | `hwb context` cold-agent resume #2 fresh process logged (0 findings; G2 was only then-open NEEDS YOU and is now closed); all stream counts synced in proof-ledger. |
| Workspace/scope discipline | **Followed** | Serial PROOF lane only; Clocker reference lane committed separately; design direction A-refined validated in mocks and implemented in `/workspace/` (P2.4); explicit-path commits per item in both repos. |

### 1.5 Remaining caveats / open items

1. **G2 human lock closed:** `locks/u2-pt2399.yaml` = `status: locked`, `locked_by: human`, `locked_at: 2026-12-18T08:56:23Z`; **HWB v1 PROOF validated**; all rows live or PO-waived.
2. **BOM rev D is procurement-draft:** 38 items, generic proof MPNs, no supplier SKUs/stock/price; DigiKey CSV is a proof export, not orderable vendor data (`BOM_PROCUREMENT_UNVERIFIED`). Ten BOM-only items (D1/D2/LED1/DC1/RLED/FSW/XU1–XU4) are not in the accepted proof-only netlist/schematic.
3. **Proof-only vs production:** DS-1 keeps EasyEDA/prototype on proof-only `prototype-v1.yaml`; production pedal topology/filters/optional LED/final values are PRODUCT/rev-2.
4. **Phase 2 progress (P2.1/P2.2/P2.3/P2.5/P2.6 landed):** CLI parity, schemas/validation depth, MCP writable project workflow tools/skills docs, generic KiCad/SKiDL import + adapter matrix, Clocker reference lane + TLP2355 grounding fixture. **P2.4:** direction A-refined real workspace frontend implemented (`/workspace/`; `workspace-frontend.md`, `2026-12-19-frontend-workspace-implementation.md`). P2.7 LATER/OUT not started.
5. **Design mocks + Clocker:** design direction A-refined validated in mocks and implemented as the real `/workspace/` frontend; Clocker reference lane committed (`ead4958`/`8272272`/`5bfa519`).
6. **Workspace settings expansion:** landed 2026-12-18 (verification mode, default variant, author actor identity, gate strictness, toolchain paths + install help, history retention, project roots). Remaining workspace-settings follow-up: default BOM export vendor (DigiKey/JLCPCB) as a workspace preference; `kicadCli`/`skidlPython` paths are stored/detected but the KiCad/SKiDL adapter path is still import-only.
7. **DS-4 resolved & implemented (2026-12-20):** project build medium / PCB-only layout / SMD breakout configuration — PO answers 1A/2A/3A/4A(+agent asks)/5A/6A recorded in [2026-12-19-build-layout-configuration.md](./2026-12-19-build-layout-configuration.md). Implemented: project `hwb.yaml` `desk`/`assembly` + variant `meta.build_medium`/`meta.desk`/`meta.assembly` resolution, per-variant BOM rule, scaffold/kickoff/settings/new-variant/project-config card, Bredbord+Bench skip/checklist-only states, nav/CTA/status, and symbolic netlist schematic for PCB-only variants (fixes empty live viewer while PDF existed). Mixed Clocker perfboard variant still needs the new `meta.build_medium: perfboard` + `meta.assembly` override in its repo (sandbox prevented editing Clocker; use the Project configuration card or edit YAML).

### 1.6 Poll window & close-out commits

| Time (CET) | Repo | Commit / change | What it means for the roadmap |
| --- | --- | --- | --- |
| 02:25–02:48 | all | earlier polling window commits (`d2b5816`/`70e10e0`; `436d721`/`2b7e321`; `03cbdce`/`ef8ba30`; `c7ada0d`/`3cba8ef`) | Groundwork + proof-only net-label schematic; see prior history above. |
| 02:54–09:30 | workbench | `d326423` Pico option c; `7438ac9`/`a05591b` Pico playbook/case study; `b6df72b`/`5a9c750` decision sync | Pico reordered by PO; design mocks still input only. |
| 09:27 | both | PO decision record: DS-1/2/3 + net-label wiring in `decisions/log.jsonl`, specs/roadmap/ledger synced | Decisions closed; W1.3–W1.7 unblocked. |
| 09:34–09:36 | workbench / demo-pedal | `c6c5d36` W1.3 lock↔circuit gate + tests/docs; `e622b27` validate evidence | W1.3 done: grounding gate live. |
| 09:39–09:40 | workbench / demo-pedal | `0bca0c3` W1.4 docs; `1045dab` netlist export/DRC/live explain evidence | W1.4 done: schematic live (proof-only). |
| 09:44–09:45 | workbench / demo-pedal | `fab27d5` W1.5 docs; `d710f3a` PCB/fab/tracked snapshot + tag `hwb/proof/v1` | W1.5 done: PCB live, tracked snapshot/tag. |
| 09:46–09:47 | workbench / demo-pedal | `840bf8d` W1.6 docs/MPN sync; `db7257e` DigiKey/SBOM/order/audit evidence | W1.6 done: BOM/order/audit/desk live (bench PO-waived). |
| 09:48–09:50 | workbench / demo-pedal | W1.7 close-out commits (this snapshot + demo-pedal cold-resume/verification logs + validation summary) | W1.7 agent close-out done; typecheck/tests/validate/LVS pass; cold resume #2 logged; G2 remains PO-only open; tag pushed. |
| 09:56 | demo-pedal / workbench | PO-confirmed G2 human lock (`locks/u2-pt2399.yaml` locked/human/08:56:23Z), audit `PINOUT_HUMAN_LOCKED`, validation summary/ledger/roadmap updated | **HWB v1 PROOF validated** — all rows live/PO-waived; next Phase 2 P2.1. |
| 10:00 | demo-pedal / workbench | `1d930fc`/`33ed0d2` G2 + validation docs; `c889cdd` stale session open-question cleanup; P2.1 CLI parity commit (code/tests/docs/skills) | PROOF validated, cold resume has no open NEEDS YOU; Phase 2 P2.1 landed. |
| 14:36–14:38 | workbench | `d71f810` P2.2 schemas/stale/circuit gate; `4eee489` P2.3 MCP project tools/skills/template; P2.5 adapter import commit (this commit) | Phase 2 P2.2/P2.3/P2.5 landed; P2.4 direction A-refined real workspace frontend implemented (`/workspace/`, pure Bredbord fullscreen + Bench debug + three.js bridge + file APIs; `workspace-frontend.md`); P2.6 Clocker reference lane landed separately (`ead4958`/`8272272`/`5bfa519`). |
| 15:20–15:35 | workbench + demo-pedal | workbench audit-remediation commit (security/path sandbox, audit immutability, validation/grounding, adapters/schematic, BOM/orders, docs/cleanup, engine sim); demo-pedal `052dd58` evidence/docs sync | All 6 audit lanes remediated; tests/typecheck/validate/LVS green. |
| 15:35–15:55 | workbench + demo-pedal | benchmark/3D-model commit (lock hashes + events, logging + hwb log, typed bench + sim check, datasheet extract + quote evidence, 3D/sim model gaps + hardware-3d-model skill, fuller audit codes, Vite warning); demo-pedal `d43b344` + tag `hwb/proof/v1` re-pointed | Remaining benchmark items + 3D workflow landed; 1590B GLB attached; validate 0/0. |
| 17:35–18:00 | workbench | workspace settings expansion (project roots UI + verification mode/default variant/author identity/strictness/toolchain paths/retention; scaffold + CLI/MCP wiring; docs/tests) | Workspace Settings is the machine-local defaults + toolchain + retention control surface; default BOM vendor preference queued as P2.8 (DigiKey/JLCPCB export already exists). |

---

## 2. How we work an item (lightweight decision protocol)

Work items move: **Decision needed → Decision recorded → In progress → Evidence reviewed → Closed
(live or PO-waived)**.

- **Run a decision session only when there is a real fork**: a product choice (scope, acceptance,
  waivers), a circuit/EDA technical choice with more than one reasonable path, or a UX contract
  change. Timebox 10–30 min, PO decides, agent prepares links/options.
- **Do not force a brainstorm for clear items.** If canon/conventions already answer the item, or
  it is mechanical (rename, test, sync, apply resolved decision), execute directly.
- **Decision-session output:** append to `decisions/log.jsonl`, update the affected spec/plan/BOM,
  and reference the decision in this roadmap/proof-ledger. If the decision stays open, mark
  `NEEDS YOU` in `events/session.jsonl`; do not close dependent work items.
- **Iterate proactively while working:** if implementation reveals a new tech/product choice that
  changes topology, parts, safety/human gates, or scope, pause and run/schedule a decision session
  instead of silently choosing or burying it in code. If it is a clear implementation detail inside
  the agreed contract, just do it and log material choices.
- **Closing rule:** closed means evidence exists (`live` in proof-ledger) or PO explicitly waived it;
  docs/tests updated; no `seeded` artifact claimed as validated. Parallel lanes work on separate
  files; one writer per file; commit explicit paths.

---

## 3. Roadmap — PROOF first, then PRODUCT

```text
NOW        Phase 1: close demo-pedal PROOF — decisions DS-1/2/3 DONE; run W1.3→W1.7
    ↓
THEN       Phase 2: PRODUCT hardening (harness CLI, schemas, MCP, polish, adapters)
    ↓
LATER      catalog LATER items; OUT items stay out
```

No move to Phase 2 feature work until Phase 1 rows are `live` or PO-waived, unless the PO
explicitly reorders and records that decision.

### 3.1 Phase 0 — Stabilize & decide (now; no new features)

| ID | Item | Decision gate | Acceptance |
| --- | --- | --- | --- |
| P0.1 | Reference this roadmap from AGENTS / PROJECT-BRIEF / domain / catalog; document doc precedence | Clear | Done (links exist; pushed). |
| P0.2 | Freeze new visualizer product features until PROOF closes; design mocks input only under PO review | Clear (PO policy) | Visualizer implementation parked; Pico option c already landed via PO reorder; only fixes blocking PROOF/EasyEDA/bench selection allowed. |
| P0.3 | Baseline snapshot (this section) | Clear | HEADs/tests/typecheck/validate/LVS/context recorded here. |
| P0.4 | Run DS-1, DS-2, DS-3 | Done 2026-12-18 | Decisions recorded in `decisions/log.jsonl`; specs/plans/ledger/roadmap updated; all decision gates + G2 human lock closed. |
| P0.5 | Sync stale proof-ledger details + fix remaining drift (no design change) | Clear (fold into W1.1/W1.5/W1.6) | Ledger matches files; audit report current; MPN drift reconciled; no conflicting spec statements. |

### 3.2 Decision sessions — ALL RESOLVED (PO, 2026-12-18; recorded in `decisions/log.jsonl`)

| ID | Question | Inputs / options | Status / outcome |
| --- | --- | --- | --- |
| **DS-1** | **Which circuit goes into demo-pedal PROOF?** | `spec/circuit-benchmark.md`, PT2399 datasheet application circuit, `spec/open-questions.md`, BOM rev D, `spec/schematic-plan.md`, EasyEDA proof-only run notes | **ACCEPTED:** v1 PROOF uses the proof-only `circuits/prototype-v1.yaml` topology; production pedal topology (stereo input/dry split, optional clip-guard LED/filters, final values) deferred to PRODUCT/rev-2. Specs synced; no production topology emit needed. |
| **DS-2** | **PROOF reality for orders/bench + `.eprj3` snapshot + rev-2 confirm?** | Proof ledger, `orders/index.yaml`, `eda/manifest.yaml`, `docs/conventions/eda-storage.md`, `hwb.yaml` | **ACCEPTED:** (a) seeded order/bench artifacts stay seeds; live physical order/bench waived; real DigiKey CSV export from current BOM rev D + SBOM create/resolve (normalized supplier BOM/SBOM artifact + warnings + ref/mapping resolution) remain W1.6 work items; (b) `eda.git_policy: track` for tagged PROOF snapshot (`hwb/proof/v1`, apply W1.5); (c) rev-2 STM32 tap-tempo confirmed. |
| **DS-3** | **How strict is the lock-vs-netlist grounding gate for PROOF?** | Catalog Scene 4 PROOF note; `locks.md`; `hwb validate` checks; Clocker TLP2355 lesson | **ACCEPTED Option B:** minimal deterministic lock↔circuit check in `hwb validate` (lock pinout keys cover every pin of that ref used in nets/unconnected, no unknown/extra pins; MPN/package match where derivable; stale manual/human; **no** datasheet pin-function↔net-name inference). Fallback Option A + Phase 2 follow-up if it exceeds a small slice. W1.3 implements. |

**No decision gates remain; G2 human lock closed 2026-12-18T08:56:23Z.** PROOF is validated; Phase 2
items below are executable.

### 3.3 Phase 1 — Close demo-pedal PROOF (core; no new product features)

| ID | Work item | Gate | Lane | Acceptance / evidence |
| --- | --- | --- | --- | --- |
| **W1.1** | Artifact/drift sync (post DS-1): **done** — specs synced in decision record; circuit/mirror MPN drift synced to BOM rev D default TL072CP (OPA2134PA optional documented); mirror byte-identical; audit refreshed & stale proof-ledger/audit details fixed; **no production topology redesign (DS-1 proof-only)** | Clear (DS-1 accepted) | harness + demo-pedal | **Done** — `hwb validate` 0/0; LVS + compile clean; mirror identical; `hwb context` shows current rev; docs/ledger align. |
| **W1.2** | Human lock gate G2: **done — PO explicitly confirmed** and `locks/u2-pt2399.yaml` set `status: locked`, `locked_by: human`, `locked_at: 2026-12-18T08:56:23Z`; logged in session/tool/decision; audit `PINOUT_HUMAN_LOCKED` | None (human action) | PO (+ harness for log) | **Done** — `hwb validate` green; lock evidence points at sidecar; ledger row **live**; G2 closed. |
| **W1.3** | Grounding gate — **done**: accepted DS-3 Option B minimal deterministic lock↔circuit check in `hwb validate` + tests: lock ref in circuit (already), lock pinout keys cover every pin of that ref used in nets/unconnected with no unknown/extra pins, MPN/package match where derivable, stale stays manual/human, no pin-function↔net-name inference. Fallback Option A + Phase 2 follow-up only if it exceeds a small slice. | DS-3 accepted | harness | **Done** — tests (`tests/harness-hardening.test.ts`), docs (`docs/conventions/locks.md` + skills), proof-ledger row live; compile/LVS policy documented. |
| **W1.4** | **EasyEDA live schematic — proof-only — done:** P1 has **28 library symbols + 83 net labels across 25 nets** matching `prototype-v1.yaml` (DS-1 accepted proof-only topology); EasyEDA JLCEDA netlist export corroborates exact 25-net/83-pin parity; schematic DRC 0 errors / 1 expected warning (single-pin `LPF1_OUT`); `format validate` 0 errors; 1 nF caps aligned to real film device; BOM-only unconnected symbols removed; export artifacts + sha256 in `eda/manifest.yaml` + `events/tool.jsonl`; live `CLK_O` explain with PT2399 p.3 citation | DS-1 accepted (proof-only) | harness + demo-pedal | **Done** — Scene 3 PROOF rows **live** (evidence in `proof-ledger.md`, `reports/schematic/`, `eda/manifest.yaml`, `events/tool.jsonl`); PCB pending W1.5. |
| **W1.5** | **EasyEDA live PCB + fab export + tracked snapshot — done:** proof-only PCB routed on 2 layers inside 101.6x58.42 mm 1590B-friendly outline (28 footprints, 215 copper segments, auto-route 24/25 nets; single-pin `LPF1_OUT` needs none), PCB DRC 0 errors/0 warnings (strict gate true), format validate 0 errors after minimal schema-field patch; Gerber zip + pick-and-place + DRC report in `pcb/versions/2026-12-18-proof-v1/` with sha256 in `eda/manifest.yaml` + `events/tool.jsonl`; new JLC fab CSV from BOM rev D; **DS-2(b) applied: `eda.git_policy: track` (hwb.yaml/manifest/.gitignore), `eda/demo-pedal/` committed, tag `hwb/proof/v1`** | DS-2(b) accepted | harness + demo-pedal | **Done** — Scene 6 rows **live**; manifest hashes verify (`hwb validate`); `.eprj3` snapshot in git + tag `hwb/proof/v1`. |
| **W1.6** | **BOM/export/SBOM/orders/audit/desk evidence — done:** real DigiKey CSV export from BOM rev D (`bom/exports/digikey-2026-12-18-d-20261218T084631Z.csv`, 38 rows); normalized SBOM artifact `bom/sbom/demo-pedal-sbom-2026-12-18-d.json` (28 resolved, 10 bom-only, 0 unresolved, 5 warnings) with precise `hwb bom import` Phase 2 follow-up logged; seeded historical order mapping resolved `matched` against BOM rev B (live physical order/bench PO-waived, seeds labelled); circuit/mirror synced to TL072CP; audit refreshed `seeded:false` / BOM rev D with 12 structured findings; desk compile 28 parts/55 wires 0 findings, LVS OK, bench selection/checklist panel verified; rev-2 confirmed | DS-2 accepted | harness + demo-pedal | **Done** — Scene 2, 4, 5, 7 rows **live** or explicitly PO-waived with links; every logged run in `events/tool.jsonl`; no seeded row claimed live. |
| **W1.7** | **PROOF close-out & cold-agent resume #2 — done/validated:** every proof-ledger row live/PO-waived with evidence links after G2 closure; fresh-process `hwb context` cold-agent resume #2 logged; final typecheck pass, `npm test` 63 files/553 tests passed, `hwb validate` 0/0, LVS OK; roadmap §1 + PROJECT-BRIEF/AGENTS updated; validation summary archived (`reports/validation-summary-2026-12-18.md`); tag `hwb/proof/v1` pushed | After W1.1–W1.6 | harness + PO | **Done — HWB v1 PROOF validated** — every PROOF row live or PO-waived (G2 closed); tag pushed; cold-agent run logged. |

**Definition of PROOF validated:** all catalog PROOF rows `live` or explicitly waived by the PO;
`hwb validate` clean; demo-pedal PROOF tag; cold agent resumes from files alone.

### 3.4 Phase 2 — PRODUCT hardening (after PROOF closes or PO explicitly reorders)

| ID | Item | Why later / scope |
| --- | --- | --- |
| P2.1 | **Done:** Harness CLI parity — `hwb bom export` (DigiKey/JLC immutable CSV), `hwb bom import` (supplier CSV/JSON normalize + warnings + `source: import` revision), `hwb order attach`, `hwb bredbord audit`, `hwb schematic plan/emit/explain` wrappers, `hwb status`, `hwb prime`; tests in `tests/harness-cli-parity.test.ts`; conventions/skills/product checkboxes updated | PRODUCT/PROOF-adjacent; fill after PROOF proves the workflow. Each slice: tests + conventions/skills updates. |
| P2.2 | **Done:** Schemas + validation depth — JSON Schema sources `docs/conventions/schemas/{hwb.project,jsonl-events}.schema.json` + README; stale-lock detection (`LOCK_STALE_DATASHEET`, `LOCK_STALE_EVIDENCE`; registry effectiveStatus stale); circuit netlist sanity (`CIRCUIT_PIN_UNKNOWN_PART`, `CIRCUIT_PIN_MULTI_NET`, `CIRCUIT_UNCONNECTED_UNKNOWN_PART`, `CIRCUIT_PIN_CONNECTED_AND_UNCONNECTED`); tests in `harness-hardening`/`harness-conventions`/`project-registry`; docs/skills updated | PRODUCT; reduces drift; no schema framework until PROOF is green. |
| P2.3 | **Done (write parity follow-through):** MCP + skills — `hwb-mcp` adds project workflow tools: read/analyze (`hwb_validate`, `hwb_status`, `hwb_context`, `hwb_prime`, `hwb_bom_diff`, `hwb_schematic_plan/explain/emit`, `hwb_adapter_list`) and writable (`hwb_bom_new_revision/export/import`, `hwb_order_attach`, `hwb_bredbord_audit`, `hwb_adapter_kicad_import`, `hwb_datasheet_fetch`, `hwb_project_new`) mirroring the CLI; physical-fact locks and human gates remain human-only and are NOT exposed as agent MCP writes; stdio integration tests in `tests/mcp-roundtrip.test.ts`; Cursor registration snippet + skills review in `mcp-proof.md`; golden agent loop in `docs/workbench/agent-loop.md`; template project AGENTS synced; global `~/.cursor` install remains user-side documented | PRODUCT; update `mcp-proof.md`. |
| P2.4 | **Done (PO-directed 2026-12-19):** real `/workspace/` SPA + API (`workspace-frontend.md`, plan `2026-12-19-frontend-workspace-implementation.md`): project shell/pages, spec edits/comments/doc freeze/decisions, pure fullscreen Bredbord embedding the real desk with cleaned embed chrome, separate Bench debug page + agent debug scenario YAML + live three.js focus/probe bridge (`desk-bridge.md`), artifacts/history work, a11y/agent docs. Browser polish/Pico extras remain optional. | PRODUCT. |
| P2.5 | **Done:** Adapter depth — `hwb adapter list` matrix + `hwb adapter kicad-import` generic KiCad/SKiDL netlist importer (SKiDL NC nets → `unconnected`, passive auto-map, ref/part mapping + pin maps, unmapped warnings/exit); `schematic emit` ready-reader handling for `kicad`/`skidl`/`import-only`; docs in `docs/conventions/adapters.md`; Clocker project-specific script stays reference; tests in `tests/harness-adapters.test.ts`; never force one EDA | PRODUCT. |
| P2.6 | **Done:** Clocker reference lane — committed TLP2355 BOB-13655 pinout fix docs (`ead4958`), bring-up/HTML pages (`8272272`: bringup.html, bom-illustrated.html, opto-bob-3d.html, README/bom links), and vendored BOM assets (`5bfa519`); TLP2355 trio-layer lesson pinned as grounding regression fixture (`tests/fixtures/tlp2355-bob-13655.{net,mapping.json}`, `tests/tlp2355-grounding.test.ts`: chip SO-6 pins 4/5/6 → BOB DIP 6/7/8; chip-number lock collapse caught by `LOCK_PINOUT_MISSING`); adapter importer gains explicit `unconnected` pads. Unrelated `.vscode/settings.json` and `docs/brainstorms/` untracked files left untouched | Reference only; does not replace demo-pedal PROOF. |
| P2.7 | LATER/OUT guardrails: SQLite derived index, external URL/PDF index, JLCPCB parts CSV, full SBOM import tooling beyond the minimal W1.6 slice, etc. are LATER; in-app debug chat / in-app agent pipelines (external agent + copied selection context only), Flux MCP, firmware build in HWB, custom mesh pipeline, community/phone/cloud are OUT; point multimeter removed after PO review (physical multimeter covers it) | Do not start now; revisit only after PO direction. |
| P2.8 | **Workspace settings expansion — done (2026-12-18):** Settings page + `.hwb/workspace-settings.json` cover project roots, adapters/git policy, verification mode (scaffold writes `verification.mode`), default variant name (starter `circuits/<variant>.yaml`), author identity (`actor` on human events), gate strictness (`standard`/`strict` validate gate), local toolchain paths (`pdftotext`, EasyEDA Pro, `kicad-cli`, SKiDL Python) with detection + install help, and desk history retention (defaults 100 versions / 90 days). **Open follow-up:** default BOM export vendor preference for the workspace (DigiKey and JLCPCB CSVs already both exist in `hwb bom export --vendor` and the BOM page; wire a workspace default + new-project/procurement preference, and keep both vendor paths tested). | PRODUCT; decided/follow-up only after PO direction. |

---

## 4. Open PO actions / status (decisions closed)

| Item | Owner | Status |
| --- | --- | --- |
| **DS-1** circuit scope/topology | PO + agent | **RESOLVED 2026-12-18** — proof-only `prototype-v1.yaml` topology accepted for v1 PROOF; production deferred to PRODUCT/rev-2; recorded in `decisions/log.jsonl`; specs synced. |
| **DS-2** reality/waiver + `.eprj3` track + rev-2 confirm | PO | **RESOLVED 2026-12-18** — live physical order/bench waived; seeds stay seeds; real DigiKey export from BOM D + SBOM create/resolve remain W1.6 work items; `eda.git_policy: track` for PROOF snapshot (W1.5); rev-2 confirmed. Recorded. |
| **DS-3** grounding gate depth | PO + agent | **RESOLVED 2026-12-18** — Option B minimal deterministic lock↔circuit check accepted; W1.3 implements (fallback Option A + Phase 2 if it grows). Recorded. |
| **G2** human lock | **PO only** | **RESOLVED 2026-12-18 08:56:23Z** — PO explicitly confirmed; `locks/u2-pt2399.yaml` = `status: locked`, `locked_by: human`, `locked_at: 2026-12-18T08:56:23Z`; validate green; **HWB v1 PROOF validated**. |
| Frontend design direction | PO | **Direction A-refined implemented** in `/workspace/` (`workspace-frontend.md`, plan `2026-12-19-frontend-workspace-implementation.md`). |
| **DS-4** project build medium / PCB-only layout / SMD breakout configuration | PO + agent | **RESOLVED 2026-12-20** — 1A/2A/3A/4A(+agent asks)/5A/6A; implemented with tests + docs; see [2026-12-19-build-layout-configuration.md](./2026-12-19-build-layout-configuration.md). |

---

## 5. Do not do now

- PROOF is closed; P2.4 real workspace implementation landed 2026-12-19 after PO go-ahead.
  Design-lab mocks remain the design reference; browser polish/Pico follow-ups wait on PO priority.
- DS-1/DS-2/DS-3 are closed; no new brainstorms unless a genuinely new fork appears during
  subsequent Phase 2 work — log `NEEDS YOU` and stop instead of silently deciding.
- No SQLite index, full SBOM import tooling beyond the minimal W1.6 slice, Flux MCP, in-app agent
  pipelines, firmware build in HWB, custom mesh pipeline, new project templates/demo expansion, or
  KiCad work for demo-pedal.
- No new seeded artifacts without explicit seed/roleplay labeling and a planned live replacement.
- No edits to another lane's uncommitted files (e.g. harness lane files); Clocker reference lane
  is committed separately; commit explicit paths only.
- No "validated" claim while any PROOF row is still seeded/partial/open without a PO waiver.

---

## 6. Snapshot update protocol

At the end of every work session that moves PROOF or roadmap items:

1. Update **§1.2** HEADs/verification and **§1.6** poll/update notes (what changed, commit SHAs).
2. Update the proof ledger evidence rows (the authoritative per-row
   status) — never only this summary.
3. Update `decisions/log.jsonl` + `spec/`/BOM when a decision or artifact changes.
4. Move roadmap item status/evidence only when acceptance is met (or PO waiver recorded).
5. Update PROJECT-BRIEF/AGENTS current state when the overall milestone changes (e.g. PROOF closed).
