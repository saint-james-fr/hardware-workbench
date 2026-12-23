---
name: hardware-workbench
description: >-
  Operate a Hardware Workbench hardware project repo (my-project, greenfield pedals, etc.):
  read hwb.yaml conventions, run hwb validate/context, walk scenes 1-7, enforce gates,
  benchmark before parts, and keep decisions/events/locks/orders traceable. Use when
  working in a hardware project repo rather than the visualizer repo.
---

# Hardware Workbench — project repo guide

You are in (or advising) a **hardware project repo** (`~/hardware-projects/my-project`, etc.), not the visualizer repo. Read first:

- Project `AGENTS.md` and `hwb.yaml`
- `hardware-workbench/GLOSSARY.md`
- `hardware-workbench/docs/conventions/` — especially [benchmark.md](https://github.com/saint-james-fr/hardware-workbench/blob/master/docs/conventions/benchmark.md)
- `hardware-workbench/docs/conventions/hea.md` — HEA reference audit workflow, `reports/hea/` paths, CLI/MCP
- `hardware-workbench/docs/workbench/agent-setup.md` — MCP/skill installation, EasyEDA Pro official CLI/MCP + VLab extension, KiCad/SKiDL + optional KiCad MCP
- `hardware-workbench/docs/agents/agent-routing.md` (section **B**)

## Check the tree before acting

```bash
# npm --prefix changes cwd — pass the project path explicitly
npm --prefix /Users/maxencerobinet/code/apps/hardware-workbench run hwb -- validate ~/hardware-projects/my-project
npm --prefix /Users/maxencerobinet/code/apps/hardware-workbench run hwb -- context ~/hardware-projects/my-project
```

`validate` checks `hwb.yaml` (incl. optional `build_medium`), dirs, JSONL required fields, BOM pointer + extra BOM metadata (`kind`/`needed_qty`/`pack_size`/`order_qty`/`used_by`/`included_on`, pack-short and breakout-on-PCB warnings), optional `modules/<id>.yaml` records (`MODULE_*`), lock fields + minimal lock↔circuit pinout/MPN/package grounding (DS-3), EDA manifest, and warns if the benchmark note is missing. Run it before compile/LVS. `hwb parts` lists supported YAML part types/desk DIP ids/sim models; `hwb project new` scaffolds Scene-1 specs + empty decision log and accepts `--build-medium/--schematic/--pcb/--git-policy` (workspace Settings/New project expose the same defaults); `hwb bom new-revision` creates the first revision on a fresh project. `npm run lvs` runs real solve+LVS on breadboard/perfboard netlist-only YAML. PCB-only variants set `meta.layout: netlist` (or `meta.desk: skip`) to skip desk auto-place and geometry LVS (`LVS_DESK_SKIPPED`, `DESK_BREDBORD_SKIPPED` info) — see `docs/conventions/circuit-desk.md`. Verification modes: see `docs/conventions/verification-policy.md` (physical bench can be PO-waived; datasheet-analysis review + human locks remain required). `context` is the cold-agent resume pack (decisions, open questions, BOM, locks, bench, recent tool runs). `status` reports gates/needs-you/next; `prime` prints skills + project state; `bom export|import`, `order attach`, `bredbord audit`, and `schematic plan|emit|explain` are thin CLI wrappers (file-based unless an EDA adapter is invoked). MCP `hardware-workbench` (repo `.cursor/mcp.json` + `.mcp.json`) also exposes project workflow tools (pass `projectDir`, e.g. `~/hardware-projects/my-project`): `hwb_parts`/`hwb_validate`/`hwb_status`/`hwb_context`/`hwb_prime` plus writable `hwb_bom_*`, `hwb_order_attach`, `hwb_bredbord_audit`, `hwb_schematic_*`, `hwb_adapter_*`, `hwb_datasheet_fetch`, `hwb_project_new`. Human-only locks/gates are not exposed as MCP writes.

## Kickoff questionnaire (PO rounds)

Use `docs/conventions/kickoff-questionnaire.md` for Scene-1 questions: 5–6 questions per round, tables `Option | Reference | Pros | Cons`, a recommended default with one-line reason, example links, and letter answers (`1B 2B 3B...` / `all recommended`). No emojis or text walls. Always include an `Other` option (and free-text reply) on every question; use native choice/checkbox UI when the runtime supports it, otherwise Markdown tables with letter answers. Ask product direction first (Round 1), feature details second (Round 2). Record each answer with `hwb log decision` and update spec docs; never invent PO answers.

## Bench debug scenarios (Scene 5 — canonical checklist format)

Bench checklists live **only** in `reports/debug-scenarios/<id>.yaml` (never write
`reports/bench-checklist-*.md` — the old markdown checklist format is removed). The 3D desk Bench
page drives the multimeter from `probes` + `instrument.mode`; human results append to
`events/bench.jsonl` with `scenario: <id>` (human-only writes).

- **Schema / contract (read this exact path):**
  `/Users/maxencerobinet/code/apps/hardware-workbench/docs/conventions/workspace-files.md`
  → section `Debug scenarios — reports/debug-scenarios/<id>.yaml (or .yml)`
  (from a project repo: `hardware-workbench/docs/conventions/workspace-files.md`, or the
  `visualizer.repo` path in `hwb.yaml`).
- **Bench semantics / validation codes / simulator cross-check:**
  `/Users/maxencerobinet/code/apps/hardware-workbench/docs/conventions/bench-checklist.md`
- **Project file path:** `reports/debug-scenarios/<id>.yaml`
- **Results path:** `events/bench.jsonl` (records must carry `scenario: <id>` to merge into the
  scenario)

Minimal example (continuity check with the desk multimeter):

```yaml
id: j2-continuity
title: J2 tip continuity
created_by: agent
selection: [J2, GND]
steps:
  - step: 1
    title: Check J2 tip → GND continuity
    explain: Confirm the jack tip is not open before touching parts.
    refs: [J2]
    probes:
      red: { ref: J2, pin: tip }
      black: { net: GND }
    instrument: { kind: multimeter, mode: cont }
    expected: beep / < 50 Ω
    expect: { max: 1, unit: ohm }
    answer: pass-fail
```

`instrument.mode` is one of `off | dcv | acv | hz | ohm | diode | cont | ma | a`; for `cont`/`ohm`/
`diode` the bench turns the circuit off and auto-wires temporary leads. `expect` is an optional
numeric range (`{ min?, max?, unit? }`) used by `hwb validate` / `hwb bench verify`. Malformed
scenarios are reported as `BENCH_SCHEMA_INVALID` and never run silently.

## Scenes and gates (1–7)

| Scene | Do | Gate / artifact |
| --- | --- | --- |
| 1 Kickoff | Run short QCM question rounds → `spec/goals.md`, `signal-chain.md`, `power.md`, `open-questions.md`; **reference benchmark `spec/circuit-benchmark.md` before BOM/parts** | G0/G1; `decisions/log.jsonl` |
| 2 BOM & orders | New revision files in `bom/versions/`, update `bom/current.yaml` (never overwrite), exports immutable, `orders/<ts>-<vendor>/index.yaml` links order line → BOM rev/ref | G2 inputs; tool events |
| 3 Schematic | Plan → **HEA schematic review audit** → human review → **emit before explain** (adapter from `hwb.yaml`); annotations in `spec/notes/` | schematic rev linked to BOM rev; HEA report under `reports/hea/<variant>-electrical-audit.md` |
| 4 Bredbord | Datasheets + sha256 sidecars, audit findings, draft `locks/<ref>-<mpn>.yaml`, **human** locks pins; YAML netlist + LVS/compile (`circuits/*.yaml`) | G2/G3/G4 |
| 5 Bench | Author `reports/debug-scenarios/<id>.yaml` (probes + `instrument: { kind: multimeter, mode }` + optional `expect`); human results in `events/bench.jsonl` with `scenario: <id>`; fix decision in `decisions/log.jsonl` | G5; **G6 first power-up human-only** |
| 6 PCB | `spec/fab-constraints/<variant>.yaml` from datasheets before placement, adapter-native PCB artifacts under `pcb/versions/`, `hwb pcb fab-check`, HEA DFM review by someone else, fab export, optional order attach, diff/DRC; new BOM revision for any part/footprint/DNP change | G7; exports hashed in `eda/manifest.yaml`; BOM rev linked in manifest |
| 7 Firmware | Rev-2 decision only (`decisions/log.jsonl`, `firmware` link in `hwb.yaml`) | No in-HWB firmware build |

## Hard rules

- **No generic parts without a benchmark.** Named reference designs/builders, trade-offs, sourcing risk, rejected alternatives. If the PO says “best/exceptional/boutique”, look it up even for cheap parts. Cost matters when asked — reference quality within budget beats luxury defaults.
- **Git files are source of truth.** Append-only JSONL (`decisions/`, `events/`), immutable revisions/exports, `.gitkeep` for shells; bulky PDFs/order blobs stay ignored with path+hash trace.
- **Human-only facts:** only a human sets `status: locked`, `locked_by: human`, `locked_at`; first power-up is never automated.
- **No fake evidence.** Use `seeded: true` or clear status in docs; live evidence comes from real tool runs.
- **HEA is the reference.** Before schematic handoff/PCB layout run the HEA schematic review audit; before fab/order run HEA DFM. Follow HEA skills/templates, fix or explicitly waive findings, rerun until clean/PO-waived; save reports in `reports/hea/`; use `hwb hea status|list|calc|template` / MCP `hwb_hea_status|hwb_hea_calc`. HEA never promotes to human locks; verify datasheets/vendor facts.
- **Fab check before any order (KiCad).** `hwb pcb fab-check --variant <id> [--bundle <dir>]` compares the board
  with datasheet facts in `spec/fab-constraints/<variant>.yaml`. ERC, DRC and renders cannot replace it.
  See `docs/conventions/fab-check.md`.
- **Independent evidence.** A check counts only if its two sides have different sources, and only for the
  variant and revision it ran on. The author of a board does not give the final review.
- **Footprint reporting rule.** When reporting custom / verify / online / missing footprints, always use bullet points — one bullet per footprint group/ref (`refs — footprint — status — required action`), never prose/semicolon lists.
- **BOM ↔ PCB variant rule.** Designing/editing a PCB changes the BOM. Never edit an old revision: create a new variant-scoped revision (`hwb bom new-revision --variant <id> --reason ...`), link it in `eda/manifest.yaml` (`variants.<id>.schematic.bom_revision` / `pcb.bom_revision`), and review with `hwb bom diff`.
- **Bench checklists = `reports/debug-scenarios/<id>.yaml` only.** Do not create legacy `reports/bench-checklist-*.md` files; probe/ref checks and `hwb bench verify` read debug scenarios.
- **Sourcing:** genuine ICs from reputable distributors (e.g. PT2399 fakes/factory rejects are common on cheap marketplaces).
- **Don't edit on disk while EasyEDA is open** if you own the `.eprj3` folder unless using the editor's sync-aware API/CLI.
- **Tool log:** record significant commands/CLI/MCP runs in `events/tool.jsonl` (`ts`, `kind`, `tool`, `inputs`, `outputs`, `exit`).

## Panel/faceplate stack-up & product alignment (hard rule)

Any faceplate/panel/enclosure front design requires a **datasheet-backed stack-up proof** for every through-panel/under-panel component (body height before bushing/shoulder, bushing/thread length + panel thickness max + cutout tolerance, shaft/knob protrusion, jack/DC/LED/light-pipe/standoff heights) and explicit stack arithmetic; never shrink standoffs by eyeballing a render. Treat the front panel as a product surface: intentional symmetry/alignment around the centerline, matching control families, deliberate LED/button grouping and label clearance. Full checklist: `docs/conventions/panel-faceplate.md`.

## Skills in this set

`hardware-datasheet`, `hardware-pin-bridge`, `hardware-bom-order`, `hardware-eda-sync`, `hardware-engineering-assistant` (HEA reference audit/calculators), `hardware-pcb-layout`, `hardware-faceplate-design` (creative faceplate artwork, concepts to KiCad), `hardware-product-visualization` (headless Blender/Cycles product renders), `hardware-artifact-export` (clean order-package export via HWB CLI/MCP + EDA CLI + checksums), and `bredbord-visualization` (desk compile/LVS). Work tracking is file-based: use the project's `docs/plans/` / roadmap and project files; no GitHub Issues tracker is configured.
