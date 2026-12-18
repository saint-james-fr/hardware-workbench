---
date: 2026-12-18
status: mock-v3 design contract
scope: Bredbord guided workspace — desk ↔ guide interaction (beyond frontend-only)
---

# Bredbord guided workspace — interaction contract

Round-2 feedback (see [FEEDBACK-SYNTHESIS-2026-12-18.md](./FEEDBACK-SYNTHESIS-2026-12-18.md))
asks for more than a layout tweak: the real 3D desk and the guide below it must be **one connected
system**. The mock v3 demonstrates the experience; this contract is what the real implementation
must satisfy.

## 1. Surface split

- **Desk-only embed:** the app runs in an embed mode that hides project-level chrome handled by the
  project shell: project/variant selector, Docs, Bench, Workspace menu, Circuit library, and the
  app-level home/new-circuit action. Keep desk tools, parts panel/selection card, run controls,
  notes and the 3D canvas. In mock v3 this is simulated by a same-origin style injection in
  `mock.js`; the real app gets an explicit embed mode (route/param) instead of CSS injection.
- **Guide below the desk** owns only what the desk cannot: guided component explanations,
  agent-authored debug scenarios, probe placement/readings, and human validation guidance. It does
  NOT duplicate the app's detailed inspector/pin table or parts library.
- Page surfaces are flat (no nested card-in-card stacks).

## 2. Shared selection/focus model

A single ephemeral focus state is shared by desk and guide:

```ts
type DeskFocus =
  | { kind: 'part'; ref: string }
  | { kind: 'probes'; red: ProbePoint; black?: ProbePoint }
  | { kind: 'clear' };

type ProbePoint = { ref: string; pin?: string } | { hole: string };
```

- Guide → desk: `focus-part`, `focus-probes` (red/black), `clear-focus`, `frame-focus`.
- Desk → guide: user selection changes (`refs`, `nets`, `holes`), user probe placement, run/lock state.
- Same-origin app integration can use a typed `postMessage` channel (or direct exported view API);
  message payloads are validated, idempotent and never write files.
- Real implementation uses the scene's highlight/selection APIs so targeting is exact under orbit/
  zoom. The mock's spotlight rings are fixed approximate coordinates for demonstration only.

### Component-only 3D

- Selecting a part in the guide (or in the desk) opens a **component-only 3D view** rendered from
  the **same part model factory** as the main desk in an isolated scene/camera.
- The mock uses an isometric SVG stand-in; it must be replaced with the existing part models, not a
  second modeling pipeline.
- Component view does not replace the app's detailed inspector; it is a guided close-up + plain
  language role/datasheet/where-on-board context.

## 3. Agent-authored debug scenarios

Agent-created bench/debug scenarios are normal project files, not in-app chat state. The
canonical (only) bench checklist format is:
`reports/debug-scenarios/<scenario-id>.yaml` (validated by harness; schema in
`docs/conventions/workspace-files.md`, bench semantics in `docs/conventions/bench-checklist.md`).
Legacy `reports/bench-checklist-*.md` files are removed from the contract.

```yaml
id: j2-right-output
title: Right output missing — J2 tip open
created_by: agent
goal: Find why the right output is silent without changing the layout.
steps:
  - step: 1
    title: Check U4 output-amp bias
    component_refs: [U4]
    probes:
      red: { ref: U4, pin: '3' }
      black: { ref: GND }
    expected: ~4.5 V DC
    explain: Confirm U4 has mid-rail DC bias before chasing signal path.
  - step: 2
    title: Check J2 tip continuity
    component_refs: [J2, U4]
    probes:
      red: { ref: J2, pin: tip }
      black: { ref: GND }
    expected: beep / < 50 Ω
    explain: An open jack tip is a common cause of missing right output.
```

- Clicking a step sends part + probe highlights/framing to the desk (red/black probe markers on
  exact holes/pins/nets). Clicking/dragging probes in the desk updates the guide reading UI.
- Human result logging stays human-only and appends `events/bench.jsonl` with scenario id, step,
  result, measurement and probe targets. Mismatch opens a diagnosis handoff/prompt for the agent,
  never advances silently.
- The desk's existing bench selection context remains available; guide does not duplicate it.

## 4. Validation mode

- Human-only evidence lock review is guided: plain-language checks (datasheet verified, pin map
  matches netlist, LVS clean, info notes) + hold-to-approve; missing facts stay blocking.
- Document freeze (Spec & decisions Edited/Locked) remains separate from physical-fact evidence
  locks.
- Selecting the flagged part highlights/focuses it in the desk; datasheet link points to the
  project's verified local PDF, not a hardcoded vendor URL.

## 5. Verification expectations for real implementation

- Embed mode has no workspace/docs/bench/circuit-library/project-selector UI.
- Guide ↔ desk actions update visible 3D selection/highlight/probe markers deterministically.
- Component-only 3D reuses the desk part models.
- Scenario parse/validation tests + reading/event append tests + stale lock tests.
- No in-app agent chat or auto-lock; all scenario/result data stays file-backed.
