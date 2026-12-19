// PCB & fab: status strip, agent handoff, fab checklist, and files (layout via agent / EasyEDA).

import '../schematic.css';
import type { ArtifactEntry, PcbSummary, PcbReadiness, WorkspaceOverview } from '../../shared/workspace-types';
import type { WorkspacePageContext, WorkspacePageModule } from '../types';
import { resolveEdaProjectTarget } from '../eda-target';
import {
  buildPcbChecklist,
  buildPcbHandoffPrompt,
  detectPcbHandoffMode,
} from '../pcb-handoff-prompt';
import {
  asRecord,
  copyWithToast,
  el,
  errorBlock,
  fileTypeLabel,
  findArtifactByPath,
  kvRow,
  loadingBlock,
  manifestRows,
  pageHead,
  sectionTitle,
  statusChip,
} from '../ui';

let alive = false;
let mountSeq = 0;

const PAGE_LEAD = 'Layout and DRC via the agent (EasyEDA MCP/CLI).';

function combinedArtifacts(summary: PcbSummary | null, overview: WorkspaceOverview): string[] {
  const out: string[] = [];
  const push = (value: string): void => {
    const clean = value.trim();
    if (clean && !out.includes(clean)) out.push(clean);
  };
  for (const path of summary?.artifacts ?? []) push(path);
  for (const artifact of overview.artifacts ?? []) {
    if (artifact.stage === 'pcb') push(artifact.path);
  }
  return out;
}

function pcbAdapter(overview: WorkspaceOverview): string | null {
  return (
    overview.effectiveEda?.adapters?.pcb ??
    overview.project.adapters?.pcb ??
    overview.project.adapters?.schematic ??
    null
  );
}

function manifestPcbChips(summary: PcbSummary | null): HTMLElement[] {
  const raw = asRecord(summary?.manifest?.pcb);
  const chips: HTMLElement[] = [];
  const drc = typeof raw?.drc === 'string' ? raw.drc : '';
  if (/\b0\s+(fatalError\/)?errors?\b/i.test(drc) || /0\s+fatalError\/error/i.test(drc)) {
    chips.push(statusChip('DRC 0 errors', 'ok', true));
  }
  return chips;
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

function hasJlcFabExport(overview: WorkspaceOverview): boolean {
  for (const artifact of overview.artifacts ?? []) {
    if (/jlcpcb-pcb-fab/i.test(artifact.path)) return true;
  }
  for (const path of Object.values(overview.pcb?.exports ?? {})) {
    if (/jlcpcb-pcb-fab/i.test(path)) return true;
  }
  return false;
}

function pcbStatusMetaLine(overview: WorkspaceOverview): string {
  const summary = overview.pcb;
  const readiness = overview.pcbReadiness ?? null;
  const parts: string[] = [];
  const rev = summary?.revision ?? readiness?.revision;
  if (rev) parts.push(`rev ${rev}`);
  const artifactCount = combinedArtifacts(summary, overview).length;
  if (artifactCount > 0) {
    parts.push(`${artifactCount} artifact${artifactCount === 1 ? '' : 's'}`);
  }
  return parts.join(' · ') || 'No PCB revision yet';
}

function handoffPrimaryChip(readiness: PcbReadiness | null): HTMLElement {
  if (!readiness) return statusChip('needs handoff', 'warn', true);
  if (readiness.status === 'ready') return statusChip('ready', 'ok', true);
  if (readiness.status === 'adapter-mismatch') return statusChip('adapter mismatch', 'warn', true);
  if (readiness.status === 'unconfigured') return statusChip('unconfigured', 'warn', true);
  return statusChip('needs handoff', 'warn', true);
}

function handoffStatusLine(
  overview: WorkspaceOverview,
  circuitPath: string | null,
  adapter: string | null,
): string {
  const readiness = overview.pcbReadiness ?? null;
  const mode = detectPcbHandoffMode(readiness);
  if (readiness?.message?.trim()) return readiness.message.trim();
  const manifestStatus = overview.pcb?.status?.trim();
  if (manifestStatus) return manifestStatus;
  if (!adapter) return 'No PCB adapter configured in hwb.yaml (adapters.pcb).';
  if (mode === 'existing-pcb' && readiness?.pcbPath) {
    return `${readiness.pcbPath} is tracked in eda/manifest.yaml. Parity and DRC live in the manifest and Handoff & files below.`;
  }
  return `No routed PCB for ${circuitPath ?? 'this variant'} yet. Hand the prompt below to the agent${
    adapter === 'easyeda-mcp' ? ' via EasyEDA Pro MCP/CLI' : ''
  }.`;
}

function handoffPromptFor(
  ctx: WorkspacePageContext,
  overview: WorkspaceOverview,
  circuitPath: string | null,
): string {
  const readiness = overview.pcbReadiness ?? null;
  const gitPolicyRaw =
    overview.pcb?.manifest?.git_policy ??
    overview.schematic?.manifest?.git_policy ??
    overview.project.edaManifest?.git_policy;
  const edaGitPolicy = typeof gitPolicyRaw === 'string' && gitPolicyRaw.trim() ? gitPolicyRaw.trim() : null;
  return buildPcbHandoffPrompt({
    projectId: overview.projectId || ctx.projectId || '',
    name: overview.project.name,
    dir: overview.project.dir,
    variantId: ctx.variantId ?? overview.variantId,
    circuitPath,
    adapter: pcbAdapter(overview),
    edaProjectDir: overview.effectiveEda?.projectDir ?? overview.schematic?.projectPath ?? null,
    edaProjectName: overview.effectiveEda?.projectName ?? null,
    readiness,
    mode: detectPcbHandoffMode(readiness),
    bomRevision: overview.bom?.revision ?? overview.project.bomRevision ?? null,
    hasJlcExport: hasJlcFabExport(overview),
    edaGitPolicy,
    locks: overview.project.locks,
    needsYou: overview.needsYou ?? overview.project.needsYou,
  });
}

function head(
  ctx: WorkspacePageContext,
  overview: WorkspaceOverview | null,
  _circuitPath: string | null,
): HTMLElement {
  const actionNodes: HTMLElement[] = [];
  if (overview) {
    const projectId = overview.projectId || ctx.projectId || '';
    const target = resolveEdaProjectTarget(overview, overview.schematic, projectId, ctx);
    if (target.primaryUrl) {
      actionNodes.push(
        el(
          'a',
          {
            class: 'btn',
            href: target.primaryUrl,
            target: '_blank',
            rel: 'noopener',
            'data-testid': 'pcb-open-eda',
          },
          `${target.primaryLabel} ↗`,
        ),
      );
    }
    actionNodes.push(el('a', { class: 'btn', href: ctx.hrefFor('schematic') }, 'Schematic'));
    actionNodes.push(el('a', { class: 'btn', href: ctx.hrefFor('bom') }, 'BOM & exports'));
  }
  return pageHead({
    eyebrow: 'PROJECT',
    title: 'PCB & fab',
    lead: PAGE_LEAD,
    actions: actionNodes,
  });
}

function statusStrip(overview: WorkspaceOverview, circuitPath: string | null): HTMLElement {
  const summary = overview.pcb;
  const strip = el('div', { class: 'ws-schem-status', 'data-testid': 'pcb-status' });
  const left = el('div', { class: 'row wrap' });
  left.appendChild(el('span', { class: 'mono' }, circuitPath ?? 'No circuit netlist'));
  left.appendChild(el('span', { class: 'mut small' }, pcbStatusMetaLine(overview)));
  for (const chip of manifestPcbChips(summary)) left.appendChild(chip);
  strip.appendChild(left);
  return strip;
}

function handoffCard(ctx: WorkspacePageContext, overview: WorkspaceOverview, circuitPath: string | null): HTMLElement {
  const summary = overview.pcb;
  const readiness = overview.pcbReadiness ?? null;
  const adapter = pcbAdapter(overview);
  const prompt = handoffPromptFor(ctx, overview, circuitPath);

  const card = el('section', { class: 'card pad stack-sm ws-schem-handoff', 'data-testid': 'pcb-handoff' });
  const titleRow = el('div', { class: 'row wrap' });
  if (adapter) titleRow.appendChild(el('span', { class: 'mut small mono' }, adapter));
  titleRow.appendChild(handoffPrimaryChip(readiness));
  for (const chip of manifestPcbChips(summary)) titleRow.appendChild(chip);
  card.appendChild(sectionTitle(adapter === 'easyeda-mcp' ? 'PCB handoff' : 'Adapter handoff', titleRow));

  card.appendChild(el('p', { class: 'meta-line' }, handoffStatusLine(overview, circuitPath, adapter)));
  card.appendChild(
    el(
      'p',
      { class: 'meta-line' },
      'The agent runs the adapter (EasyEDA Pro MCP/CLI or KiCad import-only); this page never drives layout from the browser.',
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

  const promptBody = el('div', { class: 'ws-schem-prompt-body', 'data-testid': 'pcb-handoff-prompt' });
  promptBody.appendChild(el('pre', { class: 'ws-schem-prompt-text' }, prompt));
  card.appendChild(promptBody);
  return card;
}

function fabChecklistCard(overview: WorkspaceOverview): HTMLElement {
  const card = el('section', { class: 'card pad stack-sm', 'data-testid': 'pcb-fab-checklist' });
  card.appendChild(sectionTitle('Fab checklist'));

  const steps = buildPcbChecklist({
    readiness: overview.pcbReadiness ?? null,
    schematicSourceNetlist: schematicSourceNetlist(overview),
    bomRevision: overview.bom?.revision ?? null,
    hasJlcExport: hasJlcFabExport(overview),
  });
  const list = el('div', { class: 'list' });
  for (const step of steps) {
    const row = el('div', { class: 'list-row' });
    const grow = el('span', { class: 'grow' });
    grow.appendChild(el('span', { class: 'title' }, step.title));
    const badge = el(
      'span',
      { class: 'mut small' },
      step.state === 'ok' ? 'Done' : step.state === 'warn' ? 'Open' : '—',
    );
    row.append(grow, badge);
    list.appendChild(row);
  }
  card.appendChild(list);
  return card;
}

function handoffFilesCard(ctx: WorkspacePageContext, overview: WorkspaceOverview, circuitPath: string | null): HTMLElement {
  const projectId = overview.projectId || ctx.projectId || '';
  const summary = overview.pcb;
  const readiness = overview.pcbReadiness ?? null;
  const adapter = pcbAdapter(overview);
  const target = resolveEdaProjectTarget(overview, overview.schematic, projectId, ctx);
  const card = el('section', { class: 'card pad stack-sm', 'data-testid': 'pcb-handoff-details' });
  card.appendChild(sectionTitle('Handoff & files'));

  const kv = el('div', { class: 'kv' });
  kv.append(
    kvRow('Adapter', adapter ?? '—'),
    kvRow('Readiness', readiness?.status ?? '—'),
    kvRow('Netlist', circuitPath ?? '—', { mono: true }),
    kvRow('PCB doc', readiness?.pcbPath ?? '—', { mono: true }),
    kvRow('Revision', summary?.revision ?? '—', { mono: true }),
    kvRow('Status', summary?.status ?? '—'),
    kvRow('BOM revision', overview.bom?.revision ?? '—', { mono: true }),
  );
  card.appendChild(kv);

  const manifest = manifestRows(summary?.manifest, 10);
  if (manifest.length) {
    card.appendChild(el('div', { class: 'field-label' }, 'Manifest'));
    const manifestKv = el('div', { class: 'kv' });
    for (const row of manifest) manifestKv.appendChild(kvRow(row.key, row.value, { mono: true }));
    card.appendChild(manifestKv);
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
    const folderKv = el('div', { class: 'kv' });
    folderKv.appendChild(kvRow('Project folder', reveal));
    card.appendChild(folderKv);
  }

  const artifactPaths = combinedArtifacts(summary, overview);
  const artifacts = overview.artifacts ?? [];
  if (artifactPaths.length) {
    card.appendChild(el('div', { class: 'field-label' }, 'Artifacts'));
    const wrap = el('div', { class: 'table-wrap' });
    const table = el('table', { class: 'data', 'aria-label': 'PCB artifacts' });
    const thead = el('thead');
    const headRow = el('tr');
    for (const label of ['Artifact', 'Kind', 'Open']) headRow.appendChild(el('th', {}, label));
    thead.appendChild(headRow);
    table.appendChild(thead);
    const tbody = el('tbody');
    for (const path of artifactPaths) {
      const artifact: ArtifactEntry | undefined = findArtifactByPath(artifacts, path);
      const href = artifact?.url ?? ctx.api.contentUrl(projectId, path);
      const row = el('tr');
      row.appendChild(el('td', { class: 'mono' }, path));
      row.appendChild(el('td', {}, artifact?.kind ?? fileTypeLabel(path)));
      const linkCell = el('td');
      linkCell.appendChild(
        el('a', { class: 'datasheet-link', href, target: '_blank', rel: 'noopener' }, 'Open ↗'),
      );
      row.appendChild(linkCell);
      tbody.appendChild(row);
    }
    table.appendChild(tbody);
    wrap.appendChild(table);
    card.appendChild(wrap);
  }

  const exportEntries = Object.entries(summary?.exports ?? {});
  if (exportEntries.length) {
    card.appendChild(el('div', { class: 'field-label' }, 'Exports'));
    const wrap = el('div', { class: 'table-wrap' });
    const table = el('table', { class: 'data', 'aria-label': 'PCB exports' });
    const tbody = el('tbody');
    for (const [label, rawValue] of exportEntries) {
      const value = String(rawValue ?? '').trim();
      const artifact = findArtifactByPath(artifacts, value);
      const href = /^https?:\/\//i.test(value)
        ? value
        : artifact?.url ?? (value ? ctx.api.contentUrl(projectId, value) : null);
      const row = el('tr');
      row.appendChild(el('td', {}, label));
      row.appendChild(el('td', { class: 'mono' }, value || '—'));
      const linkCell = el('td');
      if (href) {
        linkCell.appendChild(
          el('a', { class: 'datasheet-link', href, target: '_blank', rel: 'noopener' }, 'Open ↗'),
        );
      }
      row.appendChild(linkCell);
      tbody.appendChild(row);
    }
    table.appendChild(tbody);
    wrap.appendChild(table);
    card.appendChild(wrap);
  }

  return card;
}

function renderPcb(root: HTMLElement, ctx: WorkspacePageContext, overview: WorkspaceOverview): void {
  const circuitPath = variantCircuitPath(overview, ctx);
  const stack = el('div', { class: 'stack' });
  stack.appendChild(statusStrip(overview, circuitPath));
  if (pcbAdapter(overview) || overview.pcb) {
    stack.appendChild(handoffCard(ctx, overview, circuitPath));
  }
  stack.appendChild(fabChecklistCard(overview));
  stack.appendChild(handoffFilesCard(ctx, overview, circuitPath));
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
    const overview = await ctx.api.overview(projectId, ctx.variantId);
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
