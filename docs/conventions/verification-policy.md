---
date: 2026-12-19
topic: verification-policy
status: active
---

# Verification modes (PO choice per project)

Physical bench measurement is **not mandatory for every project**. The PO may choose between two
verification modes and records the choice in `decisions/log.jsonl` (`topic: verification.mode`).
Workspace **Settings → Verification mode** picks the default for new projects; the workspace scaffold
writes the initial `verification.mode` decision (overridable per project on the New project form), and
`hwb project new --verification-mode full-bench|desk-analysis` can record it for CLI scaffolds.

## Mode A — full bench (demo-pedal default)

- Datasheet/analysis review + human pin locks (G2) **and** physical bench checklist measurements
  (G5) + human first power-up (G6).
- Use when the circuit's analog behavior is the proof (delay pedal, power stages, audio path).

## Mode B — desk + datasheet analysis (PO choice, e.g. step-sequencer 2026-12-19)

Physical bench measurement steps may be **waived** (record the waiver decision); verification relies on:

1. **Datasheet grounding**: fetch primary manufacturer datasheet PDFs (`hwb datasheet fetch`),
   keep `datasheets/*.sha256.json` sidecars in git, extract pin tables
   (`hwb datasheet extract`) and draft `locks/<ref>-<mpn>.yaml` with page/section/quote evidence.
2. **Human datasheet-analysis review (G2)**: a human verifies the agent's reading of every
   datasheet — MPN/package, pinout/function table, supply/decoupling limits, pin↔net usage — and
   locks each ref (`status: locked`, `locked_by: human`). This replaces trusting a measurement
   table; wrong pinouts or citations must be caught here.
3. **LVS / breadboard proof**: `npm run lvs` (real solve+LVS), `hwb validate` clean,
   `hwb bredbord audit`, optional 3D/sim cross-checks (`hwb models gaps`, `hwb bench verify` as
   advisory only).
4. **If the board is physically built**: first power-up stays human-only (G6); bench measurements
   are optional evidence, not a blocking gate.
5. **Schematic/PCB**: adapter artifacts + net-label parity (`schematic plan/emit/explain`).

## Both modes — before a board order

`hwb pcb fab-check --variant <id> --bundle <dir>` passes (KiCad), and an independent review of that bundle
says ORDER. ERC, DRC, parity and checksums compare the design with itself; they cannot replace this. See
[fab-check.md](./fab-check.md).

## Gate summary (human intervention)

| Gate | Owner | Resolve |
| --- | --- | --- |
| G0/G1 goals, benchmark, spec | PO answers kickoff questions; agent writes files | Workspace Docs/Spec pages or `spec/*.md`; decisions via `hwb log decision` |
| G2 datasheet analysis / pin locks | **Human** verifies + locks in workspace lock UI (agents draft only) | 3D desk → Locks: check the pinout against the linked datasheet page, then lock; or API `setProjectLock` (human token) |
| BOM/orders mapping (needs-human-check) | Human confirms vendor/order lines | `orders/*/index.yaml` + `hwb order attach` |
| G5 bench measurements | **Waived in Mode B**; human optional | `events/bench.jsonl` or waiver decision |
| G6 first power-up | **Human only** | physical bench (not automatable) |
| G7 PCB/fab artifacts | Agent generates/hashes; `fab-check --bundle` + independent review; human checks fit and the JLC placement preview before ordering | `eda/manifest.yaml` + `hwb bredbord audit` |
