# URL contracts — single reference (agents)

Every URL the app parses or builds lives in **`src/shared/urls.ts`**. Nothing else should build
URL strings by hand (pages, clients, harness aggregation and the Vite dev plugins all import the
builders/parsers from there). Tests: `tests/urls.test.ts` plus the existing embed/workspace tests.

## Surfaces

| Surface | Entry | Purpose |
| --- | --- | --- |
| Root | `/` | redirects to `/workspace/` (preserves query/hash) — current app entry |
| Workspace SPA | `/workspace/` | project shell and pages (`?page=<id>&project=<id>&variant=<id>`) |
| Desk app | `/app/` | 3D desk + simulator, project/variant bar, circuit library, workspace embed (not the root entry) |
| Desk embed | `/embed/` | standalone desk page used by the phone app; `/embed/?play` = run-only player |
| Schematic embed | `/embed/schematic.html` | standalone schematic viewer |
| Dev APIs | `/api/projects`, `/api/workspace`, `/api/circuits`, `/api/workspaces` | built through `apiUrls` |

Root `/` and `/workspace` redirect to `/workspace/`; `/app` redirects to `/app/` (dev/preview server
via `scripts/vite-surface-routing.ts`, and `index.html` static fallback). The old-fork root
redirect to the bredbord desk is gone. Path matching for the Vite plugins uses `isAppSurfacePath` /
`isWorkspaceSurfacePath` from `src/shared/urls.ts`.

Design-lab mocks under `docs/workbench/mock/*.html` are historical documentation, not app routes:
the dev server 308-redirects them to the matching real `/workspace/` page (e.g.
`project-home.html` → `/workspace/?page=home&project=demo-pedal&variant=prototype-v1`,
`projects.html` → `/workspace/?page=projects`). Tests: `tests/surface-routing.test.ts`.

## Desk app — `/app/`

Built with `deskHref(...)` / `buildDeskUrl(projectId, variantId, embed)` and parsed with
`parseDeskUrl(search, hash)`.

### Persistent query params (kept across rewrites)

| Param | Meaning |
| --- | --- |
| `project=<projectId>` | linked hardware project |
| `variant=<variantId>` | variant inside that project |
| `embed=breadboard\|bench\|<other>` | workspace iframe embed mode (any non-empty value enables embed) |
| `panel=docs` | open the project docs drawer after load |

### One-shot query params (consumed on load, then stripped)

| Param | Meaning |
| --- | --- |
| `circuit=<library path>` | open a circuit from the repo circuit library (`normalizeCircuitQueryPath`) |
| `open=<localCircuitId>` | switch to a circuit kept in this browser |
| `new` | start a new empty circuit |
| `example=<index>` | open a built-in example by index |
| `netlist=<slug>` | load `/circuits/<slug>.yaml` |
| `desk=<slug>` | load `/circuits/<slug>.breadboard.json` |

### Legacy / hash

| Form | Canonical equivalent |
| --- | --- |
| `board=<variantId>` | `variant=<variantId>` (folded by `parseDeskUrl`, removed by `canonicalDeskUrl`) |
| `#debug` | frame-rate readout in the desk corner |

`canonicalDeskUrl(href)` strips one-shot params, folds legacy aliases and drops unknown params,
leaving only persistent state + hash. `updateDeskUrl(href, patch)` patches persistent
project/variant/embed/panel state (used when a project variant loads).

## Embed mode

`embedModeOf(search)` classifies `embed`; `embedClasses(mode)` returns the `<html>` classes
(`embed`, plus `embed-breadboard` / `embed-bench`). `src/embed/mode.ts` re-exports them and owns
the DOM cleanup; `app/index.html` mirrors the same class rules in its pre-paint inline script (keep
in sync with `src/shared/urls.ts`). In embed mode `panel=docs` is stripped by `sanitizeEmbedUrl`
because the workspace owns the chrome.

## Workspace — `/workspace/`

```
/workspace/?page=<id>&project=<projectId>&variant=<variantId>
```

- Pages (`PageId`): `projects`, `kickoff`, `settings`, `home`, `spec`, `bom`, `schematic`,
  `bredbord`, `bench`, `pcb`, `renders`, `history`, `artifacts`.
- `projects`, `kickoff`, `settings` are workspace-level: `project`/`variant` are dropped.
- Project pages require a project; missing/invalid `page` falls back to `home` when a project is
  set, otherwise `projects`.
- `buildWorkspaceHref(page, { project, variant, hash })` / `workspaceRouteHref(route, { hash })`
  build canonical hrefs; `parseWorkspaceRoute`, `routeToSearch`, `routeFromHref`,
  `normalizeWorkspaceRoute` parse/normalize.
- `src/workspace/router.ts` re-exports the pure contract; `src/harness/workspace-data.ts` uses the
  same builders for stage hrefs.

## API + asset builders (`apiUrls`, `assetUrls`)

All path segments and query values are `encodeURIComponent`-encoded:

- Project API: `apiUrls.projects`, `project`, `projectContent`, `projectLock`, `projectBench`.
- Workspace API: `workspaceProject`, `workspaceContent`, `workspaceOverview`, `workspaceSpec`,
  `workspaceBench`, `workspaceBom`, `workspaceBomExport`, `workspaceBomImport`, `workspaceSchematicEmit`, `workspaceOrderAttach`, `workspaceSaveSpec`, `workspaceComments`, `workspaceDocLock`,
  `workspaceDecisions`, `workspaceBenchEvents`, `workspaceReveal`, `workspaceScaffold`,
  `workspaceSettings`.
- Circuit library / agent-out workspaces: `circuits`, `circuitContent`, `circuitNetlist`,
  `circuitDeskJson`, `agentWorkspaces`, `agentWorkspace`.
- Static assets: `assetUrls.picoFirmware(name, base)`.
- `src/workspace/api.ts` exposes `workspaceUrls` as aliases onto `apiUrls`;
  `src/shared/project-links.ts` `projectContentUrl` uses `apiUrls.projectContent`.

## Rules for new code

1. Parse/build through `src/shared/urls.ts`; never concatenate query strings or `/api/...` paths.
2. Add new desk query params to `DeskUrlState`, `parseDeskUrl` and `deskSearch` in one place
   (persistent vs one-shot lists above).
3. Keep legacy aliases in `parseDeskUrl` only; canonical output never emits them.
4. Use `URLSearchParams` for query building (consistent `+` encoding for spaces).
