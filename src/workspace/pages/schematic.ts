// Schematic page: the circuit drawn live from the variant netlist, a real Emit action that saves
// the vector PDF under reports/schematic/, and the agent-driven EDA handoff (the workspace never
// drives EasyEDA from the browser).

import '../schematic.css';
import type { ArtifactEntry, SchematicSummary, WorkspaceOverview } from '../../shared/workspace-types';
import type { ProjectBuildDefaults } from '../../shared/build-config';
import type { WorkspacePageContext, WorkspacePageModule } from '../types';
import { resolveEdaProjectTarget } from '../eda-target';
import { edaOpenButton } from '../eda-open';
import { buildEdaHandoffPrompt } from '../eda-handoff-prompt';
import { compileFromYaml } from '../../engine/compile/pipeline';
import { drawSchematic, SHEET_H, SHEET_W, type Schematic } from '../../engine/schematic/schematic';
import { partRef, supplyRef } from '../../shared/refs';
import { sheetSvg } from '../../engine/schematic/svg';
import { schematicPdf } from '../../engine/schematic/pdf';
import { buildPreviewCard } from '../preview-card';
import { PAGE_LABELS } from '../router';
import { selectSchematicPdfs } from '../schematic-pdf';
import {
  asRecord,
  copyWithToast,
  el,
  errorBlock,
  fileTypeLabel,
  findArtifactByPath,
  formatTimestamp,
  kvRow,
  loadPageOverview,
  loadingBlock,
  manifestRows,
  modKeyLabel,
  pageHead,
  sectionTitle,
  statusChip,
} from '../ui';

let alive = false;
let mountSeq = 0;
let viewer: SchematicViewer | null = null;

const PAGE_LEAD =
  'Read the circuit drawn from the netlist of this variant, save it as a PDF, and hand it over to KiCad or EasyEDA.';

/** The EDA program behind an adapter id, as people call it. */
const edaToolName = (adapter: string | null): string =>
  adapter === 'easyeda-mcp' ? 'EasyEDA' : adapter === 'kicad' || adapter === 'skidl' ? 'KiCad' : 'the EDA tool';

const safeVariantId = (id: string): string => id.replace(/[^A-Za-z0-9._-]+/g, '-') || 'schematic';

const emittedPathFor = (variantId: string): string => `reports/schematic/${safeVariantId(variantId)}-schematic.pdf`;

function drawFromYaml(yamlText: string, title: string, projectDefaults: ProjectBuildDefaults = {}): Schematic {
  const doc = compileFromYaml(yamlText, projectDefaults).doc;
  const partIds = new Set(doc.parts.map((part) => part.id));
  const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  return drawSchematic(doc, {
    refOf: (id) => (partIds.has(id) ? partRef(doc, id) : supplyRef(doc, id)),
    title,
    date,
  });
}

function downloadPdf(name: string, bytes: Uint8Array): void {
  const blob = new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: `${safeVariantId(name)}-schematic.pdf` });
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function manifestChips(summary: SchematicSummary | null): HTMLElement[] {
  const sch = asRecord(summary?.manifest?.schematic);
  const chips: HTMLElement[] = [];
  const parity = typeof sch?.netlabel_parity === 'string' ? sch.netlabel_parity : '';
  if (/exact/i.test(parity)) chips.push(statusChip('Netlist matches', 'ok', true));
  const drc = typeof sch?.drc === 'string' ? sch.drc : '';
  if (/\b0\s+(fatalError\/)?errors?\b/i.test(drc) || /0\s+fatalError\/error/i.test(drc)) {
    chips.push(statusChip('DRC 0 errors', 'ok', true));
  }
  return chips;
}

// ---------------------------------------------------------------------------
// Interactive schematic viewer (SVG sheets; tab/zoom/pan/net highlight)
// ---------------------------------------------------------------------------

class SchematicViewer {
  readonly root: HTMLElement;
  private readonly tabsEl: HTMLElement;
  private readonly stage: HTMLElement;
  private readonly sheetEl: HTMLElement;
  private readonly tipEl: HTMLElement;
  private readonly emptyEl: HTMLElement;
  private readonly toolsEl: HTMLElement;
  private readonly ro: ResizeObserver;
  private sch: Schematic | null = null;
  private sheet = 0;
  private x = 0;
  private y = 0;
  private scale = 1;
  private lit: number | null = null;
  private userAdjusted = false;
  private fitScale = 1;

  constructor() {
    this.tabsEl = el('div', { class: 'ws-schem-tabs', role: 'tablist', 'aria-label': 'Schematic sheets' });
    const zoomOut = el('button', { type: 'button', class: 'btn sm', 'aria-label': 'Zoom out', title: 'Zoom out' }, '−');
    const zoomIn = el('button', { type: 'button', class: 'btn sm', 'aria-label': 'Zoom in', title: 'Zoom in' }, '+');
    const fitBtn = el(
      'button',
      { type: 'button', class: 'btn sm', 'aria-label': 'Fit sheet', title: 'Fit sheet' },
      'Fit',
    );
    zoomOut.addEventListener('click', () => {
      this.userAdjusted = true;
      this.zoom(1.25);
    });
    zoomIn.addEventListener('click', () => {
      this.userAdjusted = true;
      this.zoom(0.8);
    });
    fitBtn.addEventListener('click', () => {
      this.userAdjusted = false;
      this.fit();
    });
    this.toolsEl = el(
      'div',
      { class: 'ws-schem-tools' },
      el(
        'span',
        { class: 'mut small ws-schem-hint' },
        `Hold ${modKeyLabel().replace('+', '')} and scroll to zoom, drag to move`,
      ),
      zoomOut,
      zoomIn,
      fitBtn,
    );

    this.sheetEl = el('div', { class: 'ws-schem-sheet' });
    this.tipEl = el('div', { class: 'ws-schem-tip', hidden: true });
    this.emptyEl = el('p', { class: 'ws-schem-empty' }, 'Loading schematic…');
    this.stage = el(
      'div',
      { class: 'ws-schem-stage', 'aria-label': 'Schematic viewer' },
      this.sheetEl,
      this.tipEl,
      this.emptyEl,
    );
    this.root = el(
      'section',
      { class: 'card ws-schem-card', 'data-testid': 'schematic-viewer' },
      el('div', { class: 'ws-schem-head' }, this.tabsEl, this.toolsEl),
      this.stage,
    );

    this.sheetEl.hidden = true;
    this.toolsEl.hidden = true;
    this.bindStage();

    this.ro = new ResizeObserver(() => {
      if (!this.userAdjusted && this.sch) this.fit();
    });
    this.ro.observe(this.stage);
  }

  setSchematic(sch: Schematic): void {
    this.sch = sch;
    this.sheet = 0;
    this.userAdjusted = false;
    this.sheetEl.hidden = false;
    this.toolsEl.hidden = false;
    this.emptyEl.hidden = true;
    this.renderTabs();
    this.paint();
    window.requestAnimationFrame(() => this.fit());
  }

  setMessage(message: string): void {
    this.sch = null;
    this.sheetEl.hidden = true;
    this.toolsEl.hidden = true;
    this.tabsEl.replaceChildren(el('span', { class: 'mut small' }, 'Schematic'));
    this.emptyEl.hidden = false;
    this.emptyEl.textContent = message;
  }

  destroy(): void {
    this.ro.disconnect();
  }

  private renderTabs(): void {
    this.tabsEl.replaceChildren();
    const count = this.sch?.sheets.length ?? 0;
    if (count <= 1) {
      this.tabsEl.appendChild(el('span', { class: 'mut small' }, count === 1 ? 'Sheet 1 of 1' : 'Schematic'));
      return;
    }
    for (let i = 0; i < count; i++) {
      const b = el('button', { type: 'button', class: 'ws-schem-tab', role: 'tab' }, `Sheet ${i + 1}`);
      b.setAttribute('aria-selected', String(i === this.sheet));
      b.addEventListener('click', () => this.show(i));
      this.tabsEl.appendChild(b);
    }
  }

  private paint(): void {
    if (!this.sch) return;
    // SVG markup comes from our own renderer (`sheetSvg`), which escapes every label.
    this.sheetEl.innerHTML = sheetSvg(this.sch.sheets[this.sheet]!);
    this.tabsEl
      .querySelectorAll<HTMLElement>('.ws-schem-tab')
      .forEach((b, i) => b.setAttribute('aria-selected', String(i === this.sheet)));
    this.lit = null;
    this.tipEl.hidden = true;
    this.place();
  }

  private show(i: number): void {
    if (!this.sch || i < 0 || i >= this.sch.sheets.length || i === this.sheet) return;
    this.sheet = i;
    this.paint();
    window.requestAnimationFrame(() => this.fit());
  }

  private place(): void {
    this.sheetEl.style.width = `${SHEET_W}px`;
    this.sheetEl.style.height = `${SHEET_H}px`;
    // Fitted: a finger scrolls the page. Zoomed in: it moves the sheet.
    this.stage.style.touchAction = this.scale > this.fitScale * 1.01 ? 'none' : 'pan-y';
    this.sheetEl.style.transform = `translate(${this.x}px, ${this.y}px) scale(${this.scale})`;
  }

  private fit(): void {
    const r = this.stage.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const pad = 22;
    this.scale = Math.min((r.width - 2 * pad) / SHEET_W, (r.height - 2 * pad) / SHEET_H);
    this.scale = Math.min(8, Math.max(0.15, this.scale));
    this.fitScale = this.scale;
    this.x = (r.width - SHEET_W * this.scale) / 2;
    this.y = (r.height - SHEET_H * this.scale) / 2;
    this.place();
  }

  private zoom(f: number, px?: number, py?: number): void {
    const r = this.stage.getBoundingClientRect();
    const cx = px ?? r.width / 2;
    const cy = py ?? r.height / 2;
    const next = Math.min(8, Math.max(0.15, this.scale / f));
    const k = next / this.scale;
    this.x = cx - (cx - this.x) * k;
    this.y = cy - (cy - this.y) * k;
    this.scale = next;
    this.place();
  }

  private local(e: { clientX: number; clientY: number }): [number, number] {
    const r = this.stage.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  private bindStage(): void {
    this.stage.addEventListener('dragstart', (e) => e.preventDefault());
    this.stage.addEventListener('selectstart', (e) => e.preventDefault());
    this.stage.addEventListener(
      'wheel',
      (e) => {
        // A plain wheel scrolls the page. A trackpad pinch arrives as ctrl + wheel.
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        this.userAdjusted = true;
        this.zoom(Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), ...this.local(e));
      },
      { passive: false },
    );

    const pointers = new Map<number, [number, number]>();
    let start: [number, number] = [0, 0];
    let moved = false;
    this.stage.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      start = this.local(e);
      pointers.set(e.pointerId, start);
      moved = pointers.size > 1;
    });
    this.stage.addEventListener('pointermove', (e) => {
      const was = pointers.get(e.pointerId);
      if (!was) {
        this.hover(e);
        return;
      }
      const now = this.local(e);
      if (!moved) {
        if (Math.hypot(now[0] - start[0], now[1] - start[1]) < 4) return;
        // Capture once it is a drag, not on press: a captured pointer hides the net under a click.
        moved = true;
        this.stage.setPointerCapture(e.pointerId);
      }
      this.userAdjusted = true;
      if (pointers.size === 1) {
        this.x += now[0] - was[0];
        this.y += now[1] - was[1];
      } else {
        const [a, b] = [...pointers.values()];
        const other = a === was ? b : a;
        const d0 = Math.hypot(was[0] - other[0], was[1] - other[1]);
        const d1 = Math.hypot(now[0] - other[0], now[1] - other[1]);
        if (d0 > 0 && d1 > 0) this.zoom(d0 / d1, (now[0] + other[0]) / 2, (now[1] + other[1]) / 2);
        this.x += (now[0] - was[0]) / 2;
        this.y += (now[1] - was[1]) / 2;
      }
      pointers.set(e.pointerId, now);
      this.place();
    });
    const up = (e: PointerEvent): void => {
      pointers.delete(e.pointerId);
    };
    this.stage.addEventListener('pointerup', (e) => {
      const click = !moved && pointers.size <= 1;
      up(e);
      if (click) this.click(e);
    });
    this.stage.addEventListener('pointercancel', up);
    this.stage.addEventListener('pointerleave', (e) => {
      up(e);
      this.light(null);
    });
  }

  private netAt(e: Event): number | null {
    const t = (e.target as Element | null)?.closest?.('[data-net]');
    return t ? Number(t.getAttribute('data-net')) : null;
  }

  private hover(e: PointerEvent): void {
    const net = this.netAt(e);
    this.light(net);
    const info = net === null ? null : this.sch?.nets.find((n) => n.id === net);
    if (!info || !this.sch) {
      this.tipEl.hidden = true;
      return;
    }
    const sheets = this.sch.netSheets[net!] ?? [];
    const [lx, ly] = this.local(e);
    this.tipEl.textContent =
      `${info.name} (${info.pins.length} pin${info.pins.length === 1 ? '' : 's'})` +
      (sheets.length > 1 ? `, on sheets ${new Intl.ListFormat('en').format(sheets.map((s) => String(s + 1)))}` : '');
    this.tipEl.style.left = `${lx + 12}px`;
    this.tipEl.style.top = `${ly + 16}px`;
    this.tipEl.hidden = false;
  }

  private light(net: number | null): void {
    if (net === this.lit) return;
    this.lit = net;
    const svg = this.sheetEl.querySelector('svg');
    if (!svg) return;
    svg.querySelectorAll('.lit').forEach((n) => n.classList.remove('lit'));
    svg.classList.toggle('dim', net !== null);
    if (net !== null) svg.querySelectorAll(`[data-net="${net}"]`).forEach((n) => n.classList.add('lit'));
    if (net === null) this.tipEl.hidden = true;
  }

  private click(e: PointerEvent): void {
    const net = this.netAt(e);
    if (net === null || !this.sch) return;
    const sheets = this.sch.netSheets[net] ?? [];
    const next = sheets.find((s) => s > this.sheet) ?? sheets.find((s) => s !== this.sheet);
    if (next === undefined) return;
    this.show(next);
    this.light(net);
  }
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

const variantOf = (overview: WorkspaceOverview, ctx: WorkspacePageContext) => {
  const wanted = ctx.variantId ?? overview.variantId;
  return overview.project.variants.find((v) => v.id === wanted) ?? overview.project.variants[0] ?? null;
};

const circuitPathFor = (overview: WorkspaceOverview, ctx: WorkspacePageContext): string | null => {
  const variant = variantOf(overview, ctx);
  if (variant?.path) return variant.path;
  const sch = asRecord(overview.schematic?.manifest?.schematic);
  return typeof sch?.source_netlist === 'string' && sch.source_netlist.trim() ? sch.source_netlist.trim() : null;
};

function head(
  ctx: WorkspacePageContext,
  overview: WorkspaceOverview | null,
  actions: {
    emit: () => Promise<void>;
    downloadPdf: () => void;
  } | null,
): HTMLElement {
  const projectId = overview?.projectId ?? ctx.projectId ?? '';
  const summary = overview?.schematic ?? null;
  const target = overview
    ? resolveEdaProjectTarget(overview, summary, projectId, ctx)
    : { folder: null, primaryPath: null, primaryLabel: 'EDA project', primaryUrl: null, kind: 'none' as const };
  const actionNodes: HTMLElement[] = [];
  if (actions) {
    const emitBtn = el(
      'button',
      {
        type: 'button',
        class: 'btn primary',
        'data-testid': 'schematic-emit',
        title: 'Save the drawn schematic as a PDF in reports/schematic/',
      },
      'Save PDF to project',
    );
    emitBtn.disabled = !overview || overview.project.variants.length === 0;
    emitBtn.addEventListener('click', () => {
      const label = emitBtn.textContent;
      emitBtn.disabled = true;
      emitBtn.setAttribute('aria-busy', 'true');
      emitBtn.textContent = 'Saving…';
      void actions.emit().finally(() => {
        emitBtn.disabled = false;
        emitBtn.removeAttribute('aria-busy');
        emitBtn.textContent = label;
      });
    });
    actionNodes.push(emitBtn);

    const pdfBtn = el(
      'button',
      { type: 'button', class: 'btn', 'data-testid': 'schematic-download-pdf' },
      'Download PDF',
    );
    pdfBtn.addEventListener('click', () => actions.downloadPdf());
    actionNodes.push(pdfBtn);
  }
  if (target.primaryUrl) {
    if (target.kind === 'url' || !target.primaryPath) {
      actionNodes.push(
        el(
          'a',
          {
            class: 'btn',
            href: target.primaryUrl,
            target: '_blank',
            rel: 'noopener',
            'aria-label': target.primaryLabel,
            title: target.primaryPath ?? 'Open the local EDA project',
            'data-testid': 'open-easyeda',
            'data-eda-kind': target.kind,
          },
          target.primaryLabel,
        ),
      );
    } else {
      actionNodes.push(
        edaOpenButton(ctx, projectId, {
          path: target.primaryPath,
          label: target.primaryLabel,
          testId: 'open-easyeda',
          dataEdaKind: target.kind,
          className: 'btn',
          ariaLabel: `${target.primaryLabel} (${target.primaryPath})`,
          title: `Open ${target.primaryPath} in ${target.kind === 'easyeda' ? 'EasyEDA Pro' : 'KiCad'}`,
        }),
      );
    }
  }
  return pageHead({
    eyebrow: 'PROJECT',
    title: PAGE_LABELS.schematic,
    lead: PAGE_LEAD,
    actions: actionNodes,
  });
}

function statusStrip(
  overview: WorkspaceOverview,
  circuitPath: string | null,
  counts: { sheets: number; symbols: number; nets: number } | null,
  emitted: ArtifactEntry | null,
): HTMLElement {
  const strip = el('div', { class: 'ws-schem-status', 'data-testid': 'schematic-status' });
  const left = el('div', { class: 'row wrap' });
  left.appendChild(el('span', { class: 'mono' }, circuitPath ?? 'No circuit netlist'));
  if (counts) {
    left.appendChild(
      el(
        'span',
        { class: 'mut small' },
        `${counts.sheets} sheet${counts.sheets === 1 ? '' : 's'} · ${counts.symbols} symbols · ${counts.nets} nets`,
      ),
    );
  }
  left.appendChild(
    el(
      'span',
      { class: 'mut small' },
      emitted ? `PDF saved ${formatTimestamp(emitted.updatedAt)}` : 'No PDF saved yet',
    ),
  );
  for (const chip of manifestChips(overview.schematic)) left.appendChild(chip);
  strip.appendChild(left);
  if (emitted) {
    strip.appendChild(
      el(
        'a',
        {
          class: 'datasheet-link',
          href: emitted.url,
          target: '_blank',
          rel: 'noopener',
          'aria-label': `Open the saved schematic PDF ${emitted.path}`,
        },
        'Open PDF ↗',
      ),
    );
  }
  return strip;
}

function handoffCard(ctx: WorkspacePageContext, overview: WorkspaceOverview, circuitPath: string | null): HTMLElement {
  const projectId = overview.projectId || ctx.projectId || '';
  const summary = overview.schematic;
  const adapter = adapterOf(overview);
  const target = resolveEdaProjectTarget(overview, summary, projectId, ctx);
  const schRaw = asRecord(summary?.manifest?.schematic);
  const sourceNetlist =
    typeof schRaw?.source_netlist === 'string' && schRaw.source_netlist.trim() ? schRaw.source_netlist.trim() : null;
  const stale = Boolean(sourceNetlist && circuitPath && sourceNetlist !== circuitPath);
  const hasProject = Boolean(target.primaryPath);
  const variant = variantOf(overview, ctx);
  const gitPolicyRaw = summary?.manifest?.git_policy ?? overview.project.edaManifest?.git_policy;
  const edaGitPolicy = typeof gitPolicyRaw === 'string' && gitPolicyRaw.trim() ? gitPolicyRaw.trim() : null;
  const prompt = buildEdaHandoffPrompt({
    projectId,
    name: overview.project.name,
    dir: overview.project.dir,
    variantId: variant?.id ?? null,
    circuitPath,
    adapter,
    edaProjectDir: summary?.projectPath ?? null,
    edaProjectName: overview.effectiveEda?.projectName ?? null,
    primaryPath: target.primaryPath,
    hasProject,
    manifestSourceNetlist: sourceNetlist,
    stale,
    bomRevision: overview.bom?.revision ?? overview.project.bomRevision ?? null,
    edaGitPolicy,
    locks: overview.project.locks,
    needsYou: overview.needsYou ?? overview.project.needsYou,
  });

  const card = el('section', { class: 'card pad stack-sm ws-schem-handoff', 'data-testid': 'schematic-handoff' });
  const titleRow = el('div', { class: 'row wrap' });
  if (adapter) titleRow.appendChild(el('span', { class: 'mut small mono' }, adapter));
  if (stale) titleRow.appendChild(statusChip('Out of date', 'warn', true));
  else if (hasProject) titleRow.appendChild(statusChip('Project exists', '', true));
  else titleRow.appendChild(statusChip('No project yet', 'warn', true));
  for (const chip of manifestChips(summary)) titleRow.appendChild(chip);
  card.appendChild(sectionTitle(`Hand over to ${edaToolName(adapter)}`, titleRow));

  const statusLine = stale
    ? `The ${edaToolName(adapter)} project was made from ${sourceNetlist}, not from ${circuitPath}. Ask your agent to make it again with the prompt below.`
    : hasProject
      ? `${target.primaryPath} exists. Its check results are in eda/manifest.yaml.`
      : adapter
        ? `No ${edaToolName(adapter)} project for ${circuitPath ?? 'this variant'} yet. Give the prompt to your agent to create it.`
        : 'No EDA tool is set for this project (adapters.schematic in hwb.yaml).';
  card.appendChild(el('p', { class: 'meta-line' }, statusLine));

  const actions = el('div', { class: 'actions' });
  const copyBtn = el(
    'button',
    { type: 'button', class: 'btn sm', 'data-testid': 'schematic-copy-handoff-prompt' },
    'Copy agent prompt',
  );
  copyBtn.addEventListener('click', () => {
    void copyWithToast(ctx, prompt, 'Agent handoff prompt copied');
  });
  actions.appendChild(copyBtn);
  card.appendChild(actions);

  const details = el('details', { class: 'ws-schem-prompt', 'data-testid': 'schematic-handoff-prompt' });
  details.appendChild(el('summary', {}, 'Agent handoff prompt'));
  details.appendChild(el('p', { class: 'small mut' }, 'Paste this into your agent.'));
  const pre = el('pre', { class: 'ws-schem-prompt-text' }, prompt);
  details.appendChild(pre);
  card.appendChild(details);
  return card;
}

function detailsCard(
  ctx: WorkspacePageContext,
  overview: WorkspaceOverview,
  circuitPath: string | null,
  emitted: ArtifactEntry | null,
): HTMLElement {
  const projectId = overview.projectId || ctx.projectId || '';
  const summary = overview.schematic;
  const adapter = adapterOf(overview);
  const target = resolveEdaProjectTarget(overview, summary, projectId, ctx);
  const details = el('details', {
    class: 'card pad stack-sm ws-schem-details',
    'data-testid': 'schematic-handoff-details',
  });
  details.appendChild(el('summary', {}, 'Project files'));

  const kv = el('div', { class: 'kv' });
  kv.appendChild(kvRow('EDA tool', adapter ?? '—', { mono: true }));
  kv.appendChild(kvRow('Netlist', circuitPath ?? '—', { mono: true }));
  kv.appendChild(kvRow('EDA project', summary?.projectPath || target.primaryPath || '—', { mono: true }));
  kv.appendChild(kvRow('Status', summary?.status || '—'));
  if (emitted) {
    kv.appendChild(
      kvRow(
        'Saved PDF',
        el(
          'a',
          {
            class: 'datasheet-link',
            href: emitted.url,
            target: '_blank',
            rel: 'noopener',
          },
          emitted.path,
        ),
        { mono: true },
      ),
    );
  }
  if (target.folder) {
    const reveal = el('button', { type: 'button', class: 'datasheet-link' }, `${target.folder} · Reveal in Finder`);
    reveal.addEventListener('click', () => {
      void ctx.api
        .revealPath(projectId, target.folder!)
        .then(() => ctx.toast(`Opened ${target.folder} in Finder`, 'ok'))
        .catch((error: unknown) =>
          ctx.toast(`Could not open folder: ${error instanceof Error ? error.message : String(error)}`, 'warn'),
        );
    });
    kv.appendChild(kvRow('Project folder', reveal));
  }
  details.appendChild(kv);

  const manifest = manifestRows(summary?.manifest, 10);
  if (manifest.length) {
    details.appendChild(el('div', { class: 'field-label' }, 'Manifest summary'));
    const manifestKv = el('div', { class: 'kv' });
    for (const row of manifest) manifestKv.appendChild(kvRow(row.key, row.value, { mono: true }));
    details.appendChild(manifestKv);
  }

  const artifactPaths = combinedArtifacts(summary, overview);
  if (artifactPaths.length) {
    details.appendChild(el('div', { class: 'field-label' }, 'Artifacts'));
    const wrap = el('div', { class: 'table-wrap' });
    const table = el('table', { class: 'data', 'aria-label': 'Schematic artifacts' });
    const thead = el('thead');
    const headRow = el('tr');
    for (const label of ['Artifact', 'Kind', 'Updated', 'Open']) headRow.appendChild(el('th', {}, label));
    thead.appendChild(headRow);
    table.appendChild(thead);
    const tbody = el('tbody');
    for (const path of artifactPaths) {
      const artifact: ArtifactEntry | undefined = findArtifactByPath(overview.artifacts ?? [], path);
      const href = artifact?.url ?? ctx.api.contentUrl(projectId, path);
      const kind = artifact?.kind ?? fileTypeLabel(path);
      const row = el('tr');
      row.appendChild(el('td', { class: 'mono' }, path));
      row.appendChild(el('td', {}, kind));
      row.appendChild(el('td', { class: 'mut small' }, formatTimestamp(artifact?.updatedAt)));
      const linkCell = el('td');
      linkCell.appendChild(
        el(
          'a',
          {
            class: 'datasheet-link',
            href,
            target: '_blank',
            rel: 'noopener',
            'aria-label': `Open ${path} in a new tab`,
          },
          'Open ↗',
        ),
      );
      row.appendChild(linkCell);
      tbody.appendChild(row);
    }
    table.appendChild(tbody);
    wrap.appendChild(table);
    details.appendChild(wrap);
  } else {
    details.appendChild(el('p', { class: 'small mut' }, 'No schematic artifacts indexed yet.'));
  }
  return details;
}

function combinedArtifacts(summary: SchematicSummary | null, overview: WorkspaceOverview): string[] {
  const out: string[] = [];
  const push = (value: string): void => {
    const clean = value.trim();
    if (clean && !out.includes(clean)) out.push(clean);
  };
  for (const path of summary?.artifacts ?? []) push(path);
  for (const artifact of overview.artifacts ?? []) {
    if (artifact.stage === 'eda') push(artifact.path);
  }
  return out;
}

async function renderPage(root: HTMLElement, ctx: WorkspacePageContext, overview: WorkspaceOverview): Promise<void> {
  const seq = mountSeq;
  const projectId = overview.projectId || ctx.projectId || '';
  const summary = overview.schematic;
  const variant = variantOf(overview, ctx);
  const circuitPath = circuitPathFor(overview, ctx);
  const title = `${overview.project.name} · ${variant?.id ?? 'schematic'}`;
  const emitted = variant
    ? ((overview.artifacts ?? []).find((a) => a.path === emittedPathFor(variant.id)) ?? null)
    : null;
  let schematic: Schematic | null = null;

  const emit = async (): Promise<void> => {
    try {
      const result = await ctx.api.emitSchematic(projectId, { variantId: variant?.id ?? null });
      ctx.toast(
        `Saved ${result.sheets} sheet${result.sheets === 1 ? '' : 's'}, ${result.symbols} symbols in ${result.artifact}`,
        'ok',
      );
      void ctx.refreshShell();
      const fresh = await loadPageOverview(ctx, projectId, ctx.variantId, true);
      if (!alive || seq !== mountSeq) return;
      await renderPage(root, ctx, fresh);
    } catch (error) {
      ctx.toast(`Could not save the PDF: ${error instanceof Error ? error.message : String(error)}`, 'bad');
    }
  };

  const download = (): void => {
    if (!schematic) return;
    downloadPdf(variant?.id ?? 'schematic', schematicPdf(schematic, title));
  };

  viewer?.destroy();
  const viewerInstance = new SchematicViewer();
  viewer = viewerInstance;
  if (!circuitPath) {
    viewerInstance.setMessage('No circuit netlist in circuits/ yet. Add a project variant YAML to draw its schematic.');
  }

  const stack = el('div', { class: 'stack' });
  stack.appendChild(viewerInstance.root);
  stack.appendChild(statusStrip(overview, circuitPath, null, emitted));
  const pdfs = selectSchematicPdfs(
    overview.artifacts ?? [],
    variant?.id ?? null,
    overview.project.variants.map((v) => v.id),
  );
  const pdfCard = buildPreviewCard(ctx, projectId, pdfs, {
    title: 'Schematic PDF',
    testId: 'schematic-pdf',
    openLabel: 'Open PDF ↗',
  });
  if (pdfCard) stack.appendChild(pdfCard);

  if (summary || adapterOf(overview)) {
    stack.appendChild(handoffCard(ctx, overview, circuitPath));
  }
  stack.appendChild(detailsCard(ctx, overview, circuitPath, emitted));
  stack.appendChild(
    el(
      'p',
      { class: 'meta-line' },
      'All files, datasheets and reports are indexed in ',
      el('a', { href: ctx.hrefFor('artifacts') }, 'Artifacts'),
      '. The 3D desk and the bench steps are on ',
      el('a', { href: ctx.hrefFor('bredbord') }, PAGE_LABELS.bredbord),
      ' and ',
      el('a', { href: ctx.hrefFor('bench') }, PAGE_LABELS.bench),
      '.',
    ),
  );

  const headEl = head(ctx, overview, { emit, downloadPdf: download });
  const pdfBtn = headEl.querySelector<HTMLButtonElement>('[data-testid="schematic-download-pdf"]');
  if (pdfBtn) pdfBtn.disabled = true;
  root.replaceChildren(headEl, stack);

  if (circuitPath) {
    try {
      const yamlText = await ctx.api.fetchText(projectId, circuitPath);
      if (!alive || seq !== mountSeq) return;
      schematic = drawFromYaml(yamlText, title, {
        buildMedium: overview.project.buildMedium ?? null,
        deskMode: overview.project.deskMode ?? null,
      });
      viewerInstance.setSchematic(schematic);
      if (pdfBtn) pdfBtn.disabled = false;
      const counts = {
        sheets: schematic.sheets.length,
        symbols: schematic.sheets.reduce((n, sheet) => n + sheet.parts.length, 0),
        nets: schematic.nets.length,
      };
      stack.replaceChild(statusStrip(overview, circuitPath, counts, emitted), stack.children[1]!);
    } catch (error) {
      if (!alive || seq !== mountSeq) return;
      viewerInstance.setMessage(
        `Could not draw the schematic from ${circuitPath}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

const adapterOf = (overview: WorkspaceOverview): string | null =>
  overview.schematic?.adapter ??
  overview.effectiveEda?.adapters?.schematic ??
  overview.project.adapters?.schematic ??
  null;

async function load(root: HTMLElement, ctx: WorkspacePageContext): Promise<void> {
  const projectId = ctx.projectId;
  if (!projectId) {
    root.replaceChildren(
      head(ctx, null, null),
      errorBlock('No project selected. Choose a project from Projects.', {
        title: 'No project',
        links: [el('a', { class: 'btn sm', href: ctx.hrefFor('projects') }, 'Projects')],
      }),
    );
    return;
  }
  const token = ++mountSeq;
  alive = true;
  viewer?.destroy();
  viewer = null;
  root.replaceChildren(head(ctx, null, null), loadingBlock('Loading schematic…'));
  try {
    const overview = await loadPageOverview(ctx, projectId, ctx.variantId);
    if (!alive || token !== mountSeq) return;
    await renderPage(root, ctx, overview);
  } catch (error) {
    if (!alive || token !== mountSeq) return;
    const message = error instanceof Error ? error.message : String(error);
    root.replaceChildren(
      head(ctx, null, null),
      errorBlock(`Could not load schematic data: ${message}`, {
        title: 'Schematic unavailable',
        retry: () => void load(root, ctx),
      }),
    );
  }
}

export const page: WorkspacePageModule = {
  mount(root, ctx) {
    return load(root, ctx);
  },
  unmount() {
    alive = false;
    mountSeq += 1;
    viewer?.destroy();
    viewer = null;
  },
};
