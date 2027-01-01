# Workspace files, routes & dev API (agents)

The `/app/` frontend is a files-first project shell. Every panel reads the real project
tree, and every human edit mirrors an **agent-editable file** in the project repo. This page is the
machine/agent contract: routes, `/api/workspace/*` endpoints, auth, path safety and file schemas.

## Routes

```
/app/?page=<id>&project=<projectId>&variant=<variantId>
```

Pages: `projects`, `kickoff`, `settings`, `home`, `spec`, `bom`, `schematic`, `bredbord`, `bench`, `pcb`,
`history`, `artifacts`. Deep links are shareable; `project` / `variant` are dropped on
workspace-level pages (`projects`, `kickoff`, `settings`). Canonical route parsing/building lives in
`src/shared/urls.ts` (see [docs/workbench/urls.md](../workbench/urls.md)).

Existing read APIs still serve project summaries/details/content:
`GET /api/projects`, `GET /api/projects/:id`, `GET /api/projects/:id/content?path=...` (same path rules
and content types as the workspace content route).

## Auth & path safety

- Dev server generates a random per-instance workspace token and injects
  `<meta name="hwb-workspace-token" content="…" />` into served `/app/` HTML only.
- **Read endpoints are public.** **Every mutation** requires header:
  `X-HWB-Workspace-Token: <token>` (constant `WORKSPACE_TOKEN_HEADER` in
  `scripts/vite-workspace-api.ts`).
- Missing/wrong token → `403` `{ "error": "…", "code": "WORKSPACE_TOKEN_REQUIRED" }`.
- Errors are always JSON `{ "error": string, "code"?: string }` (`400` bad input/path, `403` auth,
  `404` missing project/doc, `405` wrong method, `409` frozen doc / invalid target / two project folders
  with the same name (`PROJECT_ID_AMBIGUOUS`, which names both), `413` body over 256 MB).
- **Containment:** paths are project-relative, normalized, checked with `path.relative`/symlink
  resolution, and must stay inside the project root. `..`, absolute paths, NUL bytes and symlink
  escapes are rejected. Writes only touch known groups/files:
  `spec/**/*.md`, `notes/notes.md`, `assets/notes/**` (image uploads only), `events/session.jsonl`,
  `events/comments.jsonl`, `events/bench.jsonl`, `decisions/log.jsonl`, `doc-locks.json`. Physical
  `locks/*.yaml` stay human-only via the legacy API/MCP boundary.
- Writes are atomic where relevant (`doc-locks.json` and spec markdown use temp file + rename).
  JSONL appends always end with a newline.

## Endpoints (`/api/workspace/*`)

| Method | Path | Auth | Body / query | Response |
| --- | --- | --- | --- | --- |
| GET | `/api/workspace/projects/:id/content?path=<rel>` | public | project-relative path (known groups + `assets/`, `pcb/`, `visualization/`, `mechanical/`, `hwb.yaml`, `doc-locks.json`) | raw file bytes + content type |
| GET | `/api/workspace/projects/:id/overview?variant=<id>` | public | optional variant | `WorkspaceOverview` (BOM summary scoped to variant; stages/history project-wide) |
| GET | `/api/workspace/projects/:id/spec` | public | — | `SpecWorkspaceView` |
| GET | `/api/workspace/projects/:id/bench` | public | optional variant | `BenchWorkspaceView` (scenarios scoped to the variant + project-wide ones) |
| GET | `/api/workspace/projects/:id/bom?variant=<id>&revision=<id>` | public | optional variant + revision | `BomWorkspaceView` (variant-scoped revision list, selected items/links, diff, exports, orders) |
| POST | `/api/workspace/projects/:id/bom-revision` | token | `{ variant?, reason, from?, revision?, since? }` | creates a BOM revision copied from current/from (`BomRevisionCreateResult`) + `tool.run` event |
| POST | `/api/workspace/projects/:id/variants` | token | `{ id, name?, from?, copyLayout? }` | creates `circuits/<id>.yaml` + `bom/variants/<id>/current.yaml` (`VariantCreateResult`) + `tool.run` event |
| POST | `/api/workspace/projects/:id/bom-export` | token | `{ vendor: "digikey"\|"jlcpcb", revision? }` | exports a vendor CSV directly (`BomExportResultView`) + `tool.run` event |
| POST | `/api/workspace/projects/:id/bom-import` | token | `{ fileName, dataUrl, reason?, revision?, variant? }` | imports an uploaded CSV/TSV/JSON BOM as a new revision in the variant (`BomImportUploadResult`) + `tool.run` event |
| POST | `/api/workspace/projects/:id/schematic-emit` | token | `{ variantId? }` | compiles the variant YAML netlist, draws the schematic and saves `reports/schematic/<variant>-schematic.pdf` (`SchematicEmitResult`) + `workspace schematic emit` tool event (no EDA app involved) |
| POST | `/api/workspace/projects/:id/order-attach` | token | `{ files: [{ name, dataUrl }], vendor, bomRevision, kind?, orderId?, note? }` | attaches uploaded order PDF/CSV files (`OrderAttachUploadResult`) + `tool.run` event |
| GET | `/api/workspace/fs?path=<dir>` | token | optional folder path (`~` expanded; default home) | `{ path, name, parent, home, dirs: [{ name, path }] }` — read-only immediate subfolders for the Settings project-root folder picker (hidden folders skipped; errors `400` `INVALID_PATH`/`NOT_FOUND`/`NOT_A_DIRECTORY`/`UNREADABLE`) |
| GET | `/api/workspace/settings` | public | — | `{ settings, defaults, toolsStatus, envOverride, effectiveRoots }` (`WorkspaceSettings` + detected local toolchain availability/versions) |
| PUT | `/api/workspace/settings` | token | partial `WorkspaceSettings` (fields omitted merge from current) | `{ settings, toolsStatus, envOverride, effectiveRoots }` |
| POST | `/api/workspace/scaffold` | token | `{ dir, name?, adapters?, edaGitPolicy?, verificationMode? }` | `{ id, dir, name }` |
| PUT | `/api/workspace/projects/:id/spec?path=<spec/...md>` | token | `{ path?, content, baseContent?, summary? }` | `{ doc: SpecDocView }`, or 409 `DOC_CHANGED` |
| GET | `/api/workspace/projects/:id/notes` | public | — | `ProjectNotes` (`path`, `content`, `exists`, `updatedAt`) |
| PUT | `/api/workspace/projects/:id/notes` | token | `{ content, baseContent?, summary? }` or `{ append, summary? }` | `ProjectNotes`, or 409 `DOC_CHANGED` (atomic `notes/notes.md` + `doc.edit` session event) |
| POST | `/api/workspace/projects/:id/assets` | token | `{ dataUrl }` | `{ asset: WorkspaceAsset }` (`path`, `url`, `sha256`, `bytes`, `contentType`) |
| POST | `/api/workspace/projects/:id/comments` | token | `{ doc, body, quote?, parent?, images? }` | `{ comment: DocComment }` |
| PUT | `/api/workspace/projects/:id/doc-lock?path=<doc>` | token | `{ locked, note? }` | `{ lock: DocLock, docLocks }` |
| POST | `/api/workspace/projects/:id/decisions` | token | `{ topic, decision, rejected?, refs?, scene?, supersedes?, note? }` | `{ decision: DecisionEntry }` |
| POST | `/api/workspace/projects/:id/bench` | token | `WorkspaceBenchEventInput` (includes optional `images`) | `{ event }` |
| POST | `/api/workspace/projects/:id/reveal` | token | `{ path: "eda/..." \| "pcb/..." }` | reveals the local EDA/PCB file's folder in Finder/Explorer (token-protected dev helper; `{ ok, path }`) |
| POST | `/api/workspace/projects/:id/open` | token | `{ path: "eda/..." \| "pcb/..." }` | launches the EDA/PCB file in its desktop app (EasyEDA Pro / KiCad; token-protected helper; `{ ok, path, opened, app }`; unsupported extensions rejected) |
| DELETE | `/api/workspace/projects/:id` | token | — | moves the project folder to `<root>/.hwb-trash/<id>-<timestamp>` (recoverable on disk; refuses project roots themselves; `{ ok, id, dir, trashedTo }`) |

Shared TypeScript contracts live in `src/shared/workspace-types.ts` (client-safe). Server
aggregation/writes live in `src/harness/workspace/` (common helpers, read models, settings/projects,
UI commands) behind the `src/harness/workspace-data.ts` facade.

### Desk persistence (`/api/desk/*`)

The embedded desk (Bredbord and Bench) autosaves to the project, never to the browser:
`circuits/<variant>.yaml` gets the desk-pinned layout (`placement`, `wires`, `meta.layout: desk`;
the netlist only via **Update netlist from desk**), `circuits/<variant>.desk.json` the whole desk
(tracked), and `.hwb/desk-history/<variant>/` every version (gitignored). Writes need
`X-HWB-Desk-Token` (meta `hwb-desk-token`). Endpoints, rules and version authors:
[docs/workbench/desk-persistence.md](../workbench/desk-persistence.md).

### Read shapes (summary)

- `WorkspaceOverview`: `project` (`ProjectLike`), `variantId`, `stages` (seven rows:
  `kickoff, spec, bom, eda, bredbord, pcb, release` with `state: done|needs|blank`, `latest`,
  `updated`, `href`), `recent` (last 8), `history` (merged decisions/session/tool/bench/docus
  events/locks, newest first), `artifacts` (`updatedAt` from stat, stage, `url` =
  `/api/workspace/projects/:id/content?path=...`, `editable` for unlocked spec markdown), `bom` (variant-scoped current
  revision + parsed version items + versions/exports/orders), `schematic` & `pcb` (from
  the selected variant's `eda/manifest.yaml` scope — `variants.<id>` when present, else top-level),
  `pcbReadiness` (variant-scoped `hwb pcb emit` report), `effectiveEda` (merged `hwb.yaml` defaults
  + `circuits/<variant>.yaml` `meta.eda`: adapters, projectDir, projectName, gitPolicy),
  `docLocks`, `needsYou`.
- Parsed `BomItem` fields: `ref, mpn, description, qty, footprint?, note?` plus optional
  `imageUrl`, `imageAlt`, `datasheetUrl`, `datasheetLabel`, `sourceUrl`, `sourceLabel`, and
  `searchUrl` (vendor search link). Images/datasheets come from the optional BOM asset manifest
  below or datasheet filename fallback; `searchUrl` is derived from the MPN.
- `SpecWorkspaceView`: `docs` (`SpecDocView[]` with first-H1 title, content, stat `updatedAt`,
  `edited` = doc.edit event or doc-lock entry present, `locked`, `lock`), `decisions`, `comments`,
  `docLocks`, `openQuestions` (from `hwb context`).
- `BenchWorkspaceView`: `scenarios` (parsed YAML, malformed files surfaced with `errors` and empty
  `steps`), `events` (all raw `events/bench.jsonl` records), `defaultScenarioId` (latest event's
  known scenario, else first scenario).

### Workspace settings — `.hwb/workspace-settings.json` (gitignored, machine-local)

Edited in **Workspace → Settings** (token-protected `PUT /api/workspace/settings`); missing/invalid fields
fall back to template defaults on read while writes reject invalid values with `400` codes.
`settings` carries:

```json
{
  "adapters": { "schematic": "easyeda-mcp", "pcb": "easyeda-mcp" },
  "edaGitPolicy": "ignore",
  "projectRoots": ["~/hardware-projects", "~/code/micro"],
  "verificationMode": "full-bench",
  "defaultVariantName": "prototype-v1",
  "authorName": "",
  "gateStrictness": "standard",
  "tools": { "pdftotext": "", "easyedaCli": "", "kicadCli": "" },
  "retention": { "deskHistoryMaxVersions": 100, "deskHistoryMaxAgeDays": 90 }
}
```

- **`verificationMode`** (`full-bench` = Mode A | `desk-analysis` = Mode B): applied to new projects as
  the initial `verification.mode` decision in `decisions/log.jsonl` (topic, scene 1, `by: human`,
  `actor` when `authorName` is set, ref `docs/conventions/verification-policy.md`). Per-project override
  on the scaffold request.
- **`defaultVariantName`**: starter netlist written at `circuits/<defaultVariantName>.yaml` on scaffold with its `bom/variants/<defaultVariantName>/current.yaml`
  (empty `parts`/`nets`/`unconnected`, valid to compile/validate) and mentioned in the kickoff prompt.
- **`authorName`**: when non-empty, human workspace writes attach `actor: "<name>"` alongside
  `by: "human"` on session/decision/tool/bench/lock/comments events, `doc-locks.json` entries and comments.
  `by` keeps the `human|agent|tool` role for validation/authority; `actor` records who.
- **`gateStrictness`** (`standard` | `strict`): `strict` makes `hwb validate` treat warnings as errors and
  flags any `status: draft` or `stale` lock as `LOCK_NOT_LOCKED`; `standard` keeps warnings advisory. `--strict`
  overrides the setting for one CLI run.
- **`tools`** (machine-local paths, empty = auto-detect): `pdftotext` (Poppler — used for PDF page
  text/quote hashing and `hwb datasheet extract`, sibling `pdfinfo` preferred when configured),
  `easyedaCli` (EasyEDA Pro executable; `scripts/easyeda-cli.mjs` reads it when `HWB_EASYEDA_CLI` is
  unset), `kicadCli` (PATH + `/Applications` KiCad app bundles). `GET/PUT /api/workspace/settings`
  returns `toolsStatus` (`available`,
  `resolved`, `version`, `detail`) for the Settings page, which pre-fills empty fields with detected
  paths. The Settings UI autosaves every change (no Save button); resetting to template defaults
  requires a second confirming click. A settings file that exists but cannot be read is never
  overwritten: the write answers `409 SETTINGS_UNREADABLE`.
- **`retention`**: desk history pruning limits (`0` = unlimited) applied when a new version is
  recorded: oldest unlabeled versions beyond `maxVersions` or older than `maxAgeDays` are dropped and
  unreferenced objects deleted; newest and named versions are always kept.

### Scaffold

`POST /api/workspace/scaffold` calls `createProject()` from `src/harness/project.ts`.

- `dir` may be absolute, `~/…`, or relative (resolved under the first configured root).
- Roots come from `HWB_PROJECT_ROOTS` (`path.delimiter`-separated), else `projectRoots` in `.hwb/workspace-settings.json` (**Settings → Project roots**), else the default `~/hardware-projects`. Each entry is an absolute or `~/...` folder; a root can be a project folder itself or a folder holding `hwb.yaml` subfolders.
- Target must sit **directly** in a root (not nested, not hidden, and not in a root that is itself a
  project, where it would never be listed) and must not exist or be an empty directory.
- `name` defaults to the target basename; must be kebab-case (`^[a-z0-9][a-z0-9-]*$`).
- Workspace settings apply as defaults (adapters, git policy, `verificationMode`, `defaultVariantName`,
  `authorName`); request fields override adapters/git policy/verification mode per project.
- Scaffold writes the empty `decisions/log.jsonl`, the starter `circuits/<variant>.yaml`, and (workspace
  path) the initial `verification.mode` decision.
- Returns `{ id, dir: <absolute>, name }` (`id` = manifest name = `name`).
- Errors: `400 OUTSIDE_ROOTS` / `INVALID_DIR` / `INVALID_NAME` / `INVALID_VERIFICATION_MODE`,
  `409 TARGET_NOT_EMPTY`, `409 PROJECT_EXISTS` (another project already has that name).

## File contracts

### BOM thumbnails & links — `assets/bom/manifest.yaml` (optional)

Maps BOM items to project-relative part photos and datasheet/source links. Images are served from
the workspace content route (add `assets/` to the project; JPG/PNG/WebP/GIF/SVG content types are
supported). First matching entry wins; unknown/missing files are ignored and the UI falls back to a
component-symbol thumbnail.

```yaml
entries:
  - refs: [A1, U9]                 # exact ref matches (optional)
    prefixes: [R]                  # ref prefix matches (optional, e.g. resistors)
    mpns: [B0505S-1WR3]            # MPN match (optional, normalized contains/exact)
    image: assets/bom/b0505s.jpg   # optional, must stay inside project
    image_alt: B0505S-1WR3 isolated DC-DC converter
    datasheet: datasheets/B0505S-1WR3.pdf   # project-relative PDF or http(s) URL
    datasheet_label: B0505S datasheet
    url: https://www.mornsun-power.com/...  # optional source/product URL
    label: Mornsun B0505S-1WR3
```

If an item has no manifest match, the server still links a `datasheets/**/*.pdf` whose filename
matches its MPN, and every non-empty MPN gets a DigiKey search link.

### Debug scenarios — `reports/debug-scenarios/<id>.yaml` (or `.yml`)

Agent-authored bench procedures. Strict schema (`src/shared/debug-scenarios.ts`); unknown fields,
wrong types or malformed YAML produce structured errors and are **not executed silently** (the API
returns the scenario with `errors: string[]` and `steps: []`).

```yaml
id: j2-right-output              # required slug (letters, digits, . _ -)
title: Right output missing — J2 tip open   # required
created_by: agent                # required (e.g. agent | human)
goal: Find why the right output is silent without changing the layout.   # optional
variant: prototype-v1            # optional variant id; scopes the scenario to that variant
selection: [J2, U4]              # optional string[] (desk selection hint)
steps:                           # required, non-empty
  - step: 2                      # required integer or non-empty string
    title: Check J2 tip continuity   # required
    explain: An open jack tip is a common cause of missing right output.  # optional
    detail: Probe J2 tip to GND.     # optional
    refs: [J2, U4]                   # optional string[]
    probes:                          # optional; red and/or black required if present
      red: { ref: J2, pin: tip }     # {ref, pin?, hole?}
      black: { ref: GND }            # or { net: GND } or { hole: f30 }
    instrument:                      # optional; multimeter guidance on the 3D desk
      kind: multimeter               # currently only multimeter
      mode: cont                     # off | dcv | acv | hz | ohm | diode | cont | ma | a
    expected: beep / < 50 Ω          # optional human-readable expected result
    expect: { max: 1, unit: ohm }    # optional numeric range (validation/cross-check/suggestions)
    answer: pass-fail                # optional pass-fail | number | text
```

`instrument.mode` selects the desk multimeter dial position; the 3D bridge ensures a meter exists
(auto-placing one if needed), sets its dial, highlights the matching jack (V Ω / mA / 10 A) plus
COM, and **auto-wires real temporary leads** from those jacks to the resolved physical probe holes
(red to the mode jack, black to COM). The leads are real wires in the live circuit/simulation but
carry a `benchAuto` flag and are stripped from autosave/file export/workspace, and removed when the
step changes or focus clears. Power/running is chosen by measurement kind:
- `dcv`, `acv`, `hz` → circuit ON and running (parallel probes);
- `ohm`, `diode`, `cont` → circuit OFF (meter's own test source, parallel probes);
- `ma`, `a` → safety fallback: meter dial set but leads NOT auto-wired in parallel (series insertion
  is required; the UI shows a series-wiring note);
- `off` → no wiring/power change.
The bridge also posts live `hwb:meter-reading` values so Bench shows the simulated reading beside the
human reading. Steps without `instrument` behave as before. Probe targets stay logical (`U9` pin 2);
the desk resolves a physical accessible hole when the target is a board hole under a component body
or already filled by a pin/lead (same-strip electrically equivalent hole, nearest free one), and
reports the placement in `hwb:focus-applied.probes` so the sidebar can show where to actually touch.
Off-board terminals and already-free exposed holes are unchanged.

Probe point shapes (no mixing `net` with `ref`/`pin`/`hole`; no unknown keys):

- `{ ref: <string>, pin?: <string|int>, hole?: <string> }`
- `{ hole: <string> }` (exact hole target)
- `{ net: <string> }`

Bench checklists live **only** in `reports/debug-scenarios/<id>.yaml` — legacy
`reports/bench-checklist-*.md` files are no longer read or validated (remove them during
migration). `expect` is validated against `instrument.mode` (see
[bench-checklist.md](./bench-checklist.md)).

**Variant scope:** a scenario with `variant: <id>` is listed on Bench only while that variant is
active (`GET .../bench?variant=<id>`; the Bench page passes it).
Scenarios without `variant` are project-wide and listed under every variant. Results still merge by
scenario `id` only.

**Result merge:** `events/bench.jsonl` records with `scenario === scenario.id` merge into that
scenario's steps (matched by `String(step)`); records **without `scenario`** match no scenario and
are ignored by the Bench views/validators. Latest event by `ts` (append order on ties) wins
`status`/`lastEvent`.

### Doc freeze — `doc-locks.json` (project root)

Logical document freeze for the workspace; **distinct** from physical-fact locks in
`locks/*.yaml` (human/PO gate). Atomic write.

```json
{
  "version": 1,
  "locks": {
    "spec/goals.md": {
      "locked": true,
      "by": "human",
      "at": "2026-12-19T01:00:00Z",
      "note": "approved for review"
    }
  }
}
```

- `PUT .../doc-lock` writes `{ locked, by: "human", at: ISO, note? }`; unlocking keeps the entry
  with `locked: false` (audit timestamp). `path` must be an existing readable project doc.
- Editing a spec doc whose entry has `locked: true` → `409 DOC_FROZEN` and no file write.
- Agents are held to the same rule: `hwb_project_file_write` refuses a frozen doc with `DOC_FROZEN`. The agent asks the
  user to unfreeze it or to allow the edit, and repeats the call with the user's words in `frozenApproval`
  (`--frozen-approval`), which the tool event keeps.

### Project notes — `notes/notes.md`

One persistent project notebook (plain markdown, agent-readable, git-tracked). `GET .../notes`
reads it (missing file reads as `{ content: "", exists: false }`); `PUT .../notes` writes it
atomically and appends a validate-compatible `doc.edit` event to `events/session.jsonl` (path
`notes/notes.md`, optional `summary`) unless the content is unchanged. The workspace Notes side
panel (`src/workspace/notes-panel.ts`) renders a safe markdown preview, edits markdown as rendered
rich text (and serializes it back to plain markdown), and
appends dated `## <UTC timestamp> · human` blocks from its composer.

Agents write the same files directly, so a save must not remove their text: `append` adds one note after
whatever the file holds at that moment, and `baseContent` (the text the page showed) makes the server answer
409 `DOC_CHANGED` when the file holds another one. The page then keeps the draft, shows that the file changed,
and the next save replaces it. Spec saves work the same way.

Images embedded in `notes/notes.md` and `spec/*.md` use project-relative markdown image syntax
resolved relative to the markdown file, e.g. `![scope trace](../assets/notes/7c1e9a4b2d10.png)`.
The safe markdown renderer only renders `assets/` raster image paths; other targets stay plain
missing-image text.

### Image assets — `assets/notes/<sha256-16>.<png|jpg|webp|gif>`

`POST .../assets` takes `{ "dataUrl": "data:image/png;base64,…" }` from a pasted/dropped/picked
image. The server enforces PNG/JPEG/WebP/GIF only (magic-byte sniff; SVG/HTML and mismatched bytes
are rejected), a 10 MB limit, and content-addressed storage under `assets/notes/` using the first
16 hex chars of SHA-256 (re-uploading the same image dedupes). The existing content routes serve
assets with image content types and `X-Content-Type-Options: nosniff` (the project content route
allows `assets/`; the workspace content route includes `assets`, `notes`, `visualization` and `mechanical` groups).

`assets/notes/*` files are indexed as artifacts (`group: "notes"`, `kind: "image"`). Agents can
read them directly from the project folder; the workspace UI uses `api.contentUrl(projectId, path)`
to display them.

### Spec edits — `PUT .../spec?path=spec/**/*.md`

Only `spec/**/*.md` paths are editable. Writes the markdown file atomically, then appends to
`events/session.jsonl` (validate-compatible: required `ts`, `kind`, `body`; extra fields tolerated):

```json
{"ts":"2026-12-19T03:00:00Z","kind":"doc.edit","scene":1,"by":"human","body":"tighten goals","path":"spec/goals.md","summary":"tighten goals"}
```

`summary` (or `body` fallback `Edited <path>`) is human-readable; `path` is project-relative.
Human workspace writes include `actor: "<authorName>"` when **Settings → Author name** is set
(`doc-locks.json` entries, comments, decisions, bench results, notes/spec `doc.edit`, tool events and
lock events carry the same optional `actor`; `by` stays `human|agent|tool`).

### Comments — `events/comments.jsonl`

Append-only JSONL; `POST .../comments` requires `doc` to exist in the project (readable docs
groups or `hwb.yaml`). `by` is `human` for workspace writes; agents may append `agent` rows
directly:

```json
{"id":"<uuid>","ts":"2026-12-19T04:00:00Z","by":"human","doc":"spec/goals.md","quote":"original","body":"needs a value","parent":"c0"}
```

Only `id`, `ts`, `by`, `doc`, `body` are required when reading; `quote` and `parent` are optional.
`images` is an optional `string[]` of existing project image paths (`assets/...` raster only, max
12) attached from the comment composer (paste/drop/attach); invalid or missing paths are rejected
with `400 INVALID_IMAGE_PATH`.

### Decisions — `decisions/log.jsonl`

Append-only JSONL, validate-compatible (`ts`, `kind`, `topic`, `decision` required; `scene` 1–7;
`by` `human|agent|tool`). Workspace append (`POST .../decisions`):

```json
{"ts":"2026-12-19T06:00:00Z","kind":"decision","scene":1,"by":"human","topic":"spec.goals","decision":"Keep it simple","rejected":["complex"],"refs":["spec/goals.md"],"supersedes":"spec.goals@1","note":"reviewed"}
```

`scene` defaults to `1`; `rejected`/`refs` are string arrays; empty values are omitted.

### Bench results — `events/bench.jsonl`

Append-only JSONL, validate-compatible with the existing bench stream (`ts`, `kind`, `step`,
`result` required; `step` integer or non-empty string; `result` `pass|fail|skip`; `scene` 1–7;
`by` `human|agent|tool`). Workspace append (`POST .../bench`) writes:

```json
{"ts":"2026-12-19T07:00:00Z","kind":"bench.step","scene":5,"by":"human","step":"check-net","result":"pass","scenario":"j2","measurement":{"ohms":0.2},"probes":{"red":{"net":"AUDIO_R"},"black":{"ref":"GND"}},"selection":["J2","AUDIO_R"],"note":"continuity restored"}
```

Optional fields: `scenario` (non-empty string — required for a result to belong to a scenario),
`probes` (object/array), `selection` (string[]),
`measurement` (object), `note` (non-empty string), `images` (string[] of existing project image
paths under `assets/`, raster only, max 12; shown in Bench step history and included in diagnosis
briefs). `hwb validate` and
`docs/conventions/jsonl-events.md` tolerate the extra `scenario`/`probes` keys (schemas do not set
`additionalProperties: false`). The `/app` Bench page keeps
string step IDs intact and scope results by `scenario`.

## Agent edit recipes

- Edit a spec directly: first check `doc-locks.json`; never edit a doc with `locked: true` unless the user allowed
  that edit. Write `spec/<file>.md`, then append the `doc.edit` event above so the
  workspace shows it as edited.
- Edit the project notebook: write `notes/notes.md` directly (relative image links like
  `../assets/notes/<file>.png`), then append a `doc.edit` event for `notes/notes.md` if needed.
- Reference pasted images from agent-authored notes/comments/bench events using their existing
  `assets/notes/<hash>.<ext>` paths; upload new images through the UI or reuse content-addressed
  files under `assets/notes/`.
- Freeze/unfreeze a doc from a human: `PUT .../doc-lock?path=...` with `{ "locked": true }`. An agent does not
  edit `doc-locks.json` unless the user asks it to.
- Author a debug procedure: add `reports/debug-scenarios/<id>.yaml`; validate locally with
  `parseDebugScenarioYaml` (tests: `tests/debug-scenarios.test.ts`).
- After workspace writes, run `npm run hwb -- validate <project>`; workspace mutations never write
  outside the documented files.
