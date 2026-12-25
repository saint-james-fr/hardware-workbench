// PCB & fab: status strip, EDA/PCB links, versioned file list, board preview,
// agent handoff prompt, fab checklist, and collapsed handoff details.

import '../schematic.css';
import type { PcbReadiness, WorkspaceOverview } from '../../shared/workspace-types';
import type { WorkspacePageContext, WorkspacePageModule } from '../types';
import { resolvePcbEdaTarget, type PcbEdaTarget } from '../eda-target';
import { edaOpenButton, openEdaFileWithToast } from '../eda-open';
import {
  buildPcbChecklist,
  buildPcbHandoffPrompt,
  detectPcbHandoffMode,
  type PcbChecklistStep,
} from '../pcb-handoff-prompt';
import { PAGE_LABELS } from '../router';
import { buildPcbFilesView, pcbDrcOf, type PcbFileRow, type PcbFilesView } from '../pcb-model';
import { buildPreviewCard } from '../preview-card';
import {
  asRecord,
  copyWithToast,
  el,
  errorBlock,
  fileBadge,
  findArtifactByPath,
  formatBytes,
  formatTimestamp,
  kvRow,
  loadPageOverview,
  loadingBlock,
  manifestRows,
  pageHead,
  sectionTitle,
  statusChip,
} from '../ui';

let alive = false;
let mountSeq = 0;

const PAGE_LEAD =
  'See what is checked on the board of this variant, open its files, and hand the layout work to your agent.';

function pcbAdapter(overview: WorkspaceOverview): string | null {
  const manifestAdapter = overview.pcb?.manifest?.adapter;
  return (
    overview.effectiveEda?.adapters?.pcb ??
    overview.pcbReadiness?.adapter ??
    (typeof manifestAdapter === 'string' && manifestAdapter.trim() ? manifestAdapter.trim() : null) ??
    overview.project.adapters?.pcb ??
    overview.project.adapters?.schematic ??
    null
  );
}

function variantCircuitPath(overview: WorkspaceOverview, ctx: WorkspacePageContext): string | null {
  const variantId = ctx.variantId ?? overview.variantId;
  const variant = overview.project.variants?.find((v) => v.id === variantId);
  return variant?.path ?? (variantId ? `circuits/${variantId}.yaml` : null);
}

function schematicSourceNetlist(overview: WorkspaceOverview): string | null {
  const sch = asRecord(overview.schematic?.manifest?.schematic);
  const value = typeof sch?.source_netlist === 'string' ? sch.source_netlist.trim() : '';
  return value || null;
}

/** BOM revision the board was made for (`pcb.bom_revision`), else the active one. */
const boardBomRevision = (overview: WorkspaceOverview): string | null =>
  overview.pcb?.bomRevision ?? overview.bom?.revision ?? null;

/** JLCPCB board spec exported for this variant and the BOM revision of its board. */
function jlcExportOf(overview: WorkspaceOverview): string | null {
  const revision = boardBomRevision(overview);
  if (!revision) return null;
  return overview.bom?.exports.find((path) => path.includes(`jlcpcb-pcb-fab-only-${revision}-`)) ?? null;
}

function pcbDrcChip(overview: WorkspaceOverview): HTMLElement | null {
  const info = pcbDrcOf(overview);
  if (!info) return null;
  return statusChip(info.label, info.ok ? 'ok' : 'warn', true);
}

function fabCheckChip(readiness: PcbReadiness | null): HTMLElement | null {
  const fab = readiness?.fabCheck;
  if (!fab) return null;
  return fab.status === 'pass'
    ? statusChip('Fab check passes', 'ok', true)
    : statusChip(`Fab check: ${fab.errors} error${fab.errors === 1 ? '' : 's'}`, 'warn', true);
}

function pcbStatusMetaLine(overview: WorkspaceOverview, files: PcbFilesView): string {
  const summary = overview.pcb;
  const readiness = overview.pcbReadiness ?? null;
  const parts: string[] = [];
  const rev = files.revision ?? summary?.revision ?? readiness?.revision;
  if (rev) parts.push(`rev ${rev}`);
  parts.push(`${files.primary.length} file${files.primary.length === 1 ? '' : 's'}`);
  if (files.latestUpdatedAt) parts.push(`updated ${formatTimestamp(files.latestUpdatedAt)}`);
  return parts.join(' · ');
}

function boardChip(readiness: PcbReadiness | null): HTMLElement {
  if (readiness?.status === 'adapter-mismatch') return statusChip('PCB tool mismatch', 'warn', true);
  if (readiness?.status === 'unconfigured') return statusChip('No PCB tool set', 'warn', true);
  if (!readiness?.pcbExists) return statusChip('No board file', 'warn', true);
  return statusChip(readiness.gerberPresent ? 'Board and exports' : 'Board, no exports yet', '', true);
}

function handoffStatusLine(overview: WorkspaceOverview, circuitPath: string | null, adapter: string | null): string {
  const readiness = overview.pcbReadiness ?? null;
  const mode = detectPcbHandoffMode(readiness);
  if (readiness?.message?.trim()) return readiness.message.trim();
  const manifestStatus = overview.pcb?.status?.trim();
  if (manifestStatus) return manifestStatus;
  if (!adapter) return 'No PCB tool is set for this project (adapters.pcb in hwb.yaml).';
  if (mode === 'existing-pcb' && readiness?.pcbPath) {
    return `${readiness.pcbPath} exists. Its check results are in eda/manifest.yaml.`;
  }
  return `No board for ${circuitPath ?? 'this variant'} yet. Give the prompt below to your agent.`;
}

const dirnameOf = (rel: string): string => {
  const clean = rel.replace(/\/+$/, '');
  const idx = clean.lastIndexOf('/');
  return idx > 0 ? clean.slice(0, idx) : clean;
};

function handoffPromptFor(
  ctx: WorkspacePageContext,
  overview: WorkspaceOverview,
  circuitPath: string | null,
  target: PcbEdaTarget,
): string {
  const readiness = overview.pcbReadiness ?? null;
  const adapter = pcbAdapter(overview);
  const gitPolicyRaw =
    overview.pcb?.manifest?.git_policy ??
    overview.schematic?.manifest?.git_policy ??
    overview.project.edaManifest?.git_policy;
  const edaGitPolicy = typeof gitPolicyRaw === 'string' && gitPolicyRaw.trim() ? gitPolicyRaw.trim() : null;
  const pcbPath = target.pcbPath ?? target.missingSource ?? readiness?.pcbPath ?? overview.pcb?.source ?? null;
  const kicadFamily = adapter === 'kicad' || adapter === 'skidl' || /kicad/i.test(adapter ?? '');
  const edaProjectDir =
    kicadFamily && pcbPath
      ? dirnameOf(pcbPath)
      : (overview.pcb?.projectDir ?? overview.effectiveEda?.projectDir ?? overview.schematic?.projectPath ?? null);
  return buildPcbHandoffPrompt({
    projectId: overview.projectId || ctx.projectId || '',
    name: overview.project.name,
    dir: overview.project.dir,
    variantId: ctx.variantId ?? overview.variantId,
    circuitPath,
    adapter,
    edaProjectDir,
    edaProjectName: overview.effectiveEda?.projectName ?? null,
    readiness,
    mode: detectPcbHandoffMode(readiness),
    bomRevision: overview.bom?.revision ?? overview.project.bomRevision ?? null,
    hasJlcExport: jlcExportOf(overview) !== null,
    edaGitPolicy,
    locks: overview.project.locks,
    needsYou: overview.needsYou ?? overview.project.needsYou,
  });
}

function revealButton(
  ctx: WorkspacePageContext,
  projectId: string,
  folder: string,
  opts: { className?: string; testId?: string; label?: string } = {},
): HTMLButtonElement {
  const label = opts.label ?? `${folder} · Reveal in Finder`;
  const button = el(
    'button',
    {
      type: 'button',
      class: opts.className ?? 'datasheet-link',
      ...(opts.testId ? { 'data-testid': opts.testId } : {}),
    },
    label,
  ) as HTMLButtonElement;
  button.addEventListener('click', () => {
    void ctx.api
      .revealPath(projectId, folder)
      .then(() => ctx.toast(`Opened ${folder} in Finder`, 'ok'))
      .catch((error: unknown) =>
        ctx.toast(`Could not open folder: ${error instanceof Error ? error.message : String(error)}`, 'warn'),
      );
  });
  return button;
}

function head(ctx: WorkspacePageContext, overview: WorkspaceOverview | null, _circuitPath: string | null): HTMLElement {
  const actionNodes: HTMLElement[] = [];
  if (overview) {
    const projectId = overview.projectId || ctx.projectId || '';
    const target = resolvePcbEdaTarget(overview, projectId, ctx);
    if (target.primaryPath) {
      actionNodes.push(
        edaOpenButton(ctx, projectId, {
          path: target.primaryPath,
          label: target.primaryLabel,
          testId: 'pcb-open-eda',
          dataEdaKind: target.kind,
          ariaLabel: `${target.primaryLabel} (${target.primaryPath})`,
          title: `Open ${target.primaryPath} in ${target.kind === 'easyeda' ? 'EasyEDA Pro' : 'KiCad'}`,
        }),
      );
    }
    if (target.pcbPath) {
      actionNodes.push(
        edaOpenButton(ctx, projectId, {
          path: target.pcbPath,
          label: target.pcbLabel,
          testId: 'pcb-open-pcb-file',
          dataEdaKind: target.kind,
          ariaLabel: `${target.pcbLabel} (${target.pcbPath})`,
          title: `Open ${target.pcbPath} in ${target.kind === 'easyeda' ? 'EasyEDA Pro' : 'KiCad PCB Editor'}`,
        }),
      );
    }
    if (target.folder) {
      actionNodes.push(
        revealButton(ctx, projectId, target.folder, {
          className: 'btn',
          testId: 'pcb-reveal-folder',
          label: 'Reveal folder',
        }),
      );
    }
    actionNodes.push(el('a', { class: 'btn', href: ctx.hrefFor('schematic') }, PAGE_LABELS.schematic));
    actionNodes.push(el('a', { class: 'btn', href: ctx.hrefFor('bom') }, PAGE_LABELS.bom));
  }
  return pageHead({
    eyebrow: 'PROJECT',
    title: PAGE_LABELS.pcb,
    lead: PAGE_LEAD,
    actions: actionNodes,
  });
}

function statusStrip(overview: WorkspaceOverview, circuitPath: string | null, files: PcbFilesView): HTMLElement {
  const readiness = overview.pcbReadiness ?? null;
  const strip = el('div', { class: 'ws-schem-status', 'data-testid': 'pcb-status' });
  const left = el('div', { class: 'row wrap' });
  left.appendChild(el('span', { class: 'mono' }, circuitPath ?? 'No circuit netlist'));
  left.appendChild(el('span', { class: 'mut small' }, pcbStatusMetaLine(overview, files)));
  left.appendChild(boardChip(readiness));
  const drc = pcbDrcChip(overview);
  if (drc) left.appendChild(drc);
  const fab = fabCheckChip(readiness);
  if (fab) left.appendChild(fab);
  strip.appendChild(left);
  return strip;
}

function fileRow(row: PcbFileRow, onOpen?: () => void): HTMLElement {
  const metaParts = [row.label];
  if (row.bytes !== null) metaParts.push(formatBytes(row.bytes));
  if (row.updatedAt) metaParts.push(`updated ${formatTimestamp(row.updatedAt)}`);
  if (row.sha256) metaParts.push(`sha256 ${row.sha256.slice(0, 12)}…`);
  if (!row.exists) metaParts.push('missing on disk');
  const info = el('span', { class: 'file-info' });
  info.appendChild(el('span', { class: 'name' }, row.path));
  const meta = el('span', { class: 'meta', title: row.sha256 ?? undefined }, metaParts.join(' · '));
  info.appendChild(meta);
  const badge = fileBadge(row.path, row.kind);
  const right = el('span', { class: 'file-right' });
  if (row.exists && onOpen) {
    right.appendChild(el('span', { class: 'open' }, 'Open in app'));
    const button = el(
      'button',
      {
        type: 'button',
        class: 'file-item file-item-action',
        dataset: { path: row.path, role: row.role },
        'aria-label': `Open ${row.path} in the desktop EDA app`,
      },
      badge,
      info,
      right,
    ) as HTMLButtonElement;
    button.addEventListener('click', onOpen);
    return button;
  }
  if (row.exists && row.url) {
    right.appendChild(el('span', { class: 'open' }, 'Open ↗'));
    return el(
      'a',
      {
        class: 'file-item',
        href: row.url,
        target: '_blank',
        rel: 'noopener',
        dataset: { path: row.path, role: row.role },
        'aria-label': `Open ${row.path}`,
      },
      badge,
      info,
      right,
    );
  }
  right.appendChild(el('span', { class: 'open' }, row.exists ? 'Not linked' : 'Missing'));
  return el(
    'div',
    {
      class: 'file-item',
      dataset: { path: row.path, role: row.role },
      'aria-label': `${row.path}${row.exists ? '' : ' (missing)'}`,
    },
    badge,
    info,
    right,
  );
}

function fileList(
  rows: PcbFileRow[],
  testId: string,
  onOpenFor?: (row: PcbFileRow) => (() => void) | undefined,
): HTMLElement {
  const list = el('div', { class: 'file-list', 'data-testid': testId });
  for (const row of rows) list.appendChild(fileRow(row, onOpenFor?.(row)));
  return list;
}

function filesCard(
  ctx: WorkspacePageContext,
  overview: WorkspaceOverview,
  files: PcbFilesView,
  target: PcbEdaTarget,
): HTMLElement {
  const projectId = overview.projectId || ctx.projectId || '';
  const card = el('section', { class: 'card pad stack-sm', 'data-testid': 'pcb-files' });
  const titleRow = el('div', { class: 'row wrap' });
  if (files.revision) titleRow.appendChild(el('span', { class: 'mut small mono' }, files.revision));
  titleRow.appendChild(
    el('span', { class: 'mut small' }, `${files.primary.length} file${files.primary.length === 1 ? '' : 's'}`),
  );
  card.appendChild(sectionTitle('Files & exports', titleRow));

  const copyBtn = el(
    'button',
    { type: 'button', class: 'btn sm', 'data-testid': 'pcb-copy-file-list' },
    'Copy file list',
  );
  copyBtn.addEventListener('click', () => {
    const lines = [overview.project.dir];
    const seen = new Set<string>();
    for (const row of files.primary) {
      if (seen.has(row.path)) continue;
      seen.add(row.path);
      lines.push(row.path);
    }
    for (const preview of files.previews) {
      if (seen.has(preview.path)) continue;
      seen.add(preview.path);
      lines.push(preview.path);
    }
    void copyWithToast(ctx, lines.filter(Boolean).join('\n'), 'PCB file list copied');
  });
  const actions = el('div', { class: 'actions' }, copyBtn);
  if (target.folder) {
    actions.appendChild(
      revealButton(ctx, projectId, target.folder, {
        className: 'btn sm',
        testId: 'pcb-files-reveal-folder',
        label: 'Reveal PCB folder',
      }),
    );
  }
  card.appendChild(actions);

  const rowOpen = (row: PcbFileRow): (() => void) | undefined => {
    if ((row.role === 'pcb-source' || row.role === 'eda-project') && row.exists) {
      return () => {
        void openEdaFileWithToast(ctx, projectId, row.path);
      };
    }
    return undefined;
  };
  if (files.primary.length === 0) {
    card.appendChild(el('p', { class: 'meta-line' }, 'No PCB files or exports are recorded for this variant.'));
  } else {
    card.appendChild(fileList(files.primary, 'pcb-files-list', rowOpen));
  }
  if (files.other.length > 0) {
    const other = el('details', { class: 'ws-schem-prompt', 'data-testid': 'pcb-other-files' });
    other.appendChild(el('summary', {}, `PCB files of other variants and revisions (${files.other.length})`));
    other.appendChild(fileList(files.other, 'pcb-other-files-list', rowOpen));
    card.appendChild(other);
  }
  return card;
}

function handoffCard(
  ctx: WorkspacePageContext,
  overview: WorkspaceOverview,
  circuitPath: string | null,
  target: PcbEdaTarget,
): HTMLElement {
  const readiness = overview.pcbReadiness ?? null;
  const adapter = pcbAdapter(overview);
  const prompt = handoffPromptFor(ctx, overview, circuitPath, target);
  const isKicad = adapter === 'kicad' || adapter === 'skidl' || /kicad/i.test(adapter ?? '');

  const card = el('section', { class: 'card pad stack-sm ws-schem-handoff', 'data-testid': 'pcb-handoff' });
  const titleRow = el('div', { class: 'row wrap' });
  if (adapter) titleRow.appendChild(el('span', { class: 'mut small mono' }, adapter));
  titleRow.appendChild(boardChip(readiness));
  const drc = pcbDrcChip(overview);
  if (drc) titleRow.appendChild(drc);
  const title =
    adapter === 'easyeda-mcp' ? 'Hand over to EasyEDA' : isKicad ? 'Hand over to KiCad' : 'Hand over to your agent';
  card.appendChild(sectionTitle(title, titleRow));

  card.appendChild(el('p', { class: 'meta-line' }, handoffStatusLine(overview, circuitPath, adapter)));
  card.appendChild(
    el(
      'p',
      { class: 'meta-line' },
      `Your agent does the layout work in ${isKicad ? 'KiCad' : adapter === 'easyeda-mcp' ? 'EasyEDA Pro' : 'the PCB tool'}. This page only shows the result.`,
    ),
  );

  const actions = el('div', { class: 'actions' });
  const copyBtn = el(
    'button',
    { type: 'button', class: 'btn sm', 'data-testid': 'pcb-copy-handoff-prompt' },
    'Copy agent prompt',
  );
  copyBtn.addEventListener('click', () => {
    void copyWithToast(ctx, prompt, 'PCB handoff copied');
  });
  actions.appendChild(copyBtn);
  card.appendChild(actions);

  const details = el('details', { class: 'ws-schem-prompt', 'data-testid': 'pcb-handoff-prompt' });
  details.appendChild(el('summary', {}, 'Agent handoff prompt'));
  details.appendChild(el('p', { class: 'small mut' }, 'Paste this into your agent.'));
  details.appendChild(el('pre', { class: 'ws-schem-prompt-text' }, prompt));
  card.appendChild(details);
  return card;
}

const STEP_BADGE: Record<PcbChecklistStep['state'], () => HTMLElement> = {
  ok: () => statusChip('Done', 'ok', true),
  fail: () => statusChip('Failed', 'warn', true),
  unknown: () => el('span', { class: 'mut small' }, 'Not checked'),
  optional: () => el('span', { class: 'mut small' }, 'Optional'),
};

function fabChecklistCard(
  ctx: WorkspacePageContext,
  overview: WorkspaceOverview,
  circuitPath: string | null,
  files: PcbFilesView,
): HTMLElement {
  const card = el('section', { class: 'card pad stack-sm', 'data-testid': 'pcb-fab-checklist' });
  card.appendChild(sectionTitle('Fab checklist'));

  const steps = buildPcbChecklist({
    readiness: overview.pcbReadiness ?? null,
    variantId: ctx.variantId ?? overview.variantId,
    circuitPath,
    schematicSourceNetlist: schematicSourceNetlist(overview),
    drc: pcbDrcOf(overview),
    gerbers: files.primary
      .filter((row) => row.role === 'export' && /gerber/i.test(row.kind + row.label) && row.exists)
      .map((row) => row.path),
    bomRevision: boardBomRevision(overview),
    jlcExport: jlcExportOf(overview),
  });
  const list = el('div', { class: 'list' });
  for (const step of steps) {
    const grow = el('span', { class: 'grow' }, el('span', { class: 'title' }, step.title));
    if (step.sub) grow.appendChild(el('span', { class: 'sub' }, step.sub));
    list.appendChild(
      el('div', { class: 'list-row', dataset: { step: step.id, state: step.state } }, grow, STEP_BADGE[step.state]()),
    );
  }
  card.appendChild(list);
  return card;
}

function detailsCard(
  ctx: WorkspacePageContext,
  overview: WorkspaceOverview,
  circuitPath: string | null,
  target: PcbEdaTarget,
): HTMLElement {
  const projectId = overview.projectId || ctx.projectId || '';
  const summary = overview.pcb;
  const readiness = overview.pcbReadiness ?? null;
  const adapter = pcbAdapter(overview);
  const details = el('details', {
    class: 'card pad stack-sm ws-schem-details',
    'data-testid': 'pcb-handoff-details',
  });
  details.appendChild(el('summary', {}, 'Project files'));

  const kv = el('div', { class: 'kv' });
  kv.appendChild(kvRow('PCB tool', adapter ?? '—', { mono: true }));
  kv.appendChild(kvRow('Readiness', readiness?.status ?? '—'));
  kv.appendChild(kvRow('Netlist', circuitPath ?? '—', { mono: true }));
  const pcbPath = target.pcbPath ?? target.missingSource ?? readiness?.pcbPath ?? summary?.source ?? null;
  const pcbCell = pcbPath
    ? target.pcbUrl
      ? edaOpenButton(ctx, projectId, {
          path: pcbPath,
          label: pcbPath,
          className: 'datasheet-link',
          testId: 'pcb-details-open-pcb',
          ariaLabel: `Open ${pcbPath} in the desktop EDA app`,
        })
      : el('span', { class: 'mono' }, pcbPath)
    : '—';
  kv.appendChild(kvRow('PCB doc', pcbCell, { mono: true }));
  const edaProject = target.primaryPath ?? '—';
  const edaCell = target.primaryUrl
    ? target.primaryPath
      ? edaOpenButton(ctx, projectId, {
          path: target.primaryPath,
          label: edaProject,
          className: 'datasheet-link',
          testId: 'pcb-details-open-eda',
          ariaLabel: `Open ${edaProject} in the desktop EDA app`,
        })
      : el('span', { class: 'mono' }, edaProject)
    : el('span', { class: 'mono' }, edaProject);
  kv.appendChild(kvRow('EDA project', edaCell, { mono: true }));
  if (target.folder) {
    kv.appendChild(
      kvRow('Project folder', revealButton(ctx, projectId, target.folder, { testId: 'pcb-details-reveal-folder' })),
    );
  }
  kv.appendChild(kvRow('Revision', summary?.revision ?? '—', { mono: true }));
  kv.appendChild(kvRow('Status', summary?.status ?? '—'));
  kv.appendChild(kvRow('BOM revision', summary?.bomRevision ?? overview.bom?.revision ?? '—', { mono: true }));
  const drc = summary?.drc ?? readiness?.drc ?? null;
  if (drc) kv.appendChild(kvRow('DRC', drc));
  const manifestPath = target.manifestPath ?? (summary?.manifest ? 'eda/manifest.yaml' : null);
  if (manifestPath) {
    const manifestUrl =
      target.manifestUrl ??
      findArtifactByPath(overview.artifacts ?? [], manifestPath)?.url ??
      ctx.api.contentUrl(projectId, manifestPath);
    kv.appendChild(
      kvRow(
        'Manifest',
        el('a', { class: 'datasheet-link', href: manifestUrl, target: '_blank', rel: 'noopener' }, manifestPath),
        { mono: true },
      ),
    );
  }
  details.appendChild(kv);

  const manifest = manifestRows(summary?.manifest, 10);
  if (manifest.length) {
    details.appendChild(el('div', { class: 'field-label' }, 'Manifest summary'));
    const manifestKv = el('div', { class: 'kv' });
    for (const row of manifest) manifestKv.appendChild(kvRow(row.key, row.value, { mono: true }));
    details.appendChild(manifestKv);
  }
  return details;
}

function renderPcb(root: HTMLElement, ctx: WorkspacePageContext, overview: WorkspaceOverview): void {
  const projectId = overview.projectId || ctx.projectId || '';
  const circuitPath = variantCircuitPath(overview, ctx);
  const variantId = ctx.variantId ?? overview.variantId ?? null;
  const target = resolvePcbEdaTarget(overview, projectId, ctx);
  const files = buildPcbFilesView(overview, {
    variantId,
    sources: {
      primaryPath: target.primaryPath,
      pcbPath: target.pcbPath ?? target.missingSource,
      manifestPath: target.manifestPath,
    },
  });

  const stack = el('div', { class: 'stack' });
  stack.appendChild(statusStrip(overview, circuitPath, files));
  stack.appendChild(fabChecklistCard(ctx, overview, circuitPath, files));
  stack.appendChild(filesCard(ctx, overview, files, target));
  const preview = buildPreviewCard(ctx, projectId, files.previews, {
    title: 'Board preview',
    testId: 'pcb-preview',
    openLabel: 'Open ↗',
  });
  if (preview) stack.appendChild(preview);
  if (pcbAdapter(overview) || overview.pcb || overview.pcbReadiness) {
    stack.appendChild(handoffCard(ctx, overview, circuitPath, target));
  }
  stack.appendChild(detailsCard(ctx, overview, circuitPath, target));
  stack.appendChild(
    el(
      'p',
      { class: 'meta-line' },
      'All files, datasheets and reports are indexed in ',
      el('a', { href: ctx.hrefFor('artifacts') }, 'Artifacts'),
      '. The circuit is on ',
      el('a', { href: ctx.hrefFor('schematic') }, PAGE_LABELS.schematic),
      ' and the 3D desk on ',
      el('a', { href: ctx.hrefFor('bredbord') }, PAGE_LABELS.bredbord),
      '.',
    ),
  );
  root.replaceChildren(head(ctx, overview, circuitPath), stack);
}

async function load(root: HTMLElement, ctx: WorkspacePageContext): Promise<void> {
  const projectId = ctx.projectId;
  if (!projectId) {
    root.replaceChildren(
      head(ctx, null, null),
      errorBlock('No project selected.', {
        title: 'No project',
        links: [el('a', { class: 'btn sm', href: ctx.hrefFor('projects') }, 'Projects')],
      }),
    );
    return;
  }
  const token = ++mountSeq;
  alive = true;
  root.replaceChildren(head(ctx, null, null), loadingBlock('Loading…'));
  try {
    const overview = await loadPageOverview(ctx, projectId, ctx.variantId);
    if (!alive || token !== mountSeq) return;
    renderPcb(root, ctx, overview);
  } catch (error) {
    if (!alive || token !== mountSeq) return;
    const message = error instanceof Error ? error.message : String(error);
    root.replaceChildren(
      head(ctx, null, null),
      errorBlock(message, {
        title: 'PCB data unavailable',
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
  },
};
