---
date: 2026-12-18
topic: easyeda-tape-echo-run
status: proof-only-schematic-verified-pcb-pending
adapter: easyeda-mcp
host: macOS
client_version: 4.1.128.eafc08c8
---

# EasyEDA Pro run — tape-echo PROOF project (headless)

Live follow-up to [easyeda-mcp-spike.md](./easyeda-mcp-spike.md). This run created the real **tape-echo** folder project in EasyEDA Pro and verified it from the repo path. It is **partial / proof-only**: schematic P1 now has **33 EasyEDA library symbols + 83 net labels across 25 nets** mapped exactly from `circuits/prototype-v1.yaml` (**net labels are the standard wiring style — PO: always**) and passes `format validate` with **0 errors**; the PCB is still empty, EasyEDA netlist export/DRC/exports are open, and **DS-1 accepted the proof-only topology for v1 PROOF** (production pedal topology deferred to PRODUCT/rev-2) — still do not call this the final production pedal schematic.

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

## Environment

| Item | Value |
| --- | --- |
| App binary | `/Applications/EasyEDA-Pro.app/Contents/MacOS/EasyEDA-Pro` |
| Version | `4.1.128.eafc08c8` |
| Bridge | connected (`doctor` ok) |
| Mode | `HALF_OFFLINE` |
| Repo project root | `~/code/hw/tape-echo/eda/tape-echo/` |
| Index file | `eda/tape-echo/tape-echo.eprj3` |
| Documents | `sch/tape-echo-schematic/P1.esch2` (populated proof-only), `pcb/tape-echo-pcb.epcb2` (empty) |
| Schematic content | 33 placed designators: U1-U5, J1-J3, RV1-RV3, R1-R4, RLED, C1-C13, D1, D2, LED1, DC1; 83 net labels across 25 nets (exact netlist parity); `format validate` ok 0 errors (1 CANVAS warning, 1 cross-file info) |
| BOM / source | BOM rev `2026-12-18-d`; source `circuits/prototype-v1.yaml`; **DS-1 accepted proof-only topology for v1 PROOF** (production deferred to PRODUCT/rev-2; proof-only label in schematic note and manifest) |

## Pitfall found

The agent shell environment had **`ELECTRON_RUN_AS_NODE=1`** set. Running EasyEDA Pro with that env var makes Electron run as `node` and treat CLI words like `doctor` as a JS file (`MODULE_NOT_FOUND`). Clear it for EasyEDA calls:

```bash
CLI="/Applications/EasyEDA-Pro.app/Contents/MacOS/EasyEDA-Pro"
env -u ELECTRON_RUN_AS_NODE "$CLI" doctor
```

Launching from a sandbox that cannot write `~/Documents/EasyEDA-Pro/logs/` can also pop the app's "File Permission Denied" dialog. Run the bridge/CLI with access to its normal user data, or use the already-running GUI bridge, and close CLI sessions when done.

## Commands actually run (summarised)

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

## Folder layout correction (from this run)

EasyEDA's `.eprj3` is a **folder project**:

```text
eda/tape-echo/                # project root (hwb.yaml project_dir)
├── tape-echo.eprj3           # project index/metadata
├── sch/tape-echo-schematic/
│   ├── P1.esch2
│   └── tape-echo-schematic.ecfg
└── pcb/tape-echo-pcb.epcb2
```

Conventions/templates were corrected accordingly: `eda.project_dir: eda/tape-echo`, `.gitignore` ignores `eda/*/` under `git_policy: ignore`, and `eda/manifest.yaml` stays tracked.

## Evidence recorded in tape-echo

- `events/tool.jsonl` — `doctor`, `invoke` create/cleanup, `format validate`, headless `open` + readback
- `eda/manifest.yaml` — `project_dir: eda/tape-echo`, `project_format: folder`, `last_opened_session`, `bridge_version`
- `reports/bredbord-audit-2026-12-18.json` — `EDA_SCAFFOLD_ONLY` finding
- `events/session.jsonl` — `scene_progress` scene 3

## Populating the proof-only schematic (actual run)

Additional commands/API calls (headless, session closed afterwards):

```text
open --path eda/tape-echo/tape-echo.eprj3 --headless true
invoke -> sch_PrimitiveComponent.create(search('...')..., x, y) for 33 library parts
          sch_PrimitiveComponent.modify(id, { designator: 'U2', ... })
          sch_PrimitiveWire.create([[pin.x, pin.y, stubX, stubY]], '<NET>') for 83 net labels (net-label-first wiring per PO decision)
          sch_PrimitiveText.create(... note that this is proof-only ...)
          sch_Document.save()
close
format validate --file eda/tape-echo/sch/tape-echo-schematic/P1.esch2
# -> ok:true, 0 errors, 1 warning (missing CANVAS -> default canvas), 1 info (cross-file ref)
```

Verified by reopening from the repo path: 34 components (title block + 33 designators), all 33 designators read back, 83 wires, page P1. (`JLCEDA`/`Protel2` netlist getters returned empty components in this headless half-offline run; file + format validate + readback are the evidence.)

### Library symbols used (placeholders vs BOM)

| Designator(s) | EasyEDA library device | Note |
| --- | --- | --- |
| U1, U3, U4 | `TL072` DIP-8 | symbol exposes the used half (pins 1-4, 8); matches proof netlist |
| U2 | `PT2399` DIP-16 | matches BOM |
| U5 | `LM78L05ACZ-T3/NOPB` TO-92 | matches standard 78L05 pinout |
| J1, J2, J3 | `WQP-WQP518MA` (3-pin) | placeholder for Switchcraft 112BX/111X; pin map tip=1, ring=2, sleeve=3 — verify footprint before PCB |
| RV1-RV3 | `RV1612N-B50k-16/2` | 50 kB 16 mm pot, matches rev D |
| R1, R2, R3, R4, RLED | axial THT resistors (1M, 4.7k x2, 1k, 10k) | range/values match BOM except 4.7k/1M 5% library parts |
| C1, C7, C11-C13 | `2.2nF` film symbol renamed `1nF/50V` | 1 nF THT film not found in search; footprint placeholder |
| C2, C9, C10 | `CAP5.8BA-47nF/50V` | matches 47 nF |
| C3 | `CAPR500-...100nF100V` | matches 100 nF |
| C6 | `1uF50V5x11GF` | 1 uF THT (electrolytic footprint; BOM wants film) |
| C4, C5 | `RT1_10uF/50V`, `RT1_47uF/63V` | matches electrolytics |
| C8 | `2.2nF` film | matches |
| D1 | `1N5817` DO-41 | matches |
| D2, LED1 | green 3 mm THT LED, 3 mm red LED | 5 mm red not found; placeholders |
| DC1 | `POWER-JACK` | 2.1 mm DC jack placeholder |
| FSW / sockets | not placed | 3PDT stomp footswitch / DIP sockets not found in library search; off-board/hardware symbols pending |

A `TEXT` record created by the API was missing required `strikeout: false`; it was patched after the session closed and `format validate` re-run (0 errors).

## Wiring convention: net labels always (PO decision)

- Schematics are wired with **named nets / net labels**, not long point-to-point wire runs. Place components on a readable grid and give each connected pin a short stub/net-label whose name matches the YAML net exactly; keep one canonical name per net (`GND`, `PWR_9V`, `PWR_5V`, `AUDIO_IN`, …).
- EasyEDA Pro API: `sch_PrimitiveWire.create([[x,y,stubX,stubY]], '<NET>')` creates the net-labeled stub; optional power/ground flags via `sch_PrimitiveComponent.createNetFlag('Power'|'Ground','<NET>',x,y)`.
- Verified parity on tape-echo P1: **25/25 nets and 83/83 pins** match `circuits/prototype-v1.yaml` exactly (no missing, extra, or count mismatched labels). This is recorded in `events/tool.jsonl` and `eda/manifest.yaml` (`net_labels: 83`, `nets: 25`). Point-to-point routing is not required.

## Documented limits / what remains

1. **DS-1 topology accepted (2026-12-18)**: the placed schematic is explicitly **proof-only** from `circuits/prototype-v1.yaml` (simplified block copy; J1 ring tied to GND; placeholder symbol values). This proof-only topology is accepted for v1 PROOF; production pedal topology changes are deferred to PRODUCT/rev-2. Do not call it the final production pedal schematic.
2. **Netlist export / DRC verification**: wiring uses the accepted net-label style with exact 25-net/83-pin file-level parity; EasyEDA netlist getters returned empty components in headless half-offline mode, so next run schematic DRC / netlist export in a full session to corroborate connectivity (W1.4). No point-to-point wiring is needed.
3. **PCB / fab**: `tape-echo-pcb.epcb2` is still empty. PCB placement/layout/DRC, Gerber/fab export hashes in `eda/manifest.yaml`, and JLC fab CSV from current rev remain open (W1.5).
4. **Library fidelity**: jacks, 1 nF caps, LEDs and DC jack symbols are library placeholders; align footprints/MPNs as needed for the proof-only circuit during PCB review (W1.4/W1.5).
5. **Git snapshot**: `eda.git_policy: ignore` currently keeps the folder out of git. **DS-2(b) accepted (2026-12-18): switch to `track`, commit `eda/tape-echo/`, tag `hwb/proof/v1` during W1.5** (restore `ignore` afterwards is optional).
