// Everything around the 3D view: the two bars and their menus, the camera buttons, the empty desk,
// the hint and toast, and the "save first?" popup. The parts panel, the selection card, the dock, the
// Code panel, the problems button, hover info and the Hold buttons have modules of their own; this
// wires them up and refreshes them all when anything changes.

import { formatClock } from '../app/clock-text';
import { EXAMPLES } from '../app/example';
import {
  addCircuit,
  currentId,
  getCircuit,
  isEmpty,
  listCircuits,
  onCircuitDocChange,
  onCircuitsChange,
  readCircuit,
  saveCircuit,
  setCurrent,
  setLocalPicture,
  startCircuits,
} from '../app/circuits';
import { SaveNote } from './save-note';
import type { SceneSync } from '../app/scene-sync';
import type { Simulation } from '../app/simulation';
import type { Store } from '../app/store';
import type { Tools } from '../app/tools/tools';
import { emptyDoc, WIRE_COLORS, type CircuitDoc } from '../engine/circuit';
import { readDoc } from '../engine/document';
import { PARTS } from '../engine/parts';
import type { View } from '../view/view';
import { earlyLibrary } from './early';
import { CodePanel } from './codepanel';
import { SchematicView } from './schematic-view';
import { DocsDrawer } from './docs-drawer';
import { MeasurePanel } from './measure-panel';
import { BenchPanel } from './bench-panel';
import { benchSelectionContext } from './bench-context';
import { Dock } from './dock';
import { whileBusy } from '../loading';
import { $, capitalise, download, el, safeFileName, setText } from './dom';
import { HoldChips } from './hold-chips';
import { HoverCard } from './hover';
import { Inspector, WIRE_CSS } from './inspector';
import { Issues } from './issues';
import type { Library } from './library';
import { anyMenuOpen, closeMenus, installMenus, openSub } from './menus';
import { icon, logoSVG, paintIcons, pxSVG, snapPixels, wireIcon, type PixelIcon } from './px';
import { SelectionBar } from './selection-bar';
import { readFlag, readSetting, writeFlag, writeSetting } from './settings';
import { TagLayer } from './tags';
import { compileFromYaml } from '../engine/compile/pipeline';
import { showCompileLvs } from './compile-lvs';
import {
  listWorkspaces,
  loadWorkspace,
  saveWorkspace,
  slugFromName,
} from './agent-workspaces';
import {
  fetchProject,
  fetchProjectNetlist,
  listProjects,
  saveProjectLock,
  type ProjectDetail,
} from './project-client';
import {
  fetchCircuitLibraryDesk,
  fetchCircuitLibraryNetlist,
  listCircuitLibrary,
  normalizeCircuitQueryPath,
} from './circuit-library';

const LOCAL_ONLY = import.meta.env.VITE_LOCAL_ONLY === 'true' || import.meta.env.VITE_LOCAL_ONLY === true;
const WORKSPACES = LOCAL_ONLY || import.meta.env.DEV;
import { NoteLayer } from './notes';

/** The phone layout is on (see app/index.html). */
const PHONE = document.documentElement.classList.contains('phone');

/** The biggest real circuit is a few hundred KB; reading something far larger would hang the page. */
const MAX_FILE_BYTES = 20e6;
const PANEL_WIDTH = 296;
const CODE_WIDTH = 480;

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
  private readonly schematic: SchematicView;
  private readonly docsDrawer: DocsDrawer;
  private readonly measurePanel: MeasurePanel;
  private readonly benchPanel: BenchPanel;
  private toastTimer = 0;
  private wiresHidden = false;
  /** The circuit can't keep up with the speed asked for. */
  private behind = false;
  /** What to do once the "save first?" popup is answered. */
  private asked: (() => void) | null = null;
  /** The popup's main button saves first (`save`), or only goes ahead (`go`). */
  private askKind: 'save' | 'go' = 'save';

  constructor(
    private readonly store: Store,
    private readonly tools: Tools,
    private readonly view: View,
    private readonly sync: SceneSync,
    private readonly sim: Simulation,
  ) {
    snapPixels();
    installMenus();
    logoSVG($('#logo') as unknown as SVGSVGElement);
    paintIcons();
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
    let wasPlayOnly = false;
    this.schematic = new SchematicView(
      $('#desk'),
      store,
      () => $<HTMLInputElement>('#name').value.trim() || 'Untitled circuit',
      (open) => {
        // While it's open the desk underneath only plays: no building in a view you can't see.
        if (open) {
          closeMenus();
          this.tools.cancel();
          wasPlayOnly = this.tools.playOnly;
          this.tools.playOnly = true;
        } else this.tools.playOnly = wasPlayOnly;
        this.syncViewButtons();
      },
    );
    this.docsDrawer = new DocsDrawer(
      $('#docs-drawer'),
      (detail) => {
        this.projectDetail = detail;
        this.updateProjectContext();
      },
      (m) => this.toast(m),
    );
    $('#docs-btn').addEventListener('click', () => this.docsDrawer.toggle(this.projectDetail));
    this.measurePanel = new MeasurePanel(
      $('#measure-panel'),
      { store, sync, sim },
      () => this.tools.setMode('select'),
    );
    tools.onMeasurePoint = (at) => this.measurePanel.point(at);
    this.benchPanel = new BenchPanel(
      $('#bench-panel'),
      { store, tools },
      () => undefined,
      (m) => this.toast(m),
    );
    $('#bench-btn').addEventListener('click', () => this.benchPanel.toggle(this.projectDetail));
    this.inspector = new Inspector(
      {
        store,
        tools,
        sim,
        sync,
        toast: (m) => this.toast(m),
        openCode: (id) => this.code.open(id),
        showBus: () => this.dock.show('bus'),
        lockFor: (ref) => this.projectDetail?.locks.find((l) => l.ref === ref) ?? null,
        toggleProjectLock: async (lock) => {
          const detail = this.projectDetail;
          if (!detail) return;
          const res = await saveProjectLock(detail.id, lock.path, lock.effectiveStatus !== 'locked');
          const refreshed = await fetchProject(detail.id);
          this.projectDetail = refreshed;
          this.docsDrawer.setProject(refreshed);
          this.benchPanel.setProject(refreshed);
          this.updateProjectContext();
          this.inspector.refresh();
          this.toast(
            res.lock.effectiveStatus === 'locked'
              ? `Locked ${res.lock.ref} ${res.lock.mpn} as human`
              : `Unlocked ${res.lock.ref} ${res.lock.mpn}`,
          );
        },
        benchContext: () => {
          if (!this.projectDetail) return null;
          const picks = this.tools.group.length
            ? this.tools.group
            : this.tools.selection
              ? [this.tools.selection]
              : [];
          return benchSelectionContext(this.store.doc, picks);
        },
        openBench: () => this.benchPanel.open(this.projectDetail),
      },
      (color) => (this.library.ledColor = color),
    );
    this.issues = new Issues(store, tools, sim);
    this.holdChips = new HoldChips(tools, sim, sync, view);
    this.hover = new HoverCard(store, tools, sync, sim);
    this.selectionBar = new SelectionBar(tools, view);

    this.bindBar1();
    this.bindMenu();
    if (WORKSPACES) {
      this.bindWorkspaces();
      this.bindCircuitLibrary();
      this.bindProjects();
    }
    this.updateProjectContext();
    this.bindBar2();
    this.bindDesk();
    this.bindKeys();
    this.bindAsk();
    $('#home').addEventListener('click', (e) => {
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      this.saveFirst(() => void this.newCircuit());
    });
    this.setWiresHidden(readFlag('hideWires', false));
    sim.setFlowEnabled(readFlag('flow', false));
    this.setGraphics(readSetting('wireQuality') === 'fast' ? 'low' : 'high', false);
    this.view.lowResWhileMoving = false;

    tools.toast = (message) => this.toast(message);
    this.notes.toast = (message) => this.toast(message);
    tools.onNoteAdded = (at) => this.notes.start(at);
    tools.onToggleNotes = () => this.notes.toggle();
    this.notes.onHiddenChange = () => this.syncChecks();
    tools.onChange(() => this.refresh());
    store.subscribe(() => this.refresh());
    sim.onChange(() => this.refresh());
    sim.onFrame(() => this.refreshClock());
    view.onCameraChange(() => this.syncViewButtons());
    this.refresh();
    this.syncViewButtons();

    // Autosave problems are worth reading, so these stay up longer than the usual note.
    store.onSaveFailed = () =>
      this.toast('Couldn’t save in this browser: its storage is full or blocked. Save to file keeps your work', 12000);
    if (store.loadProblem)
      this.toast(
        `${store.loadProblem}. It’s kept as it was, so changes aren’t saved in the browser until you start a new circuit or open one`,
        15000,
      );
    if (location.hash.includes('debug')) this.startPerfReadout();
    this.startCircuits();
    const params = new URLSearchParams(location.search);
    const asked = params.get('open');
    const fresh = params.has('new');
    const netlistSlug = params.get('netlist');
    const deskPreset = params.get('desk');
    const circuitQuery = params.get('circuit');
    const projectParam = params.get('project');
    const variantParam = params.get('variant') ?? params.get('board');
    if (asked !== null || fresh || netlistSlug !== null || deskPreset !== null || circuitQuery !== null) {
      const url = new URL(location.href);
      for (const key of ['open', 'new', 'netlist', 'desk', 'circuit'])
        url.searchParams.delete(key);
      history.replaceState(null, '', url);
    }
    // The loader stays until it's on the desk, so the last circuit doesn't show first.
    let here: Promise<void> = Promise.resolve();
    if (asked && getCircuit(asked)) {
      if (asked !== currentId()) here = this.switchTo(asked);
    } else if (fresh) here = this.newCircuit();
    const askedExample = EXAMPLES[Number(new URLSearchParams(location.search).get('example') ?? NaN)];
    if (askedExample) {
      const url = new URL(location.href);
      url.searchParams.delete('example');
      history.replaceState(null, '', url);
    }
    let opened: Promise<void> = askedExample ? this.openExample(askedExample) : here;
    const presetSlug = netlistSlug ?? deskPreset;
    if (presetSlug && /^[\w.-]+$/.test(presetSlug) && !askedExample) {
      opened =
        deskPreset !== null
          ? fetch(`/circuits/${deskPreset}.breadboard.json`)
              .then((r) => {
                if (!r.ok) throw new Error(`Circuit not found: ${deskPreset}`);
                return r.json();
              })
              .then((doc) => {
                const read = readDoc(doc);
                if ('error' in read) throw new Error(read.error);
                const go = (): void => {
                  void this.placeNew(read.doc).then(() => this.toast(`Loaded ${deskPreset}`));
                };
                if (read.notes.length) this.confirmPartial(`${deskPreset}.breadboard.json`, read.notes, go);
                else go();
              })
          : fetch(`/circuits/${netlistSlug}.yaml`)
              .then((r) => {
                if (!r.ok) throw new Error(`Netlist not found: ${netlistSlug}`);
                return r.text();
              })
              .then((text) => this.importYamlText(text, `${netlistSlug}.yaml`));
    } else if (circuitQuery && WORKSPACES && !askedExample) {
      opened = this.openCircuitLibraryPath(circuitQuery).catch((error: unknown) => {
        this.toast(error instanceof Error ? error.message : String(error));
      });
    } else if (projectParam && WORKSPACES && !askedExample) {
      opened = this.openProjectVariant(projectParam, variantParam ?? undefined).catch((error: unknown) => {
        this.toast(error instanceof Error ? error.message : String(error));
      });
    }
    const panelDocs = params.get('panel') === 'docs';
    this.opened = opened
      .catch((error: unknown) => {
        this.toast(error instanceof Error ? error.message : String(error));
      })
      .then(() => {
        if (panelDocs && this.projectDetail) this.docsDrawer.open(this.projectDetail);
      });
  }

  // ---- Local circuits: the desk's circuit is one of a browser list ----

  /** The desk's document as last kept in the list, to tell real changes from redraws. */
  private keptJson = '';
  /**
   * Set while an example is on the desk unchanged: it isn't one of My circuits yet (the list's current
   * circuit is still the one from before), and becomes one on its first edit. Running it, flipping its
   * switches or looking around doesn't count.
   */
  private example = false;
  /**
   * Circuits on their way onto the desk (the loader shows for a frame first): until they're there, the
   * desk still holds the one before, so nothing is kept or pictured, as it would go under the wrong one.
   */
  private swapping = 0;
  private keepTimer = 0;
  private saveNote: SaveNote | null = null;

  private startCircuits(): void {
    const id = startCircuits(this.store.doc);
    const picked = id ? readCircuit(id) : null;
    // The list's copy is the circuit: the desk's autosave is shared by every tab, so it may hold
    // another tab's circuit.
    if (picked && JSON.stringify(picked) !== JSON.stringify(this.store.doc)) {
      this.keptJson = JSON.stringify(picked);
      void this.swapIn(picked);
    } else this.keptJson = JSON.stringify(this.store.doc);
    this.store.subscribe(() => {
      window.clearTimeout(this.keepTimer);
      this.keepTimer = window.setTimeout(() => this.keepDesk(), 600);
    });
    window.addEventListener('pagehide', () => this.keepDesk());
    // Leaving the tab: the picture is taken now, while the page can still keep it.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'hidden') return;
      this.keepDesk();
      this.takePicture();
    });
    this.pictureSoon(2500);
    // The same circuit open in another tab or window: its changes show here too, as it keeps them.
    onCircuitDocChange((changed) => {
      if (this.example || this.swapping || changed !== currentId()) return;
      const doc = readCircuit(changed);
      if (!doc) return;
      const json = JSON.stringify(doc);
      const here = JSON.stringify(this.store.doc);
      if (json === here) {
        this.keptJson = json;
        return;
      }
      // Changed here too and not kept yet: this edit is the newer one, so it's kept over the other.
      if (here !== this.keptJson) return this.keepDesk();
      this.tools.powerOff();
      this.tools.dropUnfinished();
      this.keptJson = json;
      this.store.replace(doc);
    });
    // Deleted in another tab while it's on this desk.
    onCircuitsChange(() => {
      const cur = currentId();
      if (this.example || !cur || getCircuit(cur)) return;
      const next = listCircuits()[0];
      if (next) void this.switchTo(next.id);
      else void this.placeNew(emptyDoc());
      this.toast('That circuit was deleted in another tab');
    });
    const note = document.getElementById('saved');
    if (note) this.saveNote = new SaveNote(note, () => !this.example && this.hasSomething());
  }

  /** Keeps the desk's circuit in the list if it changed since it was last kept. */
  private keepDesk(): void {
    window.clearTimeout(this.keepTimer);
    if (this.swapping) return;
    if (this.example) {
      if (this.store.changed) this.keepExample();
      return;
    }
    const id = currentId();
    const json = JSON.stringify(this.store.doc);
    if (!id || json === this.keptJson) return;
    if (saveCircuit(id, this.store.doc)) {
      this.keptJson = json;
      this.saveNote?.kept();
      this.pictureSoon();
    }
  }

  /**
   * The example on the desk becomes one of My circuits, as it is now. An empty circuit from before is
   * reused rather than left behind.
   */
  private keepExample(): void {
    const doc = this.store.doc;
    const cur = currentId();
    const before = cur && getCircuit(cur) ? readCircuit(cur) : null;
    let id: string | null = null;
    if (cur && before && isEmpty(before)) {
      if (saveCircuit(cur, doc)) id = cur;
    } else id = addCircuit(doc)?.id ?? null;
    if (!id) {
      this.toast('Couldn’t keep it in this browser: its storage is full or blocked. Save your circuit to a file');
      return;
    }
    this.example = false;
    setCurrent(id);
    this.store.hold(false, true);
    this.keptJson = JSON.stringify(doc);
    this.saveNote?.kept();
    this.pictureSoon();
  }

  /** Back from looking at an example: autosave goes on, as whatever is put on the desk next is kept. */
  private leaveExample(): void {
    this.example = false;
    this.store.hold(false);
  }

  private pictureTimer = 0;
  /** The desk's circuit gets its picture once it has settled for a moment. */
  private pictureSoon(wait = 3000): void {
    window.clearTimeout(this.pictureTimer);
    this.pictureTimer = window.setTimeout(() => this.takePicture(), wait);
  }

  /**
   * The picture of the desk's circuit for My circuits (and the account), if it changed since the last
   * one: always from straight above with the boards framed, never whatever the view happens to be. One
   * framed by hand stays until it's reset.
   */
  private takePicture(): void {
    window.clearTimeout(this.pictureTimer);
    const id = currentId();
    const c = id ? getCircuit(id) : null;
    if (!id || !c || this.example || this.swapping || c.pictureCustom || this.tools.playOnly || !this.hasSomething())
      return;
    if (c.picture && c.picture >= c.changed) return;
    void setLocalPicture(id, this.view.pictureAbove(this.sync.boardsBox()));
  }

  /** Puts one of My circuits on the desk. */
  /** Settles once it's on the desk. */
  private switchTo(id: string): Promise<void> {
    this.keepDesk();
    this.takePicture();
    const doc = readCircuit(id);
    if (!doc) {
      this.toast('Couldn’t open that circuit');
      return Promise.resolve();
    }
    setCurrent(id);
    this.keptJson = JSON.stringify(doc);
    return this.swapIn(doc, () => this.leaveExample());
  }

  /**
   * Puts a circuit on the desk as a new one in My circuits, so nothing that was there is lost. An
   * empty desk is reused rather than leaving an empty circuit behind.
   */
  private placeNew(doc: CircuitDoc): Promise<void> {
    this.keepDesk();
    this.takePicture();
    const cur = currentId();
    // An example only looked at isn't something on the desk: the circuit from before is what's there.
    const blank = this.example ? isEmpty(readCircuit(cur ?? '') ?? emptyDoc()) : !this.hasSomething();
    if (cur && getCircuit(cur) && blank) {
      if (!saveCircuit(cur, doc)) {
        this.toast('Couldn’t keep it in this browser: its storage is full or blocked');
        return Promise.resolve();
      }
    } else {
      const info = addCircuit(doc);
      if (!info) {
        this.toast('Couldn’t keep it in this browser: its storage is full or blocked. Save your circuit to a file');
        return Promise.resolve();
      }
      setCurrent(info.id);
    }
    this.keptJson = JSON.stringify(doc);
    return this.swapIn(doc, () => this.leaveExample());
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
    // Built-in examples stay for `?example=` deep links and tests, not as a gallery in the menu.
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
      const file = e.dataTransfer!.files[0];
      if (file) this.openFile(file);
    });
    const picker = $<HTMLInputElement>('#import-file');
    picker.addEventListener('change', () => {
      const file = picker.files?.[0];
      picker.value = '';
      if (file) this.openFile(file);
    });
    const adder = $<HTMLInputElement>('#add-file');
    adder.addEventListener('change', () => {
      const file = adder.files?.[0];
      adder.value = '';
      if (file) this.openFile(file, true);
    });
    const yamlPicker = $<HTMLInputElement>('#import-yaml');
    yamlPicker.addEventListener('change', () => {
      const file = yamlPicker.files?.[0];
      yamlPicker.value = '';
      if (file) void this.openYamlFile(file);
    });
    if (WORKSPACES) {
      document.querySelectorAll<HTMLElement>('[data-workspaces]').forEach((el) => {
        el.hidden = false;
      });
      document.querySelectorAll<HTMLElement>('[data-circuit-library]').forEach((el) => {
        el.hidden = false;
      });
    }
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
    $('[data-check="hide-wires"]').addEventListener('click', () => this.setWiresHidden(!this.wiresHidden));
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
    $('#t-measure').addEventListener('click', () => {
      this.tools.toggleMeasureTool();
      if (this.tools.mode === 'measure') this.measurePanel.show();
      else this.measurePanel.close();
    });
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
    // Fit and zoom act on the schematic while it's open.
    const sch = this.schematic;
    $('#fit').addEventListener('click', () => (sch.isOpen ? sch.fit() : this.view.fit(this.sync.boardsBox())));
    $('#zoom-in').addEventListener('click', () => (sch.isOpen ? sch.zoom(0.7) : this.view.zoom(0.7)));
    $('#zoom-out').addEventListener('click', () => (sch.isOpen ? sch.zoom(1 / 0.7) : this.view.zoom(1 / 0.7)));
    document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((b) =>
      b.addEventListener('click', () => {
        sch.close();
        this.view.setTopView(b.dataset.view === 'top');
      }),
    );
    $('#schematic').addEventListener('click', () => sch.toggle());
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
    if (PHONE || document.documentElement.classList.contains('panel-closed')) work.classList.add('collapsed');
    fold.addEventListener('click', () => {
      if (PHONE) return;
      const closed = work.classList.toggle('collapsed');
      writeSetting('panel', closed ? 'closed' : 'open');
      syncFold();
    });
    syncFold();
    if (PHONE) this.bindPhone(work);

    // The on-screen keyboard shrinks the page (see the viewport tag in app/index.html): keep the box
    // being typed in on screen once it has.
    window.visualViewport?.addEventListener('resize', () => {
      const f = document.activeElement;
      if (f instanceof HTMLInputElement || f instanceof HTMLTextAreaElement) f.scrollIntoView({ block: 'nearest' });
    });

    // The parts or Code panel lies over the right of the view: framing (F, Home) centres in what's
    // left of it.
    this.view.coveredBottom = () => parseFloat(getComputedStyle(work).getPropertyValue('--dh')) || 0;
    // Only the side panel counts; the selection card is ignored (owner).
    this.view.coveredRight = () =>
      PHONE ? 0 : this.code.isOpen ? CODE_WIDTH : work.classList.contains('collapsed') ? 0 : PANEL_WIDTH;
  }

  /** The phone layout: the parts list and the card as sheets from the bottom, and the More menu. */
  private bindPhone(work: HTMLElement): void {
    // As in the phone app: while the circuit runs, Pause, Step, the time and the speed in a strip over
    // the foot of the desk, just above the card.
    $('#desk').append($('.bar1 .grp.run'));
    const parts = $('#parts');
    const setOpen = (open: boolean): void => {
      work.classList.toggle('collapsed', !open);
      $('#t-parts').classList.toggle('on', open);
      $('#t-parts').setAttribute('aria-pressed', String(open));
    };
    $('#t-parts').addEventListener('click', () => {
      if (this.code.isOpen) this.code.close();
      setOpen(work.classList.contains('collapsed'));
    });
    this.library.onPick = () => setOpen(false);
    // The handle: dragged, it sets the sheet's height; tapped, it closes the sheet.
    const fold = $('#fold');
    fold.addEventListener('pointerdown', (e) => {
      const top = work.getBoundingClientRect();
      let moved = false;
      fold.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent): void => {
        if (!moved && Math.abs(ev.clientY - e.clientY) < 6) return;
        moved = true;
        const share = (top.bottom - ev.clientY) / top.height;
        parts.style.setProperty('--sheet', `${Math.round(Math.min(0.95, Math.max(0.25, share)) * 100)}%`);
      };
      const up = (): void => {
        fold.removeEventListener('pointermove', move);
        fold.removeEventListener('pointerup', up);
        fold.removeEventListener('pointercancel', up);
        if (!moved) setOpen(false);
      };
      fold.addEventListener('pointermove', move);
      fold.addEventListener('pointerup', up);
      fold.addEventListener('pointercancel', up);
    });
    // The card starts open, showing what can be set, as in the phone app. Its header is the handle:
    // dragged up it shows as much as it's pulled to, dragged down it shuts to its header, and from shut
    // a drag down puts the selection away. A tap opens or shuts it. The state stays as parts are picked
    // one after another.
    const card = $('#card');
    work.dataset.card = 'open';
    card.addEventListener('pointerdown', (e) => {
      const hd = (e.target as Element).closest<HTMLElement>('.hd');
      if (!hd || (e.target as Element).closest('button, input, select, a')) return;
      const area = work.getBoundingClientRect();
      const peek = hd.offsetHeight;
      const from = card.offsetHeight;
      let moved = false;
      card.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent): void => {
        if (!moved && Math.abs(ev.clientY - e.clientY) < 6) return;
        moved = true;
        const h = Math.min(area.height * 0.85, Math.max(peek, from + e.clientY - ev.clientY));
        work.dataset.card = 'open';
        work.style.setProperty('--card-max', `${Math.round(h)}px`);
      };
      const up = (ev: PointerEvent): void => {
        card.removeEventListener('pointermove', move);
        card.removeEventListener('pointerup', up);
        card.removeEventListener('pointercancel', up);
        if (!moved) {
          work.style.removeProperty('--card-max');
          work.dataset.card = work.dataset.card === 'peek' ? 'open' : 'peek';
        } else if (from <= peek + 2 && ev.clientY - e.clientY > 24) {
          work.dataset.card = 'peek';
          this.tools.deselect();
        } else if (card.offsetHeight < peek + 32) work.dataset.card = 'peek';
      };
      card.addEventListener('pointermove', move);
      card.addEventListener('pointerup', up);
      card.addEventListener('pointercancel', up);
    });
    // How much of the desk's foot the card covers, so the hint and the problems button sit above it.
    const cover = (): void =>
      work.style.setProperty('--ch', `${card.classList.contains('open') ? card.offsetHeight : 0}px`);
    new ResizeObserver(cover).observe(card);
    new MutationObserver(cover).observe(card, { attributes: true, attributeFilter: ['class'] });

    // Back (the phone's button or swipe) shuts what's open, one thing at a time, before it leaves.
    // One extra step is kept in the history only while something is open, for Back to use up.
    let guarded = false;
    let ours = false;
    const shut = (): boolean => {
      if (anyMenuOpen()) closeMenus();
      else if (this.code.isOpen) this.code.close();
      else if (this.tools.task) this.tools.cancel();
      else if (!work.classList.contains('collapsed')) setOpen(false);
      else if (this.tools.hasSelection) this.tools.deselect();
      else return false;
      return true;
    };
    const somethingOpen = (): boolean =>
      anyMenuOpen() ||
      this.code.isOpen ||
      !!this.tools.task ||
      !work.classList.contains('collapsed') ||
      this.tools.hasSelection;
    const guard = (): void => {
      const need = somethingOpen();
      if (need && !guarded) {
        guarded = true;
        history.pushState({ bredbord: 'open' }, '');
      } else if (!need && guarded) {
        guarded = false;
        ours = true;
        history.back();
      }
    };
    window.addEventListener('popstate', () => {
      if (ours) {
        ours = false;
        return;
      }
      guarded = false;
      shut();
      guard();
    });
    this.tools.onChange(() => guard());
    document.addEventListener('click', () => window.setTimeout(guard), true);
    $('#menu-more').addEventListener('click', (e) => {
      const item = (e.target as Element).closest<HTMLElement>('[data-more]');
      if (!item) return;
      closeMenus();
      $<HTMLButtonElement>(`#${item.dataset.more}`).click();
    });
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
      if (k === 's' && !e.shiftKey) {
        e.preventDefault();
        this.schematic.toggle();
        return;
      }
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
    $('[data-check="hide-wires"]').setAttribute('aria-checked', String(this.wiresHidden));
    $('[data-check="flow"]').setAttribute('aria-checked', String(this.sim.flowEnabled));
    $('[data-check="names"]').setAttribute('aria-checked', String(!this.tools.pinNames));
    $('#set-magnifier').setAttribute('aria-checked', String(this.tools.magnifier));
    $('[data-more="set-magnifier"]').setAttribute('aria-checked', String(this.tools.magnifier));
    const eye = $('#hide-notes');
    const shut = this.notes.isHidden;
    eye.setAttribute('aria-pressed', String(shut));
    eye.setAttribute('aria-label', shut ? 'Show notes' : 'Hide notes');
    eye.dataset.tip = shut ? 'Show notes' : 'Hide notes';
    const ic = eye.querySelector<HTMLElement>('.ic')!;
    if (ic.dataset.ic !== (shut ? 'eyeshut' : 'eye')) {
      ic.dataset.ic = shut ? 'eyeshut' : 'eye';
      ic.innerHTML = pxSVG(ic.dataset.ic as PixelIcon);
    }
    $('[data-more="hide-notes"]').setAttribute('aria-checked', String(this.notes.isHidden));
  }

  // ---- files and examples ----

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

  /** Offers to save to a file before leaving work that exists only in this browser. */
  private saveFirst(then: () => void): void {
    if (!this.hasSomething() || !this.store.changed) return then();
    const n = this.store.doc.name?.trim() || 'Untitled circuit';
    setText($('#ask-t'), `Save “${n}” first?`);
    setText($('#ask-p'), 'It’s only in this browser. A file keeps it safe.');
    this.openAsk('save', then);
  }

  /**
   * A file with things in it Bredbord can't load: says what will be left out before opening it, so
   * nobody saves over the original without noticing they're gone.
   */
  private confirmPartial(file: string, notes: readonly string[], then: () => void): void {
    setText($('#ask-t'), `Some of “${file}” can’t be opened`);
    setText(
      $('#ask-p'),
      `${notes.join('. ')}. Bredbord leaves those out. To keep the original file as it is, save under a new name afterwards.`,
    );
    this.openAsk('go', then);
  }

  private openAsk(kind: 'save' | 'go', then: () => void): void {
    this.askKind = kind;
    this.asked = then;
    $<HTMLButtonElement>('#ask [data-ask=drop]').hidden = kind === 'go';
    setText($('#ask [data-ask=save]'), kind === 'go' ? 'Open without them' : 'Save to file');
    $('#ask').classList.add('open');
    $<HTMLButtonElement>('#ask [data-ask=save]').focus();
  }

  private bindAsk(): void {
    const ask = $('#ask');
    const close = (): void => {
      this.asked = null;
      ask.classList.remove('open');
    };
    ask.addEventListener('click', (e) => {
      const b = (e.target as Element).closest<HTMLElement>('[data-ask]');
      if (!b) {
        if (e.target === ask) close();
        return;
      }
      const then = this.asked;
      close();
      if (b.dataset.ask === 'save') {
        if (this.askKind === 'save') this.saveToFile();
        then?.();
      } else if (b.dataset.ask === 'drop') then?.();
    });
    window.addEventListener(
      'keydown',
      (e) => {
        if (!ask.classList.contains('open')) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          close();
        } else if (e.key === 'Tab') {
          const f = [...ask.querySelectorAll<HTMLButtonElement>('button')];
          const i = f.indexOf(document.activeElement as HTMLButtonElement);
          e.preventDefault();
          f[(i + (e.shiftKey ? f.length - 1 : 1)) % f.length].focus();
        }
      },
      true,
    );
  }

  /** A new, empty circuit in My circuits; the one that was on the desk stays there. */
  /** Settles once the empty circuit is on the desk. */
  private newCircuit(): Promise<void> {
    // An example only looked at is left, not kept.
    const had = this.hasSomething() && (!this.example || this.store.changed);
    return this.placeNew(emptyDoc()).then(() =>
      this.toast(had ? 'New circuit. The other one is in My circuits' : 'New circuit'),
    );
  }

  /**
   * Puts another circuit on the desk; a big one takes a moment to build, so the loader covers the desk.
   * `swapping` runs just before the circuit goes in, while the desk still holds the one from before.
   */
  private swapIn(doc: CircuitDoc, swapping?: () => void): Promise<void> {
    this.tools.powerOff();
    this.tools.dropUnfinished();
    this.swapping++;
    return whileBusy($('#desk'), 'Opening the circuit', () => {
      try {
        swapping?.();
        this.store.replace(doc);
      } finally {
        this.swapping--;
      }
      // A phone starts from straight above, as the app does.
      this.view.fit(this.sync.boardsBox(), false, PHONE || undefined);
    }).then(() => this.pictureSoon(2500));
  }

  /**
   * An example goes on the desk to look at and run, and joins My circuits only once it's edited (see
   * `example`). What was on the desk stays where it is, in My circuits and in this browser's autosave.
   */
  private openExample(example: (typeof EXAMPLES)[number]): Promise<void> {
    return Promise.resolve(example.make()).then(
      (doc) => {
        this.keepDesk();
        this.takePicture();
        return this.swapIn(doc, () => {
          this.example = true;
          this.store.hold(true);
          this.keptJson = JSON.stringify(doc);
        });
      },
      () => this.toast('Couldn’t load that example. Check the connection and try again'),
    );
  }

  /** Settles once a circuit asked for in the address (if any) is on the desk, so the loader can go. */
  readonly opened: Promise<void>;

  private bindCircuitLibrary(): void {
    const list = $('#menu-circuit-library');
    const refresh = async (): Promise<void> => {
      list.replaceChildren();
      const items = await listCircuitLibrary();
      if (!items.length) {
        const hint = el('p', 'mi-note', 'Start npm run dev to browse circuits/*.yaml');
        hint.style.padding = '8px 12px';
        list.append(hint);
        return;
      }
      for (const item of items) {
        const b = el('button', 'mi');
        b.setAttribute('role', 'menuitem');
        const label = el('span', '', item.name);
        const sub = el('span', 'mi-sub', item.path.replace(/^circuits\//, ''));
        b.append(label, sub);
        b.title = item.kind === 'desk' ? 'Prebuilt desk JSON' : 'Compile netlist on open';
        b.addEventListener('click', () => {
          closeMenus();
          void this.openCircuitLibraryPath(item.path);
        });
        list.append(b);
      }
    };
    const sub = $('#circuit-library-sub');
    sub?.querySelector('button')?.addEventListener('pointerenter', () => void refresh());
    sub?.querySelector('button')?.addEventListener('click', () => void refresh());
  }

  // ---- Linked hardware projects (files-first context bar) ----

  private projectDetail: ProjectDetail | null = null;
  private projectVariantId: string | null = null;

  /** Resolves `?project=&variant=` from the dev project API and compiles the project netlist. */
  private async openProjectVariant(projectId: string, variantId?: string): Promise<void> {
    const detail = await fetchProject(projectId);
    const variants = detail.variants;
    if (!variants.length) {
      throw new Error(
        `No circuit variants in ${detail.id} (${detail.circuitsDir}/). Known projects: (see /api/projects)`,
      );
    }
    const variant =
      (variantId ? variants.find((v) => v.id === variantId) : undefined) ?? variants[0]!;
    if (variantId && variant.id !== variantId) {
      throw new Error(
        `No variant \`${variantId}\` in ${detail.id}. Known variants: ${variants.map((v) => v.id).join(', ')}`,
      );
    }
    const text = await fetchProjectNetlist(detail.id, variant.path);
    await this.importYamlText(text, `${detail.id}/${variant.id}`);
    this.projectDetail = detail;
    this.projectVariantId = variant.id;
    this.docsDrawer.setProject(detail);
    this.benchPanel.setProject(detail);
    const url = new URL(location.href);
    url.searchParams.set('project', detail.id);
    url.searchParams.set('variant', variant.id);
    url.searchParams.delete('board');
    history.replaceState(null, '', url);
    this.updateProjectContext();
  }

  private updateProjectContext(): void {
    const host = document.getElementById('proj-ctx');
    const label = document.getElementById('proj-label');
    const docsBtn = document.getElementById('docs-btn');
    const benchBtn = document.getElementById('bench-btn');
    if (!host || !label) return;
    if (!this.projectDetail) {
      host.hidden = true;
      if (docsBtn) docsBtn.hidden = true;
      if (benchBtn) benchBtn.hidden = true;
      return;
    }
    host.hidden = false;
    if (docsBtn) docsBtn.hidden = false;
    if (benchBtn) benchBtn.hidden = false;
    label.replaceChildren();
    const project = el('span', '', this.projectDetail.id);
    const sep = el('span', 'sep', '▸');
    const variant = el('span', '', this.projectVariantId ?? '');
    label.append(project, document.createTextNode(' '), sep, document.createTextNode(' '), variant);
  }

  private bindProjects(): void {
    const list = document.getElementById('menu-proj-list');
    if (!list) return;
    const refresh = async (): Promise<void> => {
      list.replaceChildren();
      const { items, roots } = await listProjects();
      if (!items.length) {
        const hint = el('p', 'mi-note');
        hint.textContent = roots.length
          ? `No hardware projects with hwb.yaml in ${roots.join(', ')}. Set HWB_PROJECT_ROOTS.`
          : 'Start npm run dev to read linked hardware projects.';
        list.append(hint);
        return;
      }
      for (const project of items) {
        const head = el('div', 'mi-note');
        head.textContent = `${project.id} · ${project.dir}`;
        list.append(head);
        for (const variant of project.variants) {
          const b = el('button', 'mi');
          b.setAttribute('role', 'menuitem');
          const label = el('span', '', variant.id);
          const sub = el('span', 'mi-sub', '');
          const active =
            this.projectDetail?.id === project.id && this.projectVariantId === variant.id;
          if (active) b.classList.add('on');
          b.append(label);
          if (variant.mirrorPath) sub.textContent = 'mirror';
          else sub.textContent = '';
          if (sub.textContent) b.append(sub);
          b.title = `${project.id}/${variant.path}`;
          b.addEventListener('click', () => {
            closeMenus();
            void this.openProjectVariant(project.id, variant.id).catch((error: unknown) =>
              this.toast(error instanceof Error ? error.message : String(error)),
            );
          });
          list.append(b);
        }
      }
    };
    const trigger = document.getElementById('proj-btn');
    trigger?.addEventListener('pointerenter', () => void refresh());
    trigger?.addEventListener('click', () => void refresh());
  }

  private async openCircuitLibraryPath(raw: string): Promise<void> {
    const path = normalizeCircuitQueryPath(raw);
    if (/\.breadboard\.json$/i.test(path)) {
      const doc = await fetchCircuitLibraryDesk(path);
      await this.swapIn(doc);
      this.toast(`Loaded ${path}`);
      return;
    }
    const text = await fetchCircuitLibraryNetlist(path);
    const label = path.split('/').pop() ?? path;
    await this.importYamlText(text, label);
  }

  private bindWorkspaces(): void {
    const list = $('#menu-workspaces-list');
    const refresh = async (): Promise<void> => {
      list.replaceChildren();
      const items = await listWorkspaces();
      if (!items.length) {
        const hint = el('p', 'mi-note', 'Nothing saved yet — use “Save to workspace…”');
        hint.style.padding = '8px 12px';
        list.append(hint);
        return;
      }
      for (const w of items) {
        const b = el('button', 'mi');
        b.setAttribute('role', 'menuitem');
        const label = el('span', '', w.name);
        const sub = el('span', 'mi-sub', w.slug);
        b.append(label, sub);
        b.title = new Date(w.updatedAt).toLocaleString();
        b.addEventListener('click', () => {
          closeMenus();
          void loadWorkspace(w.slug)
            .then((doc) => this.swapIn(doc).then(() => this.toast(`Opened workspace “${w.name}”`)))
            .catch((err: unknown) =>
              this.toast(err instanceof Error ? err.message : String(err)),
            );
        });
        list.append(b);
      }
    };
    const sub = $('#workspaces-sub');
    sub?.querySelector('button')?.addEventListener('pointerenter', () => void refresh());
    sub?.querySelector('button')?.addEventListener('click', () => void refresh());
  }

  private async saveWorkspaceSlot(): Promise<void> {
    const guess = slugFromName(this.store.doc.name);
    const slug = window.prompt('Workspace name (file in agent-out/)', guess)?.trim();
    if (!slug) return;
    try {
      const where = await saveWorkspace(slug, this.store.doc);
      this.toast(
        where === 'disk'
          ? `Saved agent-out/${slug}.breadboard.json`
          : `Saved “${slug}” in this browser`,
      );
    } catch (err: unknown) {
      this.toast(err instanceof Error ? err.message : String(err));
    }
  }

  private saveToFile(): void {
    const doc = this.store.doc;
    const json = JSON.stringify(doc, null, 2);
    download(`${safeFileName(doc.name, 'circuit')}.breadboard.json`, new Blob([json], { type: 'application/json' }));
    this.store.markSaved();
  }

  /** Import a YAML netlist (compile + LVS) then load the resulting desk document. */
  private async importYamlText(text: string, label: string): Promise<void> {
    const result = compileFromYaml(text);
    showCompileLvs(result.lvs.findings);
    const read = readDoc(result.doc);
    if ('error' in read) {
      this.toast(read.error);
      return;
    }
    const go = (): Promise<void> =>
      this.placeNew(read.doc).then(() => {
        this.toast(`Imported ${label}`);
      });
    if (read.notes.length) this.confirmPartial(label, read.notes, go);
    else await go();
  }

  private async openYamlFile(file: File): Promise<void> {
    if (file.size > MAX_FILE_BYTES) {
      this.toast('That netlist file is too large');
      return;
    }
    try {
      await this.importYamlText(await file.text(), file.name);
    } catch (error) {
      this.toast(error instanceof Error ? error.message : String(error));
    }
  }

  /** Opens a saved circuit in place of this one, or (`add`) puts it on the desk beside this one. */
  private openFile(file: File, add = false): void {
    if (file.size > MAX_FILE_BYTES) {
      this.toast('That file is too big to be a breadboard circuit');
      return;
    }
    file
      .text()
      .then((text) => {
        const read = readDoc(JSON.parse(text));
        if ('error' in read) {
          this.toast(read.error);
          return;
        }
        const go = (): void => {
          if (add) {
            this.tools.addCircuit(read.doc, 'right');
            this.toast(`Added ${file.name}. Drag it into place`);
          } else void this.placeNew(read.doc).then(() => this.toast(`Opened ${file.name}`));
        };
        if (read.notes.length) this.confirmPartial(file.name, read.notes, go);
        else go();
      })
      .catch(() => this.toast('That file isn’t a breadboard circuit'));
  }

  // ---- refresh ----

  private refresh(): void {
    this.measurePanel?.refresh();
    this.benchPanel?.refreshSelection();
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
    if (PHONE) $('[data-more="snap"]').setAttribute('aria-checked', String(t.snapping));
    const wireBtn = $('#t-wire');
    wireBtn.classList.toggle('on', t.mode === 'wire');
    wireBtn.setAttribute('aria-pressed', String(t.mode === 'wire'));
    const noteBtn = $('#t-note');
    noteBtn.classList.toggle('on', t.mode === 'note');
    noteBtn.setAttribute('aria-pressed', String(t.mode === 'note'));
    const measureBtn = $('#t-measure');
    measureBtn.classList.toggle('on', t.mode === 'measure');
    measureBtn.setAttribute('aria-pressed', String(t.mode === 'measure'));
    if (t.mode !== 'measure' && this.measurePanel.isOpen) this.measurePanel.close();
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
    power.dataset.tip = on ? 'Turn the circuit off' : 'Turn the circuit on';
    const paused = on && sim.isPaused;
    const pause = $<HTMLButtonElement>('#pause');
    pause.disabled = !on;
    pause.classList.toggle('on', paused && !PHONE);
    pause.dataset.tip = paused ? 'Carry on' : 'Pause';
    // On a phone the strip says what a tap does, as the app's does.
    if (PHONE && pause.dataset.paused !== String(paused)) {
      pause.dataset.paused = String(paused);
      pause.replaceChildren(icon(paused ? 'play' : 'pause'), paused ? 'Carry on' : 'Pause');
    }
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
    // On a phone the card steps aside while something is being put down, so the hint and its Cancel show.
    $('#work').classList.toggle('tasking', !!t.task);
    if (text) setText($('#hint-t'), text);
  }

  private syncViewButtons(): void {
    const top = this.view.isTopView();
    const sch = this.schematic?.isOpen ?? false;
    const s = $('#schematic');
    s.classList.toggle('on', sch);
    s.setAttribute('aria-pressed', String(sch));
    document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((b) => {
      const on = !sch && (b.dataset.view === 'top') === top;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    });
  }

  toast(message: string, ms = 2400): void {
    const node = $('#toast');
    node.textContent = message;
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
