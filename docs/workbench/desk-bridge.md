# Desk embed + bridge — agent reference

The 3D desk (`/desk/`) can be embedded by the workspace as a same-origin iframe. In
embed mode it drops the app's own file/project chrome, exposes `window.hwbDesk`, and talks to the
parent workspace with a validated `postMessage` protocol. Focus and probe targets are drawn as real
Three.js scene objects (`DebugOverlay`) — there are no HTML spot circles over the canvas.

---

## 1. Embed URL + classes

```
/desk/?project=<projectId>&variant=<variantId>&embed=breadboard
/desk/?project=<projectId>&variant=<variantId>&embed=bench
```

- `embed=breadboard` / `embed=bench`: embed mode with a surface sub-class.
- Any other non-empty `embed` value (e.g. `embed=1`): embed mode, no surface sub-class.
- No `embed` param: normal app behaviour (unchanged).

Before first paint, `desk/index.html`'s inline script adds classes to `<html>`:

| Class | Meaning |
| --- | --- |
| `embed` | Embed mode is on; non-desk chrome is hidden. |
| `embed-breadboard` | Breadboard page surface (pure desk). |
| `embed-bench` | Bench / debug page surface. |

URL parsing/builders live in `src/shared/urls.ts` (see [urls.md](./urls.md)); `src/embed/mode.ts`
re-exports `embedModeOf`/`embedClasses`, owns `applyEmbedClasses`/DOM cleanup, and strips
`?panel=docs` in embed mode so the app docs drawer never opens over the workspace.

### What embed mode hides (PO chrome cleanup)

CSS: `src/embed/embed.css` (imported by `src/main.ts`). DOM cleanup + a11y disabling: `cleanupEmbedChrome()`
called from `src/boot.ts` (and again after the project loads).

- `#home` (logo, link to the application)
- `.bar1 .name` (circuit name input block)
- `#proj-ctx` (app project ▸ variant context bar, Docs and Bench buttons)
- `#lvs-status` (in-desk Compile / LVS pill: workspace pages render their own next to fullscreen)
- `#docs-drawer`, `#bench-panel`, `#docs-btn`, `#bench-btn`
- `#empty` (app empty-state helper mentioning import/library)
- Main menu entries: `[data-file="new"]`, `[data-file="open"]`, `[data-file="import-yaml"]`,
  `[data-file="add"]`, `[data-file="save"]`, `[data-file="workspace-save"]`,
  `[data-workspaces]` / `#workspaces-sub`, `[data-circuit-library]` / `#circuit-library-sub`
- Menu separators (`#menu-main > .msep`)

Kept: desk tools (Wire/colour/Note/Snap/Lock/Undo/Redo/Code), parts panel (folded by default in embed
mode; the edge handle opens it), selection card/inspector,
probes/dock/run/Power/Pause/Step controls, camera controls, notes, **Settings** and **Shortcuts**
(the only main-menu entries in embed mode). Ctrl/Cmd+S and Ctrl/Cmd+O file shortcuts are blocked in
embed mode (`guardEmbedFileShortcuts`) because the workspace owns files.

Fullscreen is handled by the workspace wrapper around the iframe, not by the app. The app canvas
resizes via the existing `ResizeObserver` on `.desk`, so iframe/fullscreen container changes
redraw the 3D view at the new size; `html.embed .app` removes the app's `min-width: 760px`.

---

## 2. `window.hwbDesk` (agent / devtools / same-window API)

`src/embed/bridge.ts`, installed from `src/boot.ts` after `UI` exists and exposed as
`window.hwbDesk`. Also available from the console via `window.bb.hwbDesk` / `window.bb.debugOverlay`.
Methods return `{ ok: boolean; queued?: boolean; error?: string }` unless noted.

```ts
type DeskActionResult = { ok: boolean; queued?: boolean; error?: string };

interface HwbDeskApi {
  focus(focus: DeskFocus): DeskActionResult;
  clear(): DeskActionResult;
  frame(ref?: string): DeskActionResult;
  frameInstrument(): DeskActionResult;
  selectPart(ref: string): DeskActionResult;
  getState(): DeskState;
  onSelection(callback: (selection: DeskSelection) => void): () => void;
}
```

- `focus(focus)` — validate with `isDeskFocus`; apply part/probes/clear focus (see §4). If the app
  or its circuit is not loaded yet (`state.ready === false` or the doc has no parts yet), the last
  focus is queued and retried when ready / when the doc has parts (`store.subscribe`). Returns
  `{ ok: true, queued: true }` while queued.
- `clear()` — clears queued focus, removes debug overlay geometry, removes temporary Bench leads,
  restores the pre-Bench power/paused baseline, deselects the desk, clears focus state, sends
  `hwb:focus-applied` with `{ kind: 'clear' }`.
- `frame(ref?)` — frames a part ref (`sync.partBounds`), the current focus box (highlighted part(s)
  or tight probe points), or `sync.boardsBox()` when nothing is focused; calls `view.fit(box, true)`
  and invalidates. Probe focus frames the probe points themselves (camera centers on the point to
  touch). Unknown ref returns `{ ok: false, error }` and posts `hwb:error`.
- `frameInstrument()` — frames the desk multimeter's bounds; returns an error if no meter exists yet.
- `selectPart(ref)` — resolves a part by YAML/desk ref and calls `tools.select({ kind: 'part', id })`;
  selection sync posts `hwb:selection`. Unknown ref posts `hwb:error`.
- `getState(): DeskState` — snapshot: `ready`, `projectId`, `variantId`, `embed`, `selection`
  (`refs`, `nets`, `holes`, `summary`), `focus`, `partRefs` (all part refs in the current doc),
  `probePlacements` (resolved physical probe point per logical probe role).
- `onSelection(callback)` — invokes `callback(selection)` whenever the computed selection changes;
  returns an unsubscribe function.

URL params are read from `location.search`: `project`, `variant` (falls back to legacy `board`),
and `embed`.

---

## 3. `postMessage` protocol

Shared types/validators live in `src/shared/desk-bridge.ts`. Messages are validated with
`isWorkspaceToDeskMessage` / `isDeskToWorkspaceMessage`. The desk accepts messages only when
`event.origin === location.origin` and `event.source` is `window.parent` or `window`; replies are
sent to `window.parent` with `location.origin` as target origin. No message writes files.

### Workspace → desk

```ts
{ type: 'hwb:focus', focus: DeskFocus }
{ type: 'hwb:clear' }
{ type: 'hwb:frame', ref?: string }
{ type: 'hwb:frame-instrument' }
{ type: 'hwb:controls'; right: number; top: number }
{ type: 'hwb:show-lvs' }
{ type: 'hwb:ping' }
```

### Desk → workspace

```ts
{ type: 'hwb:ready', projectId: string | null, variantId: string | null }
{ type: 'hwb:selection', selection: { refs: string[]; nets: string[]; holes: string[]; summary?: string } }
{ type: 'hwb:focus-applied', focus: DeskFocus; probes?: DeskProbePlacement[] }
{
  type: 'hwb:instrument-applied';
  instrument: DeskInstrument;
  meterId: string;
  created: boolean;
  wiredRoles?: Array<'red' | 'black'>;
  powerAction?: 'on' | 'off' | 'unchanged';
  circuitOn?: boolean;
  paused?: boolean;
  note?: string | null;
}
{ type: 'hwb:meter-reading'; reading: DeskMeterReading }
{ type: 'hwb:lvs'; status: LvsStatus | null }
{ type: 'hwb:error', message: string }
```

- `hwb:controls` tells the embedded desk where the workspace desk controls end (`right`/`top` in
  the iframe's viewport). In a framed embed (`html.embed.embed-framed`) the top bar starts after
  `right`, or under those controls when the frame is 560px wide or less. The saved/History pill is at
  the bottom right, keeping the bottom-left free for the Bench desk status; standalone `/desk/` and
  unframed embed tabs keep it at the bottom-left.
- `hwb:lvs` carries the latest Compile / LVS outcome (`{ ok, errors, warnings, findings }`; `null`
  when the desk is showing a scratch/desk circuit with no netlist check). It is sent on ready, as a
  reply to `hwb:ping`, and whenever the desk's status changes. The Breadboard and Bench pages
  show it as a pill next to the Fullscreen control: green check when `ok`, red error count (or
  amber warning count) otherwise. The standalone desk shows the same pill in bar1 (`#lvs-status`).
- `hwb:show-lvs` opens or closes the wiring check list inside the desk (`src/ui/compile-lvs.ts`); the
  pages send it when the pill is clicked. Picking a finding lights its wires and pins, fades the rest
  and moves the camera to it (`src/app/lvs-focus.ts`). The list stays open while the board is edited
  and is checked again after each change.

- `hwb:ready` is sent once the app's circuit/project is loaded and shaders are warmed up, and
  immediately as the reply to `hwb:ping` (the `window.hwbDesk.getState().ready` flag is the truth
  for actual readiness; focus before load is queued).
- `hwb:selection` is sent when the desk selection context changes (and once on ready). It is built
  with `benchSelectionContext(store.doc, picks)` from `src/ui/bench-context.ts`; picks are
  `tools.group` when grouped, else `tools.selection`. It also refreshes after doc changes via
  `store.subscribe` when the computed context changed.
- `hwb:focus-applied` is sent after successful focus/clear. Probe focus also includes
  `probes?: DeskProbePlacement[]` (`role`, `targetLabel`, `targetHole`, `probeHole`, `adjusted`,
  `reason`) from the physical placement resolver; `hwbDesk.getState().probePlacements` exposes the
  same list. On an invalid/unresolvable focus the overlay and focus state are cleared, `hwb:error` is
  sent, and no uncaught exception escapes.
- The desk also listens for selection changes through the minimal public
  `Tools.onSelectionChange(fn)` listener added in `src/app/tools/tools.ts`.

Example from a same-origin parent or Playwright:

```ts
iframe.contentWindow?.postMessage(
  { type: 'hwb:focus', focus: { kind: 'probes', red: { ref: 'J2', pin: 'tip' }, black: { ref: 'GND' } } },
  location.origin,
);
// Or reflect into the iframe context:
await frame.evaluate(() => window.hwbDesk.focus({ kind: 'part', ref: 'U4' }));
await frame.evaluate(() => window.hwbDesk.frame('U4'));
const state = await frame.evaluate(() => window.hwbDesk.getState());
```

---

## 4. Focus + probe resolution semantics

`src/embed/resolve.ts` is pure (no Three.js/DOM) and resolves targets against the live `CircuitDoc`;
`DebugOverlay` then maps the resolved `HoleRef` to world coordinates with `SceneSync.holeWorld`.

```ts
type DeskProbePoint =
  | { ref: string; pin?: string | number; hole?: string }
  | { ref?: string; hole: string }
  | { net: string };

type DeskInstrument = { kind: 'multimeter'; mode: 'off'|'dcv'|'acv'|'hz'|'ohm'|'diode'|'cont'|'ma'|'a' };

type DeskFocus =
  | { kind: 'part'; ref: string }
  | { kind: 'probes'; red: DeskProbePoint; black?: DeskProbePoint; instrument?: DeskInstrument }
  | { kind: 'clear' };
```

### Part refs

Parts match by YAML/compile ref (`U4`, `J2`), generated desk ref (`partRef(doc, id)`, e.g. `R1`),
internal id (`p1`) — exact first, then case-insensitive. `partRef` keeps imported YAML refs as-is.

### `{ ref, pin? }`

- `ref` must resolve to a `PartDoc` in `store.doc.parts`.
- `pin` omitted → pin 1 (index 0) of the part.
- `pin` number → 1-based pin index (`1..part.pins.length`).
- `pin` string → numeric string (1-based) or a terminal/pin name: jack `tip` / `ring` / `sleeve`
  (and DIN-5 `1`..`5`), DIP/SIP/Nano/Pico/LCD `pinNames` (`GND`, `VCC`, `OUT`, …), LED/diode
  `anode`/`cathode`/`a`/`k`/`+`/`-`, capacitor `+`/`-`, pot `wiper`/`W`, transistor
  `emitter`/`base`/`collector`, or the compile pin-key tail. Matching is case-insensitive.
- The resolved hole is `part.pins[index]`; world position comes from `sync.holeWorld(hole)` (board
  hole, off-board jack terminal, or bench instrument terminal).
- Unknown ref / pin returns `{ ok: false, error }` with the known pins listed; the bridge posts
  `hwb:error` and clears the overlay.

### `{ hole }`

Hole name alone searches the doc's boards in order (`boardSpec(type).hole(name)`). `board:hole`
(e.g. `b1:a10`, `J2:sleeve`) is scoped to that board/jack/supply terminal. Unknown holes error.

### `{ net }` and `{ ref: GND }` shorthand

The bench scenario example uses `{ ref: 'GND' }`; when `ref` is not a part and no `pin` is given,
it is resolved as a net name. Net resolution:

1. `doc.compileMeta.declaredNets` (exact, then case-insensitive) → first placed pin of the net.
2. Otherwise extracted LVS nets via `deskTraceFor(doc)` / `netNames` (`GND`, `AUDIO_L`, …) → first
   placed pin.
3. If the net exists but has no placed pins, or the name is unknown/unavailable, returns a clear
   error (unsupported nets never crash).

A net probe resolves to the first placed pin's hole/terminal, so its marker lands on an exact 3D
point.

### Focus behaviour

- `focus({ kind: 'part', ref })`:
  - validates the part exists; `DebugOverlay` highlights its `partOutline`/`partBounds` box;
  - `tools.select({ kind: 'part', id })` selects it (inspector + selection box + selection sync);
  - frames the part with `view.fit(box, true)`;
  - stores focus and posts `hwb:focus-applied`.
- `focus({ kind: 'probes', red, black?, instrument? })`:
  - resolves both logical points; if either fails, nothing partial is left drawn and `hwb:error` is
    posted;
  - resolves each logical target hole to a **physical probe placement** (`src/embed/probe-target.ts`):
    if the target is a board hole that is under another part body (`SceneSync.covered`) or already
    filled by a pin/lead (`SceneSync.occupancy`), it chooses the nearest uncovered, unoccupied hole
    in the **same board hole group/strip** (same node, electrically equivalent) — e.g. an exposed
    hole beside the component instead of the pin hole under its body. Free exposed holes and
    off-board jack/supply/meter terminals stay exact; if no free same-strip hole exists the logical
    target is kept with `adjusted: false`. Logical `DeskFocus` and the target label never change;
  - if `instrument.kind === 'multimeter'`: ensures a desk multimeter exists (auto-places one left of
    the boards if the desk has none), sets its dial to `instrument.mode`, and plans automation with
    `src/embed/bench-instrument.ts`:
    - **Parallel modes** (`dcv/acv/hz/ohm/diode/cont` with both probes resolved): adds real temporary
      `benchAuto` wires from the meter jack (`V`/`mA`/`A` for red, `COM` for black) to the resolved
      physical probe holes; power policy `on` for `dcv/acv/hz` and `off` for `ohm/diode/cont`,
      resuming the circuit when needed and preserving a baseline to restore on cleanup. The wiring is
      visible/drawn as real test leads and drives the real simulator, so the meter LCD reads the
      circuit; live values are posted at ~2.5 Hz as `hwb:meter-reading`.
    - **Current modes** (`ma/a`): never auto-wired in parallel (meter must be inserted in series);
      the dial is set, no leads/power change, and `note` explains the series requirement. Incomplete
      probes likewise do not auto-connect/power.
    - Highlights the active red jack (`MODE_JACK[mode]`: V Ω / mA / 10 A) and COM jack; when real
      auto-leads are present the overlay omits its duplicate curved guide tubes (jack highlights and
      target markers stay);
    - temp leads are flagged `WireDoc.benchAuto` and stripped by `withoutBenchLeads()` from project
      autosave (`DeskSync`, see `desk-persistence.md`), file export and workspace saves; they are removed on step change, clear, focus error, or bridge
      teardown, and the pre-Bench power/paused state is restored;
    - posts `hwb:instrument-applied` with `meterId`, `created`, `wiredRoles`, `powerAction`,
      `circuitOn`, `paused` and any `note`; live readings are posted as `hwb:meter-reading` with
      `{meterId, mode, text, unit, value|null, beep, circuitOn, paused}`;
  - draws oversized red/black real 3D probe markers (flat ring + halo + disc at the hole, vertical
    probe pin) at the resolved physical probe hole world coordinates;
  - highlights any parts explicitly referenced by probes that resolved to parts (not net/board-hole
    targets);
  - frames **only the physical probe points** tightly (not the whole highlighted part) so the camera
    centers on the point to touch; the Bench desk status reflects the meter mode and whether it was
    added;
  - stores focus and posts `hwb:focus-applied` with optional `probes: DeskProbePlacement[]` so the
    Bench sidebar can show `Touch h4 — same strip as U9.2, exposed beside the component` under the
    logical target row.
- `focus({ kind: 'clear' })` behaves like `clear()`.
- On store/layout changes the overlay refreshes (`DebugOverlay.refresh()`): part boxes and probe
  markers rebuild from updated `partOutline`/`holeWorld` positions; if the target disappears the
  overlay clears, focus resets to `{ kind: 'clear' }`, and `hwb:focus-applied` clear is posted.

---

## 5. Real Three.js overlay (`src/view/debug-overlay.ts`)

`DebugOverlay` owns a `THREE.Group` added to `view.overlay` (`hwb-debug-overlay`). It never creates
DOM elements.

- **Part highlight**: `BoxGeometry` shell + `EdgesGeometry` outline + a slightly larger outer edge
  box around `sync.partOutline(id)` (fallback `partBounds`), padded by 0.45 mm and clamped above the
  board (`BOARD_HEIGHT + 0.05`). The fill is translucent blue with depth testing; the edges use
  `depthTest: false` and a high `renderOrder`, so the highlight stays visible through/around the
  part while orbiting.
- **Probe markers**: per role red (`#e2362a`) / black (`#1f1d1a`):
  - oversized `RingGeometry` (1.35–2.45 mm radius) + halo ring (2.7–3.1 mm) + `CircleGeometry` disc
    placed at the hole with `depthTest: false` and render orders 19–21, so the target stays visible
    above the board/part even when two probes are on adjacent pins;
  - vertical `CylinderGeometry` stem + `ConeGeometry` head in a `MeshStandardMaterial` with emissive
    tint rising ~9 mm above the hole.
- **Multimeter instrument overlay**: when a probe focus carries `instrument.kind === 'multimeter'`
  and a meter exists, adds large ring/disc/studio highlights over the selected jack and COM plus
  curved `TubeGeometry` guide leads from those jack terminals to the probe targets (visual guidance;
  the meter dial itself is set through the real `meter.mode`).
- **Lifecycle**: rebuilt when focus or `sync.layoutVersion` changes; old geometry/materials are
  disposed and removed from the group (`dispose` shared materials once). `clear()`/`dispose()` leave
  no scene objects behind. `view.invalidate()` requests a redraw after every change. Because these
  are scene objects, camera orbit/zoom/pan and shadows keep them locked to the exact holes.

Selection highlighting itself remains the app's existing `tools`/`Highlights` system; debug part
highlight is an additional blue shell so focus and selection are both visible.

---

## 6. Tests

- `tests/desk-bridge.test.ts`: pure probe/part/net resolution against a synthetic `CircuitDoc`,
  pin-name/number resolution, error messages, and message validator tests.
- `tests/probe-target.test.ts`: covered/occupied target rerouting to nearest exposed same-strip hole,
  occupied-hole avoidance, off-board/single-pad fallbacks, deterministic tie-break, metadata.
- `tests/embed-mode.test.ts`: embed param/classes, `?panel=docs` sanitize, hidden selector/CSS
  coverage, pre-paint script, main/boot wiring, `window.hwbDesk`/postMessage source checks, real
  Three.js overlay source checks, docs coverage.

---

## 7. Limitations

- Same-origin only: the bridge rejects messages whose `origin !== location.origin` and targets
  `location.origin`; a cross-origin parent cannot use `postMessage`.
- Net probe markers resolve to the first placed pin of the named net (one marker per probe), not a
  full net path highlight.
- `{ ref }` without `pin` resolves to pin 1; pin names follow `PartDef`/compile pin keys (no
  datasheet pinout aliases beyond those).
- Probe markers and highlights are scene objects; they render through parts by design (depthTest
  off on rings/edges) and are not occluded.
- Fullscreen and workspace navigation are owned by the workspace wrapper; the desk itself only
  resizes with its iframe container.
- Focus requests made before the circuit has loaded are queued (last one wins); after load an
  unresolvable focus reports `hwb:error` and clears the overlay rather than crashing.
