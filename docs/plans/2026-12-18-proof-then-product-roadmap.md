---
title: PROOF then PRODUCT — state snapshot & roadmap
type: roadmap
status: active
date: 2026-12-18
audience: product owner + every agent session
---

# PROOF then PRODUCT — snapshot & roadmap

**Purpose:** this is the **execution order** and the **live state snapshot** for Hardware Workbench
now that product canon and the v1 catalog are signed. It does not replace canon; it tells every
agent what to do next, what must be decided first, and how to tell whether work is following the
strategy. Update **§1 Snapshot** at the end of each work session; keep evidence truth in
[proof-ledger.md](../workbench/proof-ledger.md).

**One-line direction:** finish the **tape-echo PROOF** (live evidence, not seeds) before adding
more PRODUCT features. Visualizer breadth is already ahead of PROOF; park new features until PROOF
closes or the PO explicitly reorders.

---

## 0. Doc precedence (why things felt confusing)

Read in this order when two documents disagree:

| Rank | Document | Role |
| --- | --- | --- |
| 1 | [docs/plans/2026-12-18-proof-then-product-roadmap.md](./2026-12-18-proof-then-product-roadmap.md) (this file) | **What to do now**, in what order, and which decisions gate it. Living snapshot. |
| 2 | [catalog-review-v1.md](../workbench/catalog-review-v1.md) + [ADR-0001](../adr/0001-tape-echo-proof-adapter-easyeda.md) | Tag truth (`PROOF` / `PRODUCT` / `LATER` / `OUT`) and tape-echo adapter decision. Frozen unless PO changes it. |
| 3 | [docs/conventions/](../conventions/README.md) | Normative project-tree, BOM, JSONL, lock, EDA, benchmark shapes. |
| 4 | [product-definition.md](../workbench/product-definition.md), [00-global-architecture.md](../workbench/00-global-architecture.md), [roleplay-delay-pedal-session.md](../workbench/roleplay-delay-pedal-session.md) | What the product is and the validation story — **not** a sequence. |
| 5 | [proof-ledger.md](../workbench/proof-ledger.md) | **Evidence truth**: each PROOF row is `live`, `implemented`, `seeded`, `partial`, or `open`. A `seeded` row is not validation. |
| 6 | [PROJECT-BRIEF.md](../workbench/PROJECT-BRIEF.md), [AGENTS.md](../../AGENTS.md), [GLOSSARY.md](../../GLOSSARY.md), [agent-routing.md](../agents/agent-routing.md) | Cold-start context and pointers. |
| — | Older brainstorms (Clocker `docs/brainstorms/2026-12-17-*`), research lanes under `docs/workbench/research/`, archived plans | Background only. Several older Clocker brainstorms describe a DB/ops/Compare-wall model that newer canon replaced with **files-first source of truth**, optional derived SQLite, and **lock/unlock + evidence popover** (not a permanent Compare wall). |

**Rule:** if two docs conflict, follow the higher rank and log the conflict/fix in the same commit.
Do not create a new brainstorm when the answer already exists in ranks 1–5.

---

## 1. Snapshot — 2026-12-18 09:27 CET (PO decisions recorded; all agents finished)

> History: polling window 02:25 → 02:48 CET (monitor every 60 s), Pico option c landed 02:54 CET
> (PO-reordered), then PO decision session 2026-12-18 09:27 CET recorded DS-1/DS-2/DS-3 and the
> net-label wiring decision in tape-echo `decisions/log.jsonl`. Details in §1.6.

### 1.1 Verdict

**Strategy followed in substance; decisions are now recorded; execution moves to one serial PROOF
close-out lane.**

- **Decisions closed (PO, 2026-12-18):** DS-1 accepted = proof-only `prototype-v1.yaml` topology
  for v1 PROOF (production pedal topology deferred to PRODUCT/rev-2); DS-2(a) live physical
  order/bench waived while real DigiKey export from BOM rev D + SBOM create/resolve remain work
  items; DS-2(b) `eda.git_policy: track` for tagged PROOF snapshot; DS-2(c) rev-2 tap-tempo
  confirmed; DS-3 Option B minimal lock↔circuit validation check accepted (fallback Option A +
  Phase 2 if it grows). Recorded in `decisions/log.jsonl`; specs/plans/ledger synced.
- **Hardware PROOF remaining (one serial chain):** W1.3 grounding-gate implementation → W1.4
  EasyEDA netlist export check/DRC + live explain → W1.5 PCB layout/DRC + exports + tracked
  `hwb/proof/v1` snapshot → W1.6 real DigiKey export, SBOM create/resolve, order mapping, audit
  refresh, desk evidence (bench waived) → W1.7 ledger close-out + cold-agent resume #2. Only PO
  human gate left: **G2** PT2399 pinout lock.
- **Frontend:** Pico option c landed ahead of the roadmap via PO reorder (real RP2040 emulation,
  MicroPython/`.uf2`, explicit MCU power; `sim.pins` removed); design-lab multi-page mocks + shell
  directions A–E are under PO review, implementation still parked until a direction is chosen and
  PROOF closes (unless PO explicitly reorders again).
- **Remaining drift:** audit report still `seeded: true`/BOM rev B; proof-ledger some stale
  details; circuit uses OPA2134PA while BOM D defaults TL072CP; `.eprj3` still `ignore` until W1.5
  applies `track`; Clocker reference lane still has 10 uncommitted files (separate lane, don't mix).
- Strong adherence continues: canon/conventions, benchmark-before-BOM, EasyEDA-only PROOF adapter,
  evidence honesty (seeds labeled; bench/order waiver explicit), Git-files SoT, no in-app agents,
  human-only locks, tests/typecheck gate.

### 1.2 Workspaces, HEADs, verification

| Repo / workspace | State at snapshot | Notes |
| --- | --- | --- |
| `~/code/apps/bredbord-compile` (hardware-workbench) | `a05591b` (Pico option c + playbook/blink demo/case-study links) + this decision-record docs update on top; pushed/origin synced | `npm run typecheck` pass; `npm test` **63 passed / 1 skipped files; 549 passed / 2 skipped tests**; `hwb validate ~/code/hw/tape-echo` **0 errors / 0 warnings**; `hwb context` shows only expected open questions (G2 NEEDS YOU + vendor mapping W1.6 + EasyEDA W1.4/W1.5); `hwb lvs` **LVS: OK**. |
| `~/code/hw/tape-echo` | `c66f588` + this decision-record commit on top; pushed/origin synced at snapshot | 23 decisions (11 roleplay-seed + 12 live benchmark/cost/DS/net-label); 23 tool lines (8 seeded + 15 live); 25 session lines (14 seeded + 11 live incl. resolved DS needs-you + decision_session); 5 bench lines seeded/waived; BOM rev A→D current D; EasyEDA P1 proof-only net-label wired (33 symbols, 83 net labels/25 nets, exact 25/25 nets + 83/83 pins parity, format validate 0 errors, headless readback); PCB empty-pending-layout; manifest schematic rev `proof-only-netlabel-wired` ↔ BOM D; audit report still `bom_revision: 2026-12-18-b` and `seeded: true`. |
| `~/code/micro/clocker` (reference only) | `250318f` + **uncommitted** 10 status files: modified `hardware/perfboard/{README,bom,composants,proto}.md`, `.vscode/settings.json`; untracked `docs/brainstorms/*` (5 files), `hardware/perfboard/assets/`, `bom-illustrated.html`, `bringup.html`, `opto-bob-3d.html` | Reference project, not HWB product. Contains the TLP2355/BOB-13655 pin-mapping correction and bring-up playbook. Commit separately (another lane owns it); do not mix into HWB commits. |
| Agent lanes | **All agents finished current lanes.** Next: one hardware lane runs **W1.3 → W1.4 → W1.5 → W1.6 → W1.7** serially; PO reviews design mocks; PO human action **G2** lock. No active implementation lanes. |

Landed during the session: **Pico option c** (`d326423`, PO-reordered) — real RP2040 emulation via
`rp2040-wasm@0.1.2`, MicroPython + `.uf2`, GPIO/ADC/serial, overvoltage checks, explicit
`usbPower`, static `sim.pins` removed (TFT/amp/Doom extras not ported); design-lab mock suite +
5 shell directions (input only, under PO review); point multimeter removed; EasyEDA proof-only
net-label schematic + exact 25-net/83-pin parity; PO decisions DS-1/2/3 + net-label wiring recorded
in `decisions/log.jsonl`; specs/open-questions/benchmark synced.

### 1.3 PROOF status by scene (see proof-ledger for the authoritative row table)

| Area | State now | Remaining to be `live` |
| --- | --- | --- |
| Cross-cutting observability | Scaffold **live**; `hwb project new`, `validate`, `context`, `datasheet fetch`, `bom new-revision/diff` **implemented**; decisions **23 lines** (11 roleplay-seed + 12 live incl. DS-1/2/3 + net-label), tool **23** (8 seeded + 15 live), session **25** (14 seeded + 11 live incl. resolved DS needs-you + decision_session); `hwb context` **live**; PO decisions recorded 2026-12-18 | Keep seed provenance explicit in ledger; W1.7 final counts/links; final cold-agent resume. |
| Scene 1 — Kickoff/spec | Spec files **seeded origin + synced with PO decisions 2026-12-18** (DS-1 proof-only topology; 3PDT true bypass; 1590B; TL072CP default; rev-2 STM32 confirmed); benchmark **live**; interview skill package present | Reconcile netlist/BOM MPN drift (OPA2134PA vs TL072CP) and stale proof-ledger details. |
| Scene 2 — BOM/orders | BOM rev A–D files **draft/seeded**; CLI new-revision/diff **implemented** + real diff logged; DigiKey exports A/B and order index **seeded**; `mapping.status: needs-human-check`; **current BOM rev D has no export**; `hwb bom export`/`order attach` not implemented; **DS-2(a) accepted: live physical order/bench waived, seeds stay seeds; real DigiKey CSV export from BOM rev D + SBOM create/resolve (warnings + ref/mapping resolution) remain W1.6 work items** | W1.6: real export from current rev; SBOM create/resolve; resolve/waive order mapping; log waiver labels. |
| Scene 3 — Schematic | Adapter flag **live**; **EasyEDA P1 proof-only net-label wired** (33 symbols, **83 net labels/25 nets**, exact parity, format validate 0 errors, readback, placeholders); manifest rev `proof-only-netlabel-wired` ↔ BOM D (metadata **live**); net-label wiring = PO standard (recorded in decisions log + conventions + session); **DS-1 accepted: proof-only topology is v1 PROOF** (production deferred PRODUCT/rev-2); `schematic explain` **seeded**; **EasyEDA netlist export/DRC + live explain pending W1.4** | W1.4: EasyEDA netlist export check + schematic DRC corroborating connectivity; live explain (`CLK_O`) with page citation; export hashes into manifest/events; align placeholder symbols/footprints as needed. |
| Scene 4 — Bredbord/verification | Datasheets **live**; MCP LVS/compile **live**; circuit + desk URL **live**; audit report refreshed with `EDA_SCHEMATIC_PLACED_PROOF_ONLY` but still **`seeded: true` / BOM rev B**; lock **draft (G2 PO-only action)**; `validate` **implemented (conventions + hardening; DS-3 Option B minimal lock↔circuit check accepted, implementation W1.3 pending)**; 3D suggestion line seeded; bench selection/checklist UI **implemented** in visualizer | W1.3 grounding gate; G2 human lock; W1.1/W1.6 sync MPN drift + refresh audit against current circuit/BOM and mark live/waived honestly; fix proof-ledger stale rows. |
| Scene 5 — Bench | Checklist + 5 steps **seeded / PO-waived** — **DS-2(a) explicitly waives live physical bench**; seeds stay labeled, never claimed live; visualizer bench selection/checklist UX implemented | W1.6 note waiver in ledger; no live physical bench expected this cycle. |
| Scene 6 — PCB | PCB docs **partial** (`pcb.status: empty-pending-layout`); `pcb/versions/` empty; JLC fab CSV **seeded**; EasyEDA schematic proof-only partial / PCB empty; **DS-2(b) accepted: `eda.git_policy: track` for tracked PROOF snapshot (apply W1.5)**; current `eda.git_policy: ignore` means `.eprj3` not in git yet | W1.5: PCB layout/DRC, Gerber/fab export hashes in manifest + tool log, JLC export from current rev, switch `track`, commit `eda/tape-echo/`, tag `hwb/proof/v1`. |
| Scene 7 — Firmware/rev 2 | Decision line **confirmed / live (DS-2c)**: STM32 candidate, tempo PLL into PT2399 VCO, separate firmware repo, no firmware build in HWB | No further work in v1 PROOF. |

### 1.4 Adherence scorecard

| Principle / doc | Status | Evidence / action |
| --- | --- | --- |
| Git files are source of truth; SQLite optional derived | **Followed** | All artifacts live in git trees; no SQLite work started; `agent-out/` scratch only. |
| No in-app agent pipelines | **Followed** | Visualizer has no agent chat/pipeline; agents drive via CLI/MCP/skills; UI bench flow records human actions. |
| Emit before explain (scene 3) | **Intent followed; emit partial** | EasyEDA proof-only schematic populated + net-label wired with exact parity; explain note seeded; live explain with citation still W1.4. |
| Three-layer grounding never collapses | **Mostly followed; gate accepted** | Datasheets + sidecars, draft lock, lock evidence validation; schematic net-label parity exact against YAML (file-level); **DS-3 Option B minimal deterministic lock↔circuit check accepted — W1.3 pending**; EasyEDA netlist export/DRC pending W1.4; Clocker TLP2355 BOB pin-swap remains the grounding lesson/regression fixture. |
| Catalog tags / PROOF-first | **Followed / controlled drift** | Harness work matches PROOF; PO reordered Pico option c (now landed) ahead of the park; point multimeter removed after PO review; design-lab mocks are **input only under PO review**, no implementation until a direction is chosen and PROOF closes. Park further feature breadth. |
| EasyEDA sole PROOF adapter (ADR-0001) | **Followed** | EasyEDA Pro 4.1.128 bridge used for project + proof-only net-label schematic; no KiCad fallback in tape-echo. If netlist/DRC/PCB blocks, escalate ADR — do not silently swap. |
| Bredbord/LVS YAML-first | **Followed** | `circuits/prototype-v1.yaml` + LVS OK + compile MCP round-trip; EDA owns schematic/PCB artifact only. |
| Fork trim | **Followed** | Visualizer rework item 2 + `tests/rework-trim.test.ts`; phone/community/cloud removed or demoted. |
| Benchmark before BOM | **Followed** | `spec/circuit-benchmark.md` live; `BENCHMARK_MISSING` warning; rev C/D benchmark-driven; PO cost decisions logged; DS-1 deferred optional LED/filters to PRODUCT/rev-2. |
| Human-only locks / first power | **Followed in rule; gate still PO-only** | `locks/u2-pt2399.yaml` draft; `hwb validate` rejects non-human locked_by; **G2 remains the only open PO human action**; DS-3 gate implementation W1.3. |
| Evidence honesty (`seeded` ≠ live) | **Mostly followed; docs sync in progress** | DS-1/2/3 + net-label decisions recorded in `decisions/log.jsonl`; seeds and DS-2a waiver explicit in ledger/open-questions/session; resolved stale NEEDS YOU; still stale: audit report rev B/`seeded: true`, proof-ledger some counts/skill details, MPN drift, `.eprj3` `ignore` until W1.5 applies `track`. EasyEDA proof-only honestly labeled. |
| Observability / cold-agent resume | **Live (first pass)** | `hwb context` cold run logged; all streams exist; PO decisions resolve DS open questions; final resume test W1.7. |
| Workspace/scope discipline | **Followed after cleanup** | All agents finished current lanes; next is one serial hardware PROOF lane; design mocks under PO review; Clocker reference lane still 10 uncommitted files (separate, do not mix). |

### 1.5 Things that make the current state feel confusing (and the fix)

1. **Decisions are done, implementation isn't:** DS-1/DS-2/DS-3 and net-label wiring are accepted
   and recorded; remaining gates are concrete work items W1.3–W1.7 plus PO human lock G2. Follow
   §3.3; do not reopen brainstorming.
2. **Stale artifacts remain:** audit report still says `seeded: true` / BOM rev B; proof-ledger has
   some stale count/skill details; circuit uses OPA2134PA while BOM D defaults TL072CP; `.eprj3`
   still `ignore` until W1.5 applies `track`. Fix inside W1.1/W1.5/W1.6, not a new brainstorm.
3. **Proof-only vs production:** resolved by DS-1 — EasyEDA stays on proof-only
   `prototype-v1.yaml` for v1 PROOF; production pedal topology (stereo input/dry split, filters,
   optional LED, final values) is PRODUCT/rev-2. Do not emit production topology now.
4. **Seeds vs waived vs live:** order/bench seeds stay seeds; DS-2(a) explicitly waives live
   physical order/bench pass. Real DigiKey export from BOM D + SBOM create/resolve remain W1.6
   work items. Never label seeds live.
5. **Frontend scope:** Pico option c landed via PO reorder; design-lab mocks are input only under
   PO review — do not implement a shell direction until chosen and PROOF closes (unless PO
   reorders again).
6. **Old brainstorms conflict with newer canon** (DB/ops/Compare wall vs files-first/lock UI). Fix:
   §0 precedence; the roadmap references canon, not old brainstorms.
7. **Clocker reference work** (TLP2355 BOB pinout fix/bring-up HTML/assets) is still uncommitted
   and separate; commit separately, not product scope.

### 1.6 Poll window & decision update — observed commits

| Time (CET) | Repo | Commit / change | What it means for the roadmap |
| --- | --- | --- | --- |
| 02:25 | workbench | `d2b5816` harden validate; tests green | W1.3 groundwork done (locks evidence/path, ref-in-circuit, EDA export hashes). |
| 02:25 | tape-echo | `70e10e0` log hardened validate; validate 0/0 | Evidence log updated. |
| 02:34 | workbench | `436d721` document populated proof-only EasyEDA schematic + ledger updates (pushed) | Scene 3 emit partial proof-only documented; rev↔BOM metadata row updated to live. |
| 02:34 | tape-echo | `2b7e321` record populated proof-only schematic: 33 symbols, 83 net stubs, format validate 0 errors, readback; manifest/events/audit updated | W1.4 partial: proof-only placed stubs; EasyEDA netlist/DRC/PCB/exports open. |
| 02:34 | workbench | `03cbdce` multi-page design-lab mock suite + 5 shell directions; remove point multimeter (code/tests/UI); `ef8ba30` CSS polish | Design input only; point multimeter removed after PO review. |
| 02:43 | workbench | `c7ada0d` net-label-only schematic wiring convention; pushed | PO decision: net labels always; point-to-point routing not required. |
| 02:43 | tape-echo | `3cba8ef` adopt net-label standard; manifest rev `proof-only-netlabel-wired` (83 labels/25 nets exact parity), events/session/audit updated; pushed | Scene 3 proof-only net-label wiring done; origin synced. |
| 02:54 | workbench | `d326423` **Pico option c** real RP2040 emulation landed (PO-reordered) | Static `sim.pins` removed; real MicroPython/`.uf2`; TFT/amp/Doom extras not ported. |
| 09:30 | workbench | `7438ac9` Pico missing-component case study + blink demo; `a05591b` link case study from rework plan | Pico follow-ups landed in same lane; pushed with this decision update. |
| 08:27 | tape-echo | `c66f588` logged 3 NEEDS YOU open questions for missing DS-1/2/3 | Resolved by the 09:27 decision record below. |
| 09:27 | tape-echo | **this decision record commit**: 6 PO decision lines appended (DS-1/DS-2a/DS-2b/DS-2c/DS-3 + net-label wiring), NEEDS YOU resolved, `spec/goals.md`/`signal-chain.md`/`schematic-plan.md`/`open-questions.md`/`circuit-benchmark.md` synced | Decisions closed; seeds/waivers explicit; **W1.3–W1.7 not started**. |
| 09:27 | workbench | **this docs commit**: roadmap §1 + DS statuses/§4 + W1.1/W1.4/W1.6 wording, proof-ledger, AGENTS/PROJECT-BRIEF, EasyEDA run notes/skill/conventions synced | Snapshot/decision sync; checks in §1.2. |

---

## 2. How we work an item (lightweight decision protocol)

Work items move: **Decision needed → Decision recorded → In progress → Evidence reviewed → Closed
(live or PO-waived)**.

- **Run a decision session only when there is a real fork**: a product choice (scope, acceptance,
  waivers), a circuit/EDA technical choice with more than one reasonable path, or a UX contract
  change. Timebox 10–30 min, PO decides, agent prepares links/options.
- **Do not force a brainstorm for clear items.** If canon/conventions already answer the item, or
  it is mechanical (rename, test, sync, apply resolved decision), execute directly.
- **Decision-session output:** append to `decisions/log.jsonl`, update the affected spec/plan/BOM,
  and reference the decision in this roadmap/proof-ledger. If the decision stays open, mark
  `NEEDS YOU` in `events/session.jsonl`; do not close dependent work items.
- **Iterate proactively while working:** if implementation reveals a new tech/product choice that
  changes topology, parts, safety/human gates, or scope, pause and run/schedule a decision session
  instead of silently choosing or burying it in code. If it is a clear implementation detail inside
  the agreed contract, just do it and log material choices.
- **Closing rule:** closed means evidence exists (`live` in proof-ledger) or PO explicitly waived it;
  docs/tests updated; no `seeded` artifact claimed as validated. Parallel lanes work on separate
  files; one writer per file; commit explicit paths.

---

## 3. Roadmap — PROOF first, then PRODUCT

```text
NOW        Phase 1: close tape-echo PROOF — decisions DS-1/2/3 DONE; run W1.3→W1.7
    ↓
THEN       Phase 2: PRODUCT hardening (harness CLI, schemas, MCP, polish, adapters)
    ↓
LATER      catalog LATER items; OUT items stay out
```

No move to Phase 2 feature work until Phase 1 rows are `live` or PO-waived, unless the PO
explicitly reorders and records that decision.

### 3.1 Phase 0 — Stabilize & decide (now; no new features)

| ID | Item | Decision gate | Acceptance |
| --- | --- | --- | --- |
| P0.1 | Reference this roadmap from AGENTS / PROJECT-BRIEF / domain / catalog; document doc precedence | Clear | Done (links exist; pushed). |
| P0.2 | Freeze new visualizer product features until PROOF closes; design mocks input only under PO review | Clear (PO policy) | Visualizer implementation parked; Pico option c already landed via PO reorder; only fixes blocking PROOF/EasyEDA/bench selection allowed. |
| P0.3 | Baseline snapshot (this section) | Clear | HEADs/tests/typecheck/validate/LVS/context recorded here. |
| P0.4 | Run DS-1, DS-2, DS-3 | Done 2026-12-18 | Decisions recorded in `decisions/log.jsonl`; specs/plans/ledger/roadmap updated; no open decision gates except PO human lock G2. |
| P0.5 | Sync stale proof-ledger details + fix remaining drift (no design change) | Clear (fold into W1.1/W1.5/W1.6) | Ledger matches files; audit report current; MPN drift reconciled; no conflicting spec statements. |

### 3.2 Decision sessions — ALL RESOLVED (PO, 2026-12-18; recorded in `decisions/log.jsonl`)

| ID | Question | Inputs / options | Status / outcome |
| --- | --- | --- | --- |
| **DS-1** | **Which circuit goes into tape-echo PROOF?** | `spec/circuit-benchmark.md`, PT2399 datasheet application circuit, `spec/open-questions.md`, BOM rev D, `spec/schematic-plan.md`, EasyEDA proof-only run notes | **ACCEPTED:** v1 PROOF uses the proof-only `circuits/prototype-v1.yaml` topology; production pedal topology (stereo input/dry split, optional clip-guard LED/filters, final values) deferred to PRODUCT/rev-2. Specs synced; no production topology emit needed. |
| **DS-2** | **PROOF reality for orders/bench + `.eprj3` snapshot + rev-2 confirm?** | Proof ledger, `orders/index.yaml`, `eda/manifest.yaml`, `docs/conventions/eda-storage.md`, `hwb.yaml` | **ACCEPTED:** (a) seeded order/bench artifacts stay seeds; live physical order/bench waived; real DigiKey CSV export from current BOM rev D + SBOM create/resolve (normalized supplier BOM/SBOM artifact + warnings + ref/mapping resolution) remain W1.6 work items; (b) `eda.git_policy: track` for tagged PROOF snapshot (`hwb/proof/v1`, apply W1.5); (c) rev-2 STM32 tap-tempo confirmed. |
| **DS-3** | **How strict is the lock-vs-netlist grounding gate for PROOF?** | Catalog Scene 4 PROOF note; `locks.md`; `hwb validate` checks; Clocker TLP2355 lesson | **ACCEPTED Option B:** minimal deterministic lock↔circuit check in `hwb validate` (lock pinout keys cover every pin of that ref used in nets/unconnected, no unknown/extra pins; MPN/package match where derivable; stale manual/human; **no** datasheet pin-function↔net-name inference). Fallback Option A + Phase 2 follow-up if it exceeds a small slice. W1.3 implements. |

**No decision gates remain except PO human lock G2.** All other roadmap items are executable work
items below.

### 3.3 Phase 1 — Close tape-echo PROOF (core; no new product features)

| ID | Work item | Gate | Lane | Acceptance / evidence |
| --- | --- | --- | --- | --- |
| **W1.1** | Artifact/drift sync (post DS-1): initial spec sync done in 2026-12-18 decision record (`spec/goals.md`, `signal-chain.md`, `schematic-plan.md`, `open-questions.md`, `circuit-benchmark.md`). Remaining: reconcile world netlist vs BOM current MPN drift (OPA2134PA in YAML vs TL072CP default in rev D) or document mapping; align visualizer mirror; refresh stale proof-ledger/audit details. **No production topology redesign (DS-1 proof-only).** | Clear (DS-1 accepted) | harness + tape-echo | `hwb validate` 0/0; `npm run lvs` + compile clean; mirror identical; `hwb context` shows current rev; docs/ledger no longer contradict files. |
| **W1.2** | Human lock gate G2: **PO only** reviews `datasheets/PT2399.pdf` p.3, flips `locks/u2-pt2399.yaml` to `status: locked`, `locked_by: human`, `locked_at`; log event after human action | None (human action) | PO (+ harness for log) | `hwb validate` green; lock evidence points at sidecar; ledger row **live**. Agents must not set `locked_by: human`. |
| **W1.3** | Grounding gate — **done**: accepted DS-3 Option B minimal deterministic lock↔circuit check in `hwb validate` + tests: lock ref in circuit (already), lock pinout keys cover every pin of that ref used in nets/unconnected with no unknown/extra pins, MPN/package match where derivable, stale stays manual/human, no pin-function↔net-name inference. Fallback Option A + Phase 2 follow-up only if it exceeds a small slice. | DS-3 accepted | harness | **Done** — tests (`tests/harness-hardening.test.ts`), docs (`docs/conventions/locks.md` + skills), proof-ledger row live; compile/LVS policy documented. |
| **W1.4** | **EasyEDA live schematic — proof-only:** **partial done** — P1 populated proof-only from `prototype-v1.yaml` with **33 library symbols + 83 net labels across 25 nets** (exact 25/25 nets + 83/83 pins parity, format validate 0 errors, headless readback, manifest rev↔BOM D metadata); net labels are the standard wiring style (PO decision, recorded), so no point-to-point routing is required. **DS-1 accepted: keep proof-only topology.** Remaining: EasyEDA netlist export check + schematic DRC to corroborate connectivity; `format validate`; export artifact(s) + sha256 into `eda/manifest.yaml` and `events/tool.jsonl`; align placeholder symbols/footprints only as needed for proof-only parity; run `schematic explain` live (e.g. `CLK_O`) with datasheet page citation and update note/decision | DS-1 accepted (proof-only) | harness + tape-echo | Proof-only schematic with exact net-label netlist parity, 0 format errors, netlist/DRC evidence, manifest + tool log + live explain evidence; Scene 3 PROOF rows **live** (or PO-waived piece documented). If blocked: concrete failure evidence + timebox, PO decides ADR reopen/waiver — no silent adapter swap. |
| **W1.5** | **EasyEDA live PCB + fab export + tracked snapshot:** layout through-hole-friendly board (agent assist; human GUI placement out-of-band allowed), DRC, export Gerber/fab artifacts to `pcb/versions/<rev>/` with sha256 in manifest + tool log; JLC PCB fab CSV from current BOM rev; optional PCB order attach only if PO asks; **apply DS-2(b): switch `eda.git_policy: track` (hwb.yaml/manifest/.gitignore), commit `eda/tape-echo/`, tag `hwb/proof/v1`** | DS-2(b) accepted | harness + tape-echo | Scene 6 rows **live**; manifest hashes verify (`hwb validate`); `.eprj3` snapshot in git + tag `hwb/proof/v1`. |
| **W1.6** | **BOM/export/SBOM/orders/audit/desk evidence** per DS-2/DS-1: generate **real DigiKey CSV export from current BOM rev D**; **create/resolve SBOM** (normalized supplier BOM/SBOM artifact + warnings + ref/mapping resolution; implement minimal `hwb bom import` if needed or log precise Phase 2 follow-up if it exceeds scope); resolve/waive order line↔BOM/ref mapping while keeping seeded order seed; refresh `reports/bredbord-audit-*.json` against current circuit/BOM with structured findings and sync netlist/BOM MPN drift; verify desk compile + selection/bench panel; **DS-2(a): live physical bench waived — seeds stay labeled seeded/waived, never live**; rev-2 confirmed (DS-2c); log every run | DS-2 accepted | harness + tape-echo | Scene 2, 4, 5, 7 rows **live** or explicitly PO-waived with links; every logged run in `events/tool.jsonl`; no seeded row claimed live. |
| **W1.7** | **PROOF close-out & cold-agent resume #2:** update every proof-ledger row to live/waived with links; final `hwb validate`/tests/typecheck/LVS; fresh process `hwb context` and confirm it can continue; tag tape-echo `hwb/proof/v1`; update PROJECT-BRIEF/AGENTS current state; archive validation summary | After W1.1–W1.6 | harness + PO | Every PROOF row live or PO-waived; tag pushed; cold-agent run logged; **only then** mark "HWB v1 PROOF validated". |

**Definition of PROOF validated:** all catalog PROOF rows `live` or explicitly waived by the PO;
`hwb validate` clean; tape-echo PROOF tag; cold agent resumes from files alone.

### 3.4 Phase 2 — PRODUCT hardening (after PROOF closes or PO explicitly reorders)

| ID | Item | Why later / scope |
| --- | --- | --- |
| P2.1 | Harness CLI parity: `hwb bom export` (DigiKey/JLC), `hwb order attach`, `hwb bredbord audit`, `hwb schematic plan/emit/explain` wrappers, `hwb status`, `hwb prime` | PRODUCT/PROOF-adjacent; fill after PROOF proves the workflow. Each slice: tests + conventions/skills updates. |
| P2.2 | Schemas + validation depth: JSON Schema for `hwb.yaml`/JSONL; stale-lock detection; richer circuit/lock/netlist gate if deferred from W1.3 | PRODUCT; reduces drift; no schema framework until PROOF is green. |
| P2.3 | MCP + skills: extend MCP with project-level tools (`hwb validate/status`), Cursor registration docs, CI smoke; install/review global skills; keep templates synced | PRODUCT; update `mcp-proof.md`. |
| P2.4 | Visualizer design-lab direction decision (A–E) + shell/pages implementation (**only after PROOF or PO explicit reorder**; mocks under PO review, input only); browser polish on new panels/docs drawer/lock/bench after PROOF; fix issues found; Pico follow-ups (TFT/amp/Doom extras not ported) only if PO wants | PRODUCT; no real-code changes until direction chosen & PROOF closed. |
| P2.5 | Adapter depth: KiCad/SKiDL PRODUCT paths (Clocker reference), import-only; never force one EDA | PRODUCT. |
| P2.6 | Clocker reference lane: commit uncommitted TLP2355 BOB-13655 pinout fix + bring-up/HTML/assets separately; use the TLP2355 lesson as a grounding regression fixture | Reference only; does not replace tape-echo PROOF. |
| P2.7 | LATER/OUT guardrails: SQLite derived index, external URL/PDF index, JLCPCB parts CSV, in-app debug chat, full SBOM import tooling beyond the minimal W1.6 slice, etc. are LATER; in-app agent pipelines, Flux MCP, firmware build in HWB, custom mesh pipeline, community/phone/cloud are OUT | Do not start now; revisit only after PROOF + PO direction. |

---

## 4. Open PO actions / status (decisions closed)

| Item | Owner | Status |
| --- | --- | --- |
| **DS-1** circuit scope/topology | PO + agent | **RESOLVED 2026-12-18** — proof-only `prototype-v1.yaml` topology accepted for v1 PROOF; production deferred to PRODUCT/rev-2; recorded in `decisions/log.jsonl`; specs synced. |
| **DS-2** reality/waiver + `.eprj3` track + rev-2 confirm | PO | **RESOLVED 2026-12-18** — live physical order/bench waived; seeds stay seeds; real DigiKey export from BOM D + SBOM create/resolve remain W1.6 work items; `eda.git_policy: track` for PROOF snapshot (W1.5); rev-2 confirmed. Recorded. |
| **DS-3** grounding gate depth | PO + agent | **RESOLVED 2026-12-18** — Option B minimal deterministic lock↔circuit check accepted; W1.3 implements (fallback Option A + Phase 2 if it grows). Recorded. |
| **G2** human lock | **PO only** | **OPEN — only remaining PO human action:** verify PT2399 pinout from `datasheets/PT2399.pdf` p.3 and flip `locks/u2-pt2399.yaml` to `status: locked`, `locked_by: human`, `locked_at`. Agents must not set it. |
| Frontend design direction | PO | Under PO review of design-lab mocks; implementation parked (P2.4) until chosen + PROOF closed or PO explicit reorder. |

---

## 5. Do not do now

- No new visualizer feature breadth, browser polish, Pico merge, or UI redesign until PROOF closes
  (unless it directly blocks W1.4–W1.6). Design-lab mocks are input only — do not implement a shell
  direction before it is chosen and PROOF closes (unless PO explicitly reorders).
- DS-1/DS-2/DS-3 are closed; no new brainstorms unless a genuinely new fork appears during
  W1.3–W1.7 — log `NEEDS YOU` and stop instead of silently deciding.
- No SQLite index, full SBOM import tooling beyond the minimal W1.6 slice, Flux MCP, in-app agent
  pipelines, firmware build in HWB, custom mesh pipeline, new project templates/demo expansion, or
  KiCad work for tape-echo.
- No new seeded artifacts without explicit seed/roleplay labeling and a planned live replacement.
- No edits to another lane's uncommitted files (especially Clocker reference and harness lane
  files); commit explicit paths only.
- No "validated" claim while any PROOF row is still seeded/partial/open without a PO waiver.

---

## 6. Snapshot update protocol

At the end of every work session that moves PROOF or roadmap items:

1. Update **§1.2** HEADs/verification and **§1.6** poll/update notes (what changed, commit SHAs).
2. Update [proof-ledger.md](../workbench/proof-ledger.md) evidence rows (the authoritative per-row
   status) — never only this summary.
3. Update `decisions/log.jsonl` + `spec/`/BOM when a decision or artifact changes.
4. Move roadmap item status/evidence only when acceptance is met (or PO waiver recorded).
5. Update PROJECT-BRIEF/AGENTS current state when the overall milestone changes (e.g. PROOF closed).
