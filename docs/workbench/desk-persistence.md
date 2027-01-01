# Desk persistence and version history

Status: implemented 2026-12-18 (plan: “Desk persistence: one file-backed truth, autosave + history, agent-safe”).

The desk keeps nothing in the browser. A project variant's desk **is** the project's files, autosaved
as you work, and every change, whoever made it, is a version you can look at and restore — like a
Google Doc.

## Files (per variant)

| File | Holds | Who writes it | Git |
| --- | --- | --- | --- |
| `circuits/<variant>.yaml` | Netlist (`parts`, `nets`, `unconnected`) + desk-pinned layout (`placement`, `wires`, `meta.desk.boards`, `parts.<ref>.offBoard`, `meta.layout: desk`) | Agents (netlist), the desk (layout only) | tracked |
| `circuits/<variant>.desk.json` | Desk sidecar: the whole desk document + `yamlHash` of the YAML it matches + `yamlParts` | The desk | tracked |
| `.hwb/desk-history/<variant>/index.jsonl` | One line per version `{id, ts, author, yamlHash, sidecarHash, summary, label?, message?, restoredFrom?, clientId?}` | Dev server, `hwb desk`, MCP | ignored |
| `.hwb/desk-history/<variant>/objects/<sha256>` | Content-addressed YAML texts and sidecar JSONs (stored once) | same | ignored |

The YAML stays the electrical truth: `npm run lvs`, `hwb context`, MCP `netlist_lvs`, schematic/PCB
adapters read the human's real wiring from it with no changes. The sidecar holds what YAML can't say
(wire colours and bends, notes, probes, knob/switch states, EEPROM/firmware/code, bench instruments,
desk-only parts); it is exact when its `yamlHash` matches the YAML, otherwise the desk recompiles the
YAML and carries those details over by stable keys (part ref, a wire's two holes).

## Rules

- **Desk autosave changes layout only.** The server refuses (422 `INTENT_CHANGED`) a desk save that
  changes `parts` (except `offBoard`), `nets` or `unconnected`. The netlist changes only through
  **Update netlist from desk** (explicit button; rebuilds `nets` from the saved geometry keeping
  names, writes desk values, removes parts deleted on the desk).
- **Topology drift is shown, not silently applied.** On open and after every edit the desk runs LVS on the
  wiring on screen (`checkDesk`) and shows “N differences with netlist” (moved-to-another-net wires,
  removed/desk-only parts, changed values, layout the YAML can't express).
- **Agents edit the netlist; the human's layout survives.** Loading a `meta.layout: desk` file
  reconciles instead of failing: placed parts never move, new parts are placed around them
  (`solveIncremental`), unjoined nets are routed, wires to vanished terminals or wires that now short
  two declared nets are dropped and reported (`Circuit.reconciled`). Hand-authored pinned files
  (no `meta.layout: desk`) keep the old strict behaviour.
- **LVS never repairs first.** `npm run lvs`, `hwb circuit lvs` and MCP `netlist_lvs` check a desk-pinned
  file exactly as written, like the desk badge: a wire that shorts two nets or a missing wire is an error.
  If a new part has no placement yet, they check the reconciled layout, list each repair as
  `layout-reconciled`, and still report every written short.
- **Destructive rewrites are guarded.** MCP `circuit_write` refuses to drop `placement`/`wires` of a
  desk-pinned file unless `layoutReset: true`.
- **Concurrency.** Saves carry `baseHash`; a changed file returns 409, the desk takes in the other
  change (their netlist, this desk's layout) and saves again. Bredbord and Bench iframes converge
  through SSE, and a desk that reconnects reads the files again. What the YAML doesn't say (parts added
  on the desk, values changed there) is kept when the YAML changes under it. Two programs never write one
  history index at the same time (file lock).
- **Nothing unsaved is dropped silently.** After a failed save the page asks before you leave. When the
  server restarted, the desk takes the new token by itself and saves again. A save that fails is retried,
  and the status pill says why it failed.
- **Retention.** Workspace Settings → History retention (`retention.deskHistoryMaxVersions` default
  100, `retention.deskHistoryMaxAgeDays` default 90; `0` disables a limit) prunes oldest unlabeled
  versions when a version is recorded and deletes unreferenced objects; the newest and named versions
  are never pruned. Limits apply from the dev server, CLI `hwb desk`, and MCP `hwb_desk_commit`.

## Versions (Google-Docs style)

| Author | When |
| --- | --- |
| `human` | Desk autosave (~0.7 s after an edit). Saves of one open desk within 30 s fold into one version unless it is named. |
| `agent` | `hwb desk commit --variant <id> --message "…"` or MCP `hwb_desk_commit` (re-attributes the matching `external` version). |
| `external` | The file changed outside the desk (editor, agent shell); noticed by the dev-server watcher or on the next read. |
| `restore` | A past version put back; nothing is deleted. |

Desk UI: a pill at the bottom left (Saved to project / Saving… / Offline / differences with netlist)
and **History**: versions grouped by day with author, summary and name; click to preview read-only
(the circuit and its undo history are untouched), **Restore this version**, **Name this version**.
An outside change arrives live as one undoable step: **Ctrl+Z (⌘Z on macOS) undoes an agent's change**, writing its
previous netlist back.

## API (dev server, `scripts/vite-desk-api.ts`)

Reads are public; writes need `X-HWB-Desk-Token` (meta `hwb-desk-token`, injected into `/desk/` and
`/app/`). URL builders: `apiUrls.desk*` in `src/shared/urls.ts`.

| Method | Path | Does |
| --- | --- | --- |
| GET | `/api/desk/:project/:variant` | `DeskState` (YAML, hash, fresh or stale sidecar, head version) |
| PUT | `/api/desk/:project/:variant` | Save `{yaml, doc, baseHash, allowIntent?, clientId?}` → `{yamlHash, version}`; 409 / 422 |
| GET | `/api/desk/:project/:variant/events` | SSE `{type:'changed', yamlHash, version, clientId?}` |
| GET | `/api/desk/:project/:variant/versions` | Newest first |
| GET | `/api/desk/:project/:variant/versions/:id` | `{version, yaml, doc}` |
| POST | `/api/desk/:project/:variant/versions/:id/restore` | New `restore` version |
| PUT | `/api/desk/:project/:variant/versions/:id/label` | `{label}` (empty removes) |

## Code map

- Engine (no Three.js): `src/engine/compile/emit/yaml-layout.ts` (desk → YAML layout, surgical
  patch, drift, netlist-from-desk), `src/engine/compile/solve/index.ts` (`solveIncremental`),
  `src/engine/compile/intent/load.ts` (reconcile, `loadPinnedGeometry`).
- Harness: `src/harness/desk-state.ts` (state, save guards, history store), `hwb desk …`,
  MCP `hwb_desk_history` / `hwb_desk_commit`, `hwb validate` → `DESK_SIDECAR_STALE`.
- Desk: `src/app/store.ts` (no localStorage; `adopt`, `peek`), `src/app/desk-sync.ts`,
  `src/app/desk-overlay.ts`, `src/ui/desk-sync-ui.ts`.
- Removed: the browser circuit library (`src/app/circuits.ts`, `pictures.ts`, `src/ui/save-note.ts`,
  My circuits, localStorage autosave). A non-project desk (new, example, file, library) is a scratch
  circuit until saved to a file. UI preferences still use localStorage (`src/ui/settings.ts`).

## Known limits

- A DIP flipped on the desk can't be expressed by a YAML anchor; it stays exact in the sidecar and
  is listed as “Desk only” drift.
- Parts added from the desk palette can't be written to `parts` yet (no reverse type mapping); they
  live in the sidecar and show as drift.
- Version history is local to the machine (`.hwb/` is gitignored); commits remain the shared record.
- The preview-build “Export to workspace” browser mirror (`src/ui/agent-workspaces.ts`) is unchanged:
  it is an export, not circuit persistence.
