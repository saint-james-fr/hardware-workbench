---
date: 2026-12-22
status: implemented
audience: agents + PO
---

# Workspace page-load performance

Real-project profiling (clocker 494 MB / 7,248 files, dub-multi-fx 379 MB / 1,083 files, step-sequencer)
in an isolated `perf/workspace-page-load` worktree found the visualizer's workspace pages waiting on
server-side full-project validation and duplicated requests, not on rendering.

## Measured before (production server + headless Chrome, cold workspace route)

| Page (clocker) | Ready time | Main API cost |
| --- | --- | --- |
| Home | 13.1 s | `/api/projects/clocker` 4.4 s + overview fetched **twice** (4.3 s + 4.3 s) |
| Spec | 13.1 s | detail 4.5 s + overview 4.3 s + spec 4.2 s |
| BOM | 17.5 s | detail 4.5 s + overview ×2 + BOM (four serialized 4.3 s reads) |
| PCB / Renders / History | 13.1–13.6 s | detail + duplicate overview |
| Bench | 8.9 s | detail 4.4 s + overview 4.4 s |

Root causes:

- `projectDetail()` and `readSpecWorkspace()` ran `buildContext()` → `validateProject()` on every
  workspace request. On clocker that spawned `pdftotext` for normalized-datasheet quotes twice per
  call (~4.4 s total), sync-blocking the whole server event loop.
- The shell and the page each fetched `overview`; every route re-fetched `/api/projects` and
  `fetchProject` was awaited before the page started.
- `findProject()` re-scanned every project root (YAML parses, lock checks) on every API call.
- YAML files (`hwb.yaml`, BOM, manifest, circuit meta) were re-parsed on every overview request.
- `/api/workspace/settings` spawned toolchain probes (SKiDL Python import, pdftotext, KiCad) on
  every call (~0.5–0.7 s).
- The workspace main JS chunk (560 KB / 181 KB gzip) pulled Tiptap/ProseMirror through the eagerly
  imported notes panel, even though notes are closed on most pages.

## Changes

- **Light UI project detail** (`projectDetail(summary, { light: true })`): workspace/desk endpoints
  return docs + open questions + decisions + manifest without running full validation. Full
  `projectDetail()`/`buildContext()` remain for CLI/MCP. `readSpecWorkspace` reads open questions
  directly from `events/session.jsonl`.
- **Stat-keyed caches**: project discovery summaries (`project-registry`), file text/YAML/JSONL
  reads (`file-cache.ts`), render/PDF hashes, PDF page text (`pdftotext`), and tool detection
  (20 s TTL + background warm at server start). Every cache validates `size + mtimeNs + ctimeNs`,
  so files remain the source of truth.
- **Shared overview request**: the shell owns one in-flight overview request per route; pages call
  `ctx.loadOverview()` (falling back to `api.overview` in tests) instead of issuing a second fetch.
  Shell stops re-fetching `/api/projects` on every route change; mutations pass `fresh` to bypass
  the shared promise.
- **HTTP caching**: project content endpoints (`/api/workspace/.../content`, `/api/projects/.../content`)
  send `ETag` + `Last-Modified` + `Cache-Control: private, no-cache` and answer `If-None-Match`
  with `304` before reading the file body.
- **Smaller initial bundle**: `notes-panel` (and the Tiptap markdown editor it carries) is
  dynamically imported on first notes use; spec page loads the editor chunk only when opened.
- **Validation hygiene**: `buildContext()`'s normalized-datasheet metadata listing skips quote
  re-verification (`verifyQuotes: false`); `pdftotext` page text is cached; existing
  `listNormalizedDatasheets`/`hwb validate` behavior is unchanged by default.

## Measured after

| Page (clocker, cold route) | Ready time |
| --- | --- |
| Home | 150 ms |
| Spec | 203 ms |
| BOM | 172 ms |
| Schematic | 145 ms |
| PCB | 145 ms |
| Renders | 153 ms |
| History | 143 ms |
| Artifacts | 177 ms |
| Bench | 152 ms |

SPA navigation (clocker, cached shell): 41–59 ms for Home/BOM/PCB/Renders/History/Artifacts,
83 ms for Schematic (PDF metadata + frame), 108 ms for Spec (rich-editor chunk).

dub-multi-fx cold: 154–245 ms; step-sequencer cold: 103–182 ms. Workspace-level pages:
Projects 187 ms (first cold discovery; 4 ms warm API), Settings 104 ms, New project 127 ms.

Warm server reads (clocker): `findProject` 2.3 ms, light detail 6 ms, overview 14 ms, spec 0.7 ms,
BOM 19 ms, bench 2.6 ms, settings 0.7 ms; PDF ETag revalidation `304` in 4 ms.

Workspace main bundle: **48 KB (16 KB gzip)** from 560 KB (181 KB gzip); Tiptap/editor chunk
(515 KB) is on demand. Existing heavy 3D desk iframe (`/app/`, Three.js) keeps its own loader;
its project API calls now finish in ~5–15 ms instead of ~4.3 s.

## Notes / limits

- `hwb validate` still spawns `pdftotext` for normalized quote checks (expected; page text is now
  cached per process so repeat validation in the server is instant). `hwb context` no longer
  validates the same normalized sheets twice.
- Browser measurements in the worktree used headless Chrome; WebGL software rendering makes the
  3D embed boot slower than a hardware GPU, so desk iframe numbers are not used as load budgets.
- Tests cover cache invalidation on circuit changes, light UI context, ETag `304` revalidation,
  and the lazy notes-panel wiring.
