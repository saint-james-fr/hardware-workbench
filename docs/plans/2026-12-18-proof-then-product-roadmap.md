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

## 1. Snapshot — 2026-12-18 02:48 CET (poll window final at hand-off)

> Polling window: 02:25 → 02:48 CET while agents committed (monitor polls every 60 s). Final
> window summary is in §1.6.

### 1.1 Verdict

**Strategy is being followed in substance; sequencing and evidence sync need correction.**

- Strong adherence: product canon, conventions, benchmark-before-BOM, three-layer grounding,
  EasyEDA-only PROOF adapter, files-first observability, no in-app agent pipelines, fork trim,
  tests/typecheck gate, human-only lock rule.
- Main drift: the **visualizer lane landed a 10-item rework** (point multimeter removed after PO
  review; a multi-page **design-lab mock suite** added as design input only) including
  `PRODUCT`/`LATER`-adjacent features (Pico static model, docs drawer, current flow) while most
  **tape-echo PROOF rows are still seeded or partial**. The hardest PROOF item advanced during the
  window to a **proof-only EasyEDA schematic** (33 library symbols + 83 net labels across 25 nets,
  exact netlist parity; net labels are the new PO standard wiring style) but EasyEDA netlist
  export/DRC, placeholder-symbol fidelity, PCB/exports and **DS-1 topology approval** remain open.
- Second drift: **docs/evidence are out of sync in small but real ways** (spec markdown still
  says bypass is open, proof-ledger has stale details, current netlist uses OPA2134PA while current
  BOM D defaults to TL072CP, audit report still targets BOM rev B and says `seeded: true`,
  `.eprj3` is gitignored while the PROOF snapshot expects it tracked or explicitly waived).
- Third item: a **Clocker reference lane** has uncommitted corrections for the TLP2355 /
  BOB-13655 breakout pinout (it caught swapped VCC/GND between chip pinout and breakout map). It is
  real, useful three-layer-grounding evidence but is **not** tape-echo PROOF scope and is not yet
  committed in `clocker`.

### 1.2 Workspaces, HEADs, verification

| Repo / workspace | State at snapshot | Notes |
| --- | --- | --- |
| `~/code/apps/bredbord-compile` (hardware-workbench) | `c7ada0d` on `master`, synced with `origin/master`; working tree carries this docs update only | `npm run typecheck` pass; `npm test` **63 passed / 1 skipped files; 545 passed / 2 skipped tests**; `hwb validate ~/code/hw/tape-echo` **0 errors / 0 warnings**; `hwb context` works; `hwb lvs` **LVS: OK**. |
| `~/code/hw/tape-echo` | `3cba8ef` on `master`, synced with `origin/master`, clean | 17 decision lines, 23 tool-run lines, 21 session lines, 5 bench lines; BOM rev A→D current D; 3 datasheets + sidecars; 1 draft lock; **EasyEDA P1 proof-only net-label wired (33 symbols, 83 net labels/25 nets, exact 25/25 nets + 83/83 pins parity, format validate 0 errors, headless readback)**; PCB empty-pending-layout; manifest schematic rev `proof-only-netlabel-wired` ↔ BOM D; audit report still `bom_revision: 2026-12-18-b` and `seeded: true`. |
| `~/code/micro/clocker` (reference only) | `250318f` + **uncommitted**: modified `hardware/perfboard/{README,bom,composants,proto}.md`, `.vscode/settings.json`; untracked `docs/brainstorms/*` (5 files), `hardware/perfboard/assets/`, `bom-illustrated.html`, `bringup.html`, `opto-bob-3d.html` | Reference project, not HWB product. Contains the TLP2355/BOB-13655 pin-mapping correction and bring-up playbook. Commit separately (another lane owns it); do not mix into HWB commits. |
| Active agent lanes | Harness/tape-echo lane: **running**, committed `436d721`/`c7ada0d` + tape-echo `2b7e321`/`3cba8ef` (proof-only EasyEDA schematic + net-label convention); next likely EasyEDA netlist/DRC or PCB | Visualizer/design lane: committed `03cbdce` (multi-page mock suite, point-multimeter removal) + `ef8ba30` (mock CSS polish), now pushed via `c7ada0d`; design docs notes in working tree. Clocker reference lane: separate uncommitted work. |

Recent landed work during window: `hwb bom new-revision`/`diff`; hardened `hwb validate`; populated
proof-only EasyEDA schematic with net-label wiring + 25-net/83-pin parity (PO decision: net labels
always); design-lab multi-page mock suite + 5 shell directions; point multimeter removed after PO
review (physical multimeter covers two-point probing).

Post-snapshot (2026-12-19 02:55 CET, visualizer lane, PO-reordered): **Pico option c landed** —
real RP2040 emulation (`rp2040-wasm@0.1.2`), MicroPython + `.uf2`, GPIO/ADC/serial, overvoltage
checks, 3D Pico/pico part kind, `pico-h → pico` compile mapping; static `sim.pins` removed.
MCU power is explicit: USB by default, or per-part `usbPower: false` with external 5 V on VBUS
(Pico inspector Power selector). Tests `tests/pico.test.ts`; TFT/amp/Doom extras not ported.

### 1.3 PROOF status by scene (see proof-ledger for the authoritative row table)

| Area | State now | Remaining to be `live` |
| --- | --- | --- |
| Cross-cutting observability | Scaffold **live**; `hwb project new`, `validate`, `context`, `datasheet fetch`, `bom new-revision/diff` **implemented**; `events/tool.jsonl` mixed seeded + live; decisions/session mixed seeded + live (17 decisions / 20 session lines); `hwb context` **live** | Refresh proof-ledger counts; mark live rows accurately; `decisions` and `session` seeded flags are not explicit per line — clarify provenance in ledger (ledger still says "10 decisions/14 session" and "skills open" stale). |
| Scene 1 — Kickoff/spec | Spec files **seeded** but PO decisions resolved (1590B, 3PDT, TL072CP default); benchmark **live**; interview skill package present | Reconcile `spec/goals.md` and `spec/signal-chain.md` with resolved decisions (they still say bypass relay/DPDT open); confirm rev-2 decision as live or accepted. |
| Scene 2 — BOM/orders | BOM rev A–D files **draft/seeded**; CLI new-revision/diff **implemented** + real diff logged; DigiKey exports and order index **seeded**; `mapping.status: needs-human-check`; **current BOM rev D has no export**; `hwb bom export` / `order attach` not implemented | New BOM rev if DS-1 changes parts; generate real export from current rev; resolve order mapping or get explicit PO waiver; update proof-ledger. |
| Scene 3 — Schematic | Adapter flag **live**; **EasyEDA P1 populated proof-only net-label wired** from `prototype-v1.yaml`: 33 library symbols + **83 net labels across 25 nets**, exact 25/25 nets + 83/83 pins parity, format validate 0 errors, headless readback verified; net labels = standard wiring (PO decision, recorded in conventions + session event); manifest rev `proof-only-netlabel-wired` ↔ BOM rev D (metadata **live**); library symbols are placeholders (jacks, 1 nF, LEDs, DC1; FSW/sockets not placed); `schematic explain` note **seeded**; **EasyEDA netlist export/DRC verification & DS-1 approval pending** | After DS-1: align final symbols/footprints/topology, run EasyEDA netlist export + schematic DRC to corroborate net labels, live explain with citation, export hashes into manifest/events; add a `decisions/log.jsonl` line for the net-label PO decision for traceability. Do not call the proof-only schematic the final v1 pedal schematic. |
| Scene 4 — Bredbord/verification | Datasheets **live**; MCP LVS/compile **live**; circuit + desk URL **live**; audit report refreshed at 02:30 with `EDA_SCHEMATIC_PLACED_PROOF_ONLY` but still **`seeded: true` / BOM rev B**; lock **draft**; `validate` **implemented (conventions + hardening, no pinout↔netlist gate)**; 3D suggestion line seeded; bench selection UI implemented in visualizer but proof-ledger still says open | Human lock G2; refresh audit against current circuit/BOM and mark live; decide grounding-gate depth; sync circuit MPNs with BOM D (currently OPA2134PA in YAML vs TL072CP default); fix proof-ledger stale rows. |
| Scene 5 — Bench | Checklist + 5 steps **seeded** | Either live bench pass on physical breadboard or explicit PO waiver; visualizer bench selection/checklist UX is implemented. |
| Scene 6 — PCB | PCB docs **partial** (`pcb.status: empty-pending-layout`); `pcb/versions/` empty; JLC fab CSV **seeded**; EasyEDA schematic proof-only partial / PCB empty; `eda.git_policy: ignore` means the `.eprj3` snapshot is not in git | Actual PCB layout/DRC, Gerber/fab export hashes in manifest, JLC export from current rev, PROOF snapshot policy (`track` + tag or PO waiver), optional order attach. |
| Scene 7 — Firmware/rev 2 | Decision line **seeded** | PO confirms/accepts decision as live; no firmware build in HWB. |

### 1.4 Adherence scorecard

| Principle / doc | Status | Evidence / action |
| --- | --- | --- |
| Git files are source of truth; SQLite optional derived | **Followed** | All artifacts live in git trees; no SQLite work started; `agent-out/` scratch only. |
| No in-app agent pipelines | **Followed** | Visualizer has no agent chat/pipeline; agents drive via CLI/MCP/skills; UI bench flow records human actions. |
| Emit before explain (scene 3) | **Intent followed, blocked by emit** | Explain note exists seeded; EasyEDA schematic still empty. Live explain after DS-1/emit. |
| Three-layer grounding never collapses | **Mostly followed; gate incomplete** | Datasheets + sidecars, draft lock, lock evidence validation; schematic net-label parity exact against YAML (file-level) but EasyEDA netlist export/DRC not yet corroborated; **no deterministic pinout↔netlist/LVS gate yet**. Clocker lane found a real chip-pinout vs breakout-map swap (TLP2355 BOB) — keep three layers separate; add a regression fixture later. |
| Catalog tags / PROOF-first | **Partial drift** | Harness work matches PROOF; visualizer rework delivered `PRODUCT`/`LATER`-adjacent items (Pico model, current flow, docs drawer); point multimeter removed after PO review; design-lab mocks are **design input only**, no implementation until a direction is picked and PROOF closes. **Park further feature breadth now.** |
| EasyEDA sole PROOF adapter (ADR-0001) | **Followed** | EasyEDA Pro 4.1.128 bridge used to create project + populate proof-only P1 stubs; no KiCad fallback in tape-echo. If EasyEDA blocks full wiring/PCB, escalate ADR — do not silently swap. |
| Bredbord/LVS YAML-first | **Followed** | `circuits/prototype-v1.yaml` + LVS OK + compile MCP round-trip; EDA owns schematic/PCB artifact only. |
| Fork trim | **Followed** | Visualizer rework item 2 + `tests/rework-trim.test.ts`; phone/community/cloud removed or demoted. |
| Benchmark before BOM | **Followed** | `spec/circuit-benchmark.md` live; `BENCHMARK_MISSING` warning; rev C/D benchmark-driven; PO cost decisions logged. |
| Human-only locks / first power | **Followed in rule; gate not yet exercised** | `locks/u2-pt2399.yaml` draft; `hwb validate` rejects non-human locked_by; PO must flip G2. |
| Evidence honesty (`seeded` ≠ live) | **Mostly followed; docs stale** | Proof-ledger updated for proof-only schematic + net-label wiring + rev link; but still stale counts/skill/bench-selection rows; audit report `seeded: true`/rev B; spec stale; MPN mismatch; current BOM export missing; `.eprj3` git policy conflicts with snapshot expectation; net-label PO decision not yet in `decisions/log.jsonl`. EasyEDA proof-only is honestly labeled (placeholders + stubs, not final). |
| Observability / cold-agent resume | **Live (first pass)** | `hwb context` cold run logged; all streams exist; final resume test must be re-run after live changes. |
| Workspace/scope discipline | **Partial** | Clocker reference lane has 10 uncommitted status files; design-lab mock lane committed 2 local-only commits + has working-tree docs edits; unrelated to tape-echo PROOF. Commit separately; don't let either become product scope. |

### 1.5 Things that make the current state feel confusing (and the fix)

1. **Two lanes, two time horizons:** visualizer breadth finished while PROOF is mid-way; design-lab
   mocks also grew. Fix: this roadmap freezes visualizer **implementation** until PROOF closes;
   design mocks remain input only; all new work maps to a roadmap ID.
2. **Stale details across docs:** proof-ledger says `last_opened_session: null`, plan targets rev
   B, 10 seeded decisions, skill package open, bench selection open; actual files moved on (some
   rows were updated at 02:34, others remain stale). Fix: P0/P1 evidence-sync pass (not a new
   brainstorm).
3. **Spec ↔ BOM ↔ netlist drift:** `spec/goals.md` + `signal-chain.md` still say bypass open
   (relay/DPDT); `circuits/prototype-v1.yaml` uses OPA2134PA while BOM D defaults to TL072CP; audit
   report targets rev B and is still `seeded: true`. Fix: DS-1 decision, then W1.1 sync in one commit.
4. **Proof-only circuit vs production circuit:** EasyEDA P1 now contains **proof-only net-label
   wiring** from `prototype-v1.yaml` (33 symbols + 83 net labels/25 nets, exact netlist parity,
   format validate 0 errors, placeholder library symbols; EasyEDA netlist export/DRC pending).
   Net labels are the accepted wiring style, so no point-to-point routing is needed; it is
   explicitly labeled proof-only and not the approved v1 pedal. Fix: DS-1 **before** symbol/PCB
   finalization, real BOM export/order.
5. **Reality vs role-play:** orders/exports/bench are seeded; PROOF ledger requires live evidence
   or explicit PO waiver. Fix: DS-2 decides physical build/order/bench reality and `.eprj3` track
   policy.
6. **Old brainstorms conflict with newer canon** (DB/ops/Compare wall vs files-first/lock UI). Fix:
   §0 precedence; the roadmap references canon, not old brainstorms.
7. **Uncommitted Clocker reference work** (TLP2355 BOB pinout fix, bring-up HTML, assets). Fix:
   separate commit by that lane; record as reference evidence, not HWB product delivery.
8. **Local-only design commits:** `03cbdce`/`ef8ba30` are ahead of `origin/master` (not pushed at
   snapshot). Fix: push with this docs update; keep design mocks clearly marked as input only.

### 1.6 Poll window — observed commits / final state

> Poll window start 02:25 CET; final update below before hand-off (~02:55 CET).

| Time (CET) | Repo | Commit / change | What it means for the roadmap |
| --- | --- | --- | --- |
| 02:25 | workbench | `d2b5816` harden validate; tests green | W1.3 groundwork done (locks evidence/path, ref-in-circuit, EDA export hashes). |
| 02:25 | tape-echo | `70e10e0` log hardened validate; validate 0/0 | Evidence log updated. |
| 02:34 | workbench | `436d721` document populated proof-only EasyEDA schematic + ledger updates (pushed) | Scene 3 emit partial proof-only documented; rev↔BOM metadata row updated to live. |
| 02:34 | tape-echo | `2b7e321` record populated proof-only schematic: 33 symbols, 83 net stubs, format validate 0 errors, readback; manifest/events/audit updated | W1.4 partial: proof-only placed stubs; full wiring/DRC/PCB/exports + DS-1 still open. |
| 02:34 | workbench | `03cbdce` multi-page design-lab mock suite + 5 shell directions; remove point multimeter (code/tests/UI); `ef8ba30` CSS polish | Design input only; point multimeter removed after PO review; local ahead 2 at snapshot. |
| 02:43 | workbench | `c7ada0d` net-label-only schematic wiring convention (conventions/eda-storage, hardware-eda-sync skill, proof-ledger, EasyEDA run notes); pushed | PO decision: net labels always; point-to-point routing not required; W1.4 remaining scope shrinks to netlist export/DRC + symbol fidelity + DS-1 + exports. |
| 02:43 | tape-echo | `3cba8ef` adopt net-label standard; manifest rev `proof-only-netlabel-wired` (83 labels/25 nets, exact parity), events/session/audit updated; pushed | Scene 3 proof-only net-label wiring done; origin synced. |
| 02:45–02:48 | all | No further commits; working-tree docs update (this roadmap + AGENTS/PROJECT-BRIEF/domain/catalog/architecture); final checks | typecheck pass; tests **545 passed / 2 skipped** (63 files + 1 skipped); `hwb validate` 0/0; LVS OK; Clocker still uncommitted 10 files. |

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
NOW        Phase 0: stabilize + DS-1/DS-2/DS-3 decisions
    ↓
           Phase 1: close tape-echo PROOF (live evidence, all PROOF rows)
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
| P0.1 | Reference this roadmap from AGENTS / PROJECT-BRIEF / domain / catalog; document doc precedence | Clear | Links exist; this file committed and pushed. |
| P0.2 | Freeze new visualizer product features (browser polish, Pico merge, new panels) until PROOF closes | Clear (PO policy) | Visualizer lane parked; only fixes blocking PROOF/EasyEDA/bench selection allowed. |
| P0.3 | Baseline snapshot (this section) | Clear | HEADs, tests/typecheck/validate/LVS/context recorded; poll log captured. |
| P0.4 | Run DS-1, DS-2, DS-3 (below) | DS-1, DS-2, DS-3 | Decisions appended to `decisions/log.jsonl`; specs/plans updated; roadmap updated. |
| P0.5 | Sync stale proof-ledger details + fix obvious doc drift (no design change) | Clear / after DS-1 for spec lines | Ledger matches files; audit report rev current; no conflicting spec statements. |

### 3.2 Decision sessions (only the forks that block PROOF)

| ID | Question | Inputs / options | Output / blocks |
| --- | --- | --- | --- |
| **DS-1** | **Which circuit goes into tape-echo PROOF?** EasyEDA P1 currently has **proof-only net-label wiring** from `circuits/prototype-v1.yaml` (simplified filters, J1 ring→GND, placeholder symbols). Do we keep that proof-only for harness PROOF, or approve the benchmark-aligned v1 pedal topology (stereo input/dry split, D1 protection, optional D2 clip-guard LED, simple vs MFB/switched-cap anti-aliasing filters, exact cap/resistor values, 3PDT bypass wiring) and make EasyEDA emit that? | `spec/circuit-benchmark.md`, PT2399 datasheet application circuit, `spec/open-questions.md` #1/#5/#8, BOM rev D, `spec/schematic-plan.md`, EasyEDA proof-only run notes | PO+agent decision in `decisions/log.jsonl`; updated `spec/schematic-plan.md` / `spec/signal-chain.md` / `spec/goals.md`; BOM rev E via `hwb bom new-revision` if parts change; synchronized netlist + visualizer mirror. **Blocks W1.1, EasyEDA final schematic/PCB, real BOM export/order.** |
| **DS-2** | **What counts as PROOF reality for orders/bench and the `.eprj3` snapshot?** (a) Will the PO physically build/order/bench this cycle, or explicitly waive live Scene 2/5 evidence as documented role-play? (b) Do we switch `eda.git_policy: track` and commit/tag `eda/tape-echo/` for PROOF (recommended per ADR/conventions), or write a waiver? (c) Confirm the rev-2 tap-tempo decision as live/accepted. | Proof ledger "Remaining to reach validated", `orders/index.yaml`, `eda/manifest.yaml`, `docs/conventions/eda-storage.md`, `hwb.yaml` | PO decision + waiver notes in proof-ledger; git policy update if track; **blocks W1.5, W1.6, W1.7 final closure.** |
| **DS-3** | **How strict is the lock-vs-netlist grounding gate for PROOF?** Option A: catalog minimum (skill policy enforces `hwb validate` before compile/LVS + human lock). Option B: implement a minimal deterministic `hwb validate` cross-check now (locked pinout pin coverage/package against circuit part pins, lock ref in circuit; then gate compile/LVS). | Catalog Scene 4 PROOF note; `locks.md`; `hwb validate` current checks; Clocker TLP2355 lesson | Decision recorded; either W1.3 minimal implementation with tests or documented waiver + Phase 2 follow-up. **Blocks W1.3.** |

**Recommended defaults if PO wants to move fast:** DS-1 = approve a concrete v1 topology (keep a
proof-only tag if needed) and make EasyEDA emit the approved circuit; DS-2 = decide physical
reality explicitly and use `git_policy: track` for the tagged PROOF snapshot; DS-3 = Option B if it
stays a small slice, otherwise Option A with a dated Phase 2 follow-up.

### 3.3 Phase 1 — Close tape-echo PROOF (core; no new product features)

| ID | Work item | Gate | Lane | Acceptance / evidence |
| --- | --- | --- | --- | --- |
| **W1.1** | Topology & artifact sync: apply DS-1; update netlist (values/parts) + visualizer mirror; if parts changed create BOM rev E with `hwb bom new-revision` + `hwb bom diff`; reconcile `spec/goals.md`, `signal-chain.md`, `schematic-plan.md`, `open-questions.md`; keep `circuits/prototype-v1.yaml` and BOM current consistent | DS-1 | harness + tape-echo | `hwb validate` 0/0; `npm run lvs` + compile clean on updated circuit; mirror identical; `hwb context` shows current rev; docs no longer contradict decisions. |
| **W1.2** | Human lock gate G2: PO reviews `datasheets/PT2399.pdf` p.3, flips `locks/u2-pt2399.yaml` to `status: locked`, `locked_by: human`, `locked_at`; log session/tool event | None (human action) | PO + harness | `hwb validate` green; lock evidence points at sidecar; ledger row **live**. |
| **W1.3** | Grounding gate: implement DS-3 choice (minimal lock/pin checks + tests if B; skill/policy note if A); ensure compile/LVS policy is documented/enforced where decided | DS-3 | harness | Tests + docs + proof-ledger evidence (or waiver link). |
| **W1.4** | **EasyEDA live schematic (DS-1, DS-2):** **partial done** — proof-only P1 populated from `prototype-v1.yaml` with **33 library symbols + 83 net labels across 25 nets** (exact 25/25 nets + 83/83 pins parity, format validate 0 errors, headless readback, manifest rev↔BOM D metadata); net labels are the standard wiring style (PO decision), so no point-to-point routing is required. Remaining after DS-1: emit approved topology (replace placeholder symbols/footprints: jacks/1nF/LED/DC1/FSW/sockets), run EasyEDA netlist export + schematic DRC to corroborate connectivity, `format validate`, export artifact(s) + sha256 into `eda/manifest.yaml` and `events/tool.jsonl`, run `schematic explain` live (e.g. `CLK_O`) with page citation and update note/decision; record net-label decision in `decisions/log.jsonl` | DS-1 (and DS-2 for git policy) | harness + tape-echo | Approved schematic with exact net-label netlist parity, 0 format errors, netlist/DRC evidence; manifest + tool log + live explain evidence; Scene 3 PROOF rows **live**. If blocked: record concrete failure evidence, timebox, PO decides ADR reopen/waiver — no silent adapter swap. |
| **W1.5** | **EasyEDA live PCB + fab export:** layout through-hole-friendly board (agent assist; human GUI placement out-of-band allowed), DRC, export Gerber/fab artifacts to `pcb/versions/<rev>/` with hashes in manifest + tool log; JLC PCB fab CSV from current BOM rev; optional PCB order attach only if PO asks; switch to `git_policy: track` and commit/tag PROOF snapshot per DS-2 | DS-2 | harness + tape-echo | Scene 6 rows **live**; manifest hashes verify (`hwb validate`); `.eprj3` snapshot in git + tag (or documented waiver). |
| **W1.6** | **BOM/order/audit/desk/bench evidence** per DS-2: generate DigiKey export from current BOM rev; resolve order line↔BOM/ref mapping (or waiver; never silently edit historical rev); refresh `reports/bredbord-audit-*.json` against current circuit/BOM with structured findings; verify desk compile + selection/bench panel; live bench pass or PO waiver; confirm rev-2 decision; log every run | DS-2 | harness + tape-echo + PO | Scene 2, 4, 5, 7 rows **live** or explicitly waived; every logged run in `events/tool.jsonl`. |
| **W1.7** | **PROOF close-out & cold-agent resume #2:** update every proof-ledger row to live/waived with links; final `hwb validate`/tests/typecheck/LVS; fresh process `hwb context` and confirm it can continue; tag tape-echo `hwb/proof/v1`; update PROJECT-BRIEF/AGENTS current state; archive validation summary | After W1.1–W1.6 | harness + PO | Every PROOF row live or PO-waived; tag pushed; cold-agent run logged; **only then** mark "HWB v1 PROOF validated". |

**Definition of PROOF validated:** all catalog PROOF rows `live` or explicitly waived by the PO;
`hwb validate` clean; tape-echo PROOF tag; cold agent resumes from files alone.

### 3.4 Phase 2 — PRODUCT hardening (after PROOF closes or PO explicitly reorders)

| ID | Item | Why later / scope |
| --- | --- | --- |
| P2.1 | Harness CLI parity: `hwb bom export` (DigiKey/JLC), `hwb order attach`, `hwb bredbord audit`, `hwb schematic plan/emit/explain` wrappers, `hwb status`, `hwb prime` | PRODUCT/PROOF-adjacent; fill after PROOF proves the workflow. Each slice: tests + conventions/skills updates. |
| P2.2 | Schemas + validation depth: JSON Schema for `hwb.yaml`/JSONL; stale-lock detection; richer circuit/lock/netlist gate if deferred from W1.3 | PRODUCT; reduces drift; no schema framework until PROOF is green. |
| P2.3 | MCP + skills: extend MCP with project-level tools (`hwb validate/status`), Cursor registration docs, CI smoke; install/review global skills; keep templates synced | PRODUCT; update `mcp-proof.md`. |
| P2.4 | Visualizer design-lab direction decision (A–E) + shell/pages implementation (**only after PROOF or PO explicit reorder**); browser polish on new panels/docs drawer/lock/bench after PROOF; fix issues found; Pico option decision (static model vs upstream Pico merge — only if PO wants, not PROOF) | PRODUCT; design mocks are input only; no real-code changes until direction chosen & PROOF closed. |
| P2.5 | Adapter depth: KiCad/SKiDL PRODUCT paths (Clocker reference), import-only; never force one EDA | PRODUCT. |
| P2.6 | Clocker reference lane: commit uncommitted TLP2355 BOB-13655 pinout fix + bring-up/HTML/assets separately; use the TLP2355 lesson as a grounding regression fixture | Reference only; does not replace tape-echo PROOF. |
| P2.7 | LATER/OUT guardrails: SQLite derived index, SBOM import, external URL/PDF index, JLCPCB parts CSV, in-app debug chat, etc. are LATER; in-app agent pipelines, Flux MCP, firmware build in HWB, custom mesh pipeline, community/phone/cloud are OUT | Do not start now; revisit only after PROOF + PO direction. |

---

## 4. NEEDS YOU — decisions blocking PROOF (short list)

| Item | Owner | Why it blocks | Default if you don't decide |
| --- | --- | --- | --- |
| DS-1 circuit scope/topology | PO + agent | EasyEDA P1 currently holds proof-only net-label wiring from the simplified netlist; final schematic/PCB must not ship an unapproved circuit as the v1 pedal; BOM/export depends on parts | Keep proof-only placement as-is; no PCB layout or real BOM export/order until decided; W1.1–W1.6 wait. |
| DS-2 reality/waiver + `.eprj3` track policy + rev-2 confirm | PO | Defines what "validated" means for order/bench; PROOF snapshot must be reproducible | Mixed seeded/live evidence left open; PROOF cannot close. |
| DS-3 grounding gate depth | PO + agent | Decides whether PROOF accepts skill-policy-only or requires deterministic lock↔netlist check | Option A with documented Phase 2 follow-up, or W1.3 waits. |
| G2 human lock | PO only | Human-only physical fact; `locks/u2-pt2399.yaml` stays draft until verified | G2 remains open; proof-ledger row partial. |

---

## 5. Do not do now

- No new visualizer feature breadth, browser polish, Pico merge, or UI redesign until PROOF closes
  (unless it directly blocks W1.4–W1.6). Design-lab mocks are input only — do not implement a shell
  direction before it is chosen and PROOF closes (unless PO explicitly reorders).
- No new brainstorms unrelated to DS-1/DS-2/DS-3; canon and enough decisions exist.
- No SQLite index, SBOM import, Flux MCP, in-app agent pipelines, firmware build in HWB, custom mesh
  pipeline, new project templates/demo expansion, or KiCad work for tape-echo.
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
