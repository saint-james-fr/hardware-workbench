# Datasheet pipeline and normalized export

Normative workflow for turning a manufacturer datasheet PDF into **hash-bound, quote-verified,
agent-authored normalized JSON** that other agents and the workspace can reason over. The export is
an **advisory drafting aid** — never a lock, never a human gate, never a substitute for the primary
datasheet or for `locks/`.

## Scope (cherry-picked)

- **In scope now:** fetch + sha256 sidecar, deterministic `pdftotext -layout` pin-table scan, normalized
  export for the parameters needed by current designs (pins, package, absolute maximum ratings,
  recommended operating conditions, key electrical specs + test conditions, mechanical/panel dims),
  provenance quotes + page numbers, deterministic validation (value ↔ quote tokens, bounds,
  completeness), category templates with explicit gaps, and open extension fields/sections.
- **Out of scope (intentionally not built):** in-app LLM/OCR pipelines, Docling/Mistral OCR, Postgres/
  vector databases, LangGraph/FastAPI services, curve digitization. The external agent reads pages
  with `pdftotext` and authors the normalized draft using the skill/checklists; the harness only
  validates and binds. No new runtime dependency or server.
- **Lock relationship unchanged:** `locks/<ref>-<mpn>.yaml` stays the human-gated pinout/physical-fact
  record. A normalized export never sets, flips or replaces a lock. Three-layer grounding (datasheet
  pinout ≠ breakout map ≠ netlist) stays separate.

## Pipeline

```bash
# 1. Primary datasheet PDF + tracked sha256 sidecar (datasheets/<MPN>.pdf gitignored, sidecar in git)
npm run hwb -- datasheet fetch <MPN> --url <official-url> --project <dir>

# 2. Drafting aid: deterministic pin-table candidate rows (datasheets/extracted/<MPN>.json)
npm run hwb -- datasheet extract <MPN> [--pages 1,3] --project <dir>

# 3. Read the cited pages (exact layout text; quote checks use this same extraction)
pdftotext -layout -f 3 -l 3 <dir>/datasheets/<MPN>.pdf -

# 4. Author a normalized draft JSON (any path) following the schema + checklists below,
#    after checking the category template:
npm run hwb -- datasheet template <category> [--json]   # expected parameters, aliases, hints, skeleton
#    then validate + bind + write datasheets/normalized/<MPN>.json
npm run hwb -- datasheet normalize <MPN> --file <draft.json> [--dry-run] --project <dir>

# 5. Re-check any time (read-only); `hwb validate` also checks every normalized export
npm run hwb -- datasheet check [<MPN>] --project <dir>
```

`hwb datasheet template <category>` prints the extraction template for a category (expected
parameters, allowed sections, matching aliases, extraction hints); `--json` also returns a starter
skeleton. `hwb datasheet normalize` fills `source` from `datasheets/<MPN>.sha256.json`, stamps
`generated_at`, validates the draft, and writes canonical JSON only when there are no errors. It logs
one `tool.run` event with the artifact sha256. `--dry-run` validates without writing or logging. MCP
equivalents: `hwb_datasheet_template`, `hwb_datasheet_normalize` (accepts `file` or inline
`document`) and `hwb_datasheet_check` (read-only).

## Normalized export schema (`datasheets/normalized/<MPN>.json`)

JSON Schema source: [schemas/datasheet-normalized.schema.json](./schemas/datasheet-normalized.schema.json).
Abridged example (not a complete validated draft; run `hwb datasheet template <category>` for the
expected field list):

```json
{
  "schema_version": 1,
  "mpn": "TL072CP",
  "identity": {
    "manufacturer": "Texas Instruments",
    "title": "TL07x Low-Noise JFET-Input Operational Amplifiers",
    "category": "op-amp",
    "package": "DIP-8",
    "revision": "SLOS080W (July 2025)"
  },
  "source": {
    "pdf": "datasheets/TL072CP.pdf",
    "sidecar": "datasheets/TL072CP.sha256.json",
    "sha256": "<64-hex sidecar digest>"
  },
  "generated_at": "2026-12-21T12:00:00Z",
  "pins": {
    "source": { "page": 5, "section": "Table 4-3. Pin Functions: TL072x", "quote": "Table 4-3. Pin Functions: TL072x" },
    "entries": [
      { "pin": "1", "name": "1OUT", "io": "Output", "description": "Output" },
      { "pin": "2", "name": "1IN-", "io": "Input", "description": "Inverting input" }
    ]
  },
  "absolute_maximum": [
    {
      "parameter": "Supply voltage, VS = (V+) - (V-)",
      "symbol": "VS",
      "min": null,
      "typ": null,
      "max": 42,
      "unit": "V",
      "conditions": "All other devices",
      "source": { "page": 10, "section": "5.1 Absolute Maximum Ratings", "quote": "All other devices 0 42" }
    }
  ],
  "recommended_operating": [
    {
      "parameter": "Supply voltage, (VCC+) - (VCC-)",
      "symbol": "VS",
      "min": 4.5,
      "typ": null,
      "max": 40,
      "unit": "V",
      "conditions": "All other devices",
      "source": { "page": 11, "section": "5.3 Recommended Operating Conditions", "quote": "All other devices 4.5 40" }
    }
  ],
  "electrical": [
    {
      "parameter": "Input offset voltage",
      "symbol": "VOS",
      "min": null,
      "typ": 3,
      "max": 10,
      "unit": "mV",
      "conditions": "TL07xC, VO = 0 V, RS = 50 Ω, TA = 25°C, VS = ±15 V",
      "note": "TL07xC row; TA = full range max 13 mV",
      "source": { "page": 15, "section": "5.8 Electrical Characteristics (DC)", "quote": "3 10 TL07xC" }
    },
    {
      "parameter": "Supply voltage classification",
      "typ": "split-supply",
      "unit": "text",
      "extra": { "dual_rails": true, "reviewed_by": "agent" },
      "source": { "page": 11, "section": "5.3 Recommended Operating Conditions", "quote": "Recommended Operating Conditions" }
    }
  ],
  "mechanical": [],
  "notes": ["Use Package drawing for exact tolerances; absolute maximum ratings are stress limits only."],
  "gaps": [
    { "parameter": "Open-loop output impedance", "reason": "Optional field not extracted for this summary." }
  ]
}
```

Field rules:

- `mpn` must match the sidecar/filename; `source` is bound by the tool to the tracked sidecar digest
  (`pdf` + `sidecar` + lowercase `sha256`). Do not hand-write `source` in a draft; omit it. A digest
  mismatch is `DATASHEET_NORMALIZED_STALE` — re-extract from the current PDF.
- `identity.manufacturer`, `identity.category`, `identity.package` are required. Use the lock/footprint
  package notation when one exists (`DIP-8`, `DIP-16`, `TO-92`, etc.).
- `identity.category` selects the extraction template when one exists (24 categories: analog/audio,
  transistor/diode, timer/reference/power/ADC/logic/MCU, optocoupler/relay/sensor/connector and
  passive components; run `hwb datasheet template` for the full list and aliases). Run
  `hwb datasheet template <category>` first; every required template parameter must either be
  extracted or explicitly acknowledged in `gaps`. Untemplated categories still pass base validation
  with a `DATASHEET_NORMALIZED_CATEGORY_UNTEMPLATED` warning.
- `pins.source` cites the pin table/figure page; `entries` is non-empty with unique pin ids. Add a
  per-pin `source` only when a pin comes from a different page/section.
- `absolute_maximum`, `recommended_operating`, `electrical`, `mechanical` are always present; use `[]`
  when the datasheet has none and explain the gap in `notes`.
- **Open template:** any additional lowercase `snake_case` top-level key is a custom parameter section
  (same entry shape/citation rules; e.g. `"timing": [...]`, `"truth_table": [...]`). Any
  parameter/pin may carry an `extra` object of string/number/boolean/null metadata for fields beyond
  the core columns. Add `notes` for prose and `gaps` for explicit missing-field acknowledgements.
- **Completeness + gaps:** for a templated category, a missing expected parameter is an error
  (`DATASHEET_NORMALIZED_INCOMPLETE`) unless a `gaps` entry acknowledges it, e.g.
  `{ "parameter": "Rated power", "reason": "Datasheet text does not state a power rating" }` or
  `{ "section": "absolute_maximum", "reason": "No absolute maximum ratings table" }`. This makes
  "not stated in the datasheet" explicit instead of a silent omission; unmatched gap names warn
  (`DATASHEET_NORMALIZED_GAP_UNMATCHED`).
- Parameter entries preserve **min / typ / max separately** (omit or `null` when absent; `typ` carries
  the nominal/single value for dimensions). Numbers are preferred; formulas/text like `"VCC+ + 0.5"`
  are allowed as strings. Numeric bounds are checked (`min ≤ typ ≤ max`).
- **Value ↔ quote check:** every numeric `min`/`typ`/`max` must appear as a numeric token in the cited
  `quote` (thousands separators, `±` symmetry and unicode minus/en-dash are handled). A mismatch is
  `DATASHEET_NORMALIZED_VALUE_UNVERIFIED`. If a bound is legitimately derived (tolerance math, unit
  conversion), set `"derived": true` and explain the derivation in `note`; derived entries are
  allowed through instead of silently mismatching. Very short quotes (<6 chars) warn
  (`DATASHEET_NORMALIZED_QUOTE_WEAK`) — prefer the full parameter/value row.
- `unit` is required (`V`, `mV`, `mA`, `µA`, `nA`, `Ω`, `kΩ`, `MΩ`, `°C`, `°C/W`, `dB`, `Hz`, `kHz`,
  `MHz`, `mm`, `%`, `pF`, `nF`, `µF`, …). Keep the datasheet's unit magnitude (no unit rewriting).
- `conditions` is mandatory whenever the datasheet lists test conditions (temperature, supply, load,
  VGS, ID, package/chip variant). A value without its conditions is incomplete.
- `source` citations are required for every value: `page` + non-empty verbatim `quote` from
  `pdftotext -layout` page text (whitespace/case-normalized substring check); optional `section`.
- **Absolute maximum ratings are stress limits, never operating points.** Keep them in
  `absolute_maximum`; never copy them into `recommended_operating` or present them as safe operating
  conditions. Recommended conditions that exceed a matching absolute-maximum bound (same
  parameter/symbol + unit + conditions) are an error.
- Do not invent values or infer pin functions from net names. If a table is ambiguous or the PDF is a
  clone/mislabeled sheet, record the limitation in `notes` and keep the draft partial rather than
  guessing.

## What to extract per category (current designs + common prototypes)

Extract the **important** parameters for the part's job, not every table row. Always include pinout +
package, absolute maximums, recommended operating conditions, and provenance quotes. The
machine-readable templates in `src/harness/datasheet-templates.ts` (printed by
`hwb datasheet template`) own the matching aliases and completeness checks; the table below is the
human overview.

| Category | Important parameters |
| --- | --- |
| `op-amp` (TL072CP) | Supply (abs max + recommended, with package variants), input offset voltage (and drift), input bias/offset current, common-mode input range, output swing/short-circuit, CMRR, PSRR, GBW, slew rate, input noise, quiescent current per amplifier, thermal `RθJA` for the package |
| `regulator` (LM78L05) | VIN abs max + recommended, regulated VOUT min/typ/max with load/temp conditions, max continuous output current, quiescent current, line/load regulation, ripple rejection, dropout/headroom `VIN(MIN)`, peak output current, thermal `RθJA` (TO-92 vs SOIC), package pinout |
| `digital-potentiometer` (MCP41050) | VDD abs max + recommended, nominal end-to-end resistance + tolerance, wiper resistance, INL/DNL, tempco, wiper current, bandwidth/clock timing (fCLK, setup/hold), shutdown behavior/current, SPI pinout |
| `audio-delay` / DSP IC (PT2399) | Supply/operating range (abs max/recommended if stated), pinout, delay range vs external R/clock, SNR/THD, VCO/clock range, input/output levels, supply current, application-circuit notes; record in `notes` when the sheet has no ratings table |
| `switch` (FS5700) | Contact rating (V/A or VA), contact resistance, insulation resistance, dielectric strength, electrical/mechanical life, travel, operating temperature, actuation force, terminal pinout, and mechanical/panel stack-up dims (body height, bushing/thread, panel thickness max, cutout, actuator/shaft) |
| `potentiometer` (RD901F / Alpha RK16) | Total resistance + tolerance, resistance law/taper, rated power, max voltage/wiper current, rotation angle, temp coefficient, insulation resistance, mechanical/panel dims (body height, bushing thread/length, shaft length/diameter/flat, pinout) |
| `mosfet` (BSS138, 2N7000, AO3400, IRLZ44N) | VDS/VGS abs max, continuous/pulsed ID, RDS(on) with VGS/ID/Tj, VGS(th), gate charge, Ciss/Coss/Crss, body diode VSD, PD, thermal RθJA/RθJC |
| `bjt` (PN2222A, BC547, 2N3904, TIP120) | VCEO/VCBO/VEBO abs max, continuous IC, PD, hFE with IC/VCE, VCE(sat), VBE(sat), fT, thermal RθJA/RθJC |
| `diode` (1N4148, 1N4007, 1N5819, BAT54) | VR/VRRM, IF(AV), VF at IF/temp, reverse leakage IR, IFSM surge, PD, thermal, trr, junction capacitance (Zener/LED need their own handling) |
| `timer-ic` (NE555/555) | VCC abs max + recommended, supply/quiescent current, threshold/trigger levels, output sink/source current, PD, timing frequency/accuracy, thermal |
| `voltage-reference` (TL431, LM4040, REF3030) | Voltage abs max, VREF/VOUT with tolerance, operating/cathode current range, tempco/drift, initial accuracy, noise, thermal |
| `switching-regulator` (LM2596, MP1584, TPS5430) | VIN abs max + operating range, VOUT or feedback reference, output/switch current capability, switching frequency, efficiency, IQ, external L/C/diode requirements, thermal |
| `adc` (ADS1115, MCP3008, ADS1015) | VDD abs max + recommended, resolution, data/sample rate, input/full-scale range, channels, reference, INL/DNL/offset/gain, supply current, interface/clock, thermal |
| `logic-ic` (74HC595, 74HC4051, level shifters) | VCC abs max + recommended, VIH/VIL (or VT+/VT-), output drive IOH/IOL, propagation delay, max frequency, ICC, thermal |
| `microcontroller` (ATmega328P, RP2040, ESP32, STM32) | VCC/AVCC abs max + operating range, max clock/speed grade, flash/RAM, GPIO count, ADC, active/sleep current, I/O current limits, peripherals, thermal |
| `audio-amplifier` (LM386, PAM8403, TDA2822) | Supply abs max + recommended, output power with RL/THD, gain, input impedance, bandwidth, THD, quiescent/shutdown current, thermal |
| `optocoupler` (PC817, TLP2355, 4N25) | Input IF/VR abs max, output VCEO/IC abs max, VF, CTR with conditions/rank, VCE(sat), isolation voltage, switching times |
| `relay` (SRD-05VDC-SL-C, G5V-1) | Nominal coil voltage, coil current/power/resistance, pull-in/drop-out voltage, contact rating, contact resistance, operate/release time, dielectric strength, insulation resistance, life |
| `sensor` (BME280, DS18B20, MPU6050, DHT22) | VDD/VDDIO abs max + operating range, measurement range, accuracy, resolution/LSB, interface/address, conversion time/output rate, supply current |
| `connector` (CUI PJ-102A, Neutrik NMJ4HFD2, JST-XH) | Rated voltage/current, contact resistance, insulation/dielectric, mating life, insertion/withdrawal force, operating temperature, panel cutout/body/barrel dims, pinout |
| `capacitor` (electrolytic/film/ceramic) | Capacitance + tolerance, rated voltage, ESR, ripple current, leakage, category temperature range, load life/endurance, dimensions |
| `resistor` (Yageo MFR/MCR, chip resistors) | Resistance + tolerance, power rating, max working voltage, tempco, operating temperature range, package |
| `inductor` (power inductor, ferrite bead) | Inductance/impedance, tolerance, saturation/RMS current, DCR, SRF, operating temperature, dimensions |
| `led` (5mm indicator, WS2812B) | VF at IF, IF max/recommended, VR abs max, PD, luminous intensity/wavelength, viewing angle, thermal; addressable LED adds supply/protocol/current per channel via extra/notes/custom sections |

Each template marks genuinely optional fields as optional; required fields absent from a particular
datasheet must be recorded in `gaps` (e.g. a MOSFET datasheet without gate charge, or a reference
datasheet without output-noise spec). Common realistic sample datasheets used to sanity-check these
templates are fetched to a temporary ignored folder (not committed): NE555, TL431, ADS1115, LM386,
74HC595, BSS138, 2N7000, LM2596, ATmega328P, 1N4148, 1N4007, PN2222A, BC547, 4N25, SRD-05VDC-SL-C,
BME280, CUI PJ-102A.

Mechanical/panel dimensions that drive a faceplate stack-up must be exact datasheet numbers (mm,
including thread/cutout/panel thickness limits) with quotes from the package drawing; combine them
with the mandatory stack-up gate in [panel-faceplate.md](./panel-faceplate.md).

## Validation rules and finding codes

`hwb datasheet check`, `hwb datasheet normalize` and `hwb validate` share the same deterministic
validator (`src/harness/datasheet-normalized.ts`), and `hwb datasheet template` exposes the category
templates (`src/harness/datasheet-templates.ts`):

| Code | Severity | Meaning |
| --- | --- | --- |
| `DATASHEET_NORMALIZED_PARSE` | error | Invalid JSON |
| `DATASHEET_NORMALIZED_INVALID` | error | Missing/wrong field, unknown field, empty list/source, invalid unit/timestamp/page |
| `DATASHEET_NORMALIZED_MPN_MISMATCH` | error | `mpn` differs from filename/sidecar |
| `DATASHEET_NORMALIZED_SOURCE_MISSING` | error | Missing/invalid `datasheets/<MPN>.sha256.json` sidecar |
| `DATASHEET_NORMALIZED_SOURCE_MISMATCH` | error | `source.pdf`/`source.sidecar` differs from current sidecar |
| `DATASHEET_NORMALIZED_STALE` | error | `source.sha256` differs from current sidecar digest (datasheet changed) |
| `DATASHEET_NORMALIZED_PIN_DUPLICATE` | error | Same pin listed twice |
| `DATASHEET_NORMALIZED_ORDER` | error | Numeric `min`/`typ`/`max` ordering violated |
| `DATASHEET_NORMALIZED_VALUE_UNVERIFIED` | error | A numeric bound does not appear in the cited quote (and is not `derived: true` with a note) |
| `DATASHEET_NORMALIZED_RECOMMENDED_EXCEEDS_ABS_MAX` | error | Recommended bound falls outside matching absolute-maximum bound |
| `DATASHEET_NORMALIZED_INCOMPLETE` | error | A templated category parameter is neither extracted nor acknowledged in `gaps` |
| `DATASHEET_NORMALIZED_GAP_UNMATCHED` | warning | A gap names a field not in the category template |
| `DATASHEET_NORMALIZED_CATEGORY_UNTEMPLATED` | warning | Category has no completeness template (base validation still applies) |
| `DATASHEET_NORMALIZED_QUOTE_MISMATCH` | error | Cited quote not found on the cited page (whitespace/case-normalized) |
| `DATASHEET_NORMALIZED_QUOTE_WEAK` | warning | Quote is shorter than 6 chars (weak provenance) |
| `DATASHEET_NORMALIZED_QUOTE_UNVERIFIED` | warning | PDF missing, `pdftotext` unavailable, or the cited page has no extractable text layer (image-only/scanned drawing) — quotes not checked yet (one warning per export); image-only pages no longer emit misleading quote-mismatch errors |
| `DATASHEET_NORMALIZED_MISSING` | error | `datasheet check <MPN>` found no `datasheets/normalized/<MPN>.json` |

Warnings are advisory; errors block `normalize` writes and fail `datasheet check`. In `--strict` project
validation warnings become errors.

## Boundaries

- Normalized exports are tracked JSON source (small, diffable); PDFs stay gitignored; sidecars are
  tracked. Deleting the PDF only downgrades quote verification to a warning.
- The agent authors the draft; the harness owns validation, digest binding, canonical JSON order,
  tool logging and reporting. No model call or network dependency is added to the app.
- Human locks remain the only physical-fact gate; the workspace lock UI still writes `locks/*.yaml` +
  `events/locks.jsonl`. Normalized exports never touch those paths.
- **Consumers:** `hwb validate` / `datasheet check` enforce the contract; `hwb context` includes a
  normalized-datasheet summary (identity, counts, custom sections, gaps) for cold agent resume;
  `hwb schematic explain` includes normalized values/citations for the refs/locks/datasheet it
  explains; `hwb file read datasheets/normalized/<MPN>.json` works for agents; the workspace files
  list indexes the JSON under `datasheets/`. They remain advisory inputs, never truth over the PDF or
  a human lock.
