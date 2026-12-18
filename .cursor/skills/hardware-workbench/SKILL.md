---
name: hardware-workbench
description: >-
  Operate a Hardware Workbench hardware project repo (tape-echo, greenfield pedals, etc.):
  read hwb.yaml conventions, run hwb validate/context, walk scenes 1-7, enforce gates,
  benchmark before parts, and keep decisions/events/locks/orders traceable. Use when
  working in a hardware project repo rather than the visualizer repo.
---

# Hardware Workbench — project repo guide

You are in (or advising) a **hardware project repo** (`~/code/hw/tape-echo`, etc.), not the visualizer repo. Read first:

- Project `AGENTS.md` and `hwb.yaml`
- `hardware-workbench/GLOSSARY.md`
- `hardware-workbench/docs/conventions/` — especially [benchmark.md](https://github.com/saint-james-fr/hardware-workbench/blob/master/docs/conventions/benchmark.md)
- `hardware-workbench/docs/agents/agent-routing.md` (section **B**)

## Check the tree before acting

```bash
# npm --prefix changes cwd — pass the project path explicitly
npm --prefix /Users/maxencerobinet/code/apps/bredbord-compile run hwb -- validate ~/code/hw/tape-echo
npm --prefix /Users/maxencerobinet/code/apps/bredbord-compile run hwb -- context ~/code/hw/tape-echo
```

`validate` checks `hwb.yaml`, dirs, JSONL required fields, BOM pointer, lock fields + minimal lock↔circuit pinout/MPN/package grounding (DS-3), EDA manifest, and warns if the benchmark note is missing. Run it before compile/LVS. `hwb parts` lists supported YAML part types/desk DIP ids/sim models; `hwb project new` scaffolds Scene-1 specs + empty decision log and accepts `--schematic/--pcb/--git-policy` (workspace Settings/New project expose the same defaults); `hwb bom new-revision` creates the first revision on a fresh project. `npm run lvs` runs real solve+LVS on netlist-only YAML. Verification modes: see `docs/conventions/verification-policy.md` (physical bench can be PO-waived; datasheet-analysis review + human locks remain required). `context` is the cold-agent resume pack (decisions, open questions, BOM, locks, bench, recent tool runs). `status` reports gates/needs-you/next; `prime` prints skills + project state; `bom export|import`, `order attach`, `bredbord audit`, and `schematic plan|emit|explain` are thin CLI wrappers (file-based unless an EDA adapter is invoked). MCP `bredbord-compile` (repo `.cursor/mcp.json` + `.mcp.json`) also exposes project workflow tools (pass `projectDir`, e.g. `~/code/hw/tape-echo`): `hwb_parts`/`hwb_validate`/`hwb_status`/`hwb_context`/`hwb_prime` plus writable `hwb_bom_*`, `hwb_order_attach`, `hwb_bredbord_audit`, `hwb_schematic_*`, `hwb_adapter_*`, `hwb_datasheet_fetch`, `hwb_project_new`. Human-only locks/gates are not exposed as MCP writes.

## Kickoff questionnaire (PO rounds)

Use `docs/conventions/kickoff-questionnaire.md` for Scene-1 questions: 5–6 questions per round, tables `Option | Reference | Pros | Cons`, a recommended default with one-line reason, example links, and letter answers (`1B 2B 3B...` / `all recommended`). No emojis or text walls. Always include an `Other` option (and free-text reply) on every question; use native choice/checkbox UI when the runtime supports it, otherwise Markdown tables with letter answers. Ask product direction first (Round 1), feature details second (Round 2). Record each answer with `hwb log decision` and update spec docs; never invent PO answers.

## Scenes and gates (1–7)

| Scene | Do | Gate / artifact |
| --- | --- | --- |
| 1 Kickoff | Run short QCM question rounds → `spec/goals.md`, `signal-chain.md`, `power.md`, `open-questions.md`; **reference benchmark `spec/circuit-benchmark.md` before BOM/parts** | G0/G1; `decisions/log.jsonl` |
| 2 BOM & orders | New revision files in `bom/versions/`, update `bom/current.yaml` (never overwrite), exports immutable, `orders/<ts>-<vendor>/index.yaml` links order line → BOM rev/ref | G2 inputs; tool events |
| 3 Schematic | Plan → human review → **emit before explain** (adapter from `hwb.yaml`); annotations in `spec/notes/` | schematic rev linked to BOM rev |
| 4 Bredbord | Datasheets + sha256 sidecars, audit findings, draft `locks/<ref>-<mpn>.yaml`, **human** locks pins; YAML netlist + LVS/compile (`circuits/*.yaml`) | G2/G3/G4 |
| 5 Bench | Checklist from selection; measurements in `events/bench.jsonl`; fix decision in `decisions/log.jsonl` | G5; **G6 first power-up human-only** |
| 6 PCB | Adapter-native PCB artifacts under `pcb/versions/`, fab export, optional order attach, diff/DRC | G7; exports hashed in `eda/manifest.yaml` |
| 7 Firmware | Rev-2 decision only (`decisions/log.jsonl`, `firmware` link in `hwb.yaml`) | No in-HWB firmware build |

## Hard rules

- **No generic parts without a benchmark.** Named reference designs/builders, trade-offs, sourcing risk, rejected alternatives. If the PO says “best/exceptional/boutique”, look it up even for cheap parts. Cost matters when asked — reference quality within budget beats luxury defaults.
- **Git files are source of truth.** Append-only JSONL (`decisions/`, `events/`), immutable revisions/exports, `.gitkeep` for shells; bulky PDFs/order blobs stay ignored with path+hash trace.
- **Human-only facts:** only a human sets `status: locked`, `locked_by: human`, `locked_at`; first power-up is never automated.
- **No fake evidence.** Use `seeded: true` or clear status in docs; live evidence comes from real tool runs.
- **Sourcing:** genuine ICs from reputable distributors (e.g. PT2399 fakes/factory rejects are common on cheap marketplaces).
- **Don't edit on disk while EasyEDA is open** if you own the `.eprj3` folder unless using the editor's sync-aware API/CLI.
- **Tool log:** record significant commands/CLI/MCP runs in `events/tool.jsonl` (`ts`, `kind`, `tool`, `inputs`, `outputs`, `exit`).

## Skills in this set

`hardware-datasheet`, `hardware-pin-bridge`, `hardware-bom-order`, `hardware-eda-sync`, and `bredbord-visualization` (desk compile/LVS). Use `triage`/`to-tickets` against the hardware project's own GitHub Issues, not `hardware-workbench`'s, for pedal work.
