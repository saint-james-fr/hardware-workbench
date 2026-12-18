// Native desk bridge for the workspace: `window.hwbDesk` + same-origin parent postMessage.
// Installed from src/boot.ts after the UI exists; wires focus/selection to the real 3D scene.

import type { Box3 } from 'three';
import type { Store } from '../app/store';
import type { Tools } from '../app/tools/tools';
import type { SceneSync } from '../app/scene-sync';
import {
  isDeskFocus,
  isWorkspaceToDeskMessage,
  type DeskFocus,
  type DeskInstrument,
  type DeskProbePlacement,
  type DeskSelection,
  type DeskState,
  type DeskToWorkspaceMessage,
} from '../shared/desk-bridge';
import { isMeterMode } from '../engine/meter';
import { addDeskItem } from '../app/tools/edits';
import { benchSelectionContext } from '../ui/bench-context';
import { partRef } from '../ui/refs';
import type { DebugOverlay } from '../view/debug-overlay';
import type { View } from '../view/view';
import { findPartByRef } from './resolve';

export type DeskActionResult = { ok: boolean; queued?: boolean; error?: string };

export type DeskSelectionListener = (selection: DeskSelection) => void;

export interface HwbDeskApi {
  /** Apply a part/probes/clear focus; queued until the app (and its circuit) is ready. */
  focus(focus: DeskFocus): DeskActionResult;
  /** Remove debug overlay, clear focus and deselect. */
  clear(): DeskActionResult;
  /** Frame a part ref, the current focus, or the whole boards box. */
  frame(ref?: string): DeskActionResult;
  /** Frame the desk multimeter (used by Bench instrument guidance). */
  frameInstrument(): DeskActionResult;
  /** Select a part by ref in the desk (updates selection sync). */
  selectPart(ref: string): DeskActionResult;
  /** Snapshot of bridge state. */
  getState(): DeskState;
  /** Subscribe to selection changes; returns an unsubscribe function. */
  onSelection(callback: DeskSelectionListener): () => void;
}

declare global {
  interface Window {
    hwbDesk?: HwbDeskApi;
  }
}

export type DeskBridgeDeps = {
  store: Store;
  tools: Tools;
  view: View;
  sync: SceneSync;
  overlay: DebugOverlay;
  /** Resolves once the requested circuit/project is on the desk and shaders compiled. */
  ready?: Promise<unknown>;
};

const emptySelection = (): DeskSelection => ({ refs: [], nets: [], holes: [], summary: '(nothing selected)' });

let teardownBridge: (() => void) | null = null;

export function installDeskBridge(deps: DeskBridgeDeps): HwbDeskApi {
  const { store, tools, view, sync, overlay } = deps;
  teardownBridge?.();

  const params = new URLSearchParams(location.search);
  const clean = (value: string | null): string | null => {
    const trimmed = value?.trim() ?? '';
    return trimmed ? trimmed : null;
  };
  const projectId = clean(params.get('project'));
  const variantId = clean(params.get('variant') ?? params.get('board'));
  const embed = clean(params.get('embed'));

  const state: {
    ready: boolean;
    projectId: string | null;
    variantId: string | null;
    embed: string | null;
    selection: DeskSelection;
    focus: DeskFocus;
    partRefs: string[];
    probePlacements: DeskProbePlacement[];
  } = {
    ready: false,
    projectId,
    variantId,
    embed,
    selection: emptySelection(),
    focus: { kind: 'clear' },
    partRefs: [],
    probePlacements: [],
  };

  let queuedFocus: DeskFocus | null = null;
  let queuedFrame: { ref?: string } | null = null;
  let lastSentSelection = '';
  const selectionListeners = new Set<DeskSelectionListener>();
  let unsubSelection: (() => void) | undefined;
  let unsubStore: (() => void) | undefined;

  const partRefsNow = (): string[] => store.doc.parts.map((p) => partRef(store.doc, p.id) || p.id);

  const computeSelection = (): DeskSelection => {
    const picks = tools.group.length ? tools.group : tools.selection ? [tools.selection] : [];
    const ctx = benchSelectionContext(store.doc, picks);
    return { refs: ctx.refs, nets: ctx.nets, holes: ctx.holes, summary: ctx.summary };
  };

  const post = (message: DeskToWorkspaceMessage): void => {
    if (!window.parent || window.parent === window) return;
    window.parent.postMessage(message, location.origin);
  };

  const sendReady = (): void => {
    post({ type: 'hwb:ready', projectId: state.projectId, variantId: state.variantId });
  };

  const sendError = (message: string): void => {
    post({ type: 'hwb:error', message });
  };

  const notifyFocusApplied = (focus: DeskFocus, probes?: DeskProbePlacement[]): void => {
    if (probes && probes.length > 0) {
      post({ type: 'hwb:focus-applied', focus, probes });
    } else {
      post({ type: 'hwb:focus-applied', focus });
    }
  };

  const refreshSelection = (send = state.ready): void => {
    const selection = computeSelection();
    state.selection = selection;
    state.partRefs = partRefsNow();
    const json = JSON.stringify(selection);
    if (json === lastSentSelection) return;
    lastSentSelection = json;
    for (const listener of [...selectionListeners]) {
      try {
        listener(selection);
      } catch (error: unknown) {
        console.error(error);
      }
    }
    if (send) post({ type: 'hwb:selection', selection });
  };

  const fitBox = (box: Box3 | null | undefined): void => {
    const target = box && !box.isEmpty() ? box.clone() : sync.boardsBox();
    if (target.isEmpty()) {
      view.invalidate();
      return;
    }
    view.fit(target.expandByScalar(4), true);
    view.invalidate();
  };

  const frameNow = (ref?: string): DeskActionResult => {
    if (ref !== undefined) {
      if (typeof ref !== 'string' || !ref.trim()) {
        const message = 'Invalid frame ref';
        sendError(message);
        return { ok: false, error: message };
      }
      const part = findPartByRef(store.doc, ref.trim());
      if (!part) {
        const message = `Unknown part ref "${ref}"`;
        sendError(message);
        return { ok: false, error: message };
      }
      const box = sync.partBounds(part.id) ?? sync.partOutline(part.id);
      fitBox(box);
      return { ok: true };
    }
    const focused = overlay.currentBox();
    fitBox(focused.isEmpty() ? null : focused);
    return { ok: true };
  };

  const focusError = (message: string): DeskActionResult => {
    overlay.clear();
    state.focus = { kind: 'clear' };
    state.probePlacements = [];
    sendError(message);
    return { ok: false, error: message };
  };

  /** Ensure the desk has a multimeter and put its dial on the focused instrument mode. */
  const ensureInstrument = (
    focus: DeskFocus,
  ): { instrument: DeskInstrument; meterId: string; created: boolean } | null => {
    if (focus.kind !== 'probes' || !focus.instrument) return null;
    const instrument = focus.instrument;
    if (instrument.kind !== 'multimeter' || !isMeterMode(instrument.mode)) return null;
    let meter = store.doc.meters?.[0];
    let created = false;
    if (!meter) {
      const box = sync.boardsBox();
      const at = box.isEmpty()
        ? { x: -95, z: 0 }
        : { x: box.min.x - 56, z: (box.min.z + box.max.z) / 2 };
      store.update((doc) => {
        const item = addDeskItem(doc, 'meter', at);
        if (item && item.kind === 'meter') {
          const added = doc.meters?.find((m) => m.id === item.id);
          if (added) added.mode = instrument.mode;
        }
      });
      meter = store.doc.meters?.[0];
      created = true;
    } else if (meter.mode !== instrument.mode) {
      tools.setMeter(meter.id, instrument.mode);
    }
    const finalMeter = store.doc.meters?.[0];
    if (!finalMeter) return null;
    return { instrument, meterId: finalMeter.id, created };
  };

  const applyFocus = (focus: DeskFocus): DeskActionResult => {
    if (!isDeskFocus(focus)) {
      const message = 'Invalid focus payload';
      sendError(message);
      return { ok: false, error: message };
    }
    if (focus.kind === 'clear') return clearNow();

    if (focus.kind === 'part') {
      const part = findPartByRef(store.doc, focus.ref);
      if (!part) return focusError(`Unknown part ref "${focus.ref}"`);
      const applied = overlay.apply(focus);
      if (!applied.ok) return focusError(applied.error ?? `Could not focus part ${focus.ref}`);
      tools.select({ kind: 'part', id: part.id });
      state.focus = focus;
      state.probePlacements = [];
      notifyFocusApplied(focus);
      fitBox(overlay.currentBox());
      return { ok: true };
    }

    const instrumentInfo = ensureInstrument(focus);
    const applied = overlay.apply(focus);
    if (!applied.ok) return focusError(applied.error ?? 'Could not apply probe focus');
    state.focus = focus;
    state.probePlacements = applied.probePlacements;
    notifyFocusApplied(focus, applied.probePlacements);
    if (instrumentInfo) {
      post({
        type: 'hwb:instrument-applied',
        instrument: instrumentInfo.instrument,
        meterId: instrumentInfo.meterId,
        created: instrumentInfo.created,
      });
    }
    fitBox(overlay.currentBox());
    return { ok: true };
  };

  const frameInstrumentNow = (): DeskActionResult => {
    const meter = store.doc.meters?.[0];
    if (!meter) {
      const message = 'No multimeter on the desk yet';
      sendError(message);
      return { ok: false, error: message };
    }
    fitBox(sync.meterBounds(meter.id));
    return { ok: true };
  };

  const clearNow = (): DeskActionResult => {
    queuedFocus = null;
    queuedFrame = null;
    overlay.clear();
    tools.deselect();
    state.focus = { kind: 'clear' };
    state.probePlacements = [];
    notifyFocusApplied({ kind: 'clear' });
    refreshSelection();
    return { ok: true };
  };

  const flushQueued = (): void => {
    if (!state.ready) return;
    if (queuedFocus) {
      const focus = queuedFocus;
      queuedFocus = null;
      applyFocus(focus);
    }
    if (queuedFrame) {
      const frame = queuedFrame;
      queuedFrame = null;
      frameNow(frame.ref);
    }
  };

  const api: HwbDeskApi = {
    focus(focus: DeskFocus): DeskActionResult {
      if (!isDeskFocus(focus)) {
        const message = 'Invalid focus payload';
        sendError(message);
        return { ok: false, error: message };
      }
      if (focus.kind === 'clear') return clearNow();
      if (!state.ready || store.doc.parts.length === 0) {
        queuedFocus = focus;
        return { ok: true, queued: true };
      }
      return applyFocus(focus);
    },
    clear(): DeskActionResult {
      return clearNow();
    },
    frame(ref?: string): DeskActionResult {
      if (!state.ready) {
        queuedFrame = { ref };
        return { ok: true, queued: true };
      }
      return frameNow(ref);
    },
    frameInstrument(): DeskActionResult {
      if (!state.ready) return { ok: true, queued: true };
      return frameInstrumentNow();
    },
    selectPart(ref: string): DeskActionResult {
      if (typeof ref !== 'string' || !ref.trim()) {
        const message = 'Invalid part ref';
        sendError(message);
        return { ok: false, error: message };
      }
      const part = findPartByRef(store.doc, ref.trim());
      if (!part) {
        const message = `Unknown part ref "${ref}"`;
        sendError(message);
        return { ok: false, error: message };
      }
      tools.select({ kind: 'part', id: part.id });
      refreshSelection();
      return { ok: true };
    },
    getState(): DeskState {
      const selection = state.selection;
      return {
        ready: state.ready,
        projectId: state.projectId,
        variantId: state.variantId,
        embed: state.embed,
        selection: {
          refs: [...selection.refs],
          nets: [...selection.nets],
          holes: [...selection.holes],
          ...(selection.summary === undefined ? {} : { summary: selection.summary }),
        },
        focus: structuredClone(state.focus),
        partRefs: [...state.partRefs],
        probePlacements: structuredClone(state.probePlacements),
      };
    },
    onSelection(callback: DeskSelectionListener): () => void {
      if (typeof callback !== 'function') return () => {};
      selectionListeners.add(callback);
      return () => selectionListeners.delete(callback);
    },
  };

  // Seed state without posting before ready.
  state.partRefs = partRefsNow();
  state.selection = computeSelection();
  lastSentSelection = JSON.stringify(state.selection);

  unsubSelection = tools.onSelectionChange(() => refreshSelection());
  unsubStore = store.subscribe(() => {
    state.partRefs = partRefsNow();
    if (state.focus.kind !== 'clear') {
      const refreshed = overlay.refresh();
      if (!refreshed.ok) {
        overlay.clear();
        state.focus = { kind: 'clear' };
        state.probePlacements = [];
        notifyFocusApplied({ kind: 'clear' });
      } else {
        state.probePlacements = refreshed.probePlacements;
      }
    }
    if (queuedFocus && state.ready && store.doc.parts.length > 0) flushQueued();
    refreshSelection();
  });

  let readyResolved = false;
  const onReady = (): void => {
    if (readyResolved) return;
    readyResolved = true;
    state.ready = true;
    sendReady();
    lastSentSelection = '';
    refreshSelection(true);
    flushQueued();
  };
  if (deps.ready) void deps.ready.then(onReady, onReady);
  else queueMicrotask(onReady);

  const onMessage = (event: MessageEvent): void => {
    if (event.origin !== location.origin) return;
    if (event.source !== window.parent && event.source !== window) return;
    if (!isWorkspaceToDeskMessage(event.data)) return;
    const message = event.data;
    if (message.type === 'hwb:focus') api.focus(message.focus);
    else if (message.type === 'hwb:clear') api.clear();
    else if (message.type === 'hwb:frame') api.frame(message.ref);
    else if (message.type === 'hwb:frame-instrument') api.frameInstrument();
    else if (message.type === 'hwb:ping') sendReady();
  };
  window.addEventListener('message', onMessage);

  window.hwbDesk = api;

  const teardown = (): void => {
    window.removeEventListener('message', onMessage);
    unsubSelection?.();
    unsubStore?.();
    if (window.hwbDesk === api) delete window.hwbDesk;
  };
  teardownBridge = teardown;

  return api;
}
