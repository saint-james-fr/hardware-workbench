---
name: hardware-workbench
description: >-
  Work in a hardware project repo (one with an `hwb.yaml`): resume it, run `hwb validate`/`context`,
  walk scenes 1-7 and their gates, write bench scenarios, and keep decisions, events, locks and orders
  traceable. Use when the working folder is a hardware project, not the visualizer repo.
---

# Hardware project guide

`docs/…` paths below are in the **workbench repo**: the `hardware-workbench` checkout that
`visualizer.repo` in `hwb.yaml` names. `hwb …` means one of:

- the `hwb_*` MCP tools of the `hardware-workbench` server, with `projectDir` (preferred);
- `npm --prefix <workbench repo> run hwb -- …`, with an **absolute** project path, because `--prefix`
  changes the working directory.

## Start

1. Read the project's `AGENTS.md` and `hwb.yaml`.
2. `hwb context` — the resume pack: specs, decisions, open questions, BOM, locks, bench, recent runs.
3. `hwb status` — gates, what waits for the human, next step.
4. `hwb validate` — fix its errors before you trust LVS, a schematic or a board.

Vocabulary is in `GLOSSARY.md`; the file formats are in `docs/conventions/` (index: `README.md`).

## Scenes and gates

| Scene | Do | Gate / artifact |
| --- | --- | --- |
| 1 Kickoff | Question rounds in the format of `docs/conventions/kickoff-questionnaire.md` → `spec/goals.md`, `signal-chain.md`, `power.md`, `open-questions.md`; then the reference benchmark `spec/benchmark.md` | G0/G1; answers in `decisions/log.jsonl` |
| 2 BOM & orders | `hardware-bom-order` | G2 inputs; `bom/variants/<variant>/`, `orders/<id>/index.yaml` |
| 3 Schematic | Plan → HEA schematic audit → human review → **emit before explain**; notes in `spec/notes/` | `reports/hea/<variant>-electrical-audit.md`; schematic linked to its BOM revision |
| 4 Bredbord | Datasheets + sidecars, draft `locks/<ref>-<mpn>.yaml`, **human** locks the pins; YAML netlist + LVS | G2/G3/G4 |
| 5 Bench | Scenarios (below); a person measures; fixes go to `decisions/log.jsonl` | G5; **G6 first power-up is human-only** |
| 6 PCB | `hardware-pcb-layout`: constraints from datasheets first, then layout, `hwb pcb fab-check`, HEA DFM audit, independent review | G7; exports hashed in `eda/manifest.yaml` |
| 7 Firmware | Rev-2 decision only; link the firmware in `hwb.yaml` | No firmware build in HWB |

`meta.layout: netlist` or `meta.desk: skip` marks a PCB-only variant (`docs/conventions/circuit-desk.md`).
The PO can waive bench measurements (`docs/conventions/verification-policy.md`); the datasheet review and
the human locks stay.

## Hard rules

- **Benchmark before parts.** Named reference designs, trade-offs, sourcing risk, rejected alternatives
  (`docs/conventions/benchmark.md`). "Best" or "boutique" from the PO applies to cheap parts too.
- **Files are the source of truth.** `decisions/` and `events/` are append-only; BOM revisions and exports
  are immutable. PDFs and order blobs stay out of git, with path and hash in it.
- **Human-only facts.** Only a person sets `status: locked`, `locked_by`, `locked_at`, or powers a board for
  the first time. You draft the evidence.
- **Independent evidence.** A check counts only if its two sides have different sources, and only for the
  variant and revision it ran on. The author of a board does not give the final review.
- **Real evidence.** Mark sample data `seeded: true`; everything else comes from a run that happened.
- **PCB edit = new BOM revision** for that variant, linked in `eda/manifest.yaml` (`docs/conventions/bom.md`).
- **Faceplate, panel or enclosure front:** datasheet stack-up proof and alignment review before you order
  (`docs/conventions/panel-faceplate.md`).
- **Footprint status** is a bullet list: `refs — footprint — status — required action`.
- **Log** decisions with `hwb log decision`. Mutating `hwb` commands log themselves; add other significant
  tool runs (EDA CLI, exports) to `events/tool.jsonl`.

## Bench scenarios (scene 5)

One file per check, `reports/debug-scenarios/<id>.yaml`. `probes` and `instrument.mode` drive the
multimeter on the desk's Bench page; a person's results land in `events/bench.jsonl` with `scenario: <id>`.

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
    expect: { max: 50, unit: ohm }
    answer: pass-fail
```

`mode` is `off | dcv | acv | hz | ohm | diode | cont | ma | a`. `expect` (`min`, `max`, `unit`) is optional
and lets `hwb bench verify` compare with the simulator. Format:
`docs/conventions/workspace-files.md` § Debug scenarios; semantics and codes:
`docs/conventions/bench-checklist.md`. A malformed file is reported as `BENCH_SCHEMA_INVALID` and never runs.

## The other skills

`hardware-datasheet`, `hardware-pin-bridge` (evidence) · `hardware-bom-order` · `hardware-eda-sync`,
`hardware-pcb-layout` (EDA) · `hardware-engineering-assistant` (HEA audits) · `hardware-faceplate-design` ·
`hardware-3d-model`, `hardware-product-visualization` (models, renders) · `hardware-enclosure` (optional 3D print) · `hardware-artifact-export` (order
package) · `bredbord-visualization` (netlist to desk).
