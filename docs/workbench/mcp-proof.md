---
date: 2026-12-18
topic: mcp-proof-status
status: p2.3-write-parity
---

# MCP proof status (bredbord-compile)

## What exists today

| Piece | Location | Status |
| --- | --- | --- |
| stdio MCP server | `scripts/bredbord-mcp.ts` | 5 circuit tools + 17 project workflow tools (read + write, mirrors `hwb` CLI), MCP tool annotations (`readOnlyHint`/`destructiveHint`) |
| Pipeline | `src/engine/compile/pipeline.ts` | Same as CLI |
| Write guard | `src/harness/safe-path.ts` | Centralized sandbox: rejects `..`/absolute paths, checks resolved + symlink containment; repo tools stay under `circuits/` or `agent-out/`; project outputs stay under intended dirs (`reports/`, `circuits/`, `bom/exports/`, `datasheets/`, `orders/`) and never overwrite `hwb.yaml`, `locks/**`, or `eda/manifest.yaml` |
| Project tools | `hwb_*` workflow tools | Writable project workflow; **human-only physical-fact locks are NOT exposed**; BOM revision ids validated before path interpolation in CLI + MCP |
| Resources | `bredbord://agents`, example netlist | Working |
| Dev desk | Circuit library API, workspaces API, project API | Vite plugins; lock/bench mutations require a per-dev-server human-channel token injected into the served app page |
| Audit | `src/harness/audit.ts` | `bredbord audit` refuses to overwrite an archived report unless `--force` or a new `--out reports/...` path; emits `NETLIST_MISSING`, `BOM_REVISION_MISSING`, and `BOM_PROCUREMENT_UNVERIFIED` (draft BOM) findings; accepts `spec.mpn` fallback |

### Tools

**Circuit tools:** `circuits_list`, `circuit_read`, `circuit_write` (sandboxed), `netlist_lvs` (`yaml` or repo-relative `path` under `circuits/`/`agent-out/`), `netlist_compile` (`yaml` or `path`, optional `deskJsonPath`; always spills the CircuitDoc JSON to `deskJsonPath` or `agent-out/<slug>-<stamp>-<rand>.breadboard.json` and returns the path + summary, never the full JSON inline).

- Read-only tools carry `annotations.readOnlyHint: true, destructiveHint: false`; write tools carry `readOnlyHint: false, destructiveHint: true`.
- Failures (path escapes, protected outputs, invalid arguments, LVS error findings, partial unmapped imports without `allowUnmapped`) return MCP `isError: true` with actionable text; `netlist_lvs` returns `structuredContent` (`ok`, `findings`) and `netlist_compile` returns `ok`, `artifact`, part/wire counts, and `lvs` findings.
- `hwb_adapter_kicad_import` parses mapping JSON through `parseImportMapping` (flat ref/part keys or `{ "byRef": {...}, "byPart": {...} }`), reports warnings + unmapped refs in text and JSON, and supports `allowUnmapped` parity with `hwb adapter kicad-import --allow-unmapped`.

**Project read/analyze tools:** `hwb_validate`, `hwb_status`, `hwb_context`, `hwb_prime`, `hwb_bom_diff`, `hwb_schematic_plan`, `hwb_schematic_emit`, `hwb_schematic_explain`, `hwb_adapter_list`.

**Project write/workflow tools:** `hwb_bom_new_revision`, `hwb_bom_export`, `hwb_bom_import`, `hwb_order_attach`, `hwb_bredbord_audit`, `hwb_adapter_kicad_import`, `hwb_datasheet_fetch`, `hwb_project_new`.

Example project calls:

```json
{ "name": "hwb_validate", "arguments": { "projectDir": "~/code/hw/tape-echo" } }
{ "name": "hwb_bom_export", "arguments": { "projectDir": "~/code/hw/tape-echo", "vendor": "digikey" } }
{ "name": "hwb_order_attach", "arguments": { "projectDir": "~/code/hw/tape-echo", "files": ["invoice.pdf"], "vendor": "digikey", "bomRevision": "2026-12-18-d" } }
```

### Automated smoke tests

`tests/mcp-roundtrip.test.ts` spawns `scripts/bredbord-mcp.ts` over stdio and exercises:

1. `initialize` → `tools/list` includes circuit + project tools and read/write annotations
2. `netlist_lvs` inline + by `path` on the tape-echo prototype → `LVS: OK`; `netlist_compile` spills PT2399 + jack defs to `agent-out/` (or explicit `deskJsonPath`) and returns the path + summary; LVS error findings return `isError: true` + structured findings
3. Path traversal / absolute paths / protected outputs return `isError: true` without touching repo files; `hwb_adapter_kicad_import` rejects `hwb.yaml`, `locks/**`, `eda/manifest.yaml`, escapes, and non-`circuits/` output paths
4. `hwb_validate` / `hwb_status` / `hwb_context` on a temp project (and missing-project finding)
5. Write workflow on a temp project: `hwb_bom_new_revision` → `hwb_bom_diff` → `hwb_bom_export` → `hwb_bom_import` → `hwb_order_attach` → `hwb_bredbord_audit` → `hwb_adapter_kicad_import` (warnings/unmapped/`allowUnmapped`/`byPart` mapping) → `hwb_datasheet_fetch` → `hwb_project_new`

Additional hardening tests live in `tests/path-safety.test.ts` (shared resolver, CLI output clobber/escape, revision-id rejection, flag/usage parsing, CLI audit overwrite refusal), `tests/project-api-auth.test.ts` (forged lock/bench requests without the dev-session token → 403; valid token works; app-page token injection), and `tests/harness-cli-parity.test.ts` (audit immutability, draft procurement warning, `spec.mpn` fallback, missing-input findings).

Run with `npm test` (or `npx vitest run tests/mcp-roundtrip.test.ts`).

### Cursor registration (manual, per user/session)

Add to project `.cursor/mcp.json` or user `~/.cursor/mcp.json` (never commit secrets):

```json
{
  "mcpServers": {
    "bredbord-compile": {
      "command": "/Users/maxencerobinet/code/apps/bredbord-compile/node_modules/.bin/tsx",
      "args": [
        "/Users/maxencerobinet/code/apps/bredbord-compile/scripts/bredbord-mcp.ts"
      ],
      "cwd": "/Users/maxencerobinet/code/apps/bredbord-compile"
    }
  }
}
```

Restart Cursor MCP, then smoke-call `circuits_list` and `hwb_status` with `{ "projectDir": "~/code/hw/tape-echo" }`.

### Skills review / template sync

Local project skills under `.cursor/skills/` are the reviewed source: `hardware-workbench`, `hardware-datasheet`, `hardware-pin-bridge`, `hardware-bom-order`, `hardware-eda-sync`, `bredbord-visualization`. Install/review globally by copying/symlinking these folders into `~/.cursor/skills/` (agent does not silently edit global user config). Template `docs/conventions/templates/project/AGENTS.md` lists the current CLI/MCP surface.

### Golden agent loop

See [agent-loop.md](./agent-loop.md): write YAML → `hwb validate` / LVS → compile → open desk URL or project variant → project workflow tools (`bom export/import`, `order attach`, `bredbord audit`, `schematic explain`) → `hwb status` / `hwb context` for handoff.

## MCP vs CLI: write parity with human-only guards

- **Agentic workflow is writable over MCP:** BOM revisions/exports/imports, order attach, audit reports, schematic plan/explain/emit-readiness, KiCad/SKiDL import, datasheet fetch/import, and project scaffolding mirror the `hwb` CLI; both paths call the same harness modules and are covered by stdio tests.
- **Intentionally not writable via MCP:** physical-fact lock/unlock (`locks/*.yaml` human lock UI/API only; agents must never set `locked_by: human`), and validation/gate verdicts stay read-only checks. Human gates (G2 lock, first power) remain human-only.
- **Human-channel token for lock/bench mutations:** the Vite dev server generates a fresh random token per dev-server process and injects `<meta name="hwb-human-token">` only into the served app page (`/app/`). `src/ui/project-client.ts` sends it as `X-HWB-Human-Token` on `PUT /api/projects/:id/lock` and `POST /api/projects/:id/bench`. Forged local curl requests that only set `actor: 'human'` / `by: 'human'` (or a wrong/missing token) receive `403`; read-only `/api/projects` and `/content` endpoints stay unauthenticated for normal dev UX. This is a dev-session same-origin guard, not multi-user auth.
- **No silent side effects:** project tools take explicit `projectDir`; write outputs (BOM exports/reports/circuit import) are constrained inside the project and to their intended dirs; circuit repo writes stay under `circuits/` or `agent-out/`. `bredbord audit` refuses overwrite of an existing report unless `--force` (CLI) / `force: true` (MCP) or an explicit new `--out reports/...`; the CLI rejects malformed BOM revision ids early (`YYYY-MM-DD-<suffix>`).

## What is not proved / still user-side

| Gap | Status |
| --- | --- |
| Registered in the user's daily Cursor `mcp.json` | Docs + snippet provided; user must add/restart Cursor (not auto-edited) |
| Global skills installed under `~/.cursor/skills` | Local reviewed copies exist; user can copy/symlink |
| Read-only vs author profile tiers | Deferred (not coded; brainstorm idea) |
| Human-channel token strength | Dev-only token injected into the served app page; a process that deliberately fetches `/app/` from the local dev server can still read it — not a multi-user auth boundary |
| Full EDA editor MCP proxy inside bredbord-compile | Out of scope; EasyEDA has its own MCP (`EasyEDA-Pro --mcp stdio`) documented in research notes |

## Honest summary

The compile + project MCP server is **real, runnable, write-capable for the agentic workflow, and covered by stdio integration tests** (`tests/mcp-roundtrip.test.ts`). Human-only locks/gates remain outside agent MCP writes; daily Cursor registration/global skill install remain user-side setup steps documented above.
