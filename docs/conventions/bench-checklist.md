# Bench checklist (legacy markdown + typed steps)

Bench checklists live in `reports/bench-checklist-*.md` (or `reports/bench-checklist.md`).
Human results live in `events/bench.jsonl` (see [jsonl-events.md](./jsonl-events.md)).

The legacy numbered markdown checklist is **still fully supported and unchanged**: existing
projects such as `tape-echo/reports/bench-checklist-2026-12-18.md` parse identically and stay
valid. Typed steps are an optional, additive layer on the same file so the bench panel, harness
validation and an advisory simulator cross-check can evaluate numeric answers, while the physical
bench (measured by a human) remains the source of truth.

## Legacy format (unchanged)

```md
---
status: roleplay-seed
scene: 5
date: 2026-12-18
selection: [J2, U4, AUDIO_R, GND]
---

# Bench checklist — right channel dead (J2 / U4)

1. **DC bias at U4 pin 3** — expect ~4.5 V. → PASS (`v_dc: 4.52`)
2. **Continuity J2 tip → U4 input net (`AUDIO_R`)** — expect < 1 Ω. → FAIL (open)
```

- `parseBenchChecklist(markdown)` still returns `{ step: number, title, detail }[]` exactly as
  before (inline `→ PASS/FAIL/SKIP` outcome arrows are stripped; live results come from events).
- `parseTypedBenchChecklist(markdown)` preserves every legacy numbered step as a non-typed
  `kind: 'observe'` step with `probes: []` (no range/answer). Legacy-only checklists therefore
  validate with zero findings and no simulator checks.
- `parseBenchTyped` never requires frontmatter. Existing frontmatter keys (`status`, `scene`,
  `date`, `selection`, …) are untouched.

## Typed format

A typed step is:

```ts
type TypedBenchStep = {
  step: number | string; // unique id within the checklist (integer or non-empty string)
  title: string;
  kind: 'cont' | 'ohm' | 'dcv' | 'acv' | 'freq' | 'observe';
  probes: string[]; // ['RED', 'BLACK'] for measurement kinds; [] allowed for observe
  expect?: { min?: number; max?: number; unit?: string };
  answer?: 'pass-fail' | 'number' | 'text';
};
```

Typed metadata can be supplied in any of these interchangeable ways:

### 1. YAML frontmatter (`typed_steps:`)

```md
---
status: typed
scene: 5
typed_steps:
  - step: 1
    title: DC bias at U4 pin 3
    kind: dcv
    probes: [U4.3, GND]
    expect: { min: 4.5, max: 5.5, unit: V }
    answer: number
  - step: 2
    title: Continuity J2 tip → AUDIO_R
    kind: cont
    probes: [J2.tip, AUDIO_R]
    expect: { max: 1, unit: ohm }
    answer: pass-fail
---

# Bench checklist — right channel dead

1. **DC bias at U4 pin 3** — red on U4 pin 3, black on GND.
2. **Continuity J2 tip → AUDIO_R** — expect < 1 Ω.
```

The YAML value may be a list or a mapping `{ steps: [...] }` (also accepts `typed_steps`,
`typedSteps`, `bench_steps`). A typed step with a matching legacy numbered line enriches it
(legacy detail is still shown in the UI; typed title overrides); odd numbered lines without
matching typed steps stay `observe`. Typed-only steps (e.g. string ids) are also allowed without
numbered markdown lines.

### 2. Typed fenced YAML section (`## Typed steps` / `bench-yaml`)

````md
# Bench checklist

1. **DC bias at U4 pin 3** — expect ~4.5 V.

## Typed steps

```yaml
steps:
  - step: 1
    title: DC bias at U4 pin 3
    kind: dcv
    probes: [U4.3, GND]
    expect: { min: 4.5, max: 5.5, unit: V }
    answer: number
```
````

A fenced block qualifies when its fence info is `bench-yaml` / `bench` / `bench-typed` /
`typed-bench` / `typed-steps`, or when it is a `yaml`/`yml` fence under a heading containing
`typed` and `step` (e.g. `## Typed steps`).

### 3. Structured fields under a numbered step

```md
1. **Continuity J2 tip → AUDIO_R** — red on J2 tip, black on AUDIO_R net
   - kind: cont
   - probes: [J2.tip, AUDIO_R]
   - expect: { max: 1, unit: ohm }
   - answer: pass-fail
```

Indented `kind:`, `title:`, `probes:`, `expect:`, `answer:` (optional `detail:`) lines directly
under a numbered step attach typed metadata to that step; their values are parsed as YAML.

### Field rules

| Field | Rules |
| --- | --- |
| `step` | Required; integer or non-empty string; unique across the checklist. Numeric strings in events are read as numbers by the legacy panel (`"2"` → `2`). |
| `title` | Required non-empty string (falls back to the matching numbered legacy line title in a mixed doc). |
| `kind` | `cont` (continuity), `ohm` (resistance), `dcv` (DC volts), `acv` (AC volts), `freq` (frequency), `observe` (visual/human observation). |
| `probes` | Probe refs are either `PART.PIN` (e.g. `U4.3`, `J2.tip`, `R1.1`) or a declared net name (`GND`, `AUDIO_R`) from `circuits/**/*.yaml`. Measurement kinds (`cont`, `ohm`, `dcv`, `acv`, `freq`) require **exactly 2** probes: `[red, black]`. `observe` allows 0+. Probe entries must not contain whitespace or stray dots. |
| `expect` | Optional numeric range: `min` and/or `max` finite numbers with `min <= max`; optional `unit` compatible with the kind (V/mV/kV for `dcv`/`acv`, Ω/ohm/kΩ/MΩ for `ohm`/`cont`, Hz/kHz/MHz/GHz for `freq`; `observe` accepts any non-empty unit). |
| `answer` | Optional `pass-fail`, `number`, or `text`. The UI collects a numeric answer when `expect` has a range or `answer: number`. |

Common units aliases: `V`/`volt`/`volts`, `mV`, `kV`; `Ω`/`ohm`/`ohms`, `kΩ`/`kohm`, `MΩ`/`mohm`
(capital `M` = mega, lowercase `m` = milli); `Hz`, `kHz`, `MHz`, `GHz`. Unit conversion is done
when comparing with an explicit measured unit (e.g. `4520 mV` matches `4.5–5.5 V`).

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
- **`BENCH_RESULT_MISMATCH`** (warning): `validateBenchChecklist` checks each logged event against
  the typed range. If an event says `pass` but the measurement is outside the range (or `fail`
  while inside), it emits a warning at `events/bench.jsonl:<line>`. `skip` events and
  inconclusive measurements are ignored. Seeded rows keep their `seeded: true` label; validation
  never promotes a seeded row to live evidence.

**Human-only results.** The bench panel shows typed kind/probes/range, collects numeric answers
and displays a **suggested** PASS/FAIL/INCONCLUSIVE from the range as the human types, but it
never auto-sends an event: the human must click PASS/FAIL/SKIP, and the dev API writes
`by: "human"` (`appendBenchEvent` also sends the human channel token). An agent cannot write a
human-attributed result through the panel/API. Seeded/PO-waived rows stay labeled as seeds.

## Simulator cross-check (advisory, not physical truth)

`simulateExpectedBenchValue(projectDir, step)` and
`crossCheckBenchAgainstSimulator(projectDir)` in `src/harness/bench.ts` provide a cheap,
**conservative** second opinion. They are advisory only and are never claimed to be full analog
simulation:

- **`dcv`** — first tries the headless simulator: compile `circuits/**/*.yaml` via
  `compileFromYaml`, run `Simulator` on the powered circuit, map `PART.PIN`/net probes to desk
  holes and read the simulated DC voltages (`red - black`). This only works when the circuit has
  an active power source in the simulator (e.g. a USB-powered Pico) and both probed nodes settle
  to finite voltages; unmodelled parts (analog op-amps/PT2399/LM78L05) are reported as notes.
- **Static fallback** (when the simulator is unpowered/floating/fails): conservative net-label
  classification — `GND`/`GND_*`/`*_GND`/`VSS`/`0V`/`AGND`/`DGND`/`COM` = 0 V; `VBUS`/`VUSB` = 5 V;
  `3V3`/`3.3V` = 3.3 V; named rails such as `PWR_9V`, `PWR_5V`, `+5V`, `5V_ISO` = their label
  voltage. This is a label heuristic, not a solved circuit.
- **`cont`** — declared-net connectivity only: probes on the same declared net → 0 Ω; different
  nets → open (`Infinity` Ω). Wire/trace/lug resistance and board LVS reality are not modelled.
- **`ohm`** — same-net 0 Ω only; resistance across different nets depends on components and is
  reported unsupported rather than guessed.
- **`acv` / `freq` / `observe`** — unsupported by the DC simulator (no AC/frequency analysis, no
  simulated observation); reported as `unsupported` checks, not findings.

`crossCheckBenchAgainstSimulator(projectDir)` returns `{ checks, findings }`. Each check carries
`status: 'match' | 'mismatch' | 'unsupported' | 'inconclusive'`, the simulated value/source and a
message. When a supported simulated/classified value falls outside the typed `expect` range, it
emits **`BENCH_SIM_MISMATCH`** as a **warning** (`ref: reports/bench-checklist-*.md#step=<id>`),
explicitly labeled advisory; physical human measurements remain authoritative.

## Validation codes

`validateBenchChecklist(projectDir): Finding[]` (new `src/harness/bench.ts`; lead wires it into
`validateProject` in `src/harness/project.ts` — `Finding` is imported type-only to avoid a runtime
cycle). It validates every `reports/bench-checklist*.md`, unions part pins/nets across
`circuits/**/*.yaml`, and checks `events/bench.jsonl`.

| Code | Severity | Meaning |
| --- | --- | --- |
| `BENCH_SCHEMA_INVALID` | error | Malformed typed YAML/frontmatter/fenced block, unknown typed field, missing/invalid `step`/`title`/`kind`/`probes`/`answer`, wrong probe count (must be 2 for measurement kinds), malformed probe string. |
| `BENCH_STEP_DUPLICATE` | error | Duplicate step id within typed declarations or legacy numbered steps. |
| `BENCH_EXPECT_RANGE` | error | `expect.min`/`expect.max` not a finite number, or `min > max`. |
| `BENCH_EXPECT_UNIT` | error | `expect.unit` is empty or its dimension does not match `kind`. |
| `BENCH_PROBE_UNKNOWN` | error | Probe references an unknown circuit part, unknown pin on a known part, or an undeclared net (or no parseable circuit exists). |
| `BENCH_RESULT_MISMATCH` | warning | A logged `events/bench.jsonl` result disagrees with the typed expected range and its numeric measurement. |
| `BENCH_SIM_MISMATCH` | warning | (Advisory cross-check only, not in `validateProject` unless wired) Simulated/classified value falls outside the typed expected range. |

Projects without a bench checklist produce no bench findings.

## Parser / harness exports

- `src/shared/bench-checklist.ts`:
  - `parseBenchChecklist(markdown): BenchStep[]` (legacy, unchanged behavior)
  - `parseTypedBenchChecklist(markdown): TypedBenchStep[]`
  - `parseTypedBenchChecklistDetailed(markdown): { steps: TypedBenchStep[]; issues: BenchChecklistIssue[] }`
  - `evaluateBenchMeasurement`, `formatTypedExpect`, `unitMatchesKind`, `measurementKeyForKind`
  - `parseBenchEvents`, `mergeBenchSteps`, `parseMeasurementInput` (now preserve string step ids)
  - types: `TypedBenchStep`, `TypedBenchExpect`, `BenchStepKind`, `BenchAnswer`, `BenchStepId`, …
- `src/harness/bench.ts`:
  - `validateBenchChecklist(projectDir): Finding[]`
  - `evaluateBenchMeasurement` / `formatTypedExpect` (re-exported)
  - `simulateExpectedBenchValue(projectDir, step)` (also accepts `(step, projectDir)`)
  - `crossCheckBenchAgainstSimulator(projectDir): { checks, findings }`
  - `BENCH_VALIDATION_CODES` (shared code constants)

## Limits / non-goals

- No full analog AC/frequency simulation, no wire/trace resistance or board LVS in the
  cross-check, no PT2399/op-amp/LM78L05 models; simulated values on unmodelled parts may float and
  are reported unsupported/with notes.
- Static rail classification trusts net names (`PWR_5V` etc.) and can be wrong for unusual
  naming; it exists only as an advisory fallback when the simulator is not live.
- The simulator cross-check never blocks or replaces the physical bench; a human measurement
  entered through the panel (event `by: "human"`) is the evidence of record. Seeded and
  PO-waived rows stay labeled.
- Per `events/bench.jsonl` schema, `step` is an integer or non-empty string and `result` is
  `pass | fail | skip`; the legacy panel now merges string step ids as well.
