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
| `decisions/log.jsonl` | `decisions/log.jsonl` (11 seeded decisions, scenes 1–7) | **seeded** |
| `events/tool.jsonl` | `events/tool.jsonl` (8 seeded tool runs + 3 real runs: compile, validate, context) | **seeded + live** |
| `events/session.jsonl` | `events/session.jsonl` (14 seeded events incl. open questions, 3D suggested task) | **seeded** |
| `events/bench.jsonl` | `events/bench.jsonl` (5 seeded bench steps) + `reports/bench-checklist-2026-12-18.md` | **seeded** |
| `locks/*.yaml` | `locks/u2-pt2399.yaml` — `status: draft`; pinout matches PT2399 datasheet p.3; human must set `locked` (G2) | **partial** (draft; human gate open) |
| `hwb context` resume pack | `npm run hwb -- context <project>` (markdown / `--json`); real cold-agent run logged in tape-echo `events/tool.jsonl` + `events/session.jsonl` (`cold_agent_resume`); resolves `resolved: true` open questions | **live** |

---

## Scene 1 — Kickoff

| Capability | Evidence in tape-echo | State |
| --- | --- | --- |
| `hwb project new --full` | `npm run hwb -- project new <dir>` copies `docs/conventions/templates/project`, creates dirs, substitutes name/paths; tests in `tests/harness-conventions.test.ts` | **implemented** |
| Guided interview skill → `spec/*.md` | `spec/goals.md`, `spec/signal-chain.md`, `spec/power.md`, `spec/open-questions.md` | **seeded** (skill package still **open**) |
| Circuit/parts reference benchmark | `spec/circuit-benchmark.md` (PT2399 reference pass: Aion Vector/Deep Blue Delay, Circuit Salad, Electric Druid, Pedal Zone); `hwb validate` warns `BENCHMARK_MISSING`; rule in `docs/conventions/benchmark.md` | **live** |

---

## Scene 2 — BOM

| Capability | Evidence in tape-echo | State |
| --- | --- | --- |
| BOM revision create + `current` pointer | `bom/versions/2026-12-18-a.yaml` through `-d.yaml` (current), `bom/current.yaml`; **`hwb bom new-revision`** + **`hwb bom diff`** implemented/tested (`tests/harness-bom.test.ts`); `hwb validate` checks pointer, revision/filename match, reason/items/refs/qty; real diff ran on tape-echo C→D logged in `events/tool.jsonl` | **seeded** (files) / **implemented** (CLI) |
| Export DigiKey CSV | `bom/exports/digikey-2026-12-18-a-20261218T0015Z.csv`, `bom/exports/digikey-2026-12-18-b-20261218T0030Z.csv` | **seeded** |
| `hwb order attach` (parts) | `orders/2026-12-18-digikey/index.yaml` (files stay on disk, gitignored) | **seeded** |
| Order line ↔ BOM rev ↔ ref | mapping in `orders/2026-12-18-digikey/index.yaml` (`mapping.status: needs-human-check`) | **seeded / NEEDS YOU** |

---

## Scene 3 — Schematic

| Capability | Evidence in tape-echo | State |
| --- | --- | --- |
| Adapter flag in `hwb.yaml` | `adapters.schematic: easyeda-mcp`, `adapters.pcb: easyeda-mcp`; accepted by `hwb validate` | **live** |
| `schematic emit` | EasyEDA folder project `eda/tape-echo/`; P1 populated **proof-only** from `circuits/prototype-v1.yaml` with 33 library symbols + **83 net labels across 25 nets** — net labels are the HWB wiring style (PO decision: always); file-level parity exact (25/25 nets, 83/83 pins, no missing/extra/count mismatch); reopened headless readback verified; `format validate` ok **0 errors** (1 CANVAS warning + 1 cross-file info); real tool trace in `events/tool.jsonl`; EasyEDA netlist export/DRC pending; PCB empty; **DS-1 topology approval pending** | **partial** (proof-only net-label wired) |
| `schematic explain` | `spec/notes/clk-isolation.md` + decision in `decisions/log.jsonl` | **seeded** |
| Schematic rev ↔ BOM rev link | `eda/manifest.yaml` records `schematic.page: sch/tape-echo-schematic/P1.esch2`, `schematic.revision: proof-only-netlabel-wired`, `schematic.bom_revision: 2026-12-18-d`, source netlist, `net_labels: 83`, `nets: 25`; proof-only, EasyEDA netlist export/DRC pending | **live** (metadata; proof-only) |

---

## Scene 4 — Bredbord

| Capability | Evidence in tape-echo | State |
| --- | --- | --- |
| `datasheet fetch` + sha256 sidecar | `datasheets/PT2399.pdf`, `datasheets/OPA2134PA.pdf`, `datasheets/LM78L05.pdf` (gitignored) + `datasheets/*.sha256.json` sidecars in git; **`hwb datasheet fetch <mpn> --url|--file`** implemented and `hwb validate` verifies sidecar shape + on-disk hash (`tests/harness-datasheet.test.ts`) | **live** |
| `bredbord audit` report (archived) | `reports/bredbord-audit-2026-12-18.json` (manual agent audit; findings: `PINOUT_DRAFT_ONLY`, `OFFBOARD_OK`, `3D_GAP`, `ANALOG_TOPOLOGY_PROOF_ONLY`) | **seeded / refreshed** |
| Structured findings schema | `reports/bredbord-audit-2026-12-18.json` findings use `code`, `ref`, `expected`, `actual`, `next_action` | **seeded** |
| Human lock | `locks/u2-pt2399.yaml` — `status: draft` (pinout from datasheet p.3, evidence sidecar linked); human gate G2 still open | **partial** |
| `validate` before compile/LVS | `hwb validate` enforces conventions (manifest, dirs, JSONL, BOM revisions/items, lock fields + evidence sidecar existence + `locked_by`/`locked_at` + lock ref present in circuit parts, datasheet sidecars + PDF hash, EDA manifest + export manifest hashes/paths; tests in `tests/harness-hardening.test.ts`); pinout-vs-netlist/LVS gate still **open** | **implemented** (partial) |
| `netlist_lvs` + `netlist_compile` (MCP) | tape-echo `circuits/prototype-v1.yaml` (mirrored in visualizer) compiles with 0 findings via CLI and **stdio MCP round-trip**: `tests/mcp-roundtrip.test.ts` calls `netlist_lvs`/`netlist_compile`; real run logged in `events/tool.jsonl` | **live** |
| Project `circuits/` + desk URL `?circuit=tape-echo/...` | `circuits/prototype-v1.yaml` in tape-echo; visualizer mirror `circuits/tape-echo/prototype-v1.yaml` + `circuits/library.yaml` entry; PT2399/OPA2134PA/TL072CP/LM78L05/`jack-6.35mm` support added | **live** (visualizer mirror is a copy; keep in sync) |

---

## Scene 5 — Bench

| Capability | Evidence in tape-echo | State |
| --- | --- | --- |
| Checklist generation from selection | `reports/bench-checklist-2026-12-18.md` (selection `J2, U4, AUDIO_R, GND`) | **seeded** |
| Log measurements / outcomes | `events/bench.jsonl` (5 steps: U4 bias PASS, J2 tip FAIL, J2 sleeve FAIL, reflow PASS, audio PASS) | **seeded** |

---

## Scene 6 — PCB

| Capability | Evidence in tape-echo | State |
| --- | --- | --- |
| Versioned PCB artifacts (adapter-native) | EasyEDA project has empty `pcb/tape-echo-pcb.epcb2` (manifest marks `pcb.status: empty-pending-layout`); `pcb/versions/` still empty; layout/gerber/manifest export rows pending | **partial** (scaffold only) |
| JLC PCB fab CSV export | `bom/exports/jlcpcb-pcb-fab-only-2026-12-18-b-20261218T0044Z.csv` | **seeded** |
| EasyEDA Pro MCP → schematic + PCB | bridge connected on 4.1.128; project/board/schematic-page/PCB created; schematic P1 populated proof-only (33 components + 83 net labels/25 nets exact netlist parity, format validate 0 errors) and readback verified headless; `events/tool.jsonl` + `eda/manifest.yaml` updated; **EasyEDA netlist export verification, PCB, DRC/exports + DS-1 approval open** | **partial** |

---

## Scene 7 — Firmware / rev 2

| Capability | Evidence in tape-echo | State |
| --- | --- | --- |
| Rev-2 decision in `decisions/log.jsonl` | `rev2.tap-tempo` decision (STM32 candidate, tempo PLL into PT2399 VCO, firmware separate repo) | **seeded** |

---

## Harness vs visualizer split

| Layer | PROOF requirement | State |
| --- | --- | --- |
| Harness (`hwb`, conventions, project tree, logs) | `hwb project new --full`, `hwb validate`, `hwb context`, `hwb datasheet fetch`, `hwb bom new-revision`, `hwb bom diff` | **implemented** (v0 thin slice; conventions + BOM/datasheet/lock/EDA manifest validation) |
| Visualizer (`bredbord-compile`) | LVS, compile, desk, selection for bench | **live** for tape-echo prototype (PT2399/op-amps/regulator/1/4 in jacks, LVS clean); selection-for-bench UX still **open** |

---

## Remaining to reach “validated”

No PO decision is needed for items 1–4 unless the live EasyEDA/breadboard session forces a hardware choice.

1. **Live EasyEDA run** — **proof-only net-label wiring done**: `eda/tape-echo/` has 33 library symbols + 83 net labels across 25 nets in P1 from `circuits/prototype-v1.yaml` (exact net-name/pin-count parity), format validate 0 errors, readback verified, manifest records schematic↔BOM rev D; tool log updated. Net-label wiring is the accepted standard (PO: net labels always), so point-to-point routing is not required. **Still open:** DS-1 topology approval (so this is not the final v1 pedal schematic), EasyEDA netlist export check + schematic DRC, PCB layout/DRC, export hashes into manifest/tool log, and optionally `eda.git_policy: track` a tagged PROOF snapshot.
2. **Human lock gate G2** — PO verifies PT2399 pinout from `datasheets/PT2399.pdf` p.3, then flips `locks/u2-pt2399.yaml` to `status: locked`, `locked_by: human`, `locked_at`.
3. **Analog topology review** — `circuits/prototype-v1.yaml` is a block-level harness/LVS proof netlist; J1 ring is tied to GND (mono source on TRS jack) and support cap values are simplified. Review against the PT2399 datasheet application circuit before building or first power-up.
4. **Live bench pass** — replay scene 5 against the real breadboard (or deliberately accept role-play mock), replacing seeded `events/bench.jsonl` and checklist values.
5. **Real BOM/order values** — replace mock MPNs/order lines with actual vendor data, keep exports immutable, resolve `mapping.status`.
6. ~~**Cold-agent resume test**~~ — **live**: fresh process ran `npm run hwb -- context ~/code/hw/tape-echo` from files only (0 convention findings; resume pack showed benchmark, BOM rev D, draft lock, decisions, tool runs, open questions); logged as `cold_agent_resume` in `events/session.jsonl` and `events/tool.jsonl`.
7. ~~**Skills packaging**~~ — **live**: `.cursor/skills/hardware-{workbench,datasheet,pin-bridge,bom-order,eda-sync}/SKILL.md` added alongside `bredbord-visualization`; review/install into the user's Cursor global skill path if desired.
8. ~~**MCP round-trip**~~ — **live**: `tests/mcp-roundtrip.test.ts` spawns `scripts/bredbord-mcp.ts` over stdio and calls `netlist_lvs` + `netlist_compile` on the tape-echo prototype (both LVS OK); logged in `events/tool.jsonl`.

## Known mock corrections to carry into the live run

- PT2399 is **DIP-16** (`locks/u2-pt2399.yaml`), not `pt2399-dip8.yaml` as the role-play chat line said.
- 1/4 in pedal jacks are supported now via `jack-6.35mm` (tip/ring/sleeve); J1 is stereo TRS in the YAML but ring is tied to GND in prototype v1.
- BOM rev `2026-12-18-b` was the first mock rev B; cost-aware draft rev `2026-12-18-d` is now `bom/current.yaml` (TL072CP default, OPA2134PA optional, 3PDT bypass, 1590B, quality film/electrolytic/metal-film parts; protection/mechanical parts marked draft). `circuits/prototype-v1.yaml` mirrors rev C pod values (50 kB).
- The first pass picked generic placeholder parts without a reference check; the rule is now normative (`docs/conventions/benchmark.md`, `BENCHMARK_MISSING` warning in `hwb validate`) and tape-echo has `spec/circuit-benchmark.md`.
- The datasheet filenames follow the BOM MPNs (`OPA2134PA.pdf` is the TI OPA2134 datasheet; `LM78L05.pdf` is the TI UA78L05 datasheet covering the standard 78L05 TO-92 pinout).
- **EasyEDA folder project layout:** the project root is `eda/tape-echo/` containing the `tape-echo.eprj3` index plus `sch/` and `pcb/`; open it with `--path eda/tape-echo/tape-echo.eprj3`. `hwb.yaml` / `eda/manifest.yaml` use `project_dir: eda/tape-echo`; `.gitignore` ignores `eda/*/` so the project folder stays off git while `eda/manifest.yaml` is tracked.
- **PO cost decisions (2026-12-18):** 3PDT true bypass selected (no relay), 1590B enclosure, TL072CP default op-amps with OPA2134PA optional, cost-aware BOM rev D current.
- `orders/2026-12-18-digikey/` PDF/CSV blobs are gitignored and intentionally not seeded; only the manifest is in git.

## Related

- [catalog-review-v1.md](./catalog-review-v1.md)
- [docs/conventions/README.md](../conventions/README.md)
- [roleplay-delay-pedal-session.md](./roleplay-delay-pedal-session.md)
- [ADR-0001](../adr/0001-tape-echo-proof-adapter-easyeda.md)
