// Everything around the 3D view: the two bars and their menus, the camera buttons, the empty desk,
// the hint and toast, and the "save first?" popup. The parts panel, the selection card, the dock, the
// Code panel, the problems button, hover info and the Hold buttons have modules of their own; this
// wires them up and refreshes them all when anything changes.

import { formatClock } from '../app/clock-text';
import { checkDesk, DeskSync, shape } from '../app/desk-sync';
import { DeskSyncUI } from './desk-sync-ui';
import type { SceneSync } from '../app/scene-sync';
import type { Simulation } from '../app/simulation';
import { forgetOwnUf2 } from '../engine/sim/pico/chip';
import type { Store } from '../app/store';
import type { Tools } from '../app/tools/tools';
import { emptyDoc, WIRE_COLORS, type CircuitDoc } from '../engine/circuit';
import { readDoc } from '../engine/document';
import { PARTS } from '../engine/parts';
import type { View } from '../view/view';
import { earlyLibrary } from './early';
import { CodePanel } from './codepanel';
import { LocksDrawer } from './locks-drawer';
import { localProjectDatasheetUrl } from '../shared/project-links';
import {
  apiUrls,
  buildWorkspaceHref,
  canonicalDeskUrl,
  PAGE_LABELS,
  parseDeskUrl,
  updateDeskUrl,
  type DeskUrlState,
} from '../shared/urls';
import { benchSelectionContext } from './bench-context';
import { Dock } from './dock';
import { whileBusy } from '../loading';
import { $, capitalise, download, el, keyText, paintKeys, safeFileName, setText } from './dom';
import { HoldChips } from './hold-chips';
import { HoverCard } from './hover';
import { Inspector, WIRE_CSS } from './inspector';
import { Issues } from './issues';
import type { Library } from './library';
import { closeMenus, installMenus, openSub } from './menus';
import { pxSVG, wireIcon } from './px';
import { SelectionBar } from './selection-bar';
import { readFlag, readSetting, writeFlag, writeSetting } from './settings';
import { TagLayer } from './tags';
import { settledDesk } from '../engine/rails';
import { compileFromYaml } from '../engine/compile/pipeline';
import { clearCompileLvs, installCompileLvs, lvsSheetHeight, showCompileLvs } from './compile-lvs';
import { lvsFocus } from '../app/lvs-focus';
import type { LvsFinding } from '../shared/lvs';
import { Box3, Vector3 } from 'three';
import { listWorkspaces, loadWorkspace, saveWorkspace, slugFromName } from './agent-workspaces';
import { fetchProject, listProjects, saveProjectLock } from './project-client';
import type { ProjectDetail, ProjectLock } from '../shared/project-types';
import {
  fetchCircuitLibraryDesk,
  fetchCircuitLibraryNetlist,
  listCircuitLibrary,
  normalizeCircuitQueryPath,
} from './circuit-library';

import { NoteLayer } from './notes';

/** The biggest real circuit is a few hundred KB; reading something far larger would hang the page. */
const MAX_FILE_BYTES = 20e6;
const PANEL_WIDTH = 296;
const CODE_WIDTH = 480;
/** Millimetres of board kept in view around a picked LVS finding. */
const FINDING_ROOM = 12;

/** A speed the circuit really runs at, in two figures: 0.42, 0.081, 0.0035. */
const formatSpeed = (x: number): string => (x >= 0.1 ? x.toFixed(2) : String(Number(x.toPrecision(2))));

export class UI {
  private readonly library: Library;
  private readonly inspector: Inspector;
  private readonly issues: Issues;
  private readonly holdChips: HoldChips;
  private readonly tagLayer: TagLayer;
  private readonly notes: NoteLayer;
  private readonly hover: HoverCard;
  private readonly selectionBar: SelectionBar;
  private readonly dock: Dock;
  private readonly code: CodePanel;
  private readonly locksDrawer: LocksDrawer;
  private toastTimer = 0;
  private wiresHidden = false;
  /** The circuit can't keep up with the speed asked for. */
  private behind = false;
  /** Settles the popup's question: whether to go ahead. */
  private answer: ((go: boolean) => void) | null = null;
  /** The popup's main button saves first (`save`), or only goes ahead (`go`). */
  private askKind: 'save' | 'go' = 'save';

  constructor(
    private readonly store: Store,
    private readonly tools: Tools,
    private readonly view: View,
    private readonly sync: SceneSync,
    private readonly sim: Simulation,
  ) {
    installMenus();
    installCompileLvs((finding, look) => this.showFinding(finding, look));
    paintKeys();
    this.graphicsPreviews();

    tools.snapping = readFlag('snapping', true);
    tools.pinNames = readFlag('pinNames', false);
    tools.magnifier = readFlag('magnifier', true);
    tools.selectFirst = readFlag('selectFirst', false);
    this.tagLayer = new TagLayer($('#tags'), view);
    this.notes = new NoteLayer($('#tags').parentElement!, view, store, sync);
    this.library = earlyLibrary();
    this.library.attach(tools);
    this.code = new CodePanel(
      store,
      sim,
      (id) => this.inspector.pickFile('firmware', id),
      () => this.refresh(),
    );
    this.dock = new Dock(store, sync, sim, tools);
    this.locksDrawer = new LocksDrawer(
      $('#locks-drawer'),
      (m) => this.toast(m),
      (lock) => this.toggleLock(lock),
    );
    $('#locks-btn').addEventListener('click', () => this.locksDrawer.toggle());
    this.inspector = new Inspector(
      {
        store,
        tools,
        sim,
        sync,
        toast: (m) => this.toast(m),
        openCode: (id) => this.code.open(id),
        showBus: () => this.dock.show('bus'),
        lockFor: (ref) => {
          const detail = this.projectDetail;
          const lock = detail?.locks.find((l) => l.ref === ref);
          if (!detail || !lock) return null;
          return { lock, deps: { projectId: detail.id, docs: detail.docs, toggle: (l) => this.toggleLock(l) } };
        },
        benchContext: () => {
          if (!this.projectDetail) return null;
          const picks = this.tools.group.length ? this.tools.group : this.tools.selection ? [this.tools.selection] : [];
          return benchSelectionContext(this.store.doc, picks);
        },
        openBench: () => $<HTMLAnchorElement>('#bench-btn').click(),
        datasheetUrl: (defId) => {
          const detail = this.projectDetail;
          if (!detail) return null;
          return localProjectDatasheetUrl(detail.id, detail.docs, defId);
        },
      },
      (color) => (this.library.ledColor = color),
    );
    this.issues = new Issues(store, tools, sim);
    this.holdChips = new HoldChips(tools, sim, sync, view);
    this.hover = new HoverCard(store, tools, sync, sim);
    this.selectionBar = new SelectionBar(tools, view);

    this.bindBar1();
    this.bindMenu();
    this.bindWorkspaces();
    this.bindCircuitLibrary();
    this.bindProjects();
    this.updateProjectContext();
    this.bindBar2();
    this.bindDesk();
    this.bindKeys();
    this.bindAsk();
    $('#deskmsg-new').addEventListener('click', () => void this.newCircuit());
    // The page is going away: a project desk saves what's waiting, and the browser asks before a
    // scratch circuit with changes (or a project desk that can't be saved) is lost.
    window.addEventListener('beforeunload', (e) => {
      if (this.deskSync ? this.deskSync.leaving() : this.scratchUnsaved()) e.preventDefault();
    });
    this.setWiresHidden(readFlag('hideWires', false));
    sim.setFlowEnabled(readFlag('flow', false));
    this.setGraphics(readSetting('wireQuality') === 'fast' ? 'low' : 'high', false);

    tools.toast = (message) => this.toast(message);
    this.notes.toast = (message) => this.toast(message);
    tools.onNoteAdded = (at) => this.notes.start(at);
    tools.onToggleNotes = () => this.notes.toggle();
    this.notes.onHiddenChange = () => this.syncChecks();
    tools.onChange(() => this.refresh());
    store.subscribe(() => {
      this.refresh();
      this.recheck();
    });
    sim.onChange(() => this.refresh());
    sim.onFrame(() => this.refreshClock());
    view.onCameraChange(() => this.syncViewButtons());
    this.refresh();
    this.syncViewButtons();

    const deskUrl = parseDeskUrl(location.search, location.hash);
    if (deskUrl.debug) this.startPerfReadout();
    // One-shot params and legacy aliases are consumed now; the address keeps only persistent state.
    const canonical = canonicalDeskUrl(location.href);
    const current = `${location.pathname}${location.search}${location.hash}`;
    if (canonical !== current) history.replaceState(null, '', canonical);
    // The loader stays until it's on the desk, so the last circuit doesn't show first.
    this.opened = this.openFromUrl(deskUrl)
      .catch((error: unknown) => {
        this.showMessage('This link does not open', errorText(error), {
          href: buildWorkspaceHref('projects'),
          label: `Go to ${PAGE_LABELS.projects}`,
        });
      })
      .then(() => {
        if (deskUrl.panel === 'locks' && this.projectDetail) this.locksDrawer.open();
      });
  }

  /** The circuit or project variant the address asks for, if any. */
  private async openFromUrl(url: DeskUrlState): Promise<void> {
    if (url.new) await this.newCircuit();
    const slug = url.netlist ?? url.desk;
    if (slug) {
      if (!/^[\w.-]+$/.test(slug)) throw new Error(`“${slug}” is not a circuit name`);
      const r = await fetch(url.desk !== null ? apiUrls.circuitDeskJson(slug) : apiUrls.circuitNetlist(slug));
      // The dev server answers a missing file with a page.
      if (!r.ok || r.headers.get('content-type')?.includes('html')) throw new Error(`There is no circuit “${slug}”`);
      if (url.desk === null) return this.importYamlText(await r.text(), `${slug}.yaml`);
      const read = readDoc(await r.json());
      if ('error' in read) throw new Error(read.error);
      if (read.notes.length && !(await this.confirmPartial(`${slug}.breadboard.json`, read.notes))) return;
      if (await this.swapIn(read.doc)) this.toast(`Loaded ${slug}`);
    } else if (url.circuit) await this.openCircuitLibraryPath(url.circuit);
    else if (url.project) await this.openProjectVariant(url.project, url.variant ?? undefined);
  }

  // ---- Project autosave: a project desk is its files (src/app/desk-sync.ts) ----
  //
  // Nothing is kept in the browser. A project variant's desk is autosaved to the project (layout in
  // the variant YAML, the whole desk in its sidecar, every change a version); any other circuit is a
  // scratch desk that lives until it's saved to a file.

  private deskSync: DeskSync | null = null;
  private readonly deskSyncUI = new DeskSyncUI((message, ms) => this.toast(message, ms));

  /**
   * Saves what's waiting and stops autosaving to the project. Await it before anything else goes on
   * the desk: a save still under way would write that into the project.
   */
  private async leaveProject(): Promise<void> {
    const sync = this.deskSync;
    if (!sync) return;
    this.deskSync = null;
    this.deskSyncUI.attach(null);
    await sync.flush();
    sync.stop();
  }

  // ---- LVS: the wiring on the desk against its netlist ----

  /** The netlist of an imported scratch circuit; a project desk has its own (DeskSync). */
  private scratchNetlist: string | null = null;
  private checkTimer = 0;
  private checkedShape = '';

  /** Checks the desk again if its content (not only a switch) changed, or (`force`) the netlist did. */
  private recheck(force = false): void {
    if (this.deskSync === null && this.scratchNetlist === null) return clearCompileLvs();
    if (!force && shape(settledDesk(this.store.doc)) === this.checkedShape) return;
    window.clearTimeout(this.checkTimer);
    this.checkTimer = window.setTimeout(() => {
      const netlist = this.deskSync?.netlist ?? this.scratchNetlist;
      const desk = settledDesk(this.store.doc);
      this.checkedShape = shape(desk);
      // A past version being looked at has its own netlist: it isn't checked.
      if (netlist === null || this.store.peeking) return clearCompileLvs();
      const { drift, findings } = checkDesk(desk, netlist);
      showCompileLvs(findings);
      this.deskSyncUI.setDrift(this.deskSync ? drift : null);
    });
  }

  /** Lights a finding of the LVS list on the desk, and turns the camera to it when it was just picked. */
  private showFinding(finding: LvsFinding | null, look: boolean): boolean {
    const focus = finding && lvsFocus(this.store.doc, finding);
    if (!focus) {
      this.tools.clearNetTraceFocus();
      return false;
    }
    if (look) this.tools.deselect();
    this.tools.setNetTraceFocus({ ...focus, strips: [] });
    if (look) {
      const box = new Box3();
      for (const ref of focus.frame) {
        const at = this.sync.holeWorld(ref);
        if (at) box.expandByPoint(at);
      }
      if (finding.code === 'open-net' && !box.isEmpty()) {
        // Also the nearest place to connect it to.
        const from = box.getCenter(new Vector3());
        const targets = focus.holes.map((ref) => this.sync.holeWorld(ref)).filter((at) => at !== null);
        const nearest = targets.sort((a, b) => a.distanceTo(from) - b.distanceTo(from))[0];
        if (nearest) box.expandByPoint(nearest);
      }
      if (!box.isEmpty()) this.view.fit(box.expandByScalar(FINDING_ROOM));
    }
    return true;
  }

  // ---- bar 1: the name, running, the menu ----

  private bindBar1(): void {
    const name = $<HTMLInputElement>('#name');
    const fit = (): void => fitName(name);
    name.addEventListener('input', fit);
    // Measured in the bar's font, which may still be loading on the first paint.
    void document.fonts?.ready.then(fit);
    name.addEventListener('change', () => {
      const value = name.value.trim();
      this.store.update((doc) => {
        doc.name = value || undefined;
      });
    });
    name.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === 'Escape') name.blur();
    });
    name.addEventListener('blur', () => {
      name.value = this.store.doc.name ?? 'Untitled circuit';
      fit();
    });

    $('#power').addEventListener('click', () => this.tools.toggleRunning());
    $('#pause').addEventListener('click', () => this.tools.togglePause());
    $('#step').addEventListener('click', () => this.tools.step());
    document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((b) =>
      b.addEventListener('click', () => {
        this.sim.timeScale = Number(b.dataset.speed);
        this.refresh();
      }),
    );
  }

  private bindMenu(): void {
    document.querySelectorAll<HTMLElement>('[data-file]').forEach((b) =>
      b.addEventListener('click', () => {
        closeMenus();
        const what = b.dataset.file;
        if (what === 'new') void this.newCircuit();
        else if (what === 'open') $<HTMLInputElement>('#import-file').click();
        else if (what === 'import-yaml') $<HTMLInputElement>('#import-yaml').click();
        else if (what === 'add') $<HTMLInputElement>('#add-file').click();
        else if (what === 'workspace-save') void this.saveWorkspaceSlot();
        else this.saveToFile();
      }),
    );
    // A saved circuit dropped on the page opens as a new circuit, like File > Open; nothing is replaced.
    const hasFiles = (e: DragEvent): boolean => !!e.dataTransfer?.types.includes('Files');
    window.addEventListener('dragover', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = 'copy';
    });
    window.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      // In the application's frame, files are opened by the page around it.
      if (document.documentElement.classList.contains('embed')) return;
      const file = e.dataTransfer!.files[0];
      if (file) void this.openFile(file);
    });
    const picker = $<HTMLInputElement>('#import-file');
    picker.addEventListener('change', () => {
      const file = picker.files?.[0];
      picker.value = '';
      if (file) void this.openFile(file);
    });
    const adder = $<HTMLInputElement>('#add-file');
    adder.addEventListener('change', () => {
      const file = adder.files?.[0];
      adder.value = '';
      if (file) void this.openFile(file, true);
    });
    const yamlPicker = $<HTMLInputElement>('#import-yaml');
    yamlPicker.addEventListener('change', () => {
      const file = yamlPicker.files?.[0];
      yamlPicker.value = '';
      if (file) void this.openYamlFile(file);
    });
    document
      .querySelectorAll<HTMLButtonElement>('[data-gfx]')
      .forEach((b) => b.addEventListener('click', () => this.setGraphics(b.dataset.gfx === 'low' ? 'low' : 'high')));
    $('#set-magnifier').addEventListener('click', () => {
      this.tools.magnifier = !this.tools.magnifier;
      writeFlag('magnifier', this.tools.magnifier);
      this.syncChecks();
    });
    $('[data-check="names"]').addEventListener('click', () => {
      this.tools.pinNames = !this.tools.pinNames;
      writeFlag('pinNames', this.tools.pinNames);
      this.syncChecks();
      this.tools.restyle();
    });
    this.syncChecks();
  }

  private bindBar2(): void {
    const swatches = $('#swatches');
    WIRE_COLORS.forEach((c, i) => {
      const b = el('button', 'swb');
      b.dataset.color = c;
      b.dataset.tip = capitalise(c);
      b.dataset.key = String(i + 1);
      b.setAttribute('aria-label', capitalise(c));
      const sw = el('span', 'swatch');
      sw.style.background = WIRE_CSS[c];
      b.append(sw, el('small', '', String(i + 1)));
      b.addEventListener('click', () => {
        this.tools.setWireColor(c);
        closeMenus();
      });
      swatches.append(b);
    });
    $('#hide-wires').addEventListener('click', () => this.setWiresHidden(!this.wiresHidden));
    $('[data-check="flow"]').addEventListener('click', () => {
      this.sim.setFlowEnabled(!this.sim.flowEnabled);
      writeFlag('flow', this.sim.flowEnabled);
      this.syncChecks();
    });
    $('#t-rotate').addEventListener('click', () => this.tools.rotate());
    $('#t-delete').addEventListener('click', () => this.tools.deleteSelection());
    $('#t-undo').addEventListener('click', () => this.tools.undo());
    $('#t-redo').addEventListener('click', () => this.store.redo());
    $('#t-wire').addEventListener('click', () => this.tools.toggleWireTool());
    $('#t-note').addEventListener('click', () => this.tools.toggleNoteTool());
    $('#hide-notes').addEventListener('click', () => this.notes.toggle());
    $('#t-select').addEventListener('click', () => (this.tools.selecting = !this.tools.selecting));
    $('#snap').addEventListener('click', () => {
      this.tools.snapping = !this.tools.snapping;
      writeFlag('snapping', this.tools.snapping);
      this.refresh();
    });
    $('#lock').addEventListener('click', () => this.tools.toggleSelectFirst());
    $('#code').addEventListener('click', () => this.code.toggle());
  }

  // ---- the desk ----

  private bindDesk(): void {
    $('#fit').addEventListener('click', () => this.view.fit(this.sync.boardsBox()));
    $('#zoom-in').addEventListener('click', () => this.view.zoom(0.7));
    $('#zoom-out').addEventListener('click', () => this.view.zoom(1 / 0.7));
    document
      .querySelectorAll<HTMLButtonElement>('[data-view]')
      .forEach((b) => b.addEventListener('click', () => this.view.setTopView(b.dataset.view === 'top')));
    $('#hint-x').addEventListener('click', (e) => {
      e.stopPropagation();
      this.tools.cancel();
    });

    const work = $('#work');
    const fold = $('#fold');
    const syncFold = (): void => {
      const closed = work.classList.contains('collapsed');
      fold.dataset.tip = closed ? 'Show parts' : 'Hide parts';
      fold.setAttribute('aria-label', fold.dataset.tip);
    };
    fold.addEventListener('click', () => {
      const closed = work.classList.toggle('collapsed');
      writeSetting('panel', closed ? 'closed' : 'open');
      syncFold();
    });
    syncFold();

    // The on-screen keyboard shrinks the page (see the viewport tag in desk/index.html): keep the box
    // being typed in on screen once it has.
    window.visualViewport?.addEventListener('resize', () => {
      const f = document.activeElement;
      if (f instanceof HTMLInputElement || f instanceof HTMLTextAreaElement) f.scrollIntoView({ block: 'nearest' });
    });

    // The parts or Code panel lies over the right of the view: framing (F, Home) centres in what's
    // left of it.
    this.view.coveredBottom = () =>
      Math.max(parseFloat(getComputedStyle(work).getPropertyValue('--dh')) || 0, lvsSheetHeight());
    // Only the side panel counts; the selection card is ignored (owner).
    this.view.coveredRight = () =>
      this.code.isOpen ? CODE_WIDTH : work.classList.contains('collapsed') ? 0 : PANEL_WIDTH;
  }

  private bindKeys(): void {
    window.addEventListener('keydown', (e) => {
      if ($('#ask').classList.contains('open')) return;
      const target = e.target as HTMLElement | null;
      const typing = !!target?.closest?.('input, select, textarea, [contenteditable]');
      if (e.key === 'Escape' && typing) {
        target?.blur();
        return;
      }
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (k === 's' || k === 'o')) {
        e.preventDefault();
        closeMenus();
        if (k === 's') this.saveToFile();
        else $<HTMLInputElement>('#import-file').click();
        return;
      }
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === '/') {
        e.preventDefault();
        if (this.code.isOpen) this.code.close();
        $('#work').classList.remove('collapsed');
        this.library.focusSearch();
      } else if (e.key === '?') {
        closeMenus();
        $('#menu-main').classList.add('open');
        $('[data-menu=main]').setAttribute('aria-expanded', 'true');
        openSub($('#sub-keys'));
      }
    });
    // Drop focus after clicking a control so the shortcuts keep going to the workbench.
    document.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest?.('button');
      if (b && !b.classList.contains('dd')) b.blur();
    });
  }

  // ---- settings ----

  private graphicsPreviews(): void {
    const hole = (x: number, y: number): string =>
      `<rect x="${x - 2}" y="${y - 2}" width="4" height="4" rx="1" fill="#45423d" opacity=".55"/>`;
    const holes = Array.from({ length: 11 }, (_, i) => hole(14 + i * 9.2, 35)).join('');
    const board = `<rect x="6" y="26" width="108" height="18" rx="3" fill="#f9f8f4" stroke="#d6d1c6"/>`;
    const d = 'M23 35Q60 -6 97 35';
    $('#gfx-high').innerHTML =
      board +
      holes +
      `<path d="M24 38Q61 0 98 38" stroke="rgba(31,29,26,.18)" stroke-width="5" fill="none" stroke-linecap="round"/><path d="${d}" stroke="#a52820" stroke-width="5.2" fill="none" stroke-linecap="round"/><path d="${d}" stroke="#e2362a" stroke-width="3.6" fill="none" stroke-linecap="round"/>`;
    // Low: the same wire on a coarse grid of square cells, no outline, no shadow.
    let px = '';
    const seen = new Set<string>();
    for (let i = 0; i <= 60; i++) {
      const t = i / 60;
      const x = (1 - t) * (1 - t) * 23 + 2 * (1 - t) * t * 60 + t * t * 97;
      const y = (1 - t) * (1 - t) * 35 + 2 * (1 - t) * t * -6 + t * t * 35;
      const gx = Math.round(x / 4) * 4;
      const gy = Math.round(y / 4) * 4;
      const k = `${gx},${gy}`;
      if (seen.has(k)) continue;
      seen.add(k);
      px += `<rect x="${gx - 2}" y="${gy - 2}" width="4" height="4" fill="#e2362a"/>`;
    }
    $('#gfx-low').innerHTML =
      `<rect x="6" y="26" width="108" height="18" fill="#f9f8f4" stroke="#d6d1c6"/>` +
      Array.from(
        { length: 11 },
        (_, i) => `<rect x="${12 + i * 9.2}" y="33" width="4" height="4" fill="#45423d" opacity=".55"/>`,
      ).join('') +
      px;
  }

  /** Graphics: High draws smoother wires at full resolution; Low uses simpler wires and fewer pixels. */
  private setGraphics(g: 'high' | 'low', save = true): void {
    this.sync.wires.setQuality(g === 'low' ? 'fast' : 'smooth');
    this.view.setLow(g === 'low');
    document.querySelectorAll<HTMLButtonElement>('[data-gfx]').forEach((b) => {
      const on = b.dataset.gfx === g;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
    if (save) writeSetting('wireQuality', g === 'low' ? 'fast' : 'smooth');
    this.view.invalidateShadows();
  }

  private setWiresHidden(on: boolean): void {
    this.wiresHidden = on;
    this.tools.setWiresHidden(on);
    writeFlag('hideWires', on);
    this.syncChecks();
  }

  private syncChecks(): void {
    $('[data-check="flow"]').setAttribute('aria-checked', String(this.sim.flowEnabled));
    $('[data-check="names"]').setAttribute('aria-checked', String(!this.tools.pinNames));
    $('#set-magnifier').setAttribute('aria-checked', String(this.tools.magnifier));
    this.syncEye('#hide-notes', 'notes', this.notes.isHidden);
    this.syncEye('#hide-wires', 'wires', this.wiresHidden);
  }

  /** A show/hide button: an open eye while its things show, a shut one while they're hidden. */
  private syncEye(button: string, what: string, shut: boolean): void {
    const eye = $(button);
    eye.setAttribute('aria-pressed', String(shut));
    const label = `${shut ? 'Show' : 'Hide'} ${what}`;
    eye.setAttribute('aria-label', label);
    eye.dataset.tip = label;
    const ic = eye.querySelector<HTMLElement>('.ic')!;
    const icon = shut ? 'eyeshut' : 'eye';
    if (ic.dataset.ic !== icon) {
      ic.dataset.ic = icon;
      ic.innerHTML = pxSVG(icon);
    }
  }

  // ---- files ----

  private hasSomething(doc: CircuitDoc = this.store.doc): boolean {
    return !!(
      doc.boards.length ||
      doc.parts.length ||
      doc.wires.length ||
      doc.supplies?.length ||
      doc.meters?.length ||
      doc.scopes?.length
    );
  }

  /** A circuit that isn't in a project, with changes that aren't in any file. */
  private scratchUnsaved(): boolean {
    return !this.deskSync && this.hasSomething() && this.store.changed;
  }

  /**
   * Before the circuit on the desk is replaced: a project desk is saved, and for anything that isn't
   * saved the user is asked. False if they'd rather stay.
   */
  private async saveFirst(): Promise<boolean> {
    const n = this.store.doc.name?.trim() || 'Untitled circuit';
    if (this.deskSync) {
      await this.deskSync.flush();
      if (!this.deskSync?.unsaved) return true;
      return this.ask(
        'save',
        `Save “${n}” first?`,
        'The last changes could not be saved to the project. A file keeps them.',
      );
    }
    if (!this.scratchUnsaved()) return true;
    return this.ask('save', `Save “${n}” first?`, 'Its changes are not in a file yet, and will be lost otherwise.');
  }

  /**
   * A file with things in it the desk can't load: says what will be left out before opening it, so
   * nobody saves over the original without noticing they're gone.
   */
  private confirmPartial(file: string, notes: readonly string[]): Promise<boolean> {
    return this.ask(
      'go',
      `Some of “${file}” can’t be opened`,
      `${notes.join('. ')}. The desk leaves those out. To keep the original file as it is, save under a new name afterwards.`,
    );
  }

  /** Asks in the popup; settles with whether to go ahead (saved first, if that was the choice). */
  private ask(kind: 'save' | 'go', title: string, text: string): Promise<boolean> {
    this.answer?.(false);
    this.askKind = kind;
    setText($('#ask-t'), title);
    setText($('#ask-p'), text);
    $<HTMLButtonElement>('#ask [data-ask=drop]').hidden = kind === 'go';
    setText($('#ask [data-ask=save]'), kind === 'go' ? 'Open without them' : 'Save to file');
    $('#ask').classList.add('open');
    const back = document.activeElement;
    $<HTMLButtonElement>('#ask [data-ask=save]').focus();
    return new Promise((resolve) => {
      this.answer = (go) => {
        this.answer = null;
        $('#ask').classList.remove('open');
        if (back instanceof HTMLElement) back.focus();
        resolve(go);
      };
    });
  }

  private bindAsk(): void {
    const ask = $('#ask');
    ask.addEventListener('click', (e) => {
      const what = (e.target as Element).closest<HTMLElement>('[data-ask]')?.dataset.ask;
      if (!what) {
        if (e.target === ask) this.answer?.(false);
        return;
      }
      if (what === 'save' && this.askKind === 'save') this.saveToFile();
      this.answer?.(what !== 'cancel');
    });
    window.addEventListener(
      'keydown',
      (e) => {
        if (!ask.classList.contains('open')) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          this.answer?.(false);
        } else if (e.key === 'Tab') {
          const f = [...ask.querySelectorAll<HTMLButtonElement>('button:not([hidden])')];
          const i = f.indexOf(document.activeElement as HTMLButtonElement);
          e.preventDefault();
          f[(i + (e.shiftKey ? f.length - 1 : 1)) % f.length].focus();
        }
      },
      true,
    );
  }

  /** A new, empty scratch circuit. Settles once it's on the desk. */
  private async newCircuit(): Promise<void> {
    const project = this.deskSync !== null;
    if (await this.swapIn(emptyDoc()))
      this.toast(project ? 'New scratch circuit. The project desk is saved in its files' : 'New circuit');
  }

  /**
   * Puts another circuit on the desk; a big one takes a moment to build, so the loader covers the desk.
   * Every way of opening something comes through here, so what's on the desk is saved (or given up by
   * the user) first; false if they'd rather keep it. Anything but the project's own desk (`project`)
   * is a scratch circuit: the project is left. `netlist` is the YAML it came from, to check it against.
   * `sync` is the autosave of a project's desk: it starts in the same step that puts the desk there.
   */
  private async swapIn(
    doc: CircuitDoc,
    options: { project?: boolean; netlist?: string; asked?: boolean; sync?: DeskSync; turn?: number } = {},
  ): Promise<boolean> {
    if (!options.asked && !(await this.saveFirst())) return false;
    const turn = options.turn ?? ++this.opening;
    await this.leaveProject();
    if (turn !== this.opening) return false;
    if (!options.project) this.setProject(null, null);
    this.hideMessage();
    this.tools.powerOff();
    this.tools.dropUnfinished();
    let opened = true;
    await whileBusy($('#desk'), 'Opening the circuit', () => {
      // Something else was opened while the loader came up: that one goes on the desk.
      if (turn !== this.opening) return void (opened = false);
      this.code.forget();
      this.inspector.forget();
      forgetOwnUf2();
      this.scratchNetlist = options.netlist ?? null;
      this.store.replace(doc);
      if (options.sync) {
        this.deskSync = options.sync;
        this.deskSyncUI.attach(options.sync);
        options.sync.start();
      }
      this.recheck(true);
      this.view.fit(this.sync.boardsBox(), false);
    });
    return opened;
  }

  /** Counts what was asked to go on the desk, so an answer that comes late cannot replace a newer one. */
  private opening = 0;

  /** Something to say in place of the desk, with a way on: a link that doesn't open, a PCB-only variant. */
  private showMessage(title: string, text: string, link: { href: string; label: string }): void {
    setText($('#deskmsg-t'), title);
    setText($('#deskmsg-p'), text);
    const a = $<HTMLAnchorElement>('#deskmsg-a');
    a.href = link.href;
    setText(a, link.label);
    $('#deskmsg').hidden = false;
    $('#app').classList.add('no-desk');
  }

  private hideMessage(): void {
    $('#deskmsg').hidden = true;
    $('#app').classList.remove('no-desk');
  }

  /** Settles once a circuit asked for in the address (if any) is on the desk, so the loader can go. */
  readonly opened: Promise<void>;

  /**
   * Fills a menu's list each time its button is pointed at or clicked. Both happen for one click, so
   * the list is replaced whole, and only by the latest answer.
   */
  private fillOnOpen(button: string, list: string, items: () => Promise<Node[]>): void {
    let turn = 0;
    const fill = async (): Promise<void> => {
      const mine = ++turn;
      const nodes = await items();
      if (mine === turn) $(list).replaceChildren(...nodes);
    };
    $(button).addEventListener('pointerenter', () => void fill());
    $(button).addEventListener('click', () => void fill());
  }

  private menuItem(label: string, sub: string, title: string, open: () => Promise<unknown>): HTMLButtonElement {
    const b = el('button', 'mi');
    b.setAttribute('role', 'menuitem');
    b.append(el('span', '', label));
    if (sub) b.append(el('span', 'mi-sub', sub));
    b.title = title;
    b.addEventListener('click', () => {
      closeMenus();
      void open().catch((error: unknown) => this.toast(errorText(error), 6000));
    });
    return b;
  }

  private bindCircuitLibrary(): void {
    this.fillOnOpen('#circuit-library-btn', '#menu-circuit-library', async () => {
      const items = await listCircuitLibrary();
      if (!items.length) return [el('p', 'mi-note', 'Start npm run dev to browse circuits/*.yaml')];
      return items.map((item) =>
        this.menuItem(
          item.name,
          item.path.replace(/^circuits\//, ''),
          item.kind === 'desk' ? 'A saved desk layout' : 'A netlist, laid out when it opens',
          () => this.openCircuitLibraryPath(item.path),
        ),
      );
    });
  }

  // ---- Linked hardware projects (files-first context bar) ----

  private projectDetail: ProjectDetail | null = null;
  private projectVariantId: string | null = null;

  /** The project the desk shows, or none: the chip, the Locks drawer, the way back to the application, the address. */
  private setProject(detail: ProjectDetail | null, variantId: string | null): void {
    this.projectDetail = detail;
    this.projectVariantId = variantId;
    this.locksDrawer.setProject(detail);
    const at = updateDeskUrl(location.href, {
      project: detail?.id ?? null,
      variant: variantId,
      ...(detail ? {} : { panel: null }),
    });
    history.replaceState(null, '', at);
    this.updateProjectContext();
  }

  /** Signs a lock as it is shown, or takes the signature off; every card of it follows. */
  private async toggleLock(lock: ProjectLock): Promise<void> {
    const detail = this.projectDetail;
    if (!detail) return;
    try {
      const { lock: now } = await saveProjectLock(detail.id, lock, lock.effectiveStatus !== 'locked');
      this.toast(`${now.effectiveStatus === 'locked' ? 'Locked' : 'Unlocked'} ${now.ref} ${now.mpn} as human`);
    } catch (error: unknown) {
      this.toast(errorText(error), 6000);
    }
    // Also after a refusal: the file may have changed since it was shown.
    const fresh = await fetchProject(detail.id).catch(() => null);
    if (!fresh || this.projectDetail?.id !== detail.id) return;
    this.projectDetail = fresh;
    this.locksDrawer.setProject(fresh);
    this.inspector.refresh();
  }

  /** Opens a variant's desk from the project files; `?project=&variant=` and the project menu. */
  private async openProjectVariant(projectId: string, variantId?: string): Promise<void> {
    if (!(await this.saveFirst())) return;
    const turn = ++this.opening;
    const detail = await fetchProject(projectId);
    if (turn !== this.opening) return;
    const variants = detail.variants;
    const variant = variantId ? variants.find((v) => v.id === variantId) : variants[0];
    if (!variant) {
      if (!variants.length) throw new Error(`The project ${detail.id} has no variants yet`);
      throw new Error(
        `The project ${detail.id} has no variant “${variantId}”. It has: ${variants.map((v) => v.id).join(', ')}`,
      );
    }
    if (variant.deskLayoutMode === 'skip') {
      if (!(await this.swapIn(emptyDoc(), { project: true, asked: true, turn }))) return;
      this.setProject(detail, variant.id);
      showCompileLvs([
        {
          severity: 'warning',
          code: 'LVS_DESK_SKIPPED',
          ref: variant.id,
          message: 'This variant is PCB only: it has no 3D desk, so its wiring is not checked here.',
        },
      ]);
      this.showMessage(
        `${variant.id} is PCB only`,
        `This variant has no 3D desk. Its schematic and board are on its pages in the application.`,
        {
          href: buildWorkspaceHref('pcb', { project: detail.id, variant: variant.id }),
          label: `Open ${PAGE_LABELS.pcb}`,
        },
      );
      return;
    }
    // The desk is the project's files: loaded from them, autosaved to them, versioned.
    const sync = new DeskSync(this.store, detail.id, variant.id, {
      onStatus: (status) => this.deskSyncUI.status(status),
      onNetlist: () => this.recheck(true),
      onExternal: (version, notes) => {
        this.tools.dropUnfinished();
        this.deskSyncUI.external(version, notes);
      },
      onVersions: () => this.deskSyncUI.versionsChanged(),
    });
    const loaded = await sync.load();
    if (turn !== this.opening) return;
    if (!(await this.swapIn(loaded.doc, { project: true, asked: true, sync, turn }))) return;
    if (loaded.notes.length) this.toast(`Netlist changed since the desk was saved: ${loaded.notes.join('; ')}`, 9000);
    this.setProject(detail, variant.id);
  }

  private updateProjectContext(): void {
    const detail = this.projectDetail;
    const home = $<HTMLAnchorElement>('#home');
    home.href = buildWorkspaceHref(detail ? 'home' : 'projects', {
      project: detail?.id,
      variant: this.projectVariantId,
    });
    home.dataset.tip = detail ? `Back to ${detail.id}` : `Go to ${PAGE_LABELS.projects}`;
    home.setAttribute('aria-label', home.dataset.tip);
    $('#proj-ctx').hidden = !detail;
    if (!detail) return;
    $<HTMLAnchorElement>('#bench-btn').href = buildWorkspaceHref('bench', {
      project: detail.id,
      variant: this.projectVariantId,
    });
    $('#proj-label').replaceChildren(
      el('span', '', detail.id),
      ' ',
      el('span', 'sep', '▸'),
      ' ',
      el('span', '', this.projectVariantId ?? ''),
    );
  }

  private bindProjects(): void {
    this.fillOnOpen('#proj-btn', '#menu-proj-list', async () => {
      const { items, roots } = await listProjects();
      if (!items.length) {
        const why = roots.length
          ? `No hardware projects with hwb.yaml in ${roots.join(', ')}. Set HWB_PROJECT_ROOTS.`
          : 'Start npm run dev to read linked hardware projects.';
        return [el('p', 'mi-note', why)];
      }
      return items.flatMap((project) => {
        const head = el('div', 'mi-note', project.id);
        head.title = project.dir;
        return [
          head,
          ...project.variants.map((variant) => {
            const b = this.menuItem(
              variant.id,
              variant.deskLayoutMode === 'skip' ? 'PCB only' : '',
              `${project.id}/${variant.path}`,
              () => this.openProjectVariant(project.id, variant.id),
            );
            if (this.projectDetail?.id === project.id && this.projectVariantId === variant.id) b.classList.add('cur');
            return b;
          }),
        ];
      });
    });
  }

  private async openCircuitLibraryPath(raw: string): Promise<void> {
    const path = normalizeCircuitQueryPath(raw);
    if (/\.breadboard\.json$/i.test(path)) {
      if (await this.swapIn(await fetchCircuitLibraryDesk(path))) this.toast(`Loaded ${path}`);
      return;
    }
    const text = await fetchCircuitLibraryNetlist(path);
    const label = path.split('/').pop() ?? path;
    await this.importYamlText(text, label);
  }

  private bindWorkspaces(): void {
    this.fillOnOpen('#workspaces-btn', '#menu-workspaces-list', async () => {
      const items = await listWorkspaces();
      if (!items.length) return [el('p', 'mi-note', 'None yet. “Save to Saved desks…” puts this one here.')];
      return items.map((w) =>
        this.menuItem(w.name, w.slug, new Date(w.updatedAt).toLocaleString(), async () => {
          if (await this.swapIn(await loadWorkspace(w.slug))) this.toast(`Opened “${w.name}”`);
        }),
      );
    });
  }

  private async saveWorkspaceSlot(): Promise<void> {
    const guess = slugFromName(this.store.doc.name);
    const slug = window.prompt('Name in Saved desks', guess)?.trim();
    if (!slug) return;
    try {
      const taken = (await listWorkspaces()).some((w) => w.slug === slug);
      if (taken && !window.confirm(`Saved desks already has “${slug}”. Replace it?`)) return;
      const where = await saveWorkspace(slug, this.store.doc);
      this.store.markSaved();
      this.toast(where === 'disk' ? `Saved agent-out/${slug}.breadboard.json` : `Saved “${slug}” in this browser`);
    } catch (err: unknown) {
      this.toast(errorText(err));
    }
  }

  private saveToFile(): void {
    const doc = settledDesk(this.store.doc);
    const json = JSON.stringify(doc, null, 2);
    download(`${safeFileName(doc.name, 'circuit')}.breadboard.json`, new Blob([json], { type: 'application/json' }));
    this.store.markSaved();
  }

  /** Import a YAML netlist (compile + LVS) then load the resulting desk document. */
  private async importYamlText(text: string, label: string): Promise<void> {
    const read = readDoc(compileFromYaml(text).doc);
    if ('error' in read) throw new Error(read.error);
    if (read.notes.length && !(await this.confirmPartial(label, read.notes))) return;
    if (await this.swapIn(read.doc, { netlist: text })) this.toast(`Imported ${label}`);
  }

  private async openYamlFile(file: File): Promise<void> {
    if (file.size > MAX_FILE_BYTES) {
      this.toast('That netlist file is too large');
      return;
    }
    try {
      await this.importYamlText(await file.text(), file.name);
    } catch (error) {
      this.toast(errorText(error), 6000);
    }
  }

  /** Opens a saved circuit in place of this one, or (`add`) puts it on the desk beside this one. */
  private async openFile(file: File, add = false): Promise<void> {
    if (file.size > MAX_FILE_BYTES) return this.toast('That file is too big to be a breadboard circuit');
    let read: ReturnType<typeof readDoc>;
    try {
      read = readDoc(JSON.parse(await file.text()));
    } catch {
      return this.toast('That file isn’t a breadboard circuit');
    }
    if ('error' in read) return this.toast(read.error);
    if (read.notes.length && !(await this.confirmPartial(file.name, read.notes))) return;
    if (add) {
      this.tools.addCircuit(read.doc, 'right');
      this.toast(`Added ${file.name}. Drag it into place`);
    } else if (await this.swapIn(read.doc)) this.toast(`Opened ${file.name}`);
  }

  // ---- refresh ----

  private refresh(): void {
    this.holdChips.refresh();
    this.tagLayer.update(this.tools.tags);
    this.library.refresh();
    this.refreshTools();
    this.refreshRun();
    this.issues.refresh();
    this.hover.refresh();
    this.code.refresh();
    $('#code').classList.toggle('on', this.code.isOpen);
    const name = $<HTMLInputElement>('#name');
    if (document.activeElement !== name) {
      name.value = this.store.doc.name ?? 'Untitled circuit';
      fitName(name);
    }
    const empty = $('#empty');
    empty.hidden = this.hasSomething();
    empty.classList.toggle('faded', this.tools.bringingIn || !!this.tools.placing);
    this.refreshHint();
    this.inspector.refresh();
    this.selectionBar.refresh();
  }

  private refreshTools(): void {
    const t = this.tools;
    const doc = this.store.doc;
    $<HTMLButtonElement>('#t-undo').disabled = !t.canUndo;
    $<HTMLButtonElement>('#t-redo').disabled = !this.store.canRedo;
    $<HTMLButtonElement>('#t-delete').disabled = !t.selection && !t.group.length;
    const sel = t.selection;
    const part = sel?.kind === 'part' ? doc.parts.find((p) => p.id === sel.id) : undefined;
    const board = sel?.kind === 'board' ? doc.boards.find((b) => b.id === sel.id) : undefined;
    const placing = t.placing?.kind;
    const groupParts = t.group.some((g) => {
      const p = g.kind === 'part' ? doc.parts.find((x) => x.id === g.id) : undefined;
      return p && PARTS[p.def]?.kind !== 'power';
    });
    $<HTMLButtonElement>('#t-rotate').disabled = !(
      groupParts ||
      (part && PARTS[part.def]?.kind !== 'power') ||
      (board && board.type.startsWith('strip')) ||
      (placing && placing !== 'power') ||
      t.carryingBoard?.startsWith('strip')
    );
    const selectBtn = $('#t-select');
    selectBtn.classList.toggle('on', t.selecting);
    selectBtn.setAttribute('aria-pressed', String(t.selecting));
    const wireBtn = $('#t-wire');
    wireBtn.classList.toggle('on', t.mode === 'wire');
    wireBtn.setAttribute('aria-pressed', String(t.mode === 'wire'));
    const noteBtn = $('#t-note');
    noteBtn.classList.toggle('on', t.mode === 'note');
    noteBtn.setAttribute('aria-pressed', String(t.mode === 'note'));
    const snap = $('#snap');
    snap.classList.toggle('on', t.snapping);
    snap.setAttribute('aria-pressed', String(t.snapping));
    const lock = $('#lock');
    lock.classList.toggle('on', t.selectFirst);
    lock.setAttribute('aria-pressed', String(t.selectFirst));

    const wire = sel?.kind === 'wire' ? doc.wires.find((w) => w.id === sel.id) : undefined;
    const color = wire?.color ?? t.wireColor;
    const ic = $('#wire-ic');
    if (ic.dataset.color !== color) {
      ic.dataset.color = color;
      ic.innerHTML = wireIcon(WIRE_CSS[color]);
    }
    document.querySelectorAll<HTMLElement>('.swb').forEach((b) => b.classList.toggle('on', b.dataset.color === color));
  }

  /** Power, Pause, Step, and the clock with its speed. */
  private refreshRun(): void {
    const sim = this.sim;
    const on = sim.isOn;
    $('#app').classList.toggle('running', on);
    const power = $('#power');
    setText($('#power-l'), on ? 'Power off' : 'Power on');
    power.setAttribute('aria-label', on ? 'Power off' : 'Power on');
    power.dataset.tip = on ? 'Turn the circuit off' : 'Turn the circuit on';
    const paused = on && sim.isPaused;
    const pause = $<HTMLButtonElement>('#pause');
    pause.disabled = !on;
    pause.classList.toggle('on', paused);
    pause.dataset.tip = paused ? 'Carry on' : 'Pause';
    $<HTMLButtonElement>('#step').disabled = !paused;
    const scale = sim.timeScale;
    const clock = $('#clock');
    // Too busy to keep up: on below 80 % of the speed asked for, off again above 90 %, so it doesn't flicker.
    this.behind = on && !paused && sim.speed < (this.behind ? 0.9 : 0.8);
    clock.classList.toggle('slow', scale !== 1 && !this.behind);
    clock.classList.toggle('behind', this.behind);
    let short = '';
    document.querySelectorAll<HTMLElement>('[data-speed]').forEach((b) => {
      const cur = Number(b.dataset.speed) === scale;
      b.setAttribute('aria-checked', String(cur));
      if (cur) short = b.dataset.short ?? '';
    });
    const real = scale * sim.speed;
    setText($('#speed-l'), this.behind ? `${formatSpeed(real)}×` : short);
    const behind = $('#behind');
    behind.hidden = !this.behind;
    if (this.behind)
      setText(behind, `The circuit is too busy to keep up. It runs at about ${Math.round(sim.speed * 100)} % of this.`);
    clock.dataset.tip = this.behind ? 'Running slower than asked' : 'Circuit time and speed';
    this.refreshClock();
  }

  private refreshClock(): void {
    setText($('#time'), formatClock(this.sim.isOn ? this.sim.sincePowerOn : 0));
  }

  /** The hint bar while something is under way, with Cancel; why a spot won't do takes its place. */
  private refreshHint(): void {
    const t = this.tools;
    let text = t.notice || t.task;
    // Fingers tap; they don't click.
    if (matchMedia('(pointer: coarse)').matches) text = text.replace(/\bClick\b/g, 'Tap').replace(/\bclick\b/g, 'tap');
    const hint = $('#hint');
    hint.classList.toggle('show', !!text);
    if (text) setText($('#hint-t'), text);
  }

  private syncViewButtons(): void {
    const top = this.view.isTopView();
    document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((b) => {
      const on = (b.dataset.view === 'top') === top;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    });
  }

  toast(message: string, ms = 2400): void {
    const node = $('#toast');
    node.textContent = keyText(message);
    node.classList.add('show');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => node.classList.remove('show'), ms);
  }

  /** Frame rate, draw calls and triangles in a corner, with #debug on the address. */
  private startPerfReadout(): void {
    const node = $('#perf');
    node.hidden = false;
    window.setInterval(() => {
      const s = this.view.stats;
      const live = performance.now() - s.lastRender < 700 && s.fps > 0;
      setText(
        node,
        `${live ? `${Math.round(s.fps)} fps` : 'idle'}, ${s.calls} draws, ${Math.round(s.triangles / 1000)}k triangles`,
      );
    }, 500);
  }
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

let measure: CanvasRenderingContext2D | null = null;
/** The name box as wide as its text (and its padding), so "Saved" sits right after it. */
function fitName(input: HTMLInputElement): void {
  measure ??= document.createElement('canvas').getContext('2d');
  const cs = getComputedStyle(input);
  let w = input.value.length * 8;
  if (measure) {
    measure.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    w = measure.measureText(input.value).width;
  }
  const edge = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.borderLeftWidth) * 2;
  // A couple of pixels for the caret at the end.
  input.style.width = `${Math.max(60, Math.min(320, Math.ceil(w + edge + 2)))}px`;
}
