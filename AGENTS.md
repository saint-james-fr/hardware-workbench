# bredbord-compile — agent notes

Fork of [bredbord](https://github.com/qs-1/bredbord) with a **YAML netlist → layout → LVS** pipeline under `src/engine/compile/`.

## Netlist YAML

- Files in `circuits/*.yaml` (breadborder syntax: `30f`, `top+12`, parts, nets, optional `placement` / `wires`).
- Omit `placement` and `wires` to run the automatic solver (`breadboard-debug.netlist.yaml`).
- Declare `unconnected` explicitly (`PICO.*` wildcards supported).

## Commands

```bash
npm install
npm test                    # upstream + tests/compile-*.test.ts
npm run lvs -- circuits/breadboard-debug.yaml
npm run compile -- circuits/foo.yaml -o out.json
npm run hwb -- validate ~/code/hw/tape-echo   # project conventions check
npm run hwb -- context ~/code/hw/tape-echo    # cold-agent resume pack
npm run hwb -- project new <dir> --full       # scaffold from template
```

Exit code of `npm run lvs` is non-zero when LVS reports findings.

## Agent surface (MCP + CLI)

Headless pipeline: `compileFromYaml` / `lvsFromYaml` in `src/engine/compile/pipeline.ts` (no Three.js). The desk UI uses the same path via `UI.importYamlText`.

### From another project (Cursor / Claude)

Run the MCP server from **this repo root** (stdio):

```json
{
  "mcpServers": {
    "bredbord-compile": {
      "command": "npm",
      "args": ["run", "mcp"],
      "cwd": "/absolute/path/to/bredbord-compile"
    }
  }
}
```

Tools: `circuits_list`, `circuit_read`, `circuit_write`, `netlist_lvs`, `netlist_compile` (optional `deskJsonPath` under `circuits/` or `agent-out/`). Resources: `bredbord://agents`, example netlist YAML.

Typical loop: read hardware doc in project A → `circuit_write` → `netlist_lvs` until clean → `netlist_compile` with `deskJsonPath: agent-out/foo.breadboard.json` → open JSON in bredbord (menu import) or keep YAML as source of truth and re-compile.

**Dev desk:** File → **Circuit library** reads `circuits/library.yaml` (curated list; other YAML stays for tests/scripts). Deep link: `http://localhost:5173/app/?circuit=clocker/clocker-breadboard-2x830`.

**Desk UI (dev / `VITE_LOCAL_ONLY`):** Menu → **Save to workspace…** / **Open workspace** writes `agent-out/<slug>.breadboard.json` via the Vite dev API (`/api/workspaces`); same folder MCP `netlist_compile` uses. A browser mirror in localStorage covers offline preview builds.

CLI-only (no MCP): `npm run compile -- circuits/foo.yaml -o agent-out/foo.json`.

Cursor skill (MCP + dev URLs + schematic/breadboard viz): `.cursor/skills/bredbord-visualization/SKILL.md`.

## Adding a component type

1. Footprint in `src/engine/compile/layout/parts-catalog.ts` (rigid/flexible).
2. YAML type handling in `src/engine/compile/intent/parts-from-spec.ts`.
3. Bredbord `def` mapping in `src/engine/compile/catalog/registry.ts`; add `PartDef` in `src/engine/parts.ts` if missing.
4. Test: load YAML → `npm run lvs` clean.

Clocker-specific notes: `catalog/extensions/clocker/`.

## Architecture

- **Intent:** YAML
- **Layout IR:** `Circuit` in `compile/layout/types.ts` (solver + LVS)
- **Emit:** `CircuitDoc` for the bredbord desk (`compile/emit/`, hole names `f30` not `30f`)

Do not import Three.js from `src/engine/compile/`.

## Agent skills

### Issue tracker

**GitHub Issues** on [saint-james-fr/hardware-workbench](https://github.com/saint-james-fr/hardware-workbench) (`gh issue …`). See `docs/agents/issue-tracker.md`.

### Triage labels

Five canonical roles (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`) — on local tickets as a `Status:` line. See `docs/agents/triage-labels.md`.

### Domain docs

**Vocabulary:** `GLOSSARY.md`. **Hardware project layout:** `docs/conventions/`. **Which skills when:** `docs/agents/agent-routing.md`. See `docs/agents/domain.md`.