---
date: 2026-12-18
topic: agent-loop
status: active
---

# Golden agent loop (Hardware Workbench)

1. **Orient:** `hwb prime <project>` (skills list + project state) and `hwb context <project>` (cold-agent resume pack). Read `docs/plans/2026-12-18-proof-then-product-roadmap.md` §1 before choosing work.
2. **Author YAML:** edit `circuits/*.yaml` (or MCP `circuit_write` under `circuits/` / `agent-out/`).
3. **Validate first:** `hwb validate <project>` — conventions, DS-3 lock↔circuit gate, stale locks, circuit netlist sanity, BOM/datasheet/EDA manifest checks. Fix errors before trusting layout/LVS.
4. **LVS / compile:** `npm run lvs -- circuits/<file>.yaml` or MCP `netlist_lvs`; `npm run compile -- circuits/<file>.yaml -o agent-out/<slug>.breadboard.json` or MCP `netlist_compile`.
5. **Open in desk:** `npm run dev` → `http://localhost:5173/app/?circuit=<library-path>` (circuits) or `?project=<project>&variant=<variant>` (linked hardware project, e.g. `tape-echo` / `prototype-v1`). Docs drawer + Bench panel read the project tree; human-only lock UI writes locks only with `actor: human`.
6. **Record evidence:** mutating CLI/MCP write actions (`bom new-revision`, `bom export`, `bom import` non-dry-run, `order attach`, `bredbord audit` when writing a report, `adapter kicad-import` with `--out`/`out`, `datasheet fetch`, `project new`) automatically append **exactly one** schema-valid `tool.run` event to `events/tool.jsonl` with inputs, artifact paths + sha256, counts/warnings, and exit status. Read-only commands and dry-runs do not log; `hwb log decision --topic ... --decision ...` / `hwb log session --kind ... --body ...` (or MCP `hwb_log`) append to `decisions/log.jsonl` / `events/session.jsonl` (default `by: agent`, no tool self-log). Export artifacts via `hwb bom export`, `hwb order attach`, adapter CLI/MCP, then hash into `eda/manifest.yaml`.
7. **Model gaps / 3D / bench:** `hwb models gaps <project>` (or `hwb bredbord audit`) surfaces `3D_GAP` (specific/precision/mechanical/enclosure) and `SIM_MODEL_GAP` (unmodelled parts); use the `hardware-3d-model` skill to research/model high-specificity assets into `assets/parts/<ref>.glb` + `assets/parts/manifest.yaml` (skip generic shared ICs/passives; human validates precision). Typed bench steps can be cross-checked advisory via `hwb bench verify`; datasheet pin tables via `hwb datasheet extract` (drafting aid only; human locks).
8. **Handoff:** `hwb status <project>` (gates/needs-you) + `hwb context <project>`; cold agent resumes from files alone.

MCP equivalents (26 tools total): circuit tools (`circuits_list`, `circuit_read`, `circuit_write`, `netlist_lvs`, `netlist_compile`) and project workflow/logging tools (`hwb_validate`, `hwb_status`, `hwb_context`, `hwb_prime`, `hwb_bom_new_revision/export/import`, `hwb_bom_diff`, `hwb_order_attach`, `hwb_bredbord_audit`, `hwb_schematic_plan/explain/emit`, `hwb_adapter_list/kicad-import`, `hwb_datasheet_fetch/extract`, `hwb_model_gaps`, `hwb_bench_verify`, `hwb_project_new`, `hwb_log`). Human-only locks/gates are NOT exposed as MCP writes (see [mcp-proof.md](./mcp-proof.md)).
