# Bench scenarios, results & simulator cross-check

Project bench procedures live in **`reports/debug-scenarios/<id>.yaml`** — the single bench
checklist format (no `reports/bench-checklist-*.md` files; legacy markdown checklists are not read
or validated). Human results live in `events/bench.jsonl` (see [jsonl-events.md](./jsonl-events.md)).

The YAML file shape is documented normatively in
[workspace-files.md § Debug scenarios](./workspace-files.md#debug-scenarios--reportsdebug-scenariosidyaml-or-yml).
This page covers the bench-specific semantics: probes, multimeter guidance, typed expectations,
validation and the advisory simulator cross-check.

## Scenario steps

```yaml
id: j2-continuity
title: Right output missing — J2 tip continuity
created_by: agent
goal: Find why the right output is silent without changing the layout.
selection: [J2, U4, AUDIO_R, GND]
steps:
  - step: 1
    title: DC bias at U4 pin 3
    refs: [U4]
    instrument: { kind: multimeter, mode: dcv }
    probes:
      red: { ref: U4, pin: 3 }
      black: { net: GND }
    expected: ~4.5 V DC (red U4 pin 3, black GND)
    expect: { min: 4.5, max: 5.5, unit: V }
    answer: number
  - step: 2
    title: Continuity J2 tip → U4 input net
    refs: [J2, U4, AUDIO_R]
    instrument: { kind: multimeter, mode: cont }
    probes:
      red: { ref: J2, pin: tip }
      black: { net: AUDIO_R }
    expected: beep / < 1 Ω
    expect: { max: 1, unit: ohm }
    answer: pass-fail
```

- `probes` — `{ red?, black? }`, each `{ ref, pin?, hole? }`, `{ net }` or `{ hole }`;
  `PART.PIN` / net / part refs must exist in `circuits/**/*.yaml`.
- `instrument: { kind: multimeter, mode }` — drives the desk multimeter dial, jack highlight and
  temporary leads on the Bench page (`off | dcv | acv | hz | ohm | diode | cont | ma | a`).
  Step kind for validation/cross-check is derived from the mode: `cont → cont`, `ohm → ohm`,
  `dcv → dcv`, `acv → acv`, `hz → freq`, everything else → `observe`.
- `expected` — human-readable expected result (display only).
- `expect` — optional structured numeric range `{ min?, max?, unit? }` (inclusive bounds). `unit`
  dimension must match the step kind: `V`/`mV`/`kV` for `dcv`/`acv`, `Ω`/`ohm`/`kΩ`/`MΩ` for
  `ohm`/`cont`, `Hz`/`kHz`/`MHz`/`GHz` for `freq`; `observe` accepts any non-empty unit. Unit
  conversion is done when comparing with an explicit measured unit (e.g. `4520 mV` matches
  `4.5–5.5 V`).
- `answer` — optional `pass-fail`, `number`, or `text`.

## Auto-evaluation (suggested pass/fail)

`evaluateBenchMeasurement(stepOrExpect, measured, measuredUnit?)` (exported from
`src/shared/bench-checklist.ts` and re-exported by `src/harness/bench.ts`) evaluates a numeric
measurement against `expect.min/max/unit` and returns
`{ verdict: 'pass' | 'fail' | 'inconclusive', reason, measured?, expected? }`.

- `measured` may be a number, numeric string, or an `events/bench.jsonl` measurement object
  (`{ v_dc: 4.52 }`, `{ value: 4520, unit: 'mV' }`, `{ ohms: 0.2 }`, …). Measurement keys are
  chosen by kind (`v_dc` for `dcv`, `v_ac` for `acv`, `ohms` for `ohm`/`cont`, `freq` for `freq`,
  then `value`/other numeric fields); `expected*` keys and `pin`/`ref`/`step` are never mistaken for
  the measurement.
- Boundaries are inclusive (`min` and `max` pass). A missing range, non-numeric/null measurement,
  invalid range (`min > max`), or incompatible units yields `inconclusive`.
- **`BENCH_RESULT_MISMATCH`** (warning): `validateBenchChecklist` checks each logged event scoped
  to the scenario (`event.scenario === scenario.id`) against the step's `expect` range. If an
  event says `pass` but the measurement is outside the range (or `fail` while inside), it emits a
  warning at `events/bench.jsonl:<line>`. `skip` events, inconclusive measurements and unscoped
  events are ignored. Seeded rows keep their `seeded: true` label; validation never promotes a
  seeded row to live evidence.

**Human-only results.** The Bench page shows step probes/range and a **suggested**
PASS/FAIL/INCONCLUSIVE from the range as the human types, but it never auto-sends an event: the
human must click PASS/FAIL/SKIP, and the dev API writes `by: "human"` (`appendWorkspaceBenchEvent`,
behind the page's own token) with `scenario: <scenario-id>`. An agent cannot write a
human-attributed result through MCP. A bare number (`4.52`, `4,52 V`) is stored as the step's measurement with its
key and unit, so `hwb bench verify` can judge it; other text goes in `note`. Seeded/PO-waived rows stay labeled as seeds.

## Simulator cross-check (advisory, not physical truth)

`probeCircuit(projectDir, input)` and `crossCheckBenchAgainstSimulator(projectDir)` in
`src/harness/bench.ts` provide a cheap,
**conservative** second opinion over `reports/debug-scenarios/*.yaml`. They are advisory only and
are never claimed to be full analog simulation. A scenario with a `variant` is checked against that
variant's circuits only:

- **`dcv`** — first tries the headless simulator: compile `circuits/**/*.yaml` via
  `compileFromYaml`, run `Simulator` on the powered circuit for one simulated second so that
  capacitors and regulators settle, map `PART.PIN`/net probes to desk
  holes and read the simulated DC voltages (`red - black`). This only works when the circuit has
  an active power source in the simulator (e.g. a USB-powered Pico) and both probed nodes settle
  to finite voltages; every problem the simulator reports (unmodelled
  parts, no power, transistors that do not settle) is repeated in the check's notes. A `{ hole }`
  probe has no part or net to map, so its step is `unsupported`.
- **Static fallback** (when the simulator is unpowered/floating/fails): conservative net-label
  classification — `GND`/`GND_*`/`*_GND`/`VSS`/`0V`/`AGND`/`DGND`/`COM` = 0 V; `VBUS`/`VUSB` = 5 V;
  `3V3`/`3.3V` = 3.3 V; named rails such as `PWR_9V`, `PWR_5V`, `+5V`, `5V_ISO`, `-15V` = their
  label voltage, sign included. This is a label heuristic, not a solved circuit.
- **`cont`** — declared-net connectivity only: probes on the same declared net → 0 Ω; different
  nets → `simulated: { open: true }`, which matches a step that expects an open circuit. Wire/trace/lug resistance and board LVS reality are not modelled.
- **`ohm`** — same-net 0 Ω only; resistance across different nets depends on components and is
  reported unsupported rather than guessed.
- **`acv` / `freq` / `observe`** — unsupported by the DC simulator (no AC/frequency analysis, no
  simulated observation); reported as `unsupported` checks, not findings.

`crossCheckBenchAgainstSimulator(projectDir)` returns `{ checks, findings }`. Each check carries
`status: 'match' | 'mismatch' | 'unsupported' | 'inconclusive'`, the simulated value/source and a
message. When a supported simulated/classified value falls outside the step's `expect` range, it
emits **`BENCH_SIM_MISMATCH`** as a **warning**
(`ref: reports/debug-scenarios/<file>#step=<id>`), explicitly labeled advisory; physical human
measurements remain authoritative.

## Validation codes

`validateBenchChecklist(projectDir): Finding[]` in `src/harness/bench.ts` is wired into
`validateProject` in `src/harness/project.ts`. It parses every `reports/debug-scenarios/*.yaml`,
unions part pins/nets across `circuits/**/*.yaml`, and checks `events/bench.jsonl`.

| Code | Severity | Meaning |
| --- | --- | --- |
| `BENCH_SCHEMA_INVALID` | error | Malformed scenario YAML (unknown fields, missing/invalid `id`/`title`/`created_by`/`step`/`title`, bad probes/instrument/expect/answer). |
| `BENCH_STEP_DUPLICATE` | error | Duplicate step id within a scenario. |
| `BENCH_EXPECT_RANGE` | error | `expect.min`/`expect.max` not finite, or `min > max`. |
| `BENCH_EXPECT_UNIT` | error | `expect.unit` is empty or its dimension does not match the step kind derived from `instrument.mode`. |
| `BENCH_PROBE_UNKNOWN` | error | Probe references an unknown circuit part, unknown pin on a known part, or an undeclared net (or no parseable circuit exists). Exact `{ hole }` probes are not checked. |
| `BENCH_RESULT_MISMATCH` | warning | A logged `events/bench.jsonl` result (scoped to the scenario) disagrees with the typed `expect` range and its numeric measurement. |
| `BENCH_SIM_MISMATCH` | warning | (Advisory cross-check only, emitted by `crossCheckBenchAgainstSimulator`/`hwb bench verify`) Simulated/classified value falls outside the `expect` range. |

Projects without `reports/debug-scenarios/*.yaml` produce no bench findings.

## Parser / harness exports

- `src/shared/debug-scenarios.ts`:
  - `parseDebugScenarioYaml(text, { sourcePath? })`, `parseDebugScenario`, `parseDebugStep`, `parseProbePoint`
  - `mergeBenchScenarioResults(scenarios, events)`
  - types: `DebugScenario`, `DebugScenarioView`, `DebugStep`, `DebugProbePoint`, …
- `src/shared/bench-checklist.ts`:
  - `evaluateBenchMeasurement`, `formatTypedExpect`, `unitMatchesKind`, `measurementKeyForKind`
  - `parseBenchEvents`, `parseMeasurementInput`
  - types: `TypedBenchStep`, `TypedBenchExpect`, `BenchStepKind`, `BenchAnswer`, `BenchEvent`, …
- `src/harness/bench.ts`:
  - `validateBenchChecklist(projectDir): Finding[]`
  - `evaluateBenchMeasurement` / `formatTypedExpect` (re-exported)
  - `probeCircuit(projectDir, input)`
  - `crossCheckBenchAgainstSimulator(projectDir): { checks, findings }`
  - `BENCH_VALIDATION_CODES` (shared code constants)

## Limits / non-goals

- No full analog AC/frequency simulation, no wire/trace resistance or board LVS in the
  cross-check, no PT2399/op-amp/LM78L05 models; simulated values on unmodelled parts may float and
  are reported unsupported/with notes.
- The simulator looks for a chip's supply through plain wiring only: a converter, Pico or Nano fed
  through a switch, a fuse or a mA meter is simulated as off, and a mA meter in a chip's supply lead
  reads about 0. The simulator says so in its problem list.
- Static rail classification trusts net names (`PWR_5V` etc.) and can be wrong for unusual
  naming; it exists only as an advisory fallback when the simulator is not live.
- The simulator cross-check never blocks or replaces the physical bench; a human measurement
  entered through the panel (event `by: "human"`) is the evidence of record. Seeded and
  PO-waived rows stay labeled.
- Legacy `reports/bench-checklist-*.md` files are removed from the contract: agents must author
  `reports/debug-scenarios/<id>.yaml` (probes + `instrument` + optional `expect`).
