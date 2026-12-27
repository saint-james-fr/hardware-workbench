---
date: 2026-12-19
topic: agent-setup
status: active
audience: users + agents
---

# Agent setup — Hardware Workbench MCP, EasyEDA Pro, KiCad and Blender

This is the installation and verification hub for agents using Hardware Workbench:

| Surface | What it is | Required for |
| --- | --- | --- |
| `hardware-workbench` MCP / CLI | This repo's stdio MCP (`scripts/hwb-mcp.ts`) and CLI (`scripts/hwb.ts`) | Project workflow, validation, BOM, schematic/PCB readiness, HEA, bench/sim, locks, logs |
| EasyEDA Pro official CLI/MCP | Built-in CLI + `--mcp stdio` from the EasyEDA Pro desktop client | `easyeda-mcp` PROOF adapter, `docs/workbench/easyeda-invoke/` recipes, schematic/PCB exports |
| EasyEDA Pro VLab MCP extension | Independent `@vlabsoftware/easyeda-pro-mcp` server + `.eext` editor extension | Optional live schematic/PCB inspection, ERC/DRC tools (`easyeda_*`) |
| KiCad CLI + optional `kicad-mcp-pro` | `kicad-cli` + SKiDL for the `kicad`/`skidl` PRODUCT adapters; optional KiCad MCP server | KiCad/SKiDL schematic/PCB workflows, netlist import, DRC, fab exports |
| Docker appliance | Optional containerized UI + CLI/MCP | No local Node/Python/poppler installs; see [docker.md](./docker.md) |

Hardware Workbench itself is **files-first and YAML-first**: the harness CLI/MCP is the workflow
authority, and EDA editor MCP servers are optional tools around the files. Never let an EDA MCP
server bypass `hwb validate`, human locks/gates, or the hashed `eda/manifest.yaml` contract.

## 1. Hardware Workbench (this repo)

### Prerequisites and install

- **Node.js 24+** and `git`/`npm`. Run `npm install` once in the repo checkout (the MCP examples point
  at `node_modules/.bin/tsx` and `scripts/hwb-mcp.ts`).
- Default project root is `~/hardware-projects` (or set `HWB_PROJECT_ROOTS`; multiple roots use `:`
  on macOS/Linux and `;` on Windows). Project defaults/settings live in the gitignored
  `.hwb/workspace-settings.json` (or `$HWB_CONFIG_DIR/workspace-settings.json`).
- Optional: Docker image built locally — see [docker.md](./docker.md).

### Register the `hardware-workbench` MCP server

Copy the tracked examples (never commit the machine-local result):

```bash
cp .mcp.json.example .mcp.json
cp .cursor/mcp.json.example .cursor/mcp.json
# edit the absolute paths in the copied file(s)
```

```json
{
  "mcpServers": {
    "hardware-workbench": {
      "command": "/absolute/path/to/hardware-workbench/node_modules/.bin/tsx",
      "args": ["/absolute/path/to/hardware-workbench/scripts/hwb-mcp.ts"],
      "cwd": "/absolute/path/to/hardware-workbench"
    }
  }
}
```

Restart/reload your MCP client, then smoke-test by calling `circuits_list` and `hwb_status` with
`{ "projectDir": "~/hardware-projects/demo-pedal" }`. For Dockerized MCP use
[`.mcp.docker.json.example`](../../.mcp.docker.json.example) and the same-path mount rules in
[docker.md](./docker.md).

Without MCP, the same operations are available through the CLI:

```bash
npm run hwb -- validate ~/hardware-projects/demo-pedal
npm run hwb -- context ~/hardware-projects/demo-pedal
npm run --silent ops -- --json
```

### Skills

The reviewed project skills live under [`.agents/skills/`](../../.agents/skills/):
`hardware-workbench`, `hardware-datasheet`, `hardware-pin-bridge`, `hardware-bom-order`,
`hardware-eda-sync`, `hardware-engineering-assistant`, `hardware-pcb-layout`, `hardware-3d-model`,
`hardware-faceplate-design`, `hardware-product-visualization`, `hardware-enclosure`,
`hardware-artifact-export`, and `bredbord-visualization`. Install copies globally (or point your agent's workspace at them):

```bash
mkdir -p ~/.agents/skills
cp -R /absolute/path/to/hardware-workbench/.agents/skills/* ~/.agents/skills/
```

HEA reference skills/calculators/templates are vendored in
[docs/workbench/hea/](./hea/README.md); use `hwb hea list|status|calc|template` or the `hwb_hea_*`
MCP tools — no separate HEA install is needed for HWB. Agent rules and read-first docs are in
[AGENTS.md](../../AGENTS.md); the full tool inventory is [mcp-tools.md](./mcp-tools.md).

## 2. EasyEDA Pro (PROOF adapter `easyeda-mcp`)

The PROOF adapter uses the **official EasyEDA Pro desktop CLI/MCP** (`docs/workbench/easyeda-invoke/`
recipes) and optionally the **VLab EasyEDA Pro MCP extension** for live inspection/ERC/DRC helpers.
They are different surfaces; you can register both under distinct names.

### 2a. Install EasyEDA Pro and verify the official bridge

1. Install **EasyEDA Pro desktop** from [easyeda.com/pro](https://easyeda.com/pro) (the online/browser
   edition does not support the full CLI session/bridge surface). The repo is tested with
   `4.1.128.eafc08c8`; built-in CLI/MCP requires a recent desktop client (4.1.70+).
2. Open EasyEDA Pro once (GUI), sign in / finish first-run setup, and use a **local `.eprj3` project**
   (semi-offline recommended). EasyEDA must be able to write `~/Documents/EasyEDA-Pro/` and
   `~/.config/EasyEDA-Pro/`.
3. Verify the bridge from a shell **with full filesystem access** (never a workspace-write/file
   sandbox). Use the repo wrapper, which strips `ELECTRON_RUN_AS_NODE`/`LCEDA_RUN_AS_NODE` and refuses
   before launching if its user-data dirs are not writable:

```bash
cd /absolute/path/to/hardware-workbench
node scripts/easyeda-cli.mjs doctor
# healthy: {"ok":true,"value":{"connected":true,...}}
```

- On macOS the default binary is
  `/Applications/EasyEDA-Pro.app/Contents/MacOS/EasyEDA-Pro`; point `HWB_EASYEDA_CLI` or workspace
  Settings -> Local toolchain -> EasyEDA Pro executable at another path.
- Do not launch EasyEDA from a sandboxed shell. Running its Electron CLI without user-data write
  access causes EasyEDA's **"File Permission Denied"** dialog. The wrapper exists for this reason; if
  calling the binary directly, unset both env vars and run outside the sandbox.
- Common commands: `open --path <ABSOLUTE .eprj3> --headless true`, `invoke --session <id> --code-file
  <recipe.mjs>`, `format validate --file <absolute project file>`, `session close --session <id>`. Use
  absolute forward-slash paths and close headless sessions you opened. Discover APIs from the
  installed client (`--help`, `doc api`, `doc format`) and treat the installed output as authoritative.
- Known bridge gaps and runnable fallback recipes are documented in
  [docs/workbench/easyeda-invoke/README.md](./easyeda-invoke/README.md).

### 2b. Register the official EasyEDA Pro MCP server (optional alongside HWB)

The desktop client has a built-in MCP server (`--mcp stdio`; also `--mcp http --port ... --token ...`).
It exposes three meta-tools — `EasyEDA-Pro.help`, `EasyEDA-Pro.discover`, `EasyEDA-Pro.call` — so
agents follow **help -> discover -> call**; schematic/PCB work goes through `invoke` scripts plus
`format validate`/exports.

```json
{
  "mcpServers": {
    "hardware-workbench": {
      "command": "/absolute/path/to/hardware-workbench/node_modules/.bin/tsx",
      "args": ["/absolute/path/to/hardware-workbench/scripts/hwb-mcp.ts"],
      "cwd": "/absolute/path/to/hardware-workbench"
    },
    "easyeda-pro": {
      "command": "/Applications/EasyEDA-Pro.app/Contents/MacOS/EasyEDA-Pro",
      "args": ["--mcp", "stdio"]
    }
  }
}
```

On Linux/Windows use the installed EasyEDA Pro executable path (or the `easyeda-pro` CLI if your
platform exposes one). The wrapper form is also valid when the client launches outside a sandbox:
`node /absolute/path/to/hardware-workbench/scripts/easyeda-cli.mjs --mcp stdio`. Ensure the client has
full filesystem permissions; if your client launches it sandboxed, the wrapper refuses rather than
triggers EasyEDA's permission dialog. Verify the MCP by listing tools and calling
`EasyEDA-Pro.help`; verify the live bridge with `doctor` (`connected: true`).

### 2c. Optional VLab EasyEDA Pro MCP extension (`@vlabsoftware/easyeda-pro-mcp`)

An independent MIT-licensed MCP bridge from VLab Software with live schematic/PCB tools
(`easyeda_doctor`, `easyeda_get_context`, ERC/DRC, component/net inspection, etc.). Current upstream
requirements: **Node.js 20+** and **EasyEDA Pro 2.3.0+**; it talks to an editor extension over
`ws://127.0.0.1:8765` (loopback only). See the
[VLab Quick Start](https://vlabsoft.org/easyeda_mcp/quick-start) and
[AI Client Setup](https://vlabsoft.org/easyeda_mcp/ai-client-setup).

Automatic setup (registers detected AI clients and exports the extension):

```bash
npx -y @vlabsoftware/easyeda-pro-mcp setup
# preview only: npx -y @vlabsoftware/easyeda-pro-mcp setup --dry-run
# extension only, into current folder: npx -y @vlabsoftware/easyeda-pro-mcp export-extension .
```

`setup` exports `easyeda_mcp_bridge.eext` to `~/Downloads` (or cwd). Install it in EasyEDA Pro:

> `setup` registers the VLab server under the key `easyeda-pro`. If you already registered the
> official EasyEDA Pro MCP under that same key, configure VLab manually with a distinct key such as
> `easyeda-vlab` (snippet below) or temporarily rename/disable one entry.

1. Open **Extensions -> Extensions Manager** and import `easyeda_mcp_bridge.eext` (or download it
   from the [latest VLab release](https://github.com/VLab-Software/easyeda_mcp/releases/latest/download/easyeda_mcp_bridge.eext)).
2. Enable **Allow interactive with external** for **EasyEDA MCP Bridge** (required for the local
   WebSocket bridge on `127.0.0.1:8765`).
3. Open a schematic or PCB document. If the MCP server started after EasyEDA, click
   **MCP Bridge -> Reconnect** in the top toolbar/menu.
4. Restart/reload the AI client and verify with `easyeda_doctor`: expect
   `extension.connected: true`, `compatibility.compatible: true`,
   `activeDocument.available: true`.

Manual MCP config (use a distinct key if you also register the official server):

```json
{
  "mcpServers": {
    "easyeda-vlab": {
      "command": "npx",
      "args": ["-y", "@vlabsoftware/easyeda-pro-mcp"]
    }
  }
}
```

On Windows the equivalent command is `cmd /c npx -y @vlabsoftware/easyeda-pro-mcp` (VLab's
`setup --client ...` writes this automatically). Claude Code/Codex CLI users can also run
`claude mcp add --scope user easyeda-vlab -- npx -y @vlabsoftware/easyeda-pro-mcp` or
`codex mcp add easyeda-vlab -- npx -y @vlabsoftware/easyeda-pro-mcp`.

**HWB usage rule:** prefer the official CLI and the tested recipes in
[docs/workbench/easyeda-invoke/](./easyeda-invoke/README.md) for **mutations** (schematic→PCB
conversion, outline creation, placement/alignment, auto-routing, 3D preview/export). VLab is useful
for read/inspect/DRC/context and HEA checks, but its known gaps include active-page-only component
readback, `importChanges` force-arg issues, mil-vs-mm/Y-sign placement reports, auto-layout hangs and
stuck mutation locks. If VLab gets stuck, reload the extension (and reconnect) and fall back to the
official CLI; never leave a headless session open. VLab is independent/optional and not required for
PROOF.

## 3. KiCad / SKiDL (PRODUCT adapters)

KiCad is a product alternate, not required for the EasyEDA PROOF path. Hardware Workbench integrates
with it in two layers: the **stable `kicad-cli` + netlist import** path (built into the harness), and
an **optional third-party KiCad MCP server** for live editor/DRC interactions.

### 3a. Install KiCad and `kicad-cli`

Install KiCad from [kicad.org/download](https://www.kicad.org/download/) (or your package manager):

- **macOS:** `brew install --cask kicad` or the official installer; default CLI path
  `/Applications/KiCad/KiCad.app/Contents/MacOS/kicad-cli` (HWB also searches `/Applications/KiCad*`).
- **Linux:** `sudo apt install kicad` (or your distro package); `kicad-cli` is usually on `PATH`
  (`/usr/bin/kicad-cli`).
- **Windows:** official installer; default `C:\Program Files\KiCad\bin\kicad-cli.exe`.

Verify `kicad-cli --version` (use the KiCad major your project pins; `kicad-mcp-pro` currently asks
for KiCad 10 for full access while HWB's netlist importer is version-agnostic). In Hardware Workbench
**Settings -> Local toolchain -> kicad-cli** (or `.hwb/workspace-settings.json` `tools.kicadCli`) you
can point at a non-default executable; Settings shows detection/version/install help.

### 3b. Configure an HWB project for KiCad / SKiDL

```bash
npm run hwb -- project new ~/hardware-projects/my-kicad-board \
  --schematic kicad --pcb kicad --git-policy manifest_only
npm run hwb -- adapter list
```

Or set `adapters.schematic` / `adapters.pcb` in `hwb.yaml` (`kicad`, `skidl`, or `import-only`).
The harness stays YAML-first; `hwb schematic emit`/`pcb emit` become ready once `eda/manifest.yaml`
matches the declared adapter and the source/export files exist.

**Import a KiCad or SKiDL netlist into a circuit YAML:**

```bash
# In KiCad: export a netlist (File -> Export -> Netlist, or `kicad-cli sch export netlist`
# with your KiCad version's flags; run `kicad-cli sch export netlist --help` first).
npm run hwb -- adapter kicad-import \
  --file /absolute/path/board.net \
  --mapping mapping.json \
  --name my-board \
  --out circuits/my-board.yaml \
  --project ~/hardware-projects/my-kicad-board
```

- SKiDL `.net` output uses the same importer; SKiDL NC nets (`N$1`, `N$2`, ...) become
  `unconnected:`.
- Auto-mapping only handles plain `R\d+`, `C\d+`, `LED\d+`, `D\d+`; connectors/jacks/potentiometers
  and ICs need explicit mapping entries (`mapping.json` flat or `{ byRef, byPart }`; `pins` maps
  chip/SOIC pins to breakout/package pads; `unconnected` lists package/DIP pads and is not remapped).
  Unmapped parts warn `KICAD_PART_UNMAPPED` and exit non-zero; use `--allow-unmapped` only for an
  intentional partial import. Full rules and examples: [docs/conventions/adapters.md](../conventions/adapters.md).

**DRC and fab exports:** run KiCad checks with `kicad-cli` (for example `kicad-cli pcb drc`; check
`kicad-cli pcb --help` for your version's exact flags), export Gerber/drill/pick-place outputs, then
hash them into the project with:

```bash
npm run hwb -- pcb export-sync --project ~/hardware-projects/my-kicad-board \
  --revision <pcb-revision> \
  --file /absolute/path/gerbers.zip:gerber \
  --file /absolute/path/board-pos.csv:pick-place \
  --file /absolute/path/drc.json:drc
```

Keep `eda/manifest.yaml` (`adapter: kicad`/`skidl`, `project_dir`, revision/DRC status, hashed
`exports[]`) and `pcb/versions/<revision>/` in sync; respect the project's `eda.git_policy`, BOM ↔ PCB
variant revision rule, and human gates (see [hardware-eda-sync](../../.agents/skills/hardware-eda-sync/SKILL.md)).

### 3c. Optional KiCad MCP server (`kicad-mcp-pro`)

The repo does not bundle a KiCad MCP server; `kicad-cli` + the HWB MCP/CLI already cover imports,
DRC/exports and manifest hashing. For agents that want live KiCad editor/DRC/ERC tools, the
third-party **`kicad-mcp-pro`** server can be registered alongside `hardware-workbench` (check its
current requirements/license upstream — currently Python 3.13+, `uv`/`uvx`/`pipx`, and KiCad 10.0+
for full tool access; file-level read/migration support exists for 8.x).

```bash
# Install the CLI once with uv (or use `uvx kicad-mcp-pro` / `pipx install kicad-mcp-pro`)
uv tool install kicad-mcp-pro
kicad-mcp-pro --version
kicad-mcp-pro doctor

# Guided setup for an agent (preview first; add explicit write flags as prompted)
kicad-mcp-pro setup --agent cursor --project-dir /path/to/kicad-project
# or: uvx kicad-mcp-pro quickstart --agent cursor
```

The `setup` command previews by default; review the proposed config/diff and opt in with its explicit
write flag (for example `--write` where supported) before applying.

Manual Cursor-compatible config (project-scoped; start **readonly**):

```json
{
  "mcpServers": {
    "kicad": {
      "command": "uvx",
      "args": ["kicad-mcp-pro"],
      "env": {
        "KICAD_MCP_PROJECT_DIR": "/absolute/path/to/kicad-project",
        "KICAD_MCP_PROFILE": "default",
        "KICAD_MCP_OPERATING_MODE": "readonly"
      }
    }
  }
}
```

- `KICAD_MCP_PROJECT_DIR` selects the KiCad project; `KICAD_MCP_OPERATING_MODE` starts `readonly` —
  switch to `write`/`manufacturing` only deliberately after reviewing the upstream tool profile and
  backups/transactions. `KICAD_MCP_KICAD_CLI` optionally points at `kicad-cli`.
- Verify with `kicad-mcp-pro doctor`, then ask the agent to inspect the project without modifying
  files. Upstream docs: [installation](https://github.com/oaslananka/kicad-mcp-pro/blob/main/docs/installation.md)
  and [agent setup](https://github.com/oaslananka/kicad-mcp-pro/blob/main/docs/agents/install.md).
- This MCP server is an optional editor interaction layer. HWB remains the workflow/source-of-truth
  harness: write/validate via `hwb`, import netlists via `hwb adapter kicad-import`, and hash exports
  via `hwb pcb export-sync`. Use git checkpoints and human review before any write-mode changes.

### 3d. SKiDL (optional Python netlist generation)

SKiDL generates KiCad-format netlists programmatically; HWB imports them through the same
`adapter kicad-import` path. Install it in an isolated venv (Python 3.10+) and point workspace
Settings -> Local toolchain -> SKiDL Python (or `tools.skidlPython`) at that interpreter:

```bash
python3 -m venv ~/.venvs/skidl
~/.venvs/skidl/bin/pip install --upgrade pip
~/.venvs/skidl/bin/pip install skidl
~/.venvs/skidl/bin/python -c 'import skidl, sys; print(skidl.__version__)'
```

Use your project's KiCad symbol library environment (SKiDL is usually configured from a KiCad
`sym-lib-table`/environment; consult [SKiDL docs](https://github.com/devbisme/skidl)). Then set
`adapters.schematic`/`adapters.pcb` to `skidl` or `kicad` and import the generated `.net`.

## 4. Blender / Cycles (product-visualization adapter `blender`)

Optional product-render path, independent from EDA adapters. Free, local, headless, agent-driven.

### 4a. Install Blender

- **macOS:** `brew install --cask blender` (or official download from [blender.org](https://www.blender.org/download/)); CLI is `/opt/homebrew/bin/blender` or `/Applications/Blender.app/Contents/MacOS/Blender` (HWB detects/accepts `visualization.blender_path`).
- **Linux:** install from your distro or extract the official tarball; ensure `blender` is on `PATH`.
- **Windows:** official installer; set `visualization.blender_path` if needed.
- Use Blender 4.5+/5.x; no paid software required. Cycles is built in.

Verify:

```bash
blender --version
npm run hwb -- visualization status --project ~/hardware-projects/my-project --smoke
```

`status --smoke` checks the executable, version, and a tiny headless `import bpy` probe.

### 4b. Configure a project for Blender / Cycles

```bash
npm run hwb -- project new ~/hardware-projects/my-visual-project --visualization blender
# or add to hwb.yaml:
# visualization:
#   adapter: blender
#   project_dir: visualization
#   output_dir: visualization/renders
#   renderer: cycles
#   device: cpu
```

- `renderer: cycles` is recommended; `device: cpu` is the headless-safe default. **Known issue:** Cycles Metal can crash in headless Blender 5.3.1 on Apple Silicon; use CPU unless GPU headless is verified.
- KiCad projects can export GLB assets with `kicad-cli pcb export glb ...` (tracks/pads/zones/silkscreen/soldermask); see the workflow in [product-visualization.md](./product-visualization.md) and [docs/conventions/visualization.md](../conventions/visualization.md).
- Render scripts live in the project under `visualization/scripts/`; outputs in `visualization/renders/`. Sync hashed outputs into `visualization/versions/<variant>/<revision>/` with `hwb visualization sync`; `visualization/manifest.yaml` is validated by `hwb validate` (missing files warn, hash mismatch errors).
- Optional third-party Blender MCP servers exist for live scene editing; HWB does not bundle them. The reproducible path is **headless Python scripts** (`blender -b --python`) so renders are deterministic and CI-friendly.

### 4c. Visualization skill

Use `hardware-product-visualization` (`.agents/skills/hardware-product-visualization/SKILL.md`) for the full plan → export → scene → review → sync loop. It complements `hardware-3d-model` (project GLB assets/provenance) and `hardware-pcb-layout` (layout/product/UX review).

## 4d. 3D-printed parts (enclosure adapter `build123d`)

Optional, free, local. Needs KiCad (`kicad-cli`) and Python 3.12 (`scripts/enclosure/.python-version`).

```bash
npm run enclosure:setup        # makes scripts/enclosure/.venv from requirements.txt
npm run hwb -- enclosure status --variant <id> --project ~/hardware-projects/my-project
```

Turn it on per project with `enclosure.adapter: build123d` in `hwb.yaml`; then follow the skill `hardware-enclosure`
and [enclosure.md](../conventions/enclosure.md). The HWB MCP server exposes `hwb_enclosure_status`, `hwb_enclosure_build`
and `hwb_enclosure_check`: no other server is needed.

`build123d-mcp` (third party) lets an agent sketch a shape step by step. It is **not tested here**, wants an older
build123d and must keep its own environment. Whatever it makes goes through `hwb enclosure build` as a `kind: script` part.

## 5. Verification checklist

- **HWB MCP:** `circuits_list` returns circuits; `hwb_status` with a project `projectDir` returns
  gates; `npm run hwb -- validate <project>` passes (or reports expected draft warnings).
- **HWB CLI:** `npm run --silent ops -- --json` lists every operation; `npm run mcp` starts stdio.
- **EasyEDA official:** `node scripts/easyeda-cli.mjs doctor` -> `connected: true`; MCP
  `EasyEDA-Pro.help` responds; `open` returns a session id; close it with `session close`.
- **VLab extension:** `easyeda_doctor` reports connected/compatible/active document; if not, reopen
  the Extension Manager permission, click **MCP Bridge -> Reconnect**, and reload the MCP client.
- **KiCad:** `kicad-cli --version` succeeds and Settings detects it; `hwb adapter kicad-import`
  imports a sample `.net` with expected warnings/mapping; `hwb pcb export-sync` hashes exports;
  optional `kicad-mcp-pro doctor` passes and the agent can inspect the project readonly.
- **Security:** EasyEDA VLab/CLI bridges and KiCad MCP bind/communicate locally only. Do not expose
  them on untrusted networks; keep human gates and `eda/manifest.yaml` hashes authoritative.

## 6. Troubleshooting quick table

| Symptom | Fix |
| --- | --- |
| EasyEDA shows **"File Permission Denied"** | You launched Electron in a sandbox; use `node scripts/easyeda-cli.mjs ...` with full filesystem access (outside workspace sandbox) and close/restart EasyEDA. |
| EasyEDA CLI treats commands as JS / `MODULE_NOT_FOUND` | Inherited `ELECTRON_RUN_AS_NODE=1`/`LCEDA_RUN_AS_NODE`; use the wrapper or `env -u ELECTRON_RUN_AS_NODE -u LCEDA_RUN_AS_NODE ...`. |
| Official `doctor` says `connected: false` | Open EasyEDA Pro GUI (`activate` if supported), wait for the local bridge, or use the already-open GUI; check `--mcp stdio` was started after the app. |
| VLab `extension.connected: false` | Import/enable `easyeda_mcp_bridge.eext` -> **Allow interactive with external**, open a schematic/PCB, click **MCP Bridge -> Reconnect**; check port `8765` is not blocked. |
| VLab mutation hangs / placement lock stuck | Reload the VLab extension + reconnect; use official-CLI recipes in `docs/workbench/easyeda-invoke/` and close headless sessions. |
| `kicad-cli` not found in HWB | Install KiCad, put `kicad-cli` on `PATH`, or set Settings -> Local toolchain -> kicad-cli to the absolute path. |
| `hwb adapter kicad-import` exits non-zero with `KICAD_PART_UNMAPPED` | Add explicit mapping entries (`mapping.json`) for non-passives, or pass `--allow-unmapped` only for an intentional partial import; see `docs/conventions/adapters.md`. |
| `kicad-mcp-pro` fails to start | Check Python 3.13+/`uv`/`uvx`, run `kicad-mcp-pro doctor`, and verify `KICAD_MCP_PROJECT_DIR` exists; start in `readonly` mode. |
| `.mcp.json` changes ignored / secrets committed | Local `.mcp.json` and `.cursor/mcp.json` are gitignored; use the `.example` files and never commit absolute paths or tokens. |
