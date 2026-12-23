---
name: bredbord-visualization
description: >-
  Visualize breadboard layouts and schematics from YAML netlists using hardware-workbench
  (MCP, CLI, dev desk). Use when the user wants a schematic view, 3D breadboard preview,
  circuit visualization, netlist compile, LVS before layout, or URLs to open the desk in a browser.
---

# Bredbord visualization (YAML → desk → browser)

[Hardware Workbench](https://github.com/saint-james-fr/hardware-workbench) (fork of [qs-1/bredbord](https://github.com/qs-1/bredbord)): **YAML netlist → layout → LVS → `CircuitDoc` JSON** → 3D breadboard + schematic in the browser.

**Repo layout:** `circuits/*.yaml` (source), `public/circuits/*` (URL presets), `agent-out/*.breadboard.json` (dev workspaces, gitignored).

## Decide the path

| Goal | Path |
|------|------|
| Edit netlist from another repo | **MCP** (`hardware-workbench` server) |
| Quick check without MCP | **CLI** `npm run lvs` / `npm run compile` |
| See 3D breadboard + run sim | **Dev server** + browser URL or workspace |
| Schematic only (overlay) | Desk open → **Schematic** (toolbar or `S`) |
| Shareable one-click URL | Put assets under `public/circuits/` and use `?netlist=` or `?desk=` |

## MCP (from any Cursor project)

1. Ensure dependencies: `npm install` in **hardware-workbench repo root** (Node ≥ 24).
2. Repo ships project configs `.cursor/mcp.json` and `.mcp.json` (absolute paths; adjust per machine). For another client register stdio server (adjust `cwd`):

```json
{
  "mcpServers": {
    "hardware-workbench": {
      "command": "npm",
      "args": ["run", "mcp"],
      "cwd": "/absolute/path/to/hardware-workbench"
    }
  }
}
```

3. Reload MCP in Cursor. Tools:

| Tool | Use |
|------|-----|
| `hwb_parts` | List YAML part types / desk DIP ids / desk palette + sim-model availability |
| `circuits_list` | List `circuits/*.yaml` |
| `circuit_read` | Read YAML (`path`: e.g. `circuits/foo.yaml`) |
| `circuit_write` | Write under `circuits/` or `agent-out/` |
| `netlist_lvs` | LVS on YAML string — solver+geometry LVS for breadboard variants; **skipped** (`LVS_DESK_SKIPPED`) when `meta.layout: netlist` / `meta.desk: skip` |
| `netlist_compile` | Compile; optional `deskJsonPath` (e.g. `agent-out/my-board.breadboard.json`) |

Project workflow tools (`hwb_validate`, `hwb_status`, `hwb_context`, `hwb_prime`, `hwb_bom_*`, `hwb_order_attach`, `hwb_bredbord_audit`, `hwb_schematic_*`, `hwb_adapter_*`, `hwb_datasheet_fetch`, `hwb_project_new`) mirror the `hwb` CLI; human-only physical-fact locks/gates are **not** exposed as agent MCP writes (`hwb_validate` stays read-only).

4. Resources: `bredbord://agents` (AGENTS.md), `bredbord://circuits/breadboard-debug.netlist.yaml`.

**Typical agent loop:** `hwb_parts` → `circuit_write` → `netlist_lvs` until clean (geometry LVS skipped with `LVS_DESK_SKIPPED` on `meta.layout: netlist` PCB-only variants) → `netlist_compile` → dev server URL. For PCB-only variants, use workspace **Schematic/PCB** instead of the Bredbord embed.

**PCB-only variant:** set `meta.layout: netlist` on `circuits/<variant>.yaml`; workspace Bredbord shows an empty state; do not chase bb830 auto-place failures.

If MCP is unavailable, same pipeline via shell from repo root:

```bash
npm run lvs -- circuits/foo.yaml
npm run compile -- circuits/foo.yaml -o agent-out/foo.breadboard.json
```

## Dev server and local desk

From **hardware-workbench** root:

```bash
npm run dev            # Vite on http://localhost:5173 (strict port)
```

Run dev in the **background**; confirm port 5173 is listening before handing the user a URL.

### URLs to give the user

**Workbench (3D breadboard):** `http://localhost:5173/app/`

Query params (slug = basename without extension; file must live under `public/circuits/`):

- Compile on load: `http://localhost:5173/app/?netlist=breadboard-debug` → `public/circuits/breadboard-debug.yaml`
- Prebuilt JSON: `http://localhost:5173/app/?desk=breadboard-debug` → `public/circuits/breadboard-debug.breadboard.json`

**Repo netlists (`circuits/`, including `circuits/clocker/`)** in dev: Menu → **Circuit library**, or  
`http://localhost:5173/app/?circuit=clocker/clocker-breadboard-2x830` (compiles on load; needs `npm run dev`).

**MCP output in `agent-out/`** (not in `public/`): no `?desk=` until copied, or use workspace menu:

1. `netlist_compile` → `agent-out/<slug>.breadboard.json`
2. Dev server running
3. **Menu → Open workspace → `<slug>`** (lists `agent-out/*.breadboard.json` via `/api/workspaces`)

Optional: copy compiled JSON to `public/circuits/<slug>.breadboard.json` (and commit if sharing) then link `?desk=<slug>`.

**Root:** `http://localhost:5173/` opens the project workspace (`/workspace/`); the standalone desk is `/app/`.

**Standalone embed desk:** `http://localhost:5173/embed/` (minimal chrome; messaging API for hosts).

Use **cursor-ide-browser** (or tell the user) to open these URLs after compile + dev are ready.

### Desk UI (local dev)

- **Menu → Import netlist YAML** — same compile path as MCP (`compileFromYaml` + LVS panel).
- **Menu → Open file** — `.breadboard.json` from disk; **Save to file** exports JSON.
- **Menu → Export to workspace…** / **Open workspace** — `agent-out/<slug>.breadboard.json` (local-first, always on).
- **Schematic** — toolbar button or `S`; updates with the live circuit. Menu → Schematic for full-screen sheet view.
- **Pins** (with part selected) — net names, peers, wires (compile metadata).
- **Wire menu → Current flow** — animates Laplacian wire currents above 1 µA (the existing physical multimeter covers two-point probing; no in-app point multimeter).
- **Linked hardware projects (dev only):** `?project=my-project&variant=prototype-v1` opens a project variant; `/api/projects` discovers `hwb.yaml` projects under `HWB_PROJECT_ROOTS` (default `~/hardware-projects`). The **project ▸ variant** bar opens **Docs** (read-only docs drawer, human lock/unlock, stale hash detection; `?panel=docs` opens it after load) and **Bench** (selection context, debug scenario steps, human results appended to `events/bench.jsonl`).
- **Bench debug scenarios (the only checklist format):** author `reports/debug-scenarios/<id>.yaml` in the project repo — never legacy `reports/bench-checklist-*.md`. Schema + strict parser: `/Users/maxencerobinet/code/apps/hardware-workbench/docs/conventions/workspace-files.md` (section `Debug scenarios — reports/debug-scenarios/<id>.yaml (or .yml)`); bench semantics/validation: `/Users/maxencerobinet/code/apps/hardware-workbench/docs/conventions/bench-checklist.md`. Steps carry red/black `probes` and `instrument: { kind: multimeter, mode: cont|dcv|acv|hz|ohm|diode|off|ma|a }`; that drives the 3D desk multimeter dial, jack highlight and temporary leads. Optional `expect: { min?, max?, unit? }` enables numeric validation/cross-check; human results must use `scenario: <id>` in `events/bench.jsonl`.
- **Pico card** (inspector) — power source USB / external 5 V on VBUS (`usbPower: false`), MicroPython editor + serial output, `.uf2` session load; real RP2040 emulation via `rp2040-wasm`.

## Workspaces API (dev only)

Vite plugin exposes (same tree as MCP `agent-out/`):

- `GET /api/workspaces` — list `{ slug, name, updatedAt }`
- `GET /api/workspaces/<slug>` — `CircuitDoc` JSON
- `PUT /api/workspaces/<slug>` — save JSON (validates parse)

Agents can verify compile output with `curl -sS http://localhost:5173/api/workspaces/<slug> | head -c 200` (shape only).

## Netlist essentials (pointer)

Breadborder holes (`30f`, `top+12`), `parts`, `nets`, optional `placement` / `wires`; omit placement for auto-solver. Declare `unconnected` explicitly. Full syntax: resource `bredbord://agents` or repo `AGENTS.md`.

## Checklist before saying “open this URL”

- [ ] `npm install` done in hardware-workbench
- [ ] LVS clean (or user acknowledged findings)
- [ ] Desk JSON at `agent-out/<slug>.breadboard.json` and/or `public/circuits/` for query params
- [ ] `npm run dev` running on 5173
- [ ] URL matches load method (`?desk=` / `?netlist=` vs workspace menu)
- [ ] Remind: schematic is **S** or Schematic button once the circuit is on the desk

## Repo path variable

Replace `/absolute/path/to/hardware-workbench` with the machine path. When the user's workspace **is** hardware-workbench, use that workspace root as `cwd` for MCP and for `npm run dev`.