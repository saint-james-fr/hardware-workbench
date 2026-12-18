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
| Full project kickoff (repo + `hwb.yaml` + dirs) | tape-echo repo + `hwb.yaml` + directory tree validated 0 errors; `hwb project new` scaffolds the same tree from template; tests in `tests/harness-conventions.test.ts` | **live** |
| `decisions/log.jsonl` | `decisions/log.jsonl` (26 lines: 11 roleplay-seed decisions explicitly labeled `seeded: true` (metadata correction; decision content historical) + 15 live benchmark/cost/PO/model decisions incl. **DS-1/DS-2/DS-3 + net-label wiring + live CLK_O explain + G2 human lock + 1590B enclosure GLB model**); real tape-echo evidence linked | **roleplay-seed (seeded:true) + live** |
| `events/tool.jsonl` | `events/tool.jsonl` (56 lines: 8 seeded tool runs + 48 live runs: compile/validate/context/datasheet/BOM diff/EasyEDA/parity/PCB/fab/SBOM/audit/cold-resume/final checks + G2 lock/validate + post-G2 audit hash verification + datasheet sha256 verification + lock evidence digest binding + lock hash backfill + 1590B GLB model) | **seeded + live** |
| `events/session.jsonl` | `events/session.jsonl` (32 lines: 14 seeded + 18 live events incl. resolved DS/order/EasyEDA needs-you, `decision_session`, W1.4/W1.5/W1.6 progress, `cold_agent_resume` #2, G2 lock closed, 1590B asset progress; seeded open-question keeps original `ts` with explicit `resolved_at`/`resolved_ref` metadata) | **seeded + live** |
| `events/bench.jsonl` | `events/bench.jsonl` (5 seeded bench steps) + `reports/bench-checklist-2026-12-18.md` | **seeded / PO-waived** (DS-2a waives live physical bench) |
| `locks/*.yaml` | `locks/u2-pt2399.yaml` — `status: locked`, `locked_by: human`, `locked_at: 2026-12-18T08:56:23Z`, content hashes `pinout_sha256`/`evidence_sha256` (PT2399 DIP-16 pinout matches datasheet p.3, evidence sidecar linked + digest-bound `sha256`); `events/locks.jsonl` lock history backfilled; DS-3 validate gate passes; **G2 human lock CLOSED by PO confirmation** | **live** |
| `hwb context` resume pack | `npm run hwb -- context <project>` (markdown / `--json`); cold-agent resume #2 run in a fresh process logged in `events/tool.jsonl` + `events/session.jsonl` (`cold_agent_resume`): 0 convention findings, BOM rev D, tracked EDA snapshot + 7 export hashes; G2 was the only then-open NEEDS YOU and is now closed (locks U2 locked human); resolves `resolved: true` open questions | **live** |

---

## Scene 1 — Kickoff

| Capability | Evidence in tape-echo | State |
| --- | --- | --- |
| `hwb project new --full` | `npm run hwb -- project new <dir>` copies `docs/conventions/templates/project`, creates dirs, substitutes name/paths; tests in `tests/harness-conventions.test.ts`; tape-echo tree conforms 0 findings | **live** |
| Guided interview skill → `spec/*.md` | `spec/goals.md`, `spec/signal-chain.md`, `spec/power.md`, `spec/open-questions.md`, `spec/schematic-plan.md`, `spec/circuit-benchmark.md`; **DS-1/DS-2/DS-3 synced 2026-12-18** (3PDT, 1590B, proof-only topology, rev-2 STM32 scope, order mapping resolved); interview skill package present; roleplay baseline provenance labeled | **live** (PO-synced spec; seeded origin noted) |
| Circuit/parts reference benchmark | `spec/circuit-benchmark.md` (PT2399 reference pass: Aion Vector/Deep Blue Delay, Circuit Salad, Electric Druid, Pedal Zone); `hwb validate` warns `BENCHMARK_MISSING`; rule in `docs/conventions/benchmark.md` | **live** |

---

## Scene 2 — BOM

| Capability | Evidence in tape-echo | State |
| --- | --- | --- |
| BOM revision create + `current` pointer | `bom/versions/2026-12-18-a.yaml` through `-d.yaml` (current D), `bom/current.yaml`; **`hwb bom new-revision`** + **`hwb bom diff`** implemented/tested (`tests/harness-bom.test.ts`); `hwb validate` checks pointer, revision/filename match, reason/items/refs/qty; real diff ran C→D logged; rev D stays procurement-draft (audit warning) | **live** |
| Export DigiKey CSV | **live:** real export from current BOM rev D → `bom/exports/digikey-2026-12-18-d-20261218T084631Z.csv` (38 rows, sha256 `65b7262d…` logged in `events/tool.jsonl`); seeded A/B exports preserved immutable; BOM rev D remains draft/procurement-unverified (SBOM warning) | **live** (rev D) / seeded A/B historical |
| `hwb order attach` (parts) | `orders/2026-12-18-digikey/index.yaml` in git; invoice/vendor-CSV blobs are gitignored and intentionally not seeded (not present on disk); **DS-2(a): seeded historical order stays seed; live physical order waived, never claimed live**; mapping resolved below | **seeded / PO-waived (live physical)** |
| Order line ↔ BOM rev ↔ ref | `orders/2026-12-18-digikey/index.yaml` mapping status **`matched`** against BOM rev `2026-12-18-b` (line 3 → U1 OPA2134PA, line 4 → U2 PT2399); current rev D U1/U3/U4 TL072CP documented, historical rev B untouched; DS-2(a) live physical order waived; visualizer needs-you order mapping cleared | **live** (seeded historical mapping resolved) |
| Supplier BOM / SBOM create + resolve | `bom/sbom/tape-echo-sbom-2026-12-18-d.json` (`hwb.sbom.v0`): 38 items, 28 resolved (21 exact + 7 placeholder-equivalent), 10 bom-only, **0 unresolved**; 5 warnings (`BOM_PROCUREMENT_DRAFT`, `BOM_ONLY_NOT_IN_PROOF_NETLIST`, `SCHEMATIC_PLACEHOLDER_EQUIVALENTS`, `ORDER_SEEDED_HISTORICAL_NO_LIVE_PHYSICAL`, `OPAMP_DEFAULT_CHANGED_SINCE_ORDER`); sources+sha256 + order mapping resolution included; `hwb bom import` CLI implemented in P2.1 (`tests/harness-cli-parity.test.ts`; no external supplier SBOM existed in the DS-2(a)-waived physical path) | **live** (normalized artifact; CLI import P2.1) |

---

## Scene 3 — Schematic

| Capability | Evidence in tape-echo | State |
| --- | --- | --- |
| Adapter flag in `hwb.yaml` | `adapters.schematic: easyeda-mcp`, `adapters.pcb: easyeda-mcp`; accepted by `hwb validate` | **live** |
| `schematic emit` | EasyEDA folder project `eda/tape-echo/`; P1 populated **proof-only** from `circuits/prototype-v1.yaml` with **28 library symbols** (matching 28 YAML parts) + **83 net labels across 25 nets** — net labels are the HWB wiring style (PO decision: always; recorded in `decisions/log.jsonl`); **EasyEDA JLCEDA netlist export corroborates exact parity** (25/25 nets, 83/83 pins, 0 missing/extra/mismatch; jack terminal aliases tip/ring/sleeve = pins 1/2/3) with artifacts `reports/schematic/tape-echo-netlist-2026-12-18.json` + parity JSON and sha256 in `eda/manifest.yaml` + `events/tool.jsonl`; **schematic DRC 0 fatalError/error, 1 expected warning** (`SHOWDANDLING` single-pin `LPF1_OUT` net matches YAML; `J2.2/J3.2/RV1.3` No-Connect); `format validate` ok **0 errors** (1 COMPANION_MISSING warning + 1 REF_UNVERIFIABLE info); 1 nF caps aligned to real faratronic `C242E102J20C350` film device; BOM-only unconnected symbols D1/D2/LED1/DC1/RLED removed; **DS-1 accepted: proof-only topology is v1 PROOF** (production deferred PRODUCT/rev-2); PCB routed/exported in Scene 6 (W1.5) | **live** (proof-only) |
| `schematic explain` | `spec/notes/clk-isolation.md` (live) + `decisions/log.jsonl` `schematic.explain.clk-o.live`; live explain for `CLK_O` cites `datasheets/PT2399.pdf` **p.3 PIN DESCRIPTION** (pin 5 `CLK_O` = system clock output; pin 6 `VCO` = frequency adjustment) with netlist export corroboration (`CLK_O = U2.5, C1.1`; `C1.2` on `GND`); logged in `events/tool.jsonl` | **live** |
| Schematic rev ↔ BOM rev link | `eda/manifest.yaml` records `schematic.page: sch/tape-echo-schematic/P1.esch2`, `schematic.revision: proof-only-netlabel-wired`, `schematic.bom_revision: 2026-12-18-d`, source netlist, `components: 28`, `net_labels: 83`, `nets: 25`, netlist export + DRC status, and three export hashes (`schematic-netlist`, `schematic-drc`, `schematic-netlist-parity`) plus PCB/fab/JLC export hashes; proof-only; **DS-2(b) applied (`eda.git_policy: track`, snapshot committed, tag `hwb/proof/v1`)** | **live** (metadata; proof-only) |

---

## Scene 4 — Bredbord

| Capability | Evidence in tape-echo | State |
| --- | --- | --- |
| `datasheet fetch` + sha256 sidecar | `datasheets/PT2399.pdf`, `datasheets/OPA2134PA.pdf`, `datasheets/LM78L05.pdf` (gitignored) + `datasheets/*.sha256.json` sidecars in git; **`hwb datasheet fetch <mpn> --url|--file`** implemented and `hwb validate` verifies sidecar shape + on-disk hash (`tests/harness-datasheet.test.ts`) | **live** |
| `bredbord audit` report (archived) | `reports/bredbord-audit-2026-12-18.json` refreshed against current circuit/BOM rev D/schematic/PCB + closed G2: `seeded: false`, `report_kind: agent-audit`, BOM rev `2026-12-18-d`, 1 warning (`BOM_PROCUREMENT_UNVERIFIED`) + 11 info findings (`PINOUT_HUMAN_LOCKED`, `OFFBOARD_OK`, `3D_GAP`, `ANALOG_TOPOLOGY_PROOF_ONLY`, `MPN_ALIGNED_TL072CP`, `BOM_ONLY_NOT_IN_PROOF_NETLIST`, `EDA_SCHEMATIC_VERIFIED_PROOF_ONLY`, `EDA_PCB_ROUTED_DRC_CLEAN`, `ORDER_SEEDED_HISTORICAL_MATCHED`, `BENCH_SEEDED_WAIVED`, `REV2_DECISION_CONFIRMED`); sha256 logged (post-G2 audit hash entry appended in `events/tool.jsonl`; earlier pre-G2 hash line retained as historical) | **live** |
| Structured findings schema | `reports/bredbord-audit-2026-12-18.json` findings use `severity`, `code`, `ref`, `expected`, `actual`, `next_action` (refreshed live report, 12 findings) | **live** |
| Human lock | `locks/u2-pt2399.yaml` — **`status: locked`, `locked_by: human`, `locked_at: 2026-12-18T08:56:23Z`**, PINOUT from datasheet p.3, evidence sidecar linked, DS-3 validate gate passes; **G2 CLOSED** by explicit PO confirmation; audit finding `PINOUT_HUMAN_LOCKED`; visualizer lock UI detects human lock | **live** |
| `validate` before compile/LVS | `hwb validate` enforces conventions (manifest, dirs, JSONL, BOM revisions/items, lock fields + evidence sidecar existence + `locked_by`/`locked_at` + lock ref present in circuit parts, datasheet sidecars + PDF hash, EDA manifest + export manifest hashes/paths) and **DS-3 Option B minimal lock↔circuit gate** (`LOCK_PINOUT_MISSING`, `LOCK_PINOUT_EXTRA`, `LOCK_MPN_MISMATCH`, `LOCK_PACKAGE_MISMATCH`; covers pins used in `nets`/`unconnected`, MPN/package where derivable, no pin-function↔net-name inference, `stale` stays manual; tests in `tests/harness-hardening.test.ts`); `docs/conventions/locks.md` + skills document running `hwb validate` before compile/LVS; real tape-echo validate run logged in `events/tool.jsonl` | **live** |
| `netlist_lvs` + `netlist_compile` (MCP) | tape-echo `circuits/prototype-v1.yaml` (mirrored in visualizer) compiles with 0 findings via CLI and **stdio MCP round-trip**: `tests/mcp-roundtrip.test.ts` calls `netlist_lvs`/`netlist_compile`; real run logged in `events/tool.jsonl` | **live** |
| Project `circuits/` + desk URL `?circuit=tape-echo/...` | `circuits/prototype-v1.yaml` in tape-echo; visualizer mirror `circuits/tape-echo/prototype-v1.yaml` **byte-identical** + `circuits/library.yaml` entry; U1/U3/U4 synced to BOM rev D default **TL072CP** (OPA2134PA optional retained); PT2399/TL072CP/OPA2134PA/LM78L05/`jack-6.35mm` support; compile 28 parts/55 wires 0 findings + LVS OK logged | **live** |

---

## Scene 5 — Bench

| Capability | Evidence in tape-echo | State |
| --- | --- | --- |
| Checklist generation from selection | `reports/bench-checklist-2026-12-18.md` (selection `J2, U4, AUDIO_R, GND`); seeded walkthrough; **verified** project registry discovers tape-echo/prototype-v1 with linked mirror, bench selection context for U4 = refs [U4] / nets [AUDIO_R, GND, MIX_OUT, PWR_9V] / holes, checklist parses 5 steps and merges seeded events; UI/API implemented | **seeded / PO-waived** (DS-2a waives live physical bench; seeds stay labeled) |
| Log measurements / outcomes | `events/bench.jsonl` (5 steps: U4 bias PASS, J2 tip FAIL, J2 sleeve FAIL, reflow PASS, audio PASS; all `seeded: true`); **DS-2(a) live physical bench waived — seeds stay labelled, never claimed live** | **seeded / PO-waived** |

---

## Scene 6 — PCB

| Capability | Evidence in tape-echo | State |
| --- | --- | --- |
| Versioned PCB artifacts (adapter-native) | EasyEDA `pcb/tape-echo-pcb.epcb2` routed proof-only board: **28 footprints**, 2 layers, **101.6 x 58.42 mm (4000 x 2300 mil)** 1590B-friendly outline, 215 copper segments, auto-route 24/25 nets (single-pin `LPF1_OUT` needs no route), **PCB DRC 0 errors/0 warnings (strict gate true)**, `format validate` 0 errors/0 warnings/1 info; artifacts in `pcb/versions/2026-12-18-proof-v1/`: `tape-echo-gerbers.zip` (14 files incl. GTL/GBL/GTO/GBO/GTS/GBS/GKO + PTH/NPTH/via drills), `tape-echo-pick-and-place.tsv`, `tape-echo-pcb-drc-2026-12-18.json`; sha256 in `eda/manifest.yaml` + `events/tool.jsonl`; **DS-2(b) applied: `eda.git_policy: track`, `eda/tape-echo/` committed, tag `hwb/proof/v1`** | **live** |
| JLC PCB fab CSV export | **live:** `bom/exports/jlcpcb-pcb-fab-only-2026-12-18-d-20261218T084424Z.csv` from current BOM rev D (2-layer, 1.6 mm, 1 oz, green, HASL, qty 1, fab-only/smt off; sha256 in `eda/manifest.yaml` + `events/tool.jsonl`); seeded rev B export preserved immutable | **live** |
| EasyEDA Pro MCP → schematic + PCB | bridge connected on 4.1.128; schematic P1 proof-only (28 symbols, 83 net labels/25 nets, netlist export parity exact, DRC 0 errors/1 expected warning, live CLK_O explain) and **PCB routed proof-only** (28 footprints, 2-layer 101.6x58.42 mm, 215 copper segments, DRC clean); Gerber/pick-place/DRC artifacts + hashes in `pcb/versions/2026-12-18-proof-v1/`, `eda/manifest.yaml`, `events/tool.jsonl`; **DS-1 accepted proof-only; DS-2(b) applied (`track`, committed `eda/tape-echo/`, tag `hwb/proof/v1`)** | **live** (proof-only) |

---

## Scene 7 — Firmware / rev 2

| Capability | Evidence in tape-echo | State |
| --- | --- | --- |
| Rev-2 decision in `decisions/log.jsonl` | `rev2.tap-tempo` decision (STM32 candidate, tempo PLL into PT2399 VCO, firmware separate repo) + live confirmation `rev2.tap-tempo.confirm` (DS-2c, 2026-12-18) | **confirmed / live** |

---

## Harness vs visualizer split

| Layer | PROOF requirement | State |
| --- | --- | --- |
| Harness (`hwb`, conventions, project tree, logs) | `hwb project new --full`, `hwb validate` (conventions + DS-3 lock↔circuit gate + EDA export hashes), `hwb context`, `hwb datasheet fetch`, `hwb bom new-revision`, `hwb bom diff`, `hwb status`, `hwb prime`, `bom export/import`, `order attach`, `bredbord audit`, `schematic plan/emit/explain`, `adapter list/kicad-import`; all implemented/tested (P2.1 parity in `tests/harness-cli-parity.test.ts`, adapters in `tests/harness-adapters.test.ts`) and core commands exercised live on tape-echo; `hwb validate` P2.2 depth includes JSON schemas, stale-lock detection, and circuit netlist sanity; MCP project workflow tools mirror CLI read/analyze + writable workflows (`hwb_validate` stays read-only; human-only physical-fact locks/gates not exposed; `tests/mcp-roundtrip.test.ts`) + circuit write path | **live** |
| Visualizer (`bredbord-compile`) | LVS, compile, desk, selection for bench | **live** for tape-echo prototype (PT2399/TL072CP/regulator/1/4 in jacks, compile 28 parts/55 wires 0 findings, LVS clean); project registry + bench selection/checklist UI/API verified against tape-echo (DS-2a waives live physical bench) |

---

## Remaining to reach “validated”

**HWB v1 PROOF VALIDATED (2026-12-18 08:56:23Z).** Agent-side chain W1.3–W1.7 complete; PO decisions DS-1/DS-2/DS-3 + net-label wiring recorded; **G2 PT2399 human lock closed by PO** (`locks/u2-pt2399.yaml` status locked, locked_by human, locked_at 2026-12-18T08:56:23Z). Every PROOF row is **live** or **explicitly PO-waived** (seeded order/bench stay labelled/waived per DS-2a); `hwb validate` 0/0; cold-agent resume #2 logged; tag `hwb/proof/v1` re-pointed to final validated snapshot `d43b344` (initial W1.5 pointer `d710f3a` historical); validation summary archived.

1. ~~**W1.3 grounding gate**~~ — **live**: DS-3 Option B minimal deterministic lock↔circuit check implemented in `hwb validate` (`LOCK_PINOUT_MISSING` / `LOCK_PINOUT_EXTRA` / `LOCK_MPN_MISMATCH` / `LOCK_PACKAGE_MISMATCH`; tests in `tests/harness-hardening.test.ts`; docs in `docs/conventions/locks.md` + skills; tape-echo validate run logged). Compile/LVS policy documented (`hwb validate` before compile/LVS).
2. ~~**W1.2 human lock gate G2 (PO only)**~~ — **closed/live**: PO explicitly confirmed G2; `locks/u2-pt2399.yaml` = `status: locked`, `locked_by: human`, `locked_at: 2026-12-18T08:56:23Z`; pinout matches `datasheets/PT2399.pdf` p.3; validate green; audit `PINOUT_HUMAN_LOCKED`.
3. ~~**W1.4 EasyEDA live schematic**~~ — **live (proof-only)**: 28 symbols matching `prototype-v1.yaml`, 83 net labels/25 nets; EasyEDA JLCEDA netlist export corroborates exact 25-net/83-pin parity (`reports/schematic/tape-echo-netlist-2026-12-18.json` + parity report, sha256 in `eda/manifest.yaml`); schematic DRC 0 errors/1 expected warning (single-pin `LPF1_OUT`); format validate 0 errors; 1 nF caps aligned to real film device; BOM-only unconnected symbols removed; live `CLK_O` explain cites PT2399 datasheet p.3; logged in `events/tool.jsonl`.
4. ~~**W1.5 EasyEDA live PCB + fab + snapshot**~~ — **live**: 2-layer 101.6x58.42 mm 1590B-friendly board routed (28 footprints, 215 copper segments, 24/25 nets; single-pin `LPF1_OUT` none), PCB DRC 0 errors/0 warnings, Gerber zip + pick-and-place + DRC report in `pcb/versions/2026-12-18-proof-v1/` with sha256 in `eda/manifest.yaml` + `events/tool.jsonl`; new JLC fab CSV from BOM rev D; **DS-2(b) applied: `eda.git_policy: track`, `eda/tape-echo/` committed, tag `hwb/proof/v1`**.
5. ~~**W1.6 BOM/export/SBOM/orders/audit/desk**~~ — **live**: real DigiKey CSV export from current BOM rev D (`bom/exports/digikey-2026-12-18-d-20261218T084631Z.csv`, 38 rows); normalized SBOM artifact (`bom/sbom/tape-echo-sbom-2026-12-18-d.json`, 0 unresolved refs, 5 warnings); seeded historical order mapping resolved `matched` against BOM rev B (live physical order/bench PO-waived, seeds stay labelled); circuit + mirror synced to TL072CP; audit report refreshed (`seeded:false`, BOM rev D, 12 findings); desk compile 28 parts/55 wires 0 findings + LVS OK + bench selection/checklist panel verified; `hwb bom import` precise Phase 2 follow-up logged; rev-2 confirmed.
6. ~~**W1.7 PROOF close-out**~~ — **validated**: every proof-ledger row live or PO-waived with evidence links (G2 closed by PO); fresh-process `hwb context` cold-agent resume #2 logged; final `npm run typecheck` pass, `npm test` 63 files / 553 tests passed (1 file / 2 tests skipped), `hwb validate` 0/0, `LVS: OK`; roadmap §1 + PROJECT-BRIEF/AGENTS updated; tag `hwb/proof/v1` pushed; validation summary archived at `reports/validation-summary-2026-12-18.md`. **HWB v1 PROOF validated.**
7. ~~**Cold-agent resume test (first pass)**~~ — **live**: fresh process ran `npm run hwb -- context ~/code/hw/tape-echo` from files only (0 convention findings; resume pack showed benchmark, BOM rev D, draft lock, decisions, tool runs, open questions); logged as `cold_agent_resume` in `events/session.jsonl` and `events/tool.jsonl`.
8. ~~**Skills packaging**~~ — **live**: `.cursor/skills/hardware-{workbench,datasheet,pin-bridge,bom-order,eda-sync}/SKILL.md` added alongside `bredbord-visualization`; review/install into the user's Cursor global skill path if desired.
9. ~~**MCP round-trip**~~ — **live**: `tests/mcp-roundtrip.test.ts` spawns `scripts/bredbord-mcp.ts` over stdio and calls `netlist_lvs` + `netlist_compile` on the tape-echo prototype (both LVS OK); logged in `events/tool.jsonl`.

## Known mock corrections to carry into the live run

- PT2399 is **DIP-16** (`locks/u2-pt2399.yaml`), not `pt2399-dip8.yaml` as the role-play chat line said.
- 1/4 in pedal jacks are supported now via `jack-6.35mm` (tip/ring/sleeve); J1 is stereo TRS in the YAML but ring is tied to GND in prototype v1.
- BOM rev `2026-12-18-b` was the first mock rev B; cost-aware draft rev `2026-12-18-d` is now `bom/current.yaml` (TL072CP default, OPA2134PA optional, 3PDT bypass, 1590B, quality film/electrolytic/metal-film parts; protection/mechanical parts marked draft). `circuits/prototype-v1.yaml` + visualizer mirror now use TL072CP for U1/U3/U4 (synced in W1.6) and keep 50 kB pots; OPA2134PA remains documented optional upgrade.
- **PO decisions DS-1/DS-2/DS-3 recorded 2026-12-18:** DS-1 proof-only `prototype-v1.yaml` topology accepted for v1 PROOF (production deferred to PRODUCT/rev-2); DS-2(a) live physical order/bench waived + real DigiKey export/SBOM work items; DS-2(b) `eda.git_policy: track` for PROOF snapshot; DS-2(c) rev-2 confirmed; DS-3 Option B minimal lock↔circuit gate accepted.
- The first pass picked generic placeholder parts without a reference check; the rule is now normative (`docs/conventions/benchmark.md`, `BENCHMARK_MISSING` warning in `hwb validate`) and tape-echo has `spec/circuit-benchmark.md`.
- The datasheet filenames follow the BOM MPNs (`OPA2134PA.pdf` is the TI OPA2134 datasheet; `LM78L05.pdf` is the TI UA78L05 datasheet covering the standard 78L05 TO-92 pinout).
- **EasyEDA folder project layout:** the project root is `eda/tape-echo/` containing the `tape-echo.eprj3` index plus `sch/` and `pcb/`; open it with `--path eda/tape-echo/tape-echo.eprj3`. `hwb.yaml` / `eda/manifest.yaml` use `project_dir: eda/tape-echo`; **DS-2(b) applied in W1.5: `eda.git_policy: track`, `.gitignore` no longer ignores `eda/*/`, `eda/tape-echo/` tracked, tag `hwb/proof/v1`**. Evidence artifacts stay in `reports/schematic/`, `pcb/versions/2026-12-18-proof-v1/`, `reports/bredbord-audit-2026-12-18.json`, `reports/validation-summary-2026-12-18.md`.
- **PO cost decisions (2026-12-18):** 3PDT true bypass selected (no relay), 1590B enclosure, TL072CP default op-amps with OPA2134PA optional, cost-aware BOM rev D current.
- `orders/2026-12-18-digikey/` PDF/CSV blobs are gitignored and intentionally not seeded (not present on disk); only `index.yaml` is in git.

## Related

- [catalog-review-v1.md](./catalog-review-v1.md)
- [docs/conventions/README.md](../conventions/README.md)
- [roleplay-delay-pedal-session.md](./roleplay-delay-pedal-session.md)
- [ADR-0001](../adr/0001-tape-echo-proof-adapter-easyeda.md)
