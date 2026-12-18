---
date: 2026-12-18
topic: easyeda-tape-echo-run
status: partial-run
adapter: easyeda-mcp
host: macOS
client_version: 4.1.128.eafc08c8
---

# EasyEDA Pro run — tape-echo PROOF project (headless)

Live follow-up to [easyeda-mcp-spike.md](./easyeda-mcp-spike.md). This run created the real **tape-echo** folder project in EasyEDA Pro and verified it from the repo path. It is **partial**: the project has paired schematic + PCB documents, but the circuit is not placed/wired yet.

## Environment

| Item | Value |
| --- | --- |
| App binary | `/Applications/EasyEDA-Pro.app/Contents/MacOS/EasyEDA-Pro` |
| Version | `4.1.128.eafc08c8` |
| Bridge | connected (`doctor` ok) |
| Mode | `HALF_OFFLINE` |
| Repo project root | `~/code/hw/tape-echo/eda/tape-echo/` |
| Index file | `eda/tape-echo/tape-echo.eprj3` |
| Documents | `sch/tape-echo-schematic/P1.esch2`, `pcb/tape-echo-pcb.epcb2` |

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

## Documented limits / what remains

1. **Placed circuit**: the schematic/PCB are empty. `createBoard()` gives a blank paired pair; placing the PT2399 circuit requires device/symbol selection from an EasyEDA library (or generating the `.esch2`/`.epcb2` record stream from the format reference) and is not done here. The prototype analog topology is still flagged for review in `spec/circuit-benchmark.md`.
2. **DRC / netlist export / Gerber**: not run yet (no placed design). Once placed, run EasyEDA DRC/format checks, export artifacts, hash them into `eda/manifest.yaml`, and log in `events/tool.jsonl`.
3. **Git snapshot**: `eda.git_policy: ignore` keeps the folder out of git. For a reproducible PROOF snapshot, switch to `track`, commit `eda/tape-echo/`, tag, then restore `ignore` per `docs/conventions/eda-storage.md`.
