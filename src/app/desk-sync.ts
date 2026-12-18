// Keeps a project desk and its files as one thing. Every edit is autosaved a moment later: the
// layout goes into the variant YAML (placement, wires, boards — the netlist is never touched), the
// whole desk into its sidecar, and the server records a version. Anything changed elsewhere (an
// agent editing the YAML, the same variant open on another page, a restore) arrives over SSE and
// is taken in as one undoable step, so Ctrl+Z takes back an agent's change too.

import { parse as parseYaml } from 'yaml';
import { withoutBenchLeads, type CircuitDoc } from '../engine/circuit';
import { readDoc } from '../engine/document';
import { compileFromYaml } from '../engine/compile/pipeline';
import {
  deskDrift,
  deskToYamlLayout,
  netlistFromDesk,
  patchYamlLayout,
  type DeskDrift,
} from '../engine/compile/emit/yaml-layout';
import type { NetlistDoc } from '../engine/compile/intent/parse-doc';
import type { Finding } from '../engine/compile/lvs/placement';
import { apiUrls } from '../shared/urls';
import {
  DESK_TOKEN_HEADER,
  DESK_TOKEN_META,
  type DeskEvent,
  type DeskSaveResult,
  type DeskState,
  type DeskVersion,
  type DeskVersionContent,
} from '../shared/desk-types';
import { overlayDesk } from './desk-overlay';
import type { Store } from './store';

export type DeskSyncStatus =
  | { kind: 'saved'; at: number }
  | { kind: 'pending' }
  | { kind: 'saving' }
  | { kind: 'conflict'; message: string }
  | { kind: 'offline'; message: string }
  | { kind: 'error'; message: string }
  | { kind: 'preview'; version: DeskVersion };

export type DeskSyncHooks = {
  onStatus: (status: DeskSyncStatus) => void;
  onDrift: (drift: DeskDrift | null) => void;
  /** Something changed the circuit from outside this desk (already taken in as an undoable step). */
  onExternal: (version: DeskVersion | null, notes: readonly string[]) => void;
  /** The version list may have changed (a save, a restore, a label). */
  onVersions: () => void;
};

export type DeskLoad = { doc: CircuitDoc; findings: Finding[]; notes: readonly string[] };

const SAVE_DELAY = 700;
const RETRY_DELAY = 3000;

/** Desk content without what the circuit itself changes as it runs (switches, EEPROMs). */
const shape = (doc: CircuitDoc): string =>
  JSON.stringify({ ...doc, parts: doc.parts.map(({ state: _s, data: _d, ...rest }) => rest) });

/** The netlist part of a YAML (what an agent edits): parts minus positions, nets, unconnected. */
const intentKey = (yaml: string): string => {
  try {
    const doc = (parseYaml(yaml) ?? {}) as NetlistDoc;
    const parts = Object.fromEntries(
      Object.entries(doc.parts ?? {}).map(([ref, spec]) => {
        const { offBoard: _o, ...rest } = spec;
        return [ref, rest];
      }),
    );
    return JSON.stringify({ parts, nets: doc.nets ?? {}, unconnected: doc.unconnected ?? [] });
  } catch {
    return yaml;
  }
};

const partsOf = (yaml: string): Set<string> => {
  try {
    return new Set(Object.keys(((parseYaml(yaml) ?? {}) as NetlistDoc).parts ?? {}));
  } catch {
    return new Set();
  }
};

const token = (): string => document.querySelector(`meta[name="${DESK_TOKEN_META}"]`)?.getAttribute('content') ?? '';

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body: Record<string, unknown>,
  ) {
    super(message);
  }
}

const call = async <T>(url: string, init: RequestInit = {}): Promise<T> => {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', [DESK_TOKEN_HEADER]: token(), ...(init.headers ?? {}) },
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new HttpError(res.status, String(body.error ?? res.statusText), body);
  return body as T;
};

/** An agent's (or another desk's) change taken in: undoing it puts the YAML back too. */
type ExternalStep = { beforeShape: string; beforeYaml: string; afterShape: string; afterYaml: string };

export class DeskSync {
  /** YAML text as last loaded or saved (the base every layout patch is applied to). */
  private yaml = '';
  private baseHash = '';
  private sidecarHash: string | null = null;
  /** Desk content as last saved (or loaded): an equal desk needs no save. */
  private savedJson = '';
  private timer = 0;
  private running: Promise<void> | null = null;
  private again = false;
  private unsubscribe: (() => void) | null = null;
  private events: EventSource | null = null;
  private steps: ExternalStep[] = [];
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
    const loaded = this.docFromState(state, null, new Set(state.staleSidecar?.yamlParts ?? []));
    this.takeState(state, loaded.doc);
    return loaded;
  }

  /** The desk as it is saved: temporary Bench multimeter leads never are. */
  private doc(): CircuitDoc {
    return withoutBenchLeads(this.store.doc);
  }

  /** Begins autosaving and listening; call once the loaded document is on the desk. */
  start(): void {
    this.savedJson = JSON.stringify(this.doc());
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
        if (event.yamlHash === this.baseHash && (event.version?.sidecarHash ?? null) === this.sidecarHash) return;
        void this.pull(event.version);
      };
    } catch {
      this.events = null;
    }
    window.addEventListener('pagehide', this.flushOnHide);
    document.addEventListener('visibilitychange', this.flushOnHide);
    this.hooks.onStatus({ kind: 'saved', at: Date.now() });
    this.computeDrift();
  }

  stop(): void {
    this.stopped = true;
    window.clearTimeout(this.timer);
    this.unsubscribe?.();
    this.events?.close();
    window.removeEventListener('pagehide', this.flushOnHide);
    document.removeEventListener('visibilitychange', this.flushOnHide);
    if (this.store.peeking) this.store.unpeek();
  }

  private readonly flushOnHide = (): void => {
    if (document.visibilityState === 'hidden' || !document.hidden) void this.flush();
  };

  /** Saves now if anything is waiting. */
  flush(): Promise<void> {
    window.clearTimeout(this.timer);
    return this.run();
  }

  private changed(): void {
    if (this.stopped || this.store.peeking) return;
    if (JSON.stringify(this.doc()) === this.savedJson) return;
    this.hooks.onStatus({ kind: 'pending' });
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.run(), SAVE_DELAY);
  }

  /** One save at a time; edits made meanwhile are saved right after. */
  private run(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = this.save()
      .catch((error: unknown) => this.failed(error))
      .finally(() => {
        this.running = null;
        if (this.again && !this.stopped) {
          this.again = false;
          void this.run();
        }
      });
    return this.running;
  }

  private failed(error: unknown): void {
    if (error instanceof HttpError) {
      this.hooks.onStatus({ kind: 'error', message: error.message });
      return;
    }
    this.hooks.onStatus({ kind: 'offline', message: 'Not saved: the dev server is unreachable. Retrying…' });
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.run(), RETRY_DELAY);
  }

  private async save(retry = true): Promise<void> {
    if (this.stopped || this.store.peeking) return;
    const doc = this.doc();
    const json = JSON.stringify(doc);
    if (json === this.savedJson) {
      this.hooks.onStatus({ kind: 'saved', at: Date.now() });
      return;
    }
    this.hooks.onStatus({ kind: 'saving' });

    // Undoing (or redoing) an agent's change puts its netlist back (or forward) as well.
    let base = this.yaml;
    let allowIntent = false;
    const now = shape(doc);
    const intent = intentKey(this.yaml);
    const step = this.steps.find(
      (s) =>
        (s.beforeShape === now && intent === intentKey(s.afterYaml)) ||
        (s.afterShape === now && intent === intentKey(s.beforeYaml)),
    );
    if (step) {
      base = step.beforeShape === now ? step.beforeYaml : step.afterYaml;
      allowIntent = true;
    }
    const yaml = patchYamlLayout(base, deskToYamlLayout(doc, (parseYaml(base) ?? {}) as NetlistDoc));
    try {
      const result = await call<DeskSaveResult>(apiUrls.deskState(this.projectId, this.variantId), {
        method: 'PUT',
        body: JSON.stringify({ yaml, doc, baseHash: this.baseHash, allowIntent, clientId: this.clientId }),
      });
      this.yaml = yaml;
      this.baseHash = result.yamlHash;
      this.sidecarHash = result.version.sidecarHash;
      this.savedJson = json;
      this.store.markSaved();
      this.hooks.onStatus({ kind: 'saved', at: Date.now() });
      this.hooks.onVersions();
      this.computeDrift();
    } catch (error) {
      if (error instanceof HttpError && error.status === 409 && retry) {
        // Someone else wrote the YAML meanwhile: take their netlist, keep this desk's layout.
        await this.pull(null);
        return this.save(false);
      }
      if (error instanceof HttpError && error.status === 409) {
        this.hooks.onStatus({ kind: 'conflict', message: 'The circuit keeps changing elsewhere; reload to continue' });
        return;
      }
      throw error;
    }
  }

  /** Takes in what changed elsewhere, as one undoable step. */
  private async pull(version: DeskVersion | null): Promise<void> {
    if (this.stopped) return;
    const state = await call<DeskState>(apiUrls.deskState(this.projectId, this.variantId));
    if (state.yamlHash === this.baseHash && (state.head?.sidecarHash ?? null) === this.sidecarHash) return;
    const desk = this.store.peeking ? null : this.doc();
    if (this.store.peeking) this.store.unpeek();
    const current = this.doc();
    const unsaved = JSON.stringify(current) !== this.savedJson;
    let loaded: DeskLoad;
    if (unsaved && desk) {
      // Edits here not saved yet: this desk's layout over their netlist.
      const merged = patchYamlLayout(state.yaml, deskToYamlLayout(desk, (parseYaml(state.yaml) ?? {}) as NetlistDoc));
      const compiled = this.compile(merged);
      loaded = { ...compiled, doc: overlayDesk(compiled.doc, desk, partsOf(this.yaml)) };
    } else {
      loaded = this.docFromState(state, current, partsOf(this.yaml));
    }
    const beforeShape = shape(current);
    const beforeYaml = this.yaml;
    if (shape(loaded.doc) !== beforeShape) {
      this.store.adopt(loaded.doc);
      this.steps.push({ beforeShape, beforeYaml, afterShape: shape(this.doc()), afterYaml: state.yaml });
      if (this.steps.length > 20) this.steps.shift();
    }
    this.takeState(state, this.doc());
    if (unsaved) {
      // The merged desk (their netlist, this layout) still has to be written.
      this.savedJson = '';
      this.changed();
    }
    this.hooks.onExternal(version ?? state.head, loaded.notes);
    this.hooks.onVersions();
    this.computeDrift();
  }

  private takeState(state: DeskState, doc: CircuitDoc): void {
    this.yaml = state.yaml;
    this.baseHash = state.yamlHash;
    this.sidecarHash = state.head?.sidecarHash ?? null;
    this.savedJson = JSON.stringify(doc);
  }

  private compile(yaml: string): DeskLoad {
    const compiled = compileFromYaml(yaml);
    const read = readDoc(compiled.doc);
    if ('error' in read) throw new Error(read.error);
    return { doc: read.doc, findings: compiled.lvs.findings, notes: compiled.layout.reconciled ?? [] };
  }

  private docFromState(state: DeskState, previous: CircuitDoc | null, previousParts: ReadonlySet<string>): DeskLoad {
    if (state.sidecar) {
      const read = readDoc(state.sidecar.doc);
      if (!('error' in read)) return { doc: read.doc, findings: [], notes: [] };
    }
    const compiled = this.compile(state.yaml);
    const old = state.staleSidecar?.doc ?? previous;
    const parts = state.staleSidecar ? new Set(state.staleSidecar.yamlParts ?? []) : previousParts;
    return { ...compiled, doc: overlayDesk(compiled.doc, old, parts) };
  }

  private computeDrift(): void {
    try {
      const doc = this.doc();
      const layout = deskToYamlLayout(doc, (parseYaml(this.yaml) ?? {}) as NetlistDoc);
      const yaml = patchYamlLayout(this.yaml, layout);
      this.hooks.onDrift(deskDrift(doc, yaml, layout));
    } catch {
      this.hooks.onDrift(null);
    }
  }

  /** "Update netlist from desk": the desk's wiring, parts and values become the declared netlist. */
  async updateNetlistFromDesk(): Promise<void> {
    await this.flush();
    const doc = this.doc();
    const withLayout = patchYamlLayout(this.yaml, deskToYamlLayout(doc, (parseYaml(this.yaml) ?? {}) as NetlistDoc));
    const yaml = netlistFromDesk(doc, withLayout);
    const result = await call<DeskSaveResult>(apiUrls.deskState(this.projectId, this.variantId), {
      method: 'PUT',
      body: JSON.stringify({ yaml, doc, baseHash: this.baseHash, allowIntent: true, clientId: this.clientId }),
    });
    this.yaml = yaml;
    this.baseHash = result.yamlHash;
    this.sidecarHash = result.version.sidecarHash;
    this.savedJson = JSON.stringify(doc);
    this.hooks.onVersions();
    this.computeDrift();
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
    await this.pull(result.version);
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
