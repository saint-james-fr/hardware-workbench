// Keeps a project desk and its files as one thing. Every edit is autosaved a moment later: the
// layout goes into the variant YAML (placement, wires, boards — the netlist is never touched), the
// whole desk into its sidecar, and the server records a version. Anything changed elsewhere (an
// agent editing the YAML, the same variant open on another page, a restore) arrives over SSE and
// is taken in as one undoable step, so Ctrl+Z takes back an agent's change too.

import { parse as parseYaml } from 'yaml';
import type { CircuitDoc } from '../engine/circuit';
import { settledDesk } from '../engine/rails';
import { readDoc } from '../engine/document';
import { compileFromYaml } from '../engine/compile/pipeline';
import {
  deskDrift,
  deskToYamlLayout,
  netlistFromDesk,
  patchYamlLayout,
  type DeskDrift,
} from '../engine/compile/emit/yaml-layout';
import { loadPinnedGeometry } from '../engine/compile/intent/load';
import {
  boardOptionsFromDoc,
  netlistIntent,
  netlistPartRefs,
  type NetlistDoc,
} from '../engine/compile/intent/parse-doc';
import { runLvs } from '../engine/compile/lvs/lvs';
import { apiUrls } from '../shared/urls';
import type { LvsFinding } from '../shared/lvs';
import {
  DESK_TOKEN_HEADER,
  DESK_TOKEN_META,
  type DeskEvent,
  type DeskSaveResult,
  type DeskState,
  type DeskVersion,
  type DeskVersionContent,
} from '../shared/desk-types';
import type { ProjectBuildDefaults } from '../shared/build-config';
import { netlistForDesk, overlayDesk } from './desk-overlay';
import type { Store } from './store';

export type DeskSyncStatus =
  /** `at` is 0 when the desk was only opened, not saved here yet. */
  | { kind: 'saved'; at: number }
  | { kind: 'pending' }
  | { kind: 'saving' }
  | { kind: 'conflict'; message: string }
  | { kind: 'offline'; message: string }
  | { kind: 'error'; message: string }
  | { kind: 'preview'; version: DeskVersion };

export type DeskSyncHooks = {
  onStatus: (status: DeskSyncStatus) => void;
  /** The declared netlist may have changed: what's on the desk has to be checked against it again. */
  onNetlist: () => void;
  /** Something changed the circuit from outside this desk (already taken in as an undoable step). */
  onExternal: (version: DeskVersion | null, notes: readonly string[]) => void;
  /** The version list may have changed (a save, a restore, a label). */
  onVersions: () => void;
};

export type DeskLoad = { doc: CircuitDoc; notes: readonly string[] };

const SAVE_DELAY = 700;
const RETRY_DELAY = 3000;

/** Desk content, without the id counter: it moves on its own (temporary Bench leads, a cancelled part). */
const content = (doc: CircuitDoc): string => JSON.stringify({ ...doc, nextId: 0 });

/** Desk content without what the circuit itself changes as it runs (switches, EEPROMs). */
export const shape = (doc: CircuitDoc): string =>
  content({ ...doc, parts: doc.parts.map(({ state: _s, data: _d, ...rest }) => rest) });

/**
 * LVS of the wiring as it is on the desk against a declared netlist, however the desk was loaded:
 * a saved desk is never taken as checked. What LVS can't see (parts that are only on the desk,
 * changed values) comes as warnings, so no findings means everything really was checked.
 */
export const checkDesk = (doc: CircuitDoc, netlist: string): { drift: DeskDrift | null; findings: LvsFinding[] } => {
  try {
    const layout = deskToYamlLayout(doc, (parseYaml(netlist) ?? {}) as NetlistDoc);
    const yaml = patchYamlLayout(netlist, layout);
    const { findings } = runLvs(loadPinnedGeometry(yaml), boardOptionsFromDoc(parseYaml(yaml) as NetlistDoc));
    const drift = deskDrift(doc, yaml, layout, findings);
    const warn = (code: string, ref: string, message: string): LvsFinding => ({
      severity: 'warning',
      code,
      ref,
      message,
    });
    return {
      drift,
      findings: [
        ...findings,
        ...drift.deskOnlyParts.map((ref) =>
          warn('desk-only', ref, 'Only on the desk, not in the netlist: LVS does not check it or its wires'),
        ),
        ...drift.values.map((v) => warn('value-changed', v.ref, `${v.desk} on the desk, ${v.yaml} in the netlist`)),
      ],
    };
  } catch (error) {
    const message = `LVS could not run on this wiring: ${error instanceof Error ? error.message : String(error)}`;
    return { drift: null, findings: [{ severity: 'warning', code: 'not-run', ref: '', message }] };
  }
};

const tokenMeta = (): Element | null => document.querySelector(`meta[name="${DESK_TOKEN_META}"]`);

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body: Record<string, unknown>,
  ) {
    super(message);
  }
}

/** The request never got an answer. Anything else that goes wrong has a message of its own. */
class OfflineError extends Error {}

const request = async (url: string, init?: RequestInit): Promise<Response> => {
  try {
    return await fetch(url, init);
  } catch (error) {
    throw new OfflineError(error instanceof Error ? error.message : String(error));
  }
};

/** A restarted server has a new token: takes it from this page as the server sends it now. */
const renewToken = async (): Promise<boolean> => {
  const html = await (await request(location.href)).text();
  const fresh = new RegExp(`<meta[^>]*name="${DESK_TOKEN_META}"[^>]*>`).exec(html)?.[0];
  const token = fresh && /content="([^"]+)"/.exec(fresh)?.[1];
  if (!token || token === tokenMeta()?.getAttribute('content')) return false;
  tokenMeta()?.setAttribute('content', token);
  return true;
};

const call = async <T>(url: string, init: RequestInit = {}, retry = true): Promise<T> => {
  const res = await request(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      [DESK_TOKEN_HEADER]: tokenMeta()?.getAttribute('content') ?? '',
      ...(init.headers ?? {}),
    },
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.ok) return body as T;
  if (retry && body.code === 'DESK_TOKEN_REQUIRED' && (await renewToken())) return call<T>(url, init, false);
  throw new HttpError(res.status, String(body.error ?? res.statusText), body);
};

/** An agent's (or another desk's) change taken in: undoing it puts the YAML back too. */
type ExternalStep = { beforeShape: string; beforeYaml: string; afterShape: string; afterYaml: string };

export class DeskSync {
  /** YAML text as last loaded or saved (the base every layout patch is applied to). */
  private yaml = '';
  private baseHash = '';
  private sidecarHash: string | null = null;
  /** Desk content as last saved (or loaded): an equal desk needs no save. */
  private saved = '';
  private timer = 0;
  private running: Promise<void> | null = null;
  private again = false;
  /** The last save failed, or is too big for the browser to finish once the page is gone. */
  private risky = false;
  private unsubscribe: (() => void) | null = null;
  private events: EventSource | null = null;
  private steps: ExternalStep[] = [];
  /** Undo or redo went across an outside change: the netlist text that goes back with the next save. */
  private netlistBack: string | null = null;
  private build: ProjectBuildDefaults = {};
  private stopped = false;
  private previewing: DeskVersion | null = null;
  readonly clientId = Math.random().toString(36).slice(2, 10);

  constructor(
    private readonly store: Store,
    readonly projectId: string,
    readonly variantId: string,
    private readonly hooks: DeskSyncHooks,
  ) {}

  /** The desk for this variant, from its files (sidecar if it matches the YAML, else recompiled). */
  async load(): Promise<DeskLoad> {
    const state = await call<DeskState>(apiUrls.deskState(this.projectId, this.variantId));
    const loaded = this.docFromState(state, null);
    this.takeState(state, loaded.doc);
    return loaded;
  }

  /** The desk as it is saved: temporary Bench multimeter leads never are. */
  private doc(): CircuitDoc {
    return settledDesk(this.store.doc);
  }

  /** Begins autosaving and listening; call once the loaded document is on the desk. */
  start(): void {
    this.saved = content(this.doc());
    this.unsubscribe = this.store.subscribe(() => this.changed());
    try {
      this.events = new EventSource(apiUrls.deskEvents(this.projectId, this.variantId));
      this.events.onmessage = (e) => {
        let event: DeskEvent;
        try {
          event = JSON.parse(String(e.data)) as DeskEvent;
        } catch {
          return;
        }
        if (event.clientId === this.clientId) return;
        void this.takeIn(event.version);
      };
      // Connected, or connected again: what changed in between was never announced here.
      this.events.onopen = () => void this.takeIn(null);
    } catch {
      this.events = null;
    }
    window.addEventListener('pagehide', this.flushOnHide);
    document.addEventListener('visibilitychange', this.flushOnHide);
    // Embedded, the page around can take this frame away at the next click outside it.
    window.addEventListener('blur', this.flushOnHide);
    this.hooks.onStatus({ kind: 'saved', at: 0 });
    this.hooks.onNetlist();
  }

  stop(): void {
    this.stopped = true;
    window.clearTimeout(this.timer);
    this.unsubscribe?.();
    this.events?.close();
    window.removeEventListener('pagehide', this.flushOnHide);
    document.removeEventListener('visibilitychange', this.flushOnHide);
    window.removeEventListener('blur', this.flushOnHide);
    if (this.store.peeking) this.store.unpeek();
  }

  private readonly flushOnHide = (): void => void this.flush();

  /** The declared netlist (the variant YAML) as last loaded or saved. */
  get netlist(): string {
    return this.yaml;
  }

  /** Whether the desk has anything the project files don't have yet. */
  get unsaved(): boolean {
    return !this.store.peeking && content(this.doc()) !== this.saved;
  }

  /** Saves now if anything is waiting, and settles once no save is under way any more. */
  async flush(): Promise<void> {
    window.clearTimeout(this.timer);
    while (this.running) await this.running;
    await this.run();
  }

  /** The page is closing: saves what's waiting. True if that may not get through, so ask before leaving. */
  leaving(): boolean {
    if (!this.unsaved) return false;
    // Read first: starting another save forgets that the last one failed.
    const doubtful = this.running !== null || this.risky;
    void this.flush();
    return doubtful || this.risky;
  }

  private changed(): void {
    if (this.stopped || this.store.peeking) return;
    this.noteStep();
    if (!this.unsaved) return;
    this.hooks.onStatus({ kind: 'pending' });
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.run(), SAVE_DELAY);
  }

  /**
   * Undoing (or redoing) an agent's change puts its netlist back (or forward) as well. Noticed as it
   * happens: by the time of the save, the desk may have moved on.
   */
  private noteStep(): void {
    if (this.steps.length === 0) return;
    const now = shape(this.doc());
    const intent = netlistIntent(this.netlistBack ?? this.yaml);
    for (const { beforeShape, beforeYaml, afterShape, afterYaml } of this.steps) {
      if (beforeShape === now && intent === netlistIntent(afterYaml)) this.netlistBack = beforeYaml;
      else if (afterShape === now && intent === netlistIntent(beforeYaml)) this.netlistBack = afterYaml;
      else continue;
      return;
    }
  }

  /** One thing at a time with the files; edits made meanwhile are saved right after. */
  private async turn<T>(task: () => Promise<T>): Promise<T> {
    while (this.running) await this.running;
    const result = task();
    this.running = result
      .then(
        () => undefined,
        () => undefined,
      )
      .finally(() => {
        this.running = null;
        if (this.again && !this.stopped) {
          this.again = false;
          void this.run();
        }
      });
    return result;
  }

  private run(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    return this.turn(() => this.save()).catch((error: unknown) => this.failed(error));
  }

  private failed(error: unknown): void {
    this.risky = true;
    if (error instanceof HttpError) {
      this.hooks.onStatus({ kind: 'error', message: error.message });
      return;
    }
    const why = error instanceof Error ? error.message : String(error);
    this.hooks.onStatus(
      error instanceof OfflineError
        ? { kind: 'offline', message: 'Not saved: the dev server is unreachable. Retrying…' }
        : { kind: 'error', message: `Not saved: the circuit file can't be read (${why}). Retrying…` },
    );
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.run(), RETRY_DELAY);
  }

  /** Writes the desk and its YAML; what this sync knows of the files follows once they are written. */
  private async put(yaml: string, doc: CircuitDoc, allowIntent: boolean): Promise<void> {
    const json = content(doc);
    const body = JSON.stringify({ yaml, doc, baseHash: this.baseHash, allowIntent, clientId: this.clientId });
    // Outlives the page, so leaving right after an edit still saves it; browsers allow that up to 64 KB.
    const keepalive = new Blob([body]).size < 60_000;
    this.risky = !keepalive;
    const result = await call<DeskSaveResult>(apiUrls.deskState(this.projectId, this.variantId), {
      method: 'PUT',
      body,
      keepalive,
    });
    this.yaml = yaml;
    this.baseHash = result.yamlHash;
    this.sidecarHash = result.version.sidecarHash;
    this.saved = json;
    this.hooks.onVersions();
    if (allowIntent) this.hooks.onNetlist();
  }

  private async save(retry = true): Promise<void> {
    if (this.stopped || this.store.peeking) return;
    const doc = this.doc();
    const json = content(doc);
    if (json === this.saved) {
      this.hooks.onStatus({ kind: 'saved', at: Date.now() });
      return;
    }
    this.hooks.onStatus({ kind: 'saving' });

    const back = this.netlistBack;
    const base = back ?? this.yaml;
    const yaml = patchYamlLayout(base, deskToYamlLayout(doc, (parseYaml(base) ?? {}) as NetlistDoc));
    try {
      await this.put(yaml, doc, back !== null);
      if (this.netlistBack === back) this.netlistBack = null;
      this.store.markSaved();
      this.hooks.onStatus({ kind: 'saved', at: Date.now() });
    } catch (error) {
      if (error instanceof HttpError && error.status === 409 && retry) {
        // Someone else wrote the YAML meanwhile: take their netlist, keep this desk's layout.
        await this.pull(null);
        return this.save(false);
      }
      if (error instanceof HttpError && error.status === 409) {
        this.risky = true;
        this.hooks.onStatus({ kind: 'conflict', message: 'The circuit keeps changing elsewhere; reload to continue' });
        return;
      }
      throw error;
    }
  }

  /** An outside change was announced (or may have been missed). */
  private async takeIn(version: DeskVersion | null): Promise<void> {
    try {
      await this.turn(() => this.pull(version));
    } catch (error) {
      this.failed(error);
    }
  }

  /** Takes in what changed elsewhere, as one undoable step. */
  private async pull(version: DeskVersion | null): Promise<void> {
    if (this.stopped) return;
    const state = await call<DeskState>(apiUrls.deskState(this.projectId, this.variantId));
    if (this.stopped) return;
    if (state.yamlHash === this.baseHash && (state.head?.sidecarHash ?? null) === this.sidecarHash) return;
    this.endPreview();
    const current = this.doc();
    const unsaved = content(current) !== this.saved;
    let loaded: DeskLoad;
    if (unsaved) {
      // Edits here not saved yet: this desk's layout over their netlist.
      const withLayout = (yaml: string): string =>
        patchYamlLayout(yaml, deskToYamlLayout(current, (parseYaml(yaml) ?? {}) as NetlistDoc));
      loaded = this.compileOver(withLayout(state.yaml), current, withLayout(this.yaml));
    } else {
      loaded = this.docFromState(state, current);
    }
    const beforeShape = shape(current);
    const beforeYaml = this.yaml;
    if (shape(loaded.doc) !== beforeShape) {
      this.store.adopt(loaded.doc);
      this.steps.push({ beforeShape, beforeYaml, afterShape: shape(this.doc()), afterYaml: state.yaml });
      if (this.steps.length > 20) this.steps.shift();
    } else if (content(loaded.doc) !== content(current)) {
      // Only programs, EEPROMs or knobs differ: undo never takes those back, so it's no step.
      this.store.adopt(loaded.doc, { history: false });
    }
    this.takeState(state, this.doc());
    if (unsaved) {
      // The merged desk (their netlist, this layout) still has to be written.
      this.saved = '';
      this.changed();
    }
    this.hooks.onExternal(version ?? state.head, loaded.notes);
    this.hooks.onVersions();
    this.hooks.onNetlist();
  }

  private takeState(state: DeskState, doc: CircuitDoc): void {
    this.yaml = state.yaml;
    this.baseHash = state.yamlHash;
    this.sidecarHash = state.head?.sidecarHash ?? null;
    this.saved = content(doc);
    this.build = state.build;
    this.netlistBack = null;
  }

  private compile(yaml: string): DeskLoad {
    const compiled = compileFromYaml(yaml, this.build);
    const read = readDoc(compiled.doc);
    if ('error' in read) throw new Error(read.error);
    return { doc: read.doc, notes: [...(compiled.layout.reconciled ?? []), ...read.notes] };
  }

  /** A changed YAML on the desk, with everything `old` (the desk saved with `oldYaml`) had that it doesn't say. */
  private compileOver(
    yaml: string,
    old: CircuitDoc | null,
    oldYaml: string | null,
    oldParts: readonly string[] = netlistPartRefs(oldYaml ?? ''),
  ): DeskLoad {
    const wanted = old ? netlistForDesk(yaml, old, oldYaml, oldParts) : yaml;
    if (wanted === null) return { doc: old!, notes: [] };
    const compiled = this.compile(wanted);
    return { ...compiled, doc: overlayDesk(compiled.doc, old, new Set(oldParts), { now: wanted, before: oldYaml }) };
  }

  private docFromState(state: DeskState, previous: CircuitDoc | null): DeskLoad {
    this.build = state.build;
    if (state.sidecar) {
      const read = readDoc(state.sidecar.doc);
      if (!('error' in read)) return { doc: read.doc, notes: read.notes };
    }
    const stale = state.staleSidecar;
    if (stale) return this.compileOver(state.yaml, stale.doc, state.staleYaml, stale.yamlParts);
    return this.compileOver(state.yaml, previous, this.yaml);
  }

  /** "Update netlist from desk": the desk's wiring, parts and values become the declared netlist. */
  async updateNetlistFromDesk(): Promise<void> {
    // The differences on show are the desk's own, not those of a version being looked at.
    this.endPreview();
    await this.flush();
    await this.turn(() => {
      const doc = this.doc();
      const withLayout = patchYamlLayout(this.yaml, deskToYamlLayout(doc, (parseYaml(this.yaml) ?? {}) as NetlistDoc));
      return this.put(netlistFromDesk(doc, withLayout), doc, true);
    });
    this.hooks.onStatus({ kind: 'saved', at: Date.now() });
  }

  listVersions(): Promise<{ versions: DeskVersion[] }> {
    return call(apiUrls.deskVersions(this.projectId, this.variantId));
  }

  /** Shows a past version on the desk, read-only, without touching the circuit or its undo history. */
  async preview(version: DeskVersion): Promise<void> {
    await this.flush();
    const content = await call<DeskVersionContent>(apiUrls.deskVersion(this.projectId, this.variantId, version.id));
    let doc = content.doc;
    if (doc) {
      const read = readDoc(doc);
      doc = 'error' in read ? null : read.doc;
    }
    this.store.peek(doc ?? this.compile(content.yaml).doc);
    this.previewing = version;
    this.hooks.onStatus({ kind: 'preview', version });
  }

  endPreview(): void {
    if (!this.store.peeking) return;
    this.store.unpeek();
    this.previewing = null;
    this.hooks.onStatus({ kind: 'saved', at: Date.now() });
  }

  get previewed(): DeskVersion | null {
    return this.store.peeking ? this.previewing : null;
  }

  /** Puts a version back (a new version; nothing is lost), taken in as one undoable step. */
  async restore(version: DeskVersion): Promise<void> {
    await this.flush();
    this.endPreview();
    const result = await call<DeskSaveResult>(apiUrls.deskRestore(this.projectId, this.variantId, version.id), {
      method: 'POST',
      body: JSON.stringify({ clientId: this.clientId }),
    });
    await this.turn(() => this.pull(result.version));
  }

  async label(version: DeskVersion, label: string): Promise<DeskVersion> {
    const res = await call<{ version: DeskVersion }>(apiUrls.deskLabel(this.projectId, this.variantId, version.id), {
      method: 'PUT',
      body: JSON.stringify({ label }),
    });
    this.hooks.onVersions();
    return res.version;
  }
}
