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
| `hwb context` resume pack | `npm run hwb -- context <project>` (markdown / `--json`) | **implemented** (live demo pending) |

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
| BOM revision create + `current` pointer | `bom/versions/2026-12-18-a.yaml`, `bom/versions/2026-12-18-b.yaml`, draft benchmark-aligned `bom/versions/2026-12-18-c.yaml`, `bom/current.yaml`; `hwb validate` checks pointer resolves | **seeded** (manual/agent; no `hwb bom` CLI yet) |
| Export DigiKey CSV | `bom/exports/digikey-2026-12-18-a-20261218T0015Z.csv`, `bom/exports/digikey-2026-12-18-b-20261218T0030Z.csv` | **seeded** |
| `hwb order attach` (parts) | `orders/2026-12-18-digikey/index.yaml` (files stay on disk, gitignored) | **seeded** |
| Order line ↔ BOM rev ↔ ref | mapping in `orders/2026-12-18-digikey/index.yaml` (`mapping.status: needs-human-check`) | **seeded / NEEDS YOU** |

---

## Scene 3 — Schematic

| Capability | Evidence in tape-echo | State |
| --- | --- | --- |
| Adapter flag in `hwb.yaml` | `adapters.schematic: easyeda-mcp`, `adapters.pcb: easyeda-mcp`; accepted by `hwb validate` | **live** |
| `schematic emit` | `eda/tape-echo.eprj3` + recorded EasyEDA-Pro MCP trace in `events/tool.jsonl` | **open** (MCP spike documented in `research/easyeda-mcp-spike.md`) |
| `schematic explain` | `spec/notes/clk-isolation.md` + decision in `decisions/log.jsonl` | **seeded** |
| Schematic rev ↔ BOM rev link | `eda/manifest.yaml` (`exports: []`, `last_opened_session: null`); `spec/schematic-plan.md` targets BOM `2026-12-18-b` | **open** (link not yet recorded by live emit) |

---

## Scene 4 — Bredbord

| Capability | Evidence in tape-echo | State |
| --- | --- | --- |
| `datasheet fetch` + sha256 sidecar | `datasheets/PT2399.pdf`, `datasheets/OPA2134PA.pdf`, `datasheets/LM78L05.pdf` (gitignored) + `datasheets/*.sha256.json` sidecars in git | **live** |
| `bredbord audit` report (archived) | `reports/bredbord-audit-2026-12-18.json` (manual agent audit; findings: `PINOUT_DRAFT_ONLY`, `OFFBOARD_OK`, `3D_GAP`, `ANALOG_TOPOLOGY_PROOF_ONLY`) | **seeded / refreshed** |
| Structured findings schema | `reports/bredbord-audit-2026-12-18.json` findings use `code`, `ref`, `expected`, `actual`, `next_action` | **seeded** |
| Human lock | `locks/u2-pt2399.yaml` — `status: draft` (pinout from datasheet p.3, evidence sidecar linked); human gate G2 still open | **partial** |
| `validate` before compile/LVS | `hwb validate` enforces conventions (manifest, dirs, JSONL, BOM pointer, lock fields, EDA manifest); pin/lock-vs-netlist gate still **open** | **implemented** (partial) |
| `netlist_lvs` + `netlist_compile` (MCP) | tape-echo `circuits/prototype-v1.yaml` (mirrored in visualizer) compiles with 0 findings: `npm run compile -- circuits/tape-echo/prototype-v1.yaml`; test in `tests/tape-echo-prototype.test.ts` | **live** |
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
| Versioned PCB artifacts (adapter-native) | `pcb/versions/` empty; EasyEDA `.eprj3` + manifest export rows pending | **open** |
| JLC PCB fab CSV export | `bom/exports/jlcpcb-pcb-fab-only-2026-12-18-b-20261218T0044Z.csv` | **seeded** |
| EasyEDA Pro MCP → schematic + PCB | spike on 4.1.128 (`research/easyeda-mcp-spike.md`); live tape-echo `.eprj3` + `events/tool.jsonl` trace pending | **open** |

---

## Scene 7 — Firmware / rev 2

| Capability | Evidence in tape-echo | State |
| --- | --- | --- |
| Rev-2 decision in `decisions/log.jsonl` | `rev2.tap-tempo` decision (STM32 candidate, tempo PLL into PT2399 VCO, firmware separate repo) | **seeded** |

---

## Harness vs visualizer split

| Layer | PROOF requirement | State |
| --- | --- | --- |
| Harness (`hwb`, conventions, project tree, logs) | `hwb project new --full`, `hwb validate`, `hwb context` | **implemented** (v0 thin slice, conventions only) |
| Visualizer (`bredbord-compile`) | LVS, compile, desk, selection for bench | **live** for tape-echo prototype (PT2399/op-amps/regulator/1/4 in jacks, LVS clean); selection-for-bench UX still **open** |

---

## Remaining to reach “validated”

No PO decision is needed for items 1–4 unless the live EasyEDA/breadboard session forces a hardware choice.

1. **Live EasyEDA run** — `easyeda-pro --mcp stdio` → open/create `eda/tape-echo.eprj3`, emit schematic + PCB, record `EasyEDA-Pro.call/invoke` lines in `events/tool.jsonl`, append export hashes to `eda/manifest.yaml`. Optional PROOF snapshot: set `eda.git_policy: track`, commit `.eprj3`, tag, restore `ignore`.
2. **Human lock gate G2** — PO verifies PT2399 pinout from `datasheets/PT2399.pdf` p.3, then flips `locks/u2-pt2399.yaml` to `status: locked`, `locked_by: human`, `locked_at`.
3. **Analog topology review** — `circuits/prototype-v1.yaml` is a block-level harness/LVS proof netlist; J1 ring is tied to GND (mono source on TRS jack) and support cap values are simplified. Review against the PT2399 datasheet application circuit before building or first power-up.
4. **Live bench pass** — replay scene 5 against the real breadboard (or deliberately accept role-play mock), replacing seeded `events/bench.jsonl` and checklist values.
5. **Real BOM/order values** — replace mock MPNs/order lines with actual vendor data, keep exports immutable, resolve `mapping.status`.
6. **Cold-agent resume test** — fresh agent runs `npm run hwb -- context ~/code/hw/tape-echo`, continues from files only; record `session.scene_complete` for validation.
7. **Skills packaging** — `hardware-workbench`, `hardware-datasheet`, `hardware-pin-bridge`, `hardware-bom-order`, `hardware-eda-sync` are referenced in routing but not present in the repo yet.
8. **MCP round-trip** — the CLI compile path is live (0 findings); smoke-test the stdio MCP `netlist_lvs`/`netlist_compile` call against the same YAML text and log the call.

## Known mock corrections to carry into the live run

- PT2399 is **DIP-16** (`locks/u2-pt2399.yaml`), not `pt2399-dip8.yaml` as the role-play chat line said.
- 1/4 in pedal jacks are supported now via `jack-6.35mm` (tip/ring/sleeve); J1 is stereo TRS in the YAML but ring is tied to GND in prototype v1.
- BOM rev `2026-12-18-b` was the first mock rev B; benchmark-aligned draft rev `2026-12-18-c` is now `bom/current.yaml` (real reference part series, 50 kB pots, protection/mechanical parts marked draft). `circuits/prototype-v1.yaml` mirrors rev C pod values (50 kB).
- The first pass picked generic placeholder parts without a reference check; the rule is now normative (`docs/conventions/benchmark.md`, `BENCHMARK_MISSING` warning in `hwb validate`) and tape-echo has `spec/circuit-benchmark.md`.
- The datasheet filenames follow the BOM MPNs (`OPA2134PA.pdf` is the TI OPA2134 datasheet; `LM78L05.pdf` is the TI UA78L05 datasheet covering the standard 78L05 TO-92 pinout).
- `orders/2026-12-18-digikey/` PDF/CSV blobs are gitignored and intentionally not seeded; only the manifest is in git.

## Related

- [catalog-review-v1.md](./catalog-review-v1.md)
- [docs/conventions/README.md](../conventions/README.md)
- [roleplay-delay-pedal-session.md](./roleplay-delay-pedal-session.md)
- [ADR-0001](../adr/0001-tape-echo-proof-adapter-easyeda.md)
