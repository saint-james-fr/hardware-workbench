---
date: 2026-12-19
topic: hea-workflow-audit
status: completed — Phase 1 committed before EasyEDA experiments
---

# HEA / skills / workflow audit — 2026-12-19

This audit covered the HWB harness implementation, skills, rules, BOM/variant linkage and
documentation before starting the EasyEDA multipage schematic and PCB experiments. It is the
companion to [docs/conventions/hea.md](../conventions/hea.md) and
[docs/conventions/bom.md](../conventions/bom.md).

## Findings and remediation

| # | Finding | Remediation |
| --- | --- | --- |
| 1 | HEA was only vendored (`docs/workbench/hea/`) + wrapper skill + one `AGENTS.md` bullet; no harness/CLI/MCP/context/status/readiness integration. | Added `src/harness/hea.ts` (catalog, report path/status/staleness, deterministic calculator runner), CLI `hwb hea list/status/calc/template`, MCP `hwb_hea_status`/`hwb_hea_calc` (HEA list/template tools added later in the operations-registry pass), `hwb_context` HEA section, `hwb_status` HEA section, `PRIME_SKILLS` + prime output, and `hea` summaries in `schematic emit` / `pcb emit`. |
| 2 | HEA was framed as optional advisory promptware rather than the reference methodology; user directive: **HEA is the reference; do not substitute ad-hoc judgment; iterate on its output**. | Updated `AGENTS.md`, `docs/conventions/hea.md`, `.cursor/skills/hardware-engineering-assistant/SKILL.md`, `hardware-workbench`, `hardware-pcb-layout`, `hardware-eda-sync`, `docs/workbench/agent-loop.md`, `docs/agents/agent-routing.md` with the HEA reference loop (audit → fix/waive → rerun) and `reports/hea/` convention. |
| 3 | No canonical rule required custom/verify/online/missing footprint reports as bullet points. | Added the **Footprint reporting rule** to `AGENTS.md`, `docs/conventions/footprints.md` (§ Reporting rule — canonical), `.cursor/skills/hardware-workbench/SKILL.md`, `hardware-pcb-layout/SKILL.md`, `hardware-engineering-assistant/SKILL.md`, `hardware-eda-sync/SKILL.md`, and the project `AGENTS.md` template. |
| 4 | BOMs were already variant-scoped, but EasyEDA LCSC substitutions (`R6/R8 C881409`, `R9/R10 C102243`, `C9 C141037`) had no BOM revision and manifest EDA entries did not link BOM revisions; no validation for variant BOM links. | Clocker EasyEDA variant got BOM revision **`2026-12-19-c`** via `hwb bom new-revision` with updated items/links; `eda/manifest.yaml` now declares `variants.<id>.schematic.bom_revision` (`kicad` = `2026-12-19-b`, `easyeda` = `2026-12-19-c`). Added validation `EDA_BOM_REVISION_INVALID` / `EDA_BOM_REVISION_MISSING` (error) and `EDA_BOM_REVISION_STALE` (warning) in `validateEda`, tests, and docs (`bom.md`, `eda-storage.md`). |
| 5 | MCP tool-count/list drift across docs: `AGENTS.md` 34, template AGENTS 34, `scripts/hwb-mcp.ts` 29, `agent-loop.md` 27, `mcp-proof.md` 27; tool lists incomplete/duplicated. | Historical fix anchored a 36-tool list; a later pass moved tools to one operation registry and generated `docs/workbench/mcp-tools.md` from it (`npm run hwb -- ops`, 44 tools), with `tests/docs-consistency.test.ts` guarding drift. |
| 6 | `PRIME_SKILLS` omitted `hardware-pcb-layout` and `hardware-engineering-assistant` even though both exist and are part of the workflow. | Added both to `PRIME_SKILLS`; prime/status now include HEA and route PCB work to the layout skill. |
| 7 | Clocker HEA report lived at `reports/schematic/clocker-pcb-v2-hea-audit.md` rather than the `reports/hea/` convention; no status discovery for it. | Moved to `reports/hea/clocker-pcb-v2-advisory-audit.md`, updated references, and verified `hwb hea status --variant ...` discovers/parses it (status/revision/tags/staleness). `hwb status`/`context`/`schematic emit`/`pcb emit` surface it. |
| 8 | `docs/conventions/README.md`, `footprints.md`, `bom.md`, `eda-storage.md` lacked HEA/BOM-link/footprint-rule links; project template lacked HEA command/skill/rule pointers. | Added `hea.md` to the conventions index/CLI list; documented BOM↔PCB variant link + validation codes; added HEA/footprint/BOM rules and skills/commands to the project template. |

## Verification (Phase 1)

- HWB: `npm run typecheck`; `npm test` (all suites, including new `tests/harness-hea.test.ts` and
  updated `tests/mcp-roundtrip.test.ts`, `tests/harness-conventions.test.ts`).
- Clocker: `hwb validate` (0 errors; known warnings only), `hwb bom diff 2026-12-19-b 2026-12-19-c --variant clocker-pcb-v2-easyeda`,
  `hwb hea status --project clocker --variant <id>`, `hwb footprints check` both variants,
  SKiDL tests/ruff unaffected.
- Contract: HEA remains advisory, never promotes to human locks; report staleness is advisory;
  validation errors for malformed/missing variant BOM links, warning for stale links.

## Deferred to experiments (next)

- E1: EasyEDA multipage/hierarchical schematic mirroring KiCad, with PDFs readable in the
  app/visualizer (PDF viewing + multipage handling).
- E2: detached EasyEDA MCP + HEA PCB-from-schematic layout experiment; BOM/CPD/fab changes follow the
  variant BOM revision workflow above.
