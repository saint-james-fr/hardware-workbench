---
date: 2026-12-19
topic: kickoff-questionnaire
status: active
---

# Kickoff questionnaire — how agents ask the PO

Scene 1 (kickoff) happens in conversation before spec/benchmark/BOM work. Use this format so the PO
can decide quickly without reading a wall of text.

## Rules

1. **Rounds.** Ask 5–6 high-leverage questions first (Round 1: product direction). Only ask feature
   details after direction is fixed (Round 2: sequencer features, etc.). Do not dump the whole
   questionnaire at once.
2. **Format.** One short heading per question; a small table with columns
   `Option | Reference | Pros | Cons`; then `Recommended: X — one-line reason`.
   No emojis. No long prose blocks.
3. **Links.** Every option links to an example/product/build doc or a local reference file when
   possible so the PO can visualize it. Keep full source lists in a
   `spec/research-brief.md` (or equivalent) and link it at the end.
4. **Answer key + Other.** Tell the PO they can reply with letters (`1B 2B 3B 4A 5A 6A`) or
   `all recommended`. Recommended answers are actionable defaults, not silently assumed decisions.
   **Every question always includes an `Other` option** (last row/line) so the PO can write an
   answer outside the proposed choices (`E. Other — describe your own choice`, reply like
   `3E: 7-seg + LCD combo`). For multi-select questions (e.g. "which features?", "which jacks?"),
   use checkboxes in the message (`[ ] A ...`, `[ ] B ...`, `Other: ...`) and accept answers like
   `1: A, C` or `1: [x] A [x] C`. Keep single-choice questions numbered A/B/C/D/E.
5. **Use native choice UI when available.** If the agent harness exposes a real question/choice
   tool (radio buttons, checkboxes, free-text "Other"), use it with the same options/labels/
   recommended default instead of Markdown tables, and still include an Other/free-text row.
   When no such tool is available, use the Markdown QCM format below plus the explicit `Other`
   line. Do not misuse secret-only input cards for product questions.
6. **Record answers.** Never invent a PO answer. After the PO replies:
   - log each decision in `decisions/log.jsonl` (`hwb log decision --topic ... --decision ... --refs ...`);
   - update `spec/goals.md`, `spec/signal-chain.md`, `spec/power.md`, `spec/open-questions.md`;
   - keep unanswered questions in `spec/open-questions.md` as `needs_you` session events;
   - do any new-part/model research as a benchmark note before BOM (`docs/conventions/benchmark.md`).
7. **Default set.** If the PO says `all recommended`, the Round-1 default is
   `1B 2B 3B 4A 5A 6A 7A` (see consequence map below). Do not apply defaults without that confirmation
   or an explicit answer.

## Round 1 — product direction (question bank)

### 1. Reference feel
What should the device be closest to?

| Option | Reference | Pros | Cons |
| --- | --- | --- | --- |
| A | [DIY CD4017 / Baby-8 build](https://benjiaomodular.com/post/2021-04-09-8-step-sequencer/) | Cheapest, simplest analog build | Few features; little to display |
| **B (recommended)** | [Make Noise 0-CTRL](https://www.makenoisemusic.com/synthesizers-and-controllers/0-ctrl/) | Analog, compact, playful, manageable scope | Fewer features than full-size sequencers |
| C | [Doepfer A-155](https://doepfer.de/a155.htm) ([A-154](https://doepfer.de/a154.htm)) | Rich features: ranges, glide, multiple rows | Large, expensive, many parts |
| D | [Korg SQ-1](https://www.korg.com/us/products/dj/sq_1/features.php) | Digital convenience: quantized, MIDI, sync | Not an analog sequencer |

**Recommended: B** — best fit for "4-step analog + small screen" without exploding the build.

**Other:** E — describe your own reference or mix.

### 2. Analog-only or MCU for screen/clock?

| Option | Approach | Pros | Cons |
| --- | --- | --- | --- |
| A | Strict analog ([CD4017 build](https://benjiaomodular.com/post/2021-04-09-8-step-sequencer/)) | Screen limited to 7-seg/LED; pure analog logic | Very limited display |
| **B (recommended)** | Analog CV path + [Raspberry Pi Pico](https://www.raspberrypi.com/products/raspberry-pi-pico/) for screen/clock | Analog sequencing stays analog; Pico drives a readable screen; Pico is emulated in the workbench | Small firmware lives outside HWB build |
| C | Fully MCU-driven ([SQ-1](https://www.korg.com/us/products/dj/sq_1/features.php) approach) | Easiest rich UI and features | Not an analog sequencer anymore |

**Recommended: B** — keeps the step-voltage path analog while allowing a proper small screen.

**Other:** D — describe another split of analog vs MCU work.

### 3. Which screen?

| Option | Display | Pros | Cons |
| --- | --- | --- | --- |
| A | [7-seg digit](https://en.wikipedia.org/wiki/Seven-segment_display) (step 1–4) | Works analog-only, cheapest, supported in YAML now | Minimal information |
| **B (recommended)** | [LCD-1602](https://learn.sparkfun.com/tutorials/basic-character-lcd-hookup-guide) / [HD44780](https://en.wikipedia.org/wiki/Hitachi_HD44780_LCD_controller) | Readable text (`STEP 2/4`, BPM); desk model + simulator + YAML support already exist | Bulkier, 16 pins, needs Pico/driver |
| C | [0.96" OLED SSD1306](https://www.adafruit.com/product/326) | Best modern look, compact, graphics | Not in the palette yet; needs new part + simulator model + Pico firmware |
| D | 4 step LEDs only (as on [0-CTRL](https://www.makenoisemusic.com/synthesizers-and-controllers/0-ctrl/)) | Simplest | Not really a screen |

**Recommended: B** — readable and mostly supported today. Choose **C** if adding an OLED part is acceptable.

**Other:** E — describe another display (e.g. 4-digit 7-seg, TFT, combined display).

### 4. How far do we take v1?

| Option | Scope | Pros | Cons |
| --- | --- | --- | --- |
| **A (recommended)** | Breadboard proof (netlist → LVS → 3D desk/sim → BOM draft + datasheet-reviewed locks) | Fast: YAML netlist → LVS → 3D desk/sim → BOM draft + datasheet-reviewed locks | No schematic/PCB/fab yet |
| B | Full project path (spec → BOM → schematic/PCB → fab artifacts) | Complete: spec → BOM → schematic/PCB → fab artifacts | Heavier; requires a configured EasyEDA MCP bridge |
| C | Spec + LVS only, see [research brief](/Users/maxencerobinet/code/apps/hardware-workbench/agent-out/step-sequencer/spec/research-brief.md) | Lightest | Stops before BOM and schematic |

**Recommended: A first** — prove the circuit, then decide whether to continue to B.

**Other:** D — describe a different milestone split.

### 5. Form factor and power

| Option | Form | Pros | Cons |
| --- | --- | --- | --- |
| **A (recommended)** | Breadboard proof, Pico USB 5 V or 9 V jack + LM78L05 (see [power template](/Users/maxencerobinet/code/apps/hardware-workbench/docs/conventions/templates/project/spec/power.md)) | Fits current workbench best | Not a finished product |
| B | Eurorack module, like [Doepfer A-155](https://doepfer.de/a155.htm) | Authentic sequencer format | Power/mechanical parts not in palette yet |
| C | Pedal/desktop 9 V enclosure, like [SQ-1](https://www.korg.com/us/products/dj/sq_1/specifications.php) | Familiar standalone format | Adds enclosure and PCB scope |
| D | Battery/USB standalone | Portable | More power and UI complexity |

**Recommended: A for v0**; revisit B or C for rev-2 if we continue.

**Other:** E — describe another power/form factor.

### 6. Verification mode

| Option | Verification | Pros | Cons |
| --- | --- | --- | --- |
| **A (recommended)** | Datasheet review + human pin locks + LVS/desk proof; see [verification policy](./verification-policy.md) | Datasheets get verified; no multimeter work needed | No real-world measurement evidence |
| B | Full bench mode, see [bench checklist](./bench-checklist.md) | Physical measurements + first power-up | Requires hardware and bench time |
| C | Desk/LVS only, see [agent loop](/Users/maxencerobinet/code/apps/hardware-workbench/docs/workbench/agent-loop.md) | Fastest | No human datasheet/pinout verification |

**Recommended: A** — verify the datasheet analysis, skip physical bench measurements.

**Other:** D — describe another verification split.

### 7. Build medium (how the board is assembled)

| Option | Medium | Pros | Cons |
| --- | --- | --- | --- |
| **A (recommended)** | Breadboard / perfboard proof: DIP/SIP parts, modules, SMD parts on breakout adapters (e.g. SparkFun BOB) | Matches the desk/sim and YAML palette; no PCB order; label extras in BOM | Needs breakouts/sockets; more BOM lines and packing math |
| B | PCB: SMD footprints directly (EDA adapter + fab) | Compact, production path; no breakout adapters | Needs schematic/PCB/fab flow; slower proof loop |
| C | Both: breadboard/perfboard proof first, PCB at a later revision | Proves circuit before committing to a board | Two BOM/part-package strategies to keep in sync |
| D | PCB-only project (one or mixed variants): set project `build_medium: pcb` / `desk: skip`, override `meta.build_medium`/`meta.layout: desk` for any breakout-proof variant | One-line project config; SMD direct on PCB; mixed repos still work | A breakouts variant must declare its override and module records |

**Recommended: A** — matches the breadboard-proof default; set `build_medium` in `hwb.yaml` once answered.

**Other:** E — describe another assembly strategy.

**Always ask alongside Q7:** the agent must ask the PO (and record in `decisions/log.jsonl` + `hwb.yaml`/variant `meta`) for **build medium** (`breadboard|perfboard|pcb`), **desk mode / PCB-only** (`desk: auto|skip`; PCB derives skip; variant override for mixed repos), and **SMD assembly strategy** (`direct|breakout|mixed`, breakout module ids + `modules/<id>.yaml`, BOM extras). Do not leave these implicit: without them the workspace cannot tell whether Bredbord/Bench/LVS apply.

## Answer expectations (consequence map)

Default set: `1B 2B 3B 4A 5A 6A 7A`.

| Answer | Expected consequence |
| --- | --- |
| 1A | Simplify toward a DIY CD4017-style analog sequencer; minimal screen; no menu/fancy UX. |
| 1B | Default: compact analog 4-step CV sequencer, manageable scope. |
| 1C | Expect more parts/controls (ranges, glide, rows); larger board/BOM; consider splitting milestones. |
| 1D | Digital/MCU-centric design; analog-only constraint dropped; different reference benchmark. |
| 2A | Screen becomes 7-seg/LED; counter logic analog/74xx; check `hwb parts` for available parts. |
| 2B | Analog CV path stays; Pico handles screen (LCD-1602 by default) + clock/display; firmware linked as external. |
| 2C | Full MCU design; drop analog CV path requirement; adjust benchmark and firmware scope. |
| 3A | 7-seg step indicator; 74LS47/counter decode; no MCU required for display. |
| 3B | LCD-1602 via Pico/driver; supported in YAML/desk/sim now. |
| 3C | **Scope addition**: add SSD1306 OLED part + simulator model + Pico firmware before design; benchmark it. |
| 3D | LEDs only; not a screen; confirm PO accepts deviation from "small screen". |
| 4A | Breadboard proof: netlist/LVS + desk + draft BOM + datasheet locks; stop before PCB unless asked. |
| 4B | Full demo-pedal scope: needs working EDA adapter/bridge + schematic/PCB/fab gates. |
| 4C | Spec + LVS only; no BOM/schematic. |
| 5A | Breadboard proof, 5 V via Pico USB or LM78L05 from 9 V. |
| 5B | Eurorack ±12 V/power protection + panel/mechanical parts needed; benchmark/check palette gaps. |
| 5C | Pedal/desktop enclosure + 9 V; adds mechanical/PCB scope. |
| 5D | Battery/USB power budget; portable enclosure considerations. |
| 6A | Mode B verification: waiver of physical bench measurements; human datasheet-analysis locks required. |
| 6B | Full bench mode: bench checklist + measurements + first power-up gates. |
| 6C | Desk/LVS only: no human lock/bench gate (discourage unless PO explicitly accepts risk). |
| 7A | Set `hwb.yaml` `build_medium: breadboard` (or `perfboard` for solderable stripboard); expect labeled BOM extras (`kind: breakout\|module\|socket\|board\|...`), `meta.assembly` and `modules/<id>.yaml` pad maps. |
| 7B | Set `build_medium: pcb`; SMD footprints direct, no breakout rows unless `meta.assembly.smd: mixed\|breakout` is declared (`BOM_BREAKOUT_ON_PCB` warning otherwise); desk derives skip. |
| 7C | Start with `build_medium: breadboard`/`perfboard` for proof, record a later decision when switching to `pcb` (likely a new variant/BOM revision); use variant `meta.build_medium` overrides in a mixed repo. |
| 7D | Project defaults `build_medium: pcb` / `desk: skip`; mixed repos override `meta.build_medium: perfboard` + `meta.layout: desk` on the proof variant; record breakout modules per variant. |

## Harness support notes

- **T3 Code / acpRegistry (checked 2026-12-19):** no native interactive choice/question card tool is
  exposed to the agent. `send_to_user` renders Markdown only; `request_secret` is for secret/setup
  values only; `t3_pending_request` can list/read/respond to pending questions but no tool here
  creates a choice card. **Fallback:** Markdown QCM tables + letter answers + explicit `Other` line.
- **If a future harness adds real choice UI** (single select / multi-select checkboxes / free-text
  Other), agents should prefer it, keep the exact option labels and recommended marker, include an
  `Other` free-text option on every question, and still record answers to `decisions/log.jsonl`
  and `spec/*.md` as above. Never fake clickable widgets in plain Markdown.
- **Workspace UI:** product canon keeps the workspace free of an in-app agent chat/kickoff
  questionnaire (files + agent prompts are the handoff); this document is the agent-side contract.

## Round 2 — feature question bank (ask after Round 1)

Same table format; ask only after Round 1 is answered. Include an `Other` option on every question;
use checkboxes/multi-select when the answer is "pick all that apply".

1. **Step behavior** — A: fixed 4-step loop (recommended, simple CD4017/binary reset);
   B: variable length 1–4; C: mute/rest/skip per step; D: forward/reverse/ping-pong/random.
   *Expected impact:* B/C/D add switches/logic or MCU; recommend A for breadboard v0.
2. **CV output range** — A: 0–5 V raw knob values (recommended, single supply);
   B: 0–10 V; C: 1 V/oct quantized. *Impact:* B needs higher rails/level shift; C needs
   calibration/quantizer or MCU; A is unquantized and tunes by ear like Baby-8.
3. **Gate / trigger / clock** — A: CV out + gate out + clock out jacks (recommended);
   B: add external clock in + reset/advance input (normalled); C: per-step gate switches.
   *Impact:* B/C add jacks/switches and input protection; check current palette has jacks and
   logic parts.
4. **Controls** — A: 4 pots + 4 step LEDs + run/reset buttons (recommended);
   B: 4 pots only; C: add per-step buttons/switches.
   *Impact:* more controls = more parts/panel/PCB scope; buttons/switches are YAML-exposed now.

## Recording procedure after answers

```bash
npm run hwb -- log decision --project <dir> --topic product.reference --decision "Make Noise 0-CTRL style" --scene 1 --refs spec/circuit-benchmark.md
npm run hwb -- log decision --project <dir> --topic architecture.mcu --decision "Analog CV path + Pico for screen/clock" --scene 1
npm run hwb -- log decision --project <dir> --topic display.type --decision "LCD-1602 16x2 via Pico" --scene 1
npm run hwb -- log decision --project <dir> --topic scope.milestone --decision "Breadboard proof first" --scene 1
npm run hwb -- log decision --project <dir> --topic power.form_factor --decision "Breadboard proof, Pico USB 5V or 9V+LM78L05" --scene 1
npm run hwb -- log decision --project <dir> --topic verification.mode --decision "Mode B: waive physical bench measurements; datasheet-review locks required" --scene 1 --refs docs/conventions/verification-policy.md
npm run hwb -- log decision --project <dir> --topic build.medium --decision "Breadboard/perfboard proof; SMD parts via breakout adapters" --scene 1 --refs docs/conventions/bom.md
```

Set `build_medium: breadboard|perfboard|pcb` in `hwb.yaml` (or scaffold with `hwb project new
--build-medium`); `hwb bredbord audit` reports `BUILD_MEDIUM_UNSET` when it is missing.

Workspace **Settings → Verification mode** sets the default for new projects; the workspace scaffold
records the initial `verification.mode` decision (override per project on the New project form, or with
`hwb project new --verification-mode`). Then update the spec docs and run `hwb validate` + `hwb status` before BOM work. If an answer adds a
part or model, write the benchmark note first (`docs/conventions/benchmark.md`).

## Related

- [verification-policy.md](./verification-policy.md)
- [benchmark.md](./benchmark.md)
- [templates/project/spec/open-questions.md](./templates/project/spec/open-questions.md)
- [../workbench/agent-loop.md](../workbench/agent-loop.md)
