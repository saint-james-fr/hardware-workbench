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
6. **Record evidence:** append runs to `events/tool.jsonl`, decisions to `decisions/log.jsonl`, open questions to `events/session.jsonl`; export artifacts via `hwb bom export`, `hwb order attach`, adapter CLI/MCP, then hash into `eda/manifest.yaml`.
7. **Handoff:** `hwb status <project>` (gates/needs-you) + `hwb context <project>`; cold agent resumes from files alone.

MCP equivalents: circuit tools (`circuits_list`, `circuit_read`, `circuit_write`, `netlist_lvs`, `netlist_compile`) and project workflow tools (`hwb_validate`, `hwb_status`, `hwb_context`, `hwb_prime`, `hwb_bom_new_revision/export/import`, `hwb_bom_diff`, `hwb_order_attach`, `hwb_bredbord_audit`, `hwb_schematic_plan/explain/emit`, `hwb_adapter_list/kicad-import`, `hwb_datasheet_fetch`, `hwb_project_new`). Human-only locks/gates are NOT exposed as MCP writes (see [mcp-proof.md](./mcp-proof.md)).
