---
date: 2026-12-18
topic: easyeda-tape-echo-run
status: proof-only-schematic-and-pcb-verified
adapter: easyeda-mcp
host: macOS
client_version: 4.1.128.eafc08c8
---

# EasyEDA Pro run — tape-echo PROOF project (headless)

Live follow-up to [easyeda-mcp-spike.md](./easyeda-mcp-spike.md). This run created the real **tape-echo** folder project in EasyEDA Pro and verified it from the repo path. **Final W1.4/W1.5 state (proof-only):** schematic P1 has **28 symbols + 83 net labels across 25 nets** mapped exactly from `circuits/prototype-v1.yaml` (**net labels are the standard wiring style — PO: always**), JLCEDA netlist-export parity is exact (25/25 nets, 83/83 pins), schematic DRC is **0 errors / 1 expected warning** (`LPF1_OUT` single-pin), `format validate` is **0 errors**, and the 1 nF caps are the real faratronic `C242E102J20C350` film device (LCSC `C2979633`). The PCB is **routed proof-only** on 2 layers inside a 101.6×58.42 mm 1590B-friendly outline (28 footprints, 215 copper segments, 24/25 nets, DRC 0 errors/0 warnings); Gerber/pick-place/DRC artifacts and the JLC fab CSV are hashed in `eda/manifest.yaml` (**7 exports**); `eda.git_policy: track` with `eda/tape-echo/` committed and tag `hwb/proof/v1`. **DS-1 accepted the proof-only topology for v1 PROOF** (production pedal topology deferred to PRODUCT/rev-2) — still do not call this the final production pedal schematic. The initial 33-symbol scaffold and "PCB empty" notes below are retained as **historical narrative**.

## W1.4 update (2026-12-18): netlist export + DRC verified

- **Netlist export fix:** EasyEDA `sch_Netlist.getNetlist('JLCEDA')` returned `components: {}` until placed parts had **Convert to PCB = true** (`sch_PrimitiveComponent.modify(id, { addIntoPcb: true })`); after that the export contains all components + per-pin nets. The exported netlist matches `circuits/prototype-v1.yaml` exactly (25 nets / 83 pins) after mapping WQP-WQP518MA jack terminals `tip/ring/sleeve` to numeric pins `1/2/3`.
- **Proof-only alignment (DS-1):** removed BOM-only unconnected symbols `D1/D2/LED1/DC1/RLED` (not in `prototype-v1.yaml`), so P1 now has **28 symbols** matching the 28 YAML parts; replaced the 5 renamed 2.2nF placeholder caps (`C1/C7/C11/C12/C13`) with real faratronic `C242E102J20C350` 1 nF THT film devices (LCSC `C2979633`) and rewired their net labels; marked expected unused pins `J2.2/J3.2/RV1.3` No-Connect (J2/J3 ring placeholder, RV1.3 unconnected in YAML); snapped net-label wire stubs to the 5-unit grid (removed 83 `NETOBJECTONGRID` warnings).
- **Final DRC:** detailed `sch_Drc.check(true,false,true)` = **0 fatalError / 0 error / 1 warning** (`SHOWDANDLING` on single-pin `LPF1_OUT` net, matching YAML). Strict boolean gate is `false` only because that expected warning counts as fail in strict mode.
- **Evidence artifacts:** `reports/schematic/tape-echo-netlist-2026-12-18.json`, `reports/schematic/tape-echo-drc-2026-12-18.json`, `reports/schematic/tape-echo-netlist-parity-2026-12-18.json`; sha256 recorded in `eda/manifest.yaml` exports and `events/tool.jsonl`.
- **Live explain:** `CLK_O` note cites `datasheets/PT2399.pdf` p.3 PIN DESCRIPTION (pin 5 `CLK_O` = system clock output; pin 6 `VCO` = frequency adjustment), corroborated by netlist `CLK_O = U2.5, C1.1` / `C1.2` on `GND`; logged in `tool.jsonl` + `decisions/log.jsonl`.

## W1.5 update (2026-12-18): PCB layout, DRC, Gerber/fab export, tracked snapshot

- `pcb_Document.importChanges(schPageUuid, true)` in a fresh headless session imported all 28 schematic footprints + nets into `tape-echo-pcb.epcb2`.
- Placed components inside a 1590B-friendly **4000 x 2300 mil (101.6 x 58.42 mm)** 2-layer outline (board outline polyline on layer 11), then `pcb_Document.autoRouting({cornerStyle:0, optimization:1})` routed **24/25 nets** in ~55 s (single-pin `LPF1_OUT` skipped); 215 copper line segments; **PCB DRC detailed `[]` / strict boolean `true`**.
- Exported `pcb_ManufactureData.getGerberFile()` (14-file zip: GTL/GBL/GTO/GBO/GTS/GBS/GKO/GDL/GDD + PTH/NPTH/via drills + flying-probe JSON) and `getPickAndPlaceFile(..., "csv", "mm")` (UTF-16LE TSV, 28 rows) to `pcb/versions/2026-12-18-proof-v1/` via `sys_FileSystem.saveFileToFileSystem`.
- EasyEDA-saved PCB omitted schema-required `preferenceConfig` (string) on PREFERENCE and `display` (boolean) on 4 PRIMITIVE records; patched those 5 generated records minimally, format validate = **0 errors / 0 warnings / 1 REF_UNVERIFIABLE info**, then reopened headless and re-verified 28 components / 215 lines / clean DRC.
- **DS-2(b) applied:** `hwb.yaml` + `eda/manifest.yaml` `git_policy: track`, `.gitignore` no longer ignores `eda/*/`; `eda/tape-echo/` committed and tagged `hwb/proof/v1`.
- New JLC fab CSV from current BOM rev D: `bom/exports/jlcpcb-pcb-fab-only-2026-12-18-d-20261218T084424Z.csv` (seeded rev B file kept immutable).

## Environment (final state after W1.4/W1.5)

| Item | Value |
| --- | --- |
| App binary | `/Applications/EasyEDA-Pro.app/Contents/MacOS/EasyEDA-Pro` |
| Version | `4.1.128.eafc08c8` |
| Bridge | connected (`doctor` ok) |
| Mode | `HALF_OFFLINE` |
| Repo project root | `~/code/hw/tape-echo/eda/tape-echo/` |
| Index file | `eda/tape-echo/tape-echo.eprj3` |
| Documents | `sch/tape-echo-schematic/P1.esch2` (populated proof-only, 28 symbols), `pcb/tape-echo-pcb.epcb2` (routed proof-only: 28 footprints, 215 copper segments, DRC 0/0) |
| Schematic content | 28 placed designators: U1-U5, J1-J3, RV1-RV3, R1-R4, C1-C13; 83 net labels across 25 nets (exact JLCEDA netlist parity); schematic DRC 0 errors / 1 expected warning; `format validate` ok 0 errors (1 COMPANION_MISSING warning, 1 REF_UNVERIFIABLE info) |
| PCB content | 2-layer 101.6×58.42 mm (4000×2300 mil) outline, 28 footprints, 215 copper segments, auto-route 24/25 nets (single-pin `LPF1_OUT` none), PCB DRC 0 errors / 0 warnings (strict true); Gerber zip + pick-and-place TSV + DRC report in `pcb/versions/2026-12-18-proof-v1/`; JLC fab CSV from BOM rev D |
| Git / exports | `eda.git_policy: track`; `eda/tape-echo/` committed, tag `hwb/proof/v1`; 7 hashed exports in `eda/manifest.yaml` (schematic netlist/DRC/parity, gerber, pick-and-place, PCB DRC, JLC fab CSV) |
| BOM / source | BOM rev `2026-12-18-d`; source `circuits/prototype-v1.yaml`; **DS-1 accepted proof-only topology for v1 PROOF** (production deferred to PRODUCT/rev-2; proof-only label in schematic note and manifest) |

## Pitfall found (historical; still valid)

The agent shell environment had **`ELECTRON_RUN_AS_NODE=1`** set. Running EasyEDA Pro with that env var makes Electron run as `node` and treat CLI words like `doctor` as a JS file (`MODULE_NOT_FOUND`). Clear it for EasyEDA calls:

```bash
CLI="/Applications/EasyEDA-Pro.app/Contents/MacOS/EasyEDA-Pro"
env -u ELECTRON_RUN_AS_NODE "$CLI" doctor
```

Launching from a sandbox that cannot write `~/Documents/EasyEDA-Pro/logs/` can also pop the app's "File Permission Denied" dialog. Run the bridge/CLI with access to its normal user data, or use the already-running GUI bridge, and close CLI sessions when done.

## Initial scaffold commands actually run (historical)

```bash
# 1. Verify bridge
env -u ELECTRON_RUN_AS_NODE "$CLI" doctor
# -> ok:true, connected:true, bridgeVersion: 4.1.128.eafc08c8

# 2. Create project + paired board/schematic/PCB via documented editor API (invoke --code-file)
#    eda.dmt_Project.createProject('tape-echo', ..., EPRJ3)
#    eda.dmt_Board.createBoard()
#    eda.dmt_Board.modifyBoardName('Board1', 'tape-echo')
#    eda.dmt_Schematic.modifySchematicName(..., 'tape-echo-schematic')
#    eda.dmt_Pcb.modifyPcbName(..., 'tape-echo-pcb')
#    cleanup: deleted extra duplicate board docs and stray default panel

# 3. Repo copy + validate generated source docs
env -u ELECTRON_RUN_AS_NODE "$CLI" format validate --file eda/tape-echo/sch/tape-echo-schematic/P1.esch2
env -u ELECTRON_RUN_AS_NODE "$CLI" format validate --file eda/tape-echo/pcb/tape-echo-pcb.epcb2
# -> ok:true, 0 errors, 1 warning each (missing CANVAS -> editor default; cross-file ref not checkable single-file)

# 4. Reopen the copy from the repo path (headless) and read back the tree
env -u ELECTRON_RUN_AS_NODE "$CLI" open --path eda/tape-echo/tape-echo.eprj3 --headless true
# -> sessionId returned; invoke getCurrentProjectInfo/getAllBoardsInfo showed
#    friendlyName 'tape-echo', board 'tape-echo', schematic 'tape-echo-schematic' P1, pcb 'tape-echo-pcb'
# 5. Close CLI-created session; leave the user's GUI session alone.
```

## Folder layout correction (from this run; still current)

EasyEDA's `.eprj3` is a **folder project**:

```text
eda/tape-echo/                # project root (hwb.yaml project_dir)
├── tape-echo.eprj3           # project index/metadata
├── sch/tape-echo-schematic/
│   ├── P1.esch2
│   └── tape-echo-schematic.ecfg
└── pcb/tape-echo-pcb.epcb2
```

Conventions/templates were corrected accordingly: `eda.project_dir: eda/tape-echo`, `.gitignore` ignores `eda/*/` under `git_policy: ignore`, and `eda/manifest.yaml` stays tracked. **Final proof snapshot (DS-2b): `git_policy: track`, `.gitignore` no longer ignores `eda/*/`, and `eda/tape-echo/` is committed.**

## Evidence recorded in tape-echo (initial scaffold — historical)

- `events/tool.jsonl` — `doctor`, `invoke` create/cleanup, `format validate`, headless `open` + readback
- `eda/manifest.yaml` — `project_dir: eda/tape-echo`, `project_format: folder`, `last_opened_session`, `bridge_version`
- `reports/bredbord-audit-2026-12-18.json` — initial `EDA_SCAFFOLD_ONLY` finding (later audit findings: `EDA_SCHEMATIC_VERIFIED_PROOF_ONLY`, `EDA_PCB_ROUTED_DRC_CLEAN`)
- `events/session.jsonl` — `scene_progress` scene 3
- Final artifacts: `reports/schematic/*`, `pcb/versions/2026-12-18-proof-v1/*`, `eda/manifest.yaml`, `bom/exports/jlcpcb-pcb-fab-only-2026-12-18-d-20261218T084424Z.csv`

## Initial schematic population (historical 33-symbol run; final state = 28 symbols per W1.4)

Additional commands/API calls (headless, session closed afterwards):

```text
open --path eda/tape-echo/tape-echo.eprj3 --headless true
invoke -> sch_PrimitiveComponent.create(search('...')..., x, y) for 33 library parts (initial; 5 BOM-only symbols later removed in W1.4)
          sch_PrimitiveComponent.modify(id, { designator: 'U2', ... })
          sch_PrimitiveWire.create([[pin.x, pin.y, stubX, stubY]], '<NET>') for 83 net labels (net-label-first wiring per PO decision)
          sch_PrimitiveText.create(... note that this is proof-only ...)
          sch_Document.save()
close
format validate --file eda/tape-echo/sch/tape-echo-schematic/P1.esch2
# -> ok:true, 0 errors, 1 warning (missing CANVAS -> default canvas), 1 info (cross-file ref)
```

Verified by reopening from the repo path: 34 components (title block + 33 designators), all 33 designators read back, 83 wires, page P1. **Historical caveat:** the initial run's `JLCEDA`/`Protel2` netlist getters returned empty components in headless half-offline mode; W1.4 later fixed netlist export (`addIntoPcb: true`) and verified exact 25-net/83-pin parity.

### Library symbols used (final proof-only P1)

| Designator(s) | EasyEDA library device | Note |
| --- | --- | --- |
| U1, U3, U4 | `TL072` DIP-8 | symbol exposes the used half (pins 1-4, 8); matches proof netlist |
| U2 | `PT2399` DIP-16 | matches BOM |
| U5 | `LM78L05ACZ-T3/NOPB` TO-92 | matches standard 78L05 pinout |
| J1, J2, J3 | `WQP-WQP518MA` (3-pin) | placeholder for Switchcraft 112BX/111X; pin map tip=1, ring=2, sleeve=3 — used on routed proof-only PCB; final production footprint TBD |
| RV1-RV3 | `RV1612N-B50k-16/2` | 50 kB 16 mm pot, matches rev D |
| R1, R2, R3, R4, RLED | axial THT resistors (1M, 4.7k x2, 1k, 10k) | range/values match BOM except 4.7k/1M 5% library parts |
| C1, C7, C11-C13 | `C242E102J20C350` (LCSC `C2979633`) | real faratronic 1 nF THT film device (W1.4 replaced the 2.2nF placeholder) |
| C2, C9, C10 | `CAP5.8BA-47nF/50V` | matches 47 nF |
| C3 | `CAPR500-...100nF100V` | matches 100 nF |
| C6 | `1uF50V5x11GF` | 1 uF THT (electrolytic footprint; BOM wants film) |
| C4, C5 | `RT1_10uF/50V`, `RT1_47uF/63V` | matches electrolytics |
| C8 | `2.2nF` film | matches |
| D1, D2, LED1, DC1, RLED | removed in W1.4 | BOM-only unconnected symbols not in `circuits/prototype-v1.yaml`; removed from P1 (historical initial table had D1 `1N5817`, LEDs, DC1 `POWER-JACK`, RLED) |
| FSW / sockets | not placed | BOM-only/off-board hardware (3PDT footswitch, DIP sockets) not in proof-only netlist |

A `TEXT` record created by the API was missing required `strikeout: false`; it was patched after the session closed and `format validate` re-run (0 errors).

## Wiring convention: net labels always (PO decision)

- Schematics are wired with **named nets / net labels**, not long point-to-point wire runs. Place components on a readable grid and give each connected pin a short stub/net-label whose name matches the YAML net exactly; keep one canonical name per net (`GND`, `PWR_9V`, `PWR_5V`, `AUDIO_IN`, …).
- EasyEDA Pro API: `sch_PrimitiveWire.create([[x,y,stubX,stubY]], '<NET>')` creates the net-labeled stub; optional power/ground flags via `sch_PrimitiveComponent.createNetFlag('Power'|'Ground','<NET>',x,y)`.
- Verified parity on tape-echo P1: **25/25 nets and 83/83 pins** match `circuits/prototype-v1.yaml` exactly (no missing, extra, or count mismatched labels). This is recorded in `events/tool.jsonl` and `eda/manifest.yaml` (`net_labels: 83`, `nets: 25`). Point-to-point routing is not required.

## Documented limits (reconciled with W1.4/W1.5 final state)

1. **DS-1 topology accepted (2026-12-18)**: the placed schematic is explicitly **proof-only** from `circuits/prototype-v1.yaml` (simplified block copy; J1 ring tied to GND). This proof-only topology is accepted for v1 PROOF; production pedal topology changes are deferred to PRODUCT/rev-2. Do not call it the final production pedal schematic.
2. **Netlist export / DRC verification — resolved in W1.4**: JLCEDA netlist export corroborates exact **25/25 nets, 83/83 pins** parity (after jack terminal alias mapping); schematic DRC = **0 fatalError/0 error/1 expected warning** (`SHOWDANDLING` single-pin `LPF1_OUT`); format validate 0 errors; artifacts + sha256 in `reports/schematic/`, `eda/manifest.yaml`, `events/tool.jsonl`. Net-label wiring remains the accepted style (no point-to-point wiring needed).
3. **PCB / fab — resolved in W1.5**: `tape-echo-pcb.epcb2` is **routed proof-only** (2 layers, 101.6×58.42 mm, 28 footprints, 215 copper segments, 24/25 nets; single-pin `LPF1_OUT` needs none; PCB DRC 0 errors/0 warnings, strict gate true). Gerber zip (14 files), pick-and-place TSV and DRC report are in `pcb/versions/2026-12-18-proof-v1/`; JLC fab CSV is from current BOM rev D; all 7 exports hashed in `eda/manifest.yaml` + `events/tool.jsonl`.
4. **Library fidelity**: the 1 nF caps are now the real faratronic `C242E102J20C350` film device; jacks remain the `WQP-WQP518MA` placeholder symbol/footprint on the proof-only board; LEDs/DC jack/RLED were removed as BOM-only. Production footprint/MPN alignment remains PRODUCT/rev-2 work.
5. **Git snapshot — resolved in W1.5 (DS-2b)**: `eda.git_policy: track`; `eda/tape-echo/` committed and tagged `hwb/proof/v1`; `.gitignore` no longer ignores `eda/*/`. Keeping `track` for the tagged PROOF snapshot is the accepted state.
