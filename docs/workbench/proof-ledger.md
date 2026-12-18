---
date: 2026-12-18
topic: proof-ledger
status: active
project: tape-echo (https://github.com/saint-james-fr/tape-echo)
validates: catalog-review-v1.md
---

# PROOF ledger — tape-echo (v1)

One row per **PROOF** capability in [catalog-review-v1.md](./catalog-review-v1.md): what evidence proves it, where that evidence lives in **tape-echo**, and its current state.

**States**

| State | Meaning |
| --- | --- |
| **live** | Real artifact or command exists and is validated now |
| **implemented** | Harness command exists and is tested, but the live tape-echo evidence is not recorded yet |
| **seeded** | File shape/content seeded from the approved role-play (`roleplay-delay-pedal-session.md`); **not live evidence** until the walkthrough regenerates it |
| **open** | No evidence yet |
| **waived** | PO explicitly waived the live physical evidence (DS-2a); seeded artifacts stay labeled `seeded`, never claimed `live` |
| **have today** | Existing visualizer/MCP capability (predates conventions) |

**Rule:** `seeded` ≠ validated. Do not claim “HWB v1 validated” until every PROOF row is `live` or explicitly waived by the PO.

Local tape-echo checkout: `~/code/hw/tape-echo`. Verify project tree conventions with:

```bash
npm run hwb -- validate ~/code/hw/tape-echo
npm run hwb -- context ~/code/hw/tape-echo
```

---

## Cross-cutting & observability

| Capability | Evidence in tape-echo | State |
| --- | --- | --- |
| Full project kickoff (repo + `hwb.yaml` + dirs) | repo + `hwb.yaml` + directory tree; `hwb project new` scaffolds the same tree from template | **live** (scaffold) / **implemented** (CLI) |
| `decisions/log.jsonl` | `decisions/log.jsonl` (23 lines: 11 roleplay-seed decisions + 12 live benchmark/cost/PO decisions; **DS-1/DS-2/DS-3 + net-label wiring recorded 2026-12-18**) | **seeded + live** |
| `events/tool.jsonl` | `events/tool.jsonl` (8 seeded tool runs + 15 live runs: compile/validate/context/datasheet/BOM diff/EasyEDA/parity) | **seeded + live** |
| `events/session.jsonl` | `events/session.jsonl` (25 lines: 14 seeded + 11 live events incl. resolved DS needs-you answers + `decision_session`) | **seeded + live** |
| `events/bench.jsonl` | `events/bench.jsonl` (5 seeded bench steps) + `reports/bench-checklist-2026-12-18.md` | **seeded / PO-waived** (DS-2a waives live physical bench) |
| `locks/*.yaml` | `locks/u2-pt2399.yaml` — `status: draft`; pinout matches PT2399 datasheet p.3; human must set `locked` (G2) | **partial** (draft; human gate open) |
| `hwb context` resume pack | `npm run hwb -- context <project>` (markdown / `--json`); real cold-agent run logged in tape-echo `events/tool.jsonl` + `events/session.jsonl` (`cold_agent_resume`); resolves `resolved: true` open questions | **live** |

---

## Scene 1 — Kickoff

| Capability | Evidence in tape-echo | State |
| --- | --- | --- |
| `hwb project new --full` | `npm run hwb -- project new <dir>` copies `docs/conventions/templates/project`, creates dirs, substitutes name/paths; tests in `tests/harness-conventions.test.ts` | **implemented** |
| Guided interview skill → `spec/*.md` | `spec/goals.md`, `spec/signal-chain.md`, `spec/power.md`, `spec/open-questions.md`; **DS-1/DS-2c synced 2026-12-18** (3PDT, 1590B, proof-only topology, rev-2 STM32 scope); skill package live | **seeded** (roleplay baseline + live PO decisions) |
| Circuit/parts reference benchmark | `spec/circuit-benchmark.md` (PT2399 reference pass: Aion Vector/Deep Blue Delay, Circuit Salad, Electric Druid, Pedal Zone); `hwb validate` warns `BENCHMARK_MISSING`; rule in `docs/conventions/benchmark.md` | **live** |

---

## Scene 2 — BOM

| Capability | Evidence in tape-echo | State |
| --- | --- | --- |
| BOM revision create + `current` pointer | `bom/versions/2026-12-18-a.yaml` through `-d.yaml` (current), `bom/current.yaml`; **`hwb bom new-revision`** + **`hwb bom diff`** implemented/tested (`tests/harness-bom.test.ts`); `hwb validate` checks pointer, revision/filename match, reason/items/refs/qty; real diff ran on tape-echo C→D logged in `events/tool.jsonl` | **seeded** (files) / **implemented** (CLI) |
| Export DigiKey CSV | `bom/exports/digikey-2026-12-18-a-20261218T0015Z.csv`, `bom/exports/digikey-2026-12-18-b-20261218T0030Z.csv` (seeded); **DS-2(a): current BOM rev D still needs a real DigiKey CSV export (W1.6 work item)** | **seeded** (A/B) / **open** (rev D live export) |
| `hwb order attach` (parts) | `orders/2026-12-18-digikey/index.yaml` (files stay on disk, gitignored); **DS-2(a): seeded order stays seed; live physical order waived** | **seeded / PO-waived (live physical)** |
| Order line ↔ BOM rev ↔ ref | mapping in `orders/2026-12-18-digikey/index.yaml` (`mapping.status: needs-human-check`); **W1.6 resolves mapping or records waiver (alongside SBOM create/resolve)** | **seeded / open work item (W1.6)** |

---

## Scene 3 — Schematic

| Capability | Evidence in tape-echo | State |
| --- | --- | --- |
| Adapter flag in `hwb.yaml` | `adapters.schematic: easyeda-mcp`, `adapters.pcb: easyeda-mcp`; accepted by `hwb validate` | **live** |
| `schematic emit` | EasyEDA folder project `eda/tape-echo/`; P1 populated **proof-only** from `circuits/prototype-v1.yaml` with 33 library symbols + **83 net labels across 25 nets** — net labels are the HWB wiring style (PO decision: always; recorded in `decisions/log.jsonl`); file-level parity exact (25/25 nets, 83/83 pins, no missing/extra/count mismatch); reopened headless readback verified; `format validate` ok **0 errors** (1 CANVAS warning + 1 cross-file info); real tool trace in `events/tool.jsonl`; **DS-1 accepted: proof-only topology is v1 PROOF** (production deferred PRODUCT/rev-2); EasyEDA netlist export/DRC + live explain pending (W1.4); PCB empty | **partial** (proof-only net-label wired) |
| `schematic explain` | `spec/notes/clk-isolation.md` + decision in `decisions/log.jsonl`; live explain with citation still pending W1.4 | **seeded** |
| Schematic rev ↔ BOM rev link | `eda/manifest.yaml` records `schematic.page: sch/tape-echo-schematic/P1.esch2`, `schematic.revision: proof-only-netlabel-wired`, `schematic.bom_revision: 2026-12-18-d`, source netlist, `net_labels: 83`, `nets: 25`; proof-only, EasyEDA netlist export/DRC pending; **DS-2(b) track accepted for PROOF snapshot (apply W1.5)** | **live** (metadata; proof-only) |

---

## Scene 4 — Bredbord

| Capability | Evidence in tape-echo | State |
| --- | --- | --- |
| `datasheet fetch` + sha256 sidecar | `datasheets/PT2399.pdf`, `datasheets/OPA2134PA.pdf`, `datasheets/LM78L05.pdf` (gitignored) + `datasheets/*.sha256.json` sidecars in git; **`hwb datasheet fetch <mpn> --url|--file`** implemented and `hwb validate` verifies sidecar shape + on-disk hash (`tests/harness-datasheet.test.ts`) | **live** |
| `bredbord audit` report (archived) | `reports/bredbord-audit-2026-12-18.json` (manual agent audit; findings: `PINOUT_DRAFT_ONLY`, `OFFBOARD_OK`, `3D_GAP`, `ANALOG_TOPOLOGY_PROOF_ONLY`, `EDA_SCHEMATIC_PLACED_PROOF_ONLY`; still `seeded: true` / BOM rev B — W1.6 refresh against current circuit/BOM) | **seeded / refreshed** |
| Structured findings schema | `reports/bredbord-audit-2026-12-18.json` findings use `code`, `ref`, `expected`, `actual`, `next_action` | **seeded** |
| Human lock | `locks/u2-pt2399.yaml` — `status: draft` (pinout from datasheet p.3, evidence sidecar linked); human gate **G2 remains PO-only action** (do not set `locked_by: human` from agent) | **partial** |
| `validate` before compile/LVS | `hwb validate` enforces conventions (manifest, dirs, JSONL, BOM revisions/items, lock fields + evidence sidecar existence + `locked_by`/`locked_at` + lock ref present in circuit parts, datasheet sidecars + PDF hash, EDA manifest + export manifest hashes/paths) and **DS-3 Option B minimal lock↔circuit gate** (`LOCK_PINOUT_MISSING`, `LOCK_PINOUT_EXTRA`, `LOCK_MPN_MISMATCH`, `LOCK_PACKAGE_MISMATCH`; covers pins used in `nets`/`unconnected`, MPN/package where derivable, no pin-function↔net-name inference, `stale` stays manual; tests in `tests/harness-hardening.test.ts`); `docs/conventions/locks.md` + skills document running `hwb validate` before compile/LVS; real tape-echo validate run logged in `events/tool.jsonl` | **live** |
| `netlist_lvs` + `netlist_compile` (MCP) | tape-echo `circuits/prototype-v1.yaml` (mirrored in visualizer) compiles with 0 findings via CLI and **stdio MCP round-trip**: `tests/mcp-roundtrip.test.ts` calls `netlist_lvs`/`netlist_compile`; real run logged in `events/tool.jsonl` | **live** |
| Project `circuits/` + desk URL `?circuit=tape-echo/...` | `circuits/prototype-v1.yaml` in tape-echo; visualizer mirror `circuits/tape-echo/prototype-v1.yaml` + `circuits/library.yaml` entry; PT2399/OPA2134PA/TL072CP/LM78L05/`jack-6.35mm` support added | **live** (visualizer mirror is a copy; keep in sync) |

---

## Scene 5 — Bench

| Capability | Evidence in tape-echo | State |
| --- | --- | --- |
| Checklist generation from selection | `reports/bench-checklist-2026-12-18.md` (selection `J2, U4, AUDIO_R, GND`); seeded walkthrough | **seeded / PO-waived** (DS-2a waives live physical bench; seeds stay labeled) |
| Log measurements / outcomes | `events/bench.jsonl` (5 steps: U4 bias PASS, J2 tip FAIL, J2 sleeve FAIL, reflow PASS, audio PASS); seeded walkthrough; **DS-2(a) live physical bench waived** | **seeded / PO-waived** |

---

## Scene 6 — PCB

| Capability | Evidence in tape-echo | State |
| --- | --- | --- |
| Versioned PCB artifacts (adapter-native) | EasyEDA project has empty `pcb/tape-echo-pcb.epcb2` (manifest marks `pcb.status: empty-pending-layout`); `pcb/versions/` still empty; layout/gerber/manifest export rows pending; **DS-2(b) track accepted for tracked PROOF snapshot (W1.5)** | **partial** (scaffold only) |
| JLC PCB fab CSV export | `bom/exports/jlcpcb-pcb-fab-only-2026-12-18-b-20261218T0044Z.csv` (seeded; regenerate from current BOM rev in W1.5/W1.6) | **seeded** |
| EasyEDA Pro MCP → schematic + PCB | bridge connected on 4.1.128; project/board/schematic-page/PCB created; schematic P1 populated proof-only (33 components + 83 net labels/25 nets exact netlist parity, format validate 0 errors) and readback verified headless; `events/tool.jsonl` + `eda/manifest.yaml` updated; **DS-1 accepted proof-only**; **EasyEDA netlist export verification/DRC, live explain, PCB layout/DRC, exports + tracked snapshot open (W1.4/W1.5)** | **partial** |

---

## Scene 7 — Firmware / rev 2

| Capability | Evidence in tape-echo | State |
| --- | --- | --- |
| Rev-2 decision in `decisions/log.jsonl` | `rev2.tap-tempo` decision (STM32 candidate, tempo PLL into PT2399 VCO, firmware separate repo) + live confirmation `rev2.tap-tempo.confirm` (DS-2c, 2026-12-18) | **confirmed / live** |

---

## Harness vs visualizer split

| Layer | PROOF requirement | State |
| --- | --- | --- |
| Harness (`hwb`, conventions, project tree, logs) | `hwb project new --full`, `hwb validate`, `hwb context`, `hwb datasheet fetch`, `hwb bom new-revision`, `hwb bom diff` | **implemented** (v0 thin slice; conventions + BOM/datasheet/lock/EDA manifest validation) |
| Visualizer (`bredbord-compile`) | LVS, compile, desk, selection for bench | **live** for tape-echo prototype (PT2399/op-amps/regulator/1/4 in jacks, LVS clean); selection-for-bench UX **implemented** in visualizer (bench context/checklist UI + API) |

---

## Remaining to reach “validated”

**PO decisions DS-1/DS-2/DS-3 + net-label wiring are recorded (2026-12-18) in `decisions/log.jsonl`; no decision gates remain except PO human lock G2.** Next work chain is roadmap W1.3 → W1.7.

1. ~~**W1.3 grounding gate**~~ — **live**: DS-3 Option B minimal deterministic lock↔circuit check implemented in `hwb validate` (`LOCK_PINOUT_MISSING` / `LOCK_PINOUT_EXTRA` / `LOCK_MPN_MISMATCH` / `LOCK_PACKAGE_MISMATCH`; tests in `tests/harness-hardening.test.ts`; docs in `docs/conventions/locks.md` + skills; tape-echo validate run logged). Compile/LVS policy documented (`hwb validate` before compile/LVS).
2. **W1.2 human lock gate G2 (PO only)** — PO verifies PT2399 pinout from `datasheets/PT2399.pdf` p.3, then flips `locks/u2-pt2399.yaml` to `status: locked`, `locked_by: human`, `locked_at`; agents must not do this.
3. **W1.4 EasyEDA live schematic** — proof-only net-label wiring done (33 symbols, 83 net labels/25 nets exact parity, format validate 0 errors, readback); **DS-1 accepted proof-only topology**. Remaining: EasyEDA netlist export check + schematic DRC to corroborate connectivity, live `schematic explain` (e.g. `CLK_O`) with datasheet page citation, export artifact hashes into `eda/manifest.yaml` + `events/tool.jsonl`; align placeholder symbols/footprints as needed for the proof-only circuit.
4. **W1.5 EasyEDA live PCB + fab + snapshot** — layout through-hole-friendly board, DRC, Gerber/fab exports under `pcb/versions/<rev>/` with sha256 in manifest + tool log; JLC fab CSV from current BOM rev; **DS-2(b): switch `eda.git_policy: track`, commit `eda/tape-echo/`, tag `hwb/proof/v1`**.
5. **W1.6 BOM/export/SBOM/orders/audit/desk** — generate real DigiKey CSV export from current BOM rev D; **create/resolve SBOM** (normalized supplier BOM/SBOM artifact + warnings + ref/mapping resolution; minimal `hwb bom import` if needed or precise follow-up if scope grows); resolve/waive seeded order mapping without claiming live physical order; refresh `reports/bredbord-audit-*.json` against current circuit/BOM and sync netlist/BOM MPN drift (OPA2134PA vs TL072CP); verify desk compile + selection/bench panel; **DS-2(a): live physical bench waived — seeds stay labeled, never claimed live**; rev-2 confirmed (DS-2c); log every run.
6. **W1.7 PROOF close-out** — update every proof-ledger row to live or PO-waived with links; fresh-process `hwb context` cold-agent resume test; final typecheck/tests/`hwb validate`/LVS; update roadmap §1 + PROJECT-BRIEF/AGENTS; push/tag; only then mark "HWB v1 PROOF validated".
7. ~~**Cold-agent resume test (first pass)**~~ — **live**: fresh process ran `npm run hwb -- context ~/code/hw/tape-echo` from files only (0 convention findings; resume pack showed benchmark, BOM rev D, draft lock, decisions, tool runs, open questions); logged as `cold_agent_resume` in `events/session.jsonl` and `events/tool.jsonl`.
8. ~~**Skills packaging**~~ — **live**: `.cursor/skills/hardware-{workbench,datasheet,pin-bridge,bom-order,eda-sync}/SKILL.md` added alongside `bredbord-visualization`; review/install into the user's Cursor global skill path if desired.
9. ~~**MCP round-trip**~~ — **live**: `tests/mcp-roundtrip.test.ts` spawns `scripts/bredbord-mcp.ts` over stdio and calls `netlist_lvs` + `netlist_compile` on the tape-echo prototype (both LVS OK); logged in `events/tool.jsonl`.

## Known mock corrections to carry into the live run

- PT2399 is **DIP-16** (`locks/u2-pt2399.yaml`), not `pt2399-dip8.yaml` as the role-play chat line said.
- 1/4 in pedal jacks are supported now via `jack-6.35mm` (tip/ring/sleeve); J1 is stereo TRS in the YAML but ring is tied to GND in prototype v1.
- BOM rev `2026-12-18-b` was the first mock rev B; cost-aware draft rev `2026-12-18-d` is now `bom/current.yaml` (TL072CP default, OPA2134PA optional, 3PDT bypass, 1590B, quality film/electrolytic/metal-film parts; protection/mechanical parts marked draft). `circuits/prototype-v1.yaml` mirrors rev C pod values (50 kB) and still uses OPA2134PA — sync with rev D default TL072CP (or document mapping) in W1.1/W1.6.
- **PO decisions DS-1/DS-2/DS-3 recorded 2026-12-18:** DS-1 proof-only `prototype-v1.yaml` topology accepted for v1 PROOF (production deferred to PRODUCT/rev-2); DS-2(a) live physical order/bench waived + real DigiKey export/SBOM work items; DS-2(b) `eda.git_policy: track` for PROOF snapshot; DS-2(c) rev-2 confirmed; DS-3 Option B minimal lock↔circuit gate accepted.
- The first pass picked generic placeholder parts without a reference check; the rule is now normative (`docs/conventions/benchmark.md`, `BENCHMARK_MISSING` warning in `hwb validate`) and tape-echo has `spec/circuit-benchmark.md`.
- The datasheet filenames follow the BOM MPNs (`OPA2134PA.pdf` is the TI OPA2134 datasheet; `LM78L05.pdf` is the TI UA78L05 datasheet covering the standard 78L05 TO-92 pinout).
- **EasyEDA folder project layout:** the project root is `eda/tape-echo/` containing the `tape-echo.eprj3` index plus `sch/` and `pcb/`; open it with `--path eda/tape-echo/tape-echo.eprj3`. `hwb.yaml` / `eda/manifest.yaml` use `project_dir: eda/tape-echo`; **DS-2(b) accepted `eda.git_policy: track` for the tagged PROOF snapshot** — apply in W1.5 (current `.gitignore`/config still `ignore` until then; manifest stays tracked).
- **PO cost decisions (2026-12-18):** 3PDT true bypass selected (no relay), 1590B enclosure, TL072CP default op-amps with OPA2134PA optional, cost-aware BOM rev D current.
- `orders/2026-12-18-digikey/` PDF/CSV blobs are gitignored and intentionally not seeded; only the manifest is in git.

## Related

- [catalog-review-v1.md](./catalog-review-v1.md)
- [docs/conventions/README.md](../conventions/README.md)
- [roleplay-delay-pedal-session.md](./roleplay-delay-pedal-session.md)
- [ADR-0001](../adr/0001-tape-echo-proof-adapter-easyeda.md)
