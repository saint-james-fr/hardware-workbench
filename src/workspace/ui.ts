// Shared DOM, accessibility, formatting, prompt and overlay helpers for the workspace pages.
// No framework: everything builds plain DOM nodes; untrusted text always goes through textContent.

import type { ArtifactEntry, StageId, StageState, WorkspaceOverview } from '../shared/workspace-types';
import type { PageId, WorkspacePageContext } from './types';
import { PAGE_LABELS, buildWorkspaceHref, isPageId, stagePage } from './router';
import { apiUrls, deskHref } from '../shared/urls';
import { firstString } from './view-utils';

/** Page overview load: shares the shell's in-flight request when available (tests fall back to the API). */
export function loadPageOverview(
  ctx: WorkspacePageContext,
  projectId: string,
  variant: string | null,
  fresh = false,
): Promise<WorkspaceOverview> {
  return ctx.loadOverview ? ctx.loadOverview(fresh) : ctx.api.overview(projectId, variant);
}
export { buildSpecHandoffPrompt, findArtifactByPath, formatTimestamp, openQuestionInfo } from './view-utils';

// ---------------------------------------------------------------------------
// Tiny DOM builder
// ---------------------------------------------------------------------------

export type Child = Node | string | number | null | undefined | false | Child[];

export type ElementProps = Record<string, unknown>;

function applyProp(node: HTMLElement | SVGElement, key: string, value: unknown): void {
  if (value === undefined || value === null || value === false) return;
  if (key === 'class' || key === 'className') {
    (node as HTMLElement).className = String(value);
    return;
  }
  if (key === 'text') {
    node.textContent = String(value);
    return;
  }
  if (key === 'dataset' && value && typeof value === 'object') {
    for (const [dk, dv] of Object.entries(value as Record<string, unknown>)) {
      if (dv === undefined || dv === null || dv === false) continue;
      (node as HTMLElement).dataset[dk] = String(dv);
    }
    return;
  }
  if (key === 'style' && value && typeof value === 'object') {
    Object.assign((node as HTMLElement).style, value as Record<string, string>);
    return;
  }
  if (key.startsWith('on') && typeof value === 'function') {
    node.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    return;
  }
  if (key === 'value') {
    if ('value' in node) {
      try {
        (node as unknown as { value: string }).value = String(value);
        return;
      } catch {
        // fall through to attribute
      }
    }
    node.setAttribute('value', String(value));
    return;
  }
  if (
    key === 'checked' ||
    key === 'selected' ||
    key === 'disabled' ||
    key === 'required' ||
    key === 'multiple' ||
    key === 'hidden'
  ) {
    if (value) node.setAttribute(key, '');
    return;
  }
  if (key === 'readOnly' || key === 'readonly') {
    if (value) {
      node.setAttribute('readonly', '');
      if ('readOnly' in node) (node as unknown as { readOnly: boolean }).readOnly = true;
    }
    return;
  }
  if (value === true) {
    node.setAttribute(key, '');
    return;
  }
  node.setAttribute(key, String(value));
}

export function appendChildren(node: Node, children: Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) {
      appendChildren(node, child);
    } else if (typeof child === 'string' || typeof child === 'number') {
      node.appendChild(document.createTextNode(String(child)));
    } else {
      node.appendChild(child);
    }
  }
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: ElementProps = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) applyProp(node, key, value);
  appendChildren(node, children);
  return node;
}

// ---------------------------------------------------------------------------
// Icons (static trusted SVG paths; never built from user/file content)
// ---------------------------------------------------------------------------

const SVG_NS = 'http://www.w3.org/2000/svg';

const ICON_BODIES: Record<string, string> = {
  projects: '<path d="M1.5 4h5l1.5 2h6.5v8h-13z"/>',
  kickoff: '<rect x="2" y="2" width="12" height="12" rx="2"/><path d="M8 5v6M5 8h6"/>',
  settings:
    '<path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11"/><circle cx="5.5" cy="4.5" r="1.3"/><circle cx="10.5" cy="8" r="1.3"/><circle cx="6.5" cy="11.5" r="1.3"/>',
  home: '<path d="M2 7.5 8 2l6 5.5V14H9.5V9.5h-3V14H2z"/>',
  spec: '<path d="M4 1.5h5l3 3V14H4z"/><path d="M9 1.5V5h3M5.5 8h5M5.5 10.5h4"/>',
  bom: '<path d="M3 3h10M3 8h10M3 13h6"/>',
  eda: '<path d="M2 4h4l2 4h4M2 12h4l2-4"/><circle cx="12.5" cy="8" r="1.5"/>',
  bredbord:
    '<rect x="1.5" y="2.5" width="13" height="11" rx="1.5"/><path d="M5 2.5v11M8 2.5v11M11 2.5v11M1.5 6.5h13M1.5 9.5h13"/>',
  bench: '<path d="M2.5 12.5V3.5M2.5 12.5h11"/><path d="M4.5 9 6.5 5l2 5 2-4 1.5 2.5"/>',
  pcb: '<rect x="3" y="3" width="10" height="10" rx="1"/><path d="M6 3v10M10 3v10M3 6h10M3 10h10"/>',
  enclosure: '<path d="M8 1.8 14 5v6l-6 3.2L2 11V5z"/><path d="M2 5l6 3.2L14 5M8 8.2v6"/>',
  render:
    '<rect x="2" y="3" width="12" height="10" rx="1.5"/><circle cx="5.5" cy="6.5" r="1.2"/><path d="M2.5 11l3.5-3 2.5 2 2-1.5 3 2.5"/>',
  history: '<circle cx="8" cy="8" r="6"/><path d="M8 4.5V8l2.5 1.5"/>',
  artifacts: '<path d="M5 4V1.8h5.2L13.5 5v7H11"/><path d="M2.5 4H8l3 3v7.2H2.5z"/>',
  release: '<path d="M2.5 2.5h8l3 3v8h-11z"/><path d="M10.5 2.5v3h3M5 9l2 2 4-4"/>',
  lock: '<rect x="3.5" y="7" width="9" height="6.5" rx="1.2"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>',
  warn: '<path d="M8 2.2 14 13H2z"/><path d="M8 6.2v3M8 11.2v.2"/>',
  question: '<circle cx="8" cy="8" r="6"/><path d="M6.2 6.3a1.8 1.8 0 1 1 2.8 1.5c-.8.5-1 1-1 1.7M8 12.3v.1"/>',
  order: '<path d="M2 3h2l1.5 7h7L14 5H4.2"/><circle cx="6" cy="13" r="1"/><circle cx="11.5" cy="13" r="1"/>',
  finding: '<path d="M8 2.2 14 13H2z"/><path d="M8 6.2v3M8 11.2v.2"/>',
  check: '<path d="M3 8.5l3 3 7-7"/>',
  search: '<circle cx="7" cy="7" r="4"/><path d="M10 10l3.5 3.5"/>',
  file: '<path d="M4 1.5h5l3 3V14H4z"/><path d="M9 1.5V5h3"/>',
  notes: '<path d="M3 2h10v12H3z"/><path d="M5.5 5h5M5.5 8h5M5.5 11h3"/>',
  refresh: '<path d="M13 8a5 5 0 1 1-1.5-3.5M13 2.5V5h-2.5"/>',
  info: '<circle cx="8" cy="8" r="6"/><path d="M8 7v4M8 4.8v.2"/>',
  back: '<path d="M13 8H4M7.5 4.5 4 8l3.5 3.5"/>',
  chevron: '<path d="M4 6l4 4 4-4"/>',
  external: '<path d="M9.5 2.5h4v4M13.5 2.5 7.5 8.5M12 9.5v4H2.5V4H7"/>',
  fullscreen: '<path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/>',
  play: '<path d="M5 3l8 5-8 5z" fill="currentColor"/>',
  arrow: '<path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5"/>',
  clock: '<circle cx="8" cy="8" r="6"/><path d="M8 4.5V8l2.5 1.5"/>',
  copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1.2"/><path d="M10.5 5.5V3.8a1.3 1.3 0 0 0-1.3-1.3H3.8a1.3 1.3 0 0 0-1.3 1.3v5.4a1.3 1.3 0 0 0 1.3 1.3h1.7"/>',
  folder: '<path d="M1.5 4h5l1.5 2h6.5v8h-13z"/>',
  trash: '<path d="M2.5 4.5h11M6 4.5V3h4v1.5M4 4.5l.7 9h6.6l.7-9M6.7 7v4M9.3 7v4"/>',
  plus: '<path d="M8 3v10M3 8h10"/>',
  close: '<path d="M4 4l8 8M12 4l-8 8"/>',
  theme: '<circle cx="8" cy="8" r="6"/><path d="M8 2a6 6 0 0 1 0 12z" fill="currentColor"/>',
  up: '<path d="M8 13V3M4 6.5 8 2.5l4 4"/>',
  terminal: '<path d="M2 3.5h12v9H2zM4.5 6.5 6.5 8 4.5 9.5M8 10h3.5"/>',
};

const STAGE_ICON_NAME: Record<StageId, string> = {
  kickoff: 'kickoff',
  spec: 'spec',
  bom: 'bom',
  eda: 'eda',
  bredbord: 'bredbord',
  pcb: 'pcb',
  release: 'release',
};

export function svgIcon(name: string): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.5');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.innerHTML = ICON_BODIES[name] ?? ICON_BODIES.file;
  return svg;
}

export function icon(name: string): HTMLElement {
  const wrap = el('span', { class: 'ic', 'aria-hidden': 'true' });
  wrap.appendChild(svgIcon(name));
  return wrap;
}

/** Coloured tile of the menu: the colour of the workflow stage, or of the page itself. */
export function navIcon(name: string, stage?: StageId): HTMLElement {
  const wrap = el('span', { class: 'ic nav-ic', 'aria-hidden': 'true', dataset: { stage: stage ?? name } });
  wrap.appendChild(svgIcon(name));
  return wrap;
}

// ---------------------------------------------------------------------------
// Workflow stage tokens + the single state-chip primitive
// ---------------------------------------------------------------------------

export const STAGE_ORDER: readonly StageId[] = ['kickoff', 'spec', 'bom', 'eda', 'bredbord', 'pcb', 'release'];

export const STAGE_LABELS: Record<StageId, string> = {
  kickoff: 'Kickoff',
  spec: PAGE_LABELS.spec,
  bom: PAGE_LABELS.bom,
  eda: PAGE_LABELS.schematic,
  bredbord: `${PAGE_LABELS.bredbord} & ${PAGE_LABELS.bench.toLowerCase()}`,
  pcb: PAGE_LABELS.pcb,
  release: 'Release',
};

export const STAGE_SHORT_LABELS: Record<StageId, string> = {
  kickoff: 'Kickoff',
  spec: 'Spec',
  bom: 'BOM',
  eda: 'Schematic',
  bredbord: PAGE_LABELS.bredbord,
  pcb: 'PCB',
  release: 'Release',
};

export const stageIconName = (stage: StageId): string => STAGE_ICON_NAME[stage] ?? 'file';

export function stageToken(
  stage: StageId,
  options: { compact?: boolean; href?: string; className?: string } = {},
): HTMLElement {
  const label = options.compact ? STAGE_SHORT_LABELS[stage] : STAGE_LABELS[stage];
  const props: ElementProps = {
    class: `stage-token st-${stage}${options.className ? ` ${options.className}` : ''}`,
    dataset: { stage },
    ...(options.href ? { href: options.href } : {}),
    ...(options.compact ? { title: STAGE_LABELS[stage] } : {}),
  };
  const node = options.href ? el('a', props) : el('span', props);
  const icWrap = el('span', { class: 'st-ic', 'aria-hidden': 'true' });
  icWrap.appendChild(svgIcon(stageIconName(stage)));
  node.append(icWrap, document.createTextNode(label));
  return node;
}

export function statusChip(text: string, tone = '', small = false): HTMLElement {
  const cleanTone = tone === 'ok' || tone === 'warn' || tone === 'bad' ? tone : '';
  return el('span', { class: `status-chip${cleanTone ? ` ${cleanTone}` : ''}${small ? ' sm' : ''}` }, text);
}

export function stateChip(state: StageState, small = false): HTMLElement {
  if (state === 'done') return statusChip('Done', 'ok', small);
  if (state === 'needs') return statusChip('Needs you', 'warn', small);
  if (state === 'skipped') return statusChip('Skipped', '', small);
  return statusChip('Not started', '', small);
}

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

export function formatBytes(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Short uppercase file-type badge label derived from extension or artifact kind. */
export function fileTypeLabel(pathOrName: string, kind?: string | null): string {
  const path = typeof pathOrName === 'string' ? pathOrName : '';
  const clean = path.split(/[?#]/)[0] ?? path;
  const base = clean.split('/').pop() ?? clean;
  const dot = base.lastIndexOf('.');
  if (dot > 0 && dot < base.length - 1) {
    // `.kicad_pcb` → PCB: the badge holds about six letters.
    return base
      .slice(dot + 1)
      .toUpperCase()
      .replace(/^KICAD_/, '')
      .slice(0, 6);
  }
  if (typeof kind === 'string' && kind.trim()) {
    const upper = kind
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    return upper.length ? upper.slice(0, 6) : 'FILE';
  }
  return 'FILE';
}

export function safeHttpUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.toString();
  } catch {
    // Not an absolute URL.
  }
  return null;
}

export function isPdfArtifact(artifact: Pick<ArtifactEntry, 'path' | 'kind' | 'url'> & { label?: string }): boolean {
  return (
    /\.pdf($|[?#])/i.test(artifact.path) ||
    /\.pdf($|[?#])/i.test(artifact.url) ||
    /(^|[^a-z])pdf([^a-z]|$)/i.test(artifact.kind)
  );
}

export function isExternalUrl(url: string, origin?: string): boolean {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return false;
  const base = typeof origin === 'string' ? origin : typeof location !== 'undefined' ? location.origin : null;
  if (!base) return true;
  try {
    return new URL(url, base).origin !== base;
  } catch {
    return true;
  }
}

/** PDFs and external URLs open in a new tab; in-app routes/content open in place. */
export function opensInNewTab(artifact: Pick<ArtifactEntry, 'path' | 'kind' | 'url'> & { label?: string }): boolean {
  return isPdfArtifact(artifact) || isExternalUrl(artifact.url);
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** Optional project description/tagline read conservatively from context/manifest. */
export function projectTagline(
  project: { context?: unknown; edaManifest?: unknown; docs?: unknown } | null | undefined,
): string | null {
  if (!project) return null;
  for (const source of [project.context, project.edaManifest]) {
    const rec = asRecord(source);
    if (!rec) continue;
    const found = firstString(rec.description, rec.summary, rec.tagline, rec.subtitle, rec.about);
    if (found) return found;
  }
  return null;
}

/** Flatten top-level manifest entries into short `key → value` rows. */
export function manifestRows(
  manifest: Record<string, unknown> | null | undefined,
  max = 8,
): Array<{ key: string; value: string }> {
  const rows: Array<{ key: string; value: string }> = [];
  if (!manifest || typeof manifest !== 'object') return rows;
  for (const [key, raw] of Object.entries(manifest)) {
    let value = '';
    if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') {
      value = String(raw);
    } else if (
      Array.isArray(raw) &&
      raw.length > 0 &&
      raw.every((x) => typeof x === 'string' || typeof x === 'number' || typeof x === 'boolean')
    ) {
      value = raw.map(String).join(', ');
    } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const rec = raw as Record<string, unknown>;
      const scalar = Object.entries(rec).filter(
        ([, v]) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean',
      );
      value = scalar.length
        ? scalar
            .slice(0, 4)
            .map(([k, v]) => `${k}: ${String(v)}`)
            .join(', ')
        : `${Object.keys(rec).length} fields`;
    }
    if (!value) continue;
    if (value.length > 160) value = `${value.slice(0, 157)}…`;
    rows.push({ key, value });
    if (rows.length >= max) break;
  }
  return rows;
}

export function summarizeLocks(
  locks: ReadonlyArray<{ effectiveStatus?: unknown; status?: unknown }> | null | undefined,
): string {
  if (!Array.isArray(locks) || locks.length === 0) return 'No locks';
  let locked = 0;
  let draft = 0;
  let stale = 0;
  for (const lock of locks) {
    const status =
      typeof lock.effectiveStatus === 'string'
        ? lock.effectiveStatus
        : typeof lock.status === 'string'
          ? lock.status
          : '';
    if (status === 'locked') locked += 1;
    else if (status === 'stale') stale += 1;
    else draft += 1;
  }
  const parts: string[] = [];
  if (locked) parts.push(`${locked} locked`);
  if (draft) parts.push(`${draft} draft`);
  if (stale) parts.push(`${stale} stale`);
  return parts.length ? parts.join(' · ') : 'No locks';
}

export function quoteCliArg(value: string): string {
  if (!value) return '<project-dir>';
  return /[\s"'$`\\]/.test(value) ? JSON.stringify(value) : value;
}

// ---------------------------------------------------------------------------
// Agent prompts
// ---------------------------------------------------------------------------

export function buildResumePrompt(input: {
  projectId?: string | null;
  name: string;
  dir: string;
  variantId?: string | null;
  docs?: ReadonlyArray<{ path: string }> | null;
  needsYou?: ReadonlyArray<{ title?: string | null }> | null;
}): string {
  const name = input.name || input.projectId || 'project';
  const projectId = input.projectId ?? name;
  const dir = input.dir || '<project folder>';
  const lines: string[] = [];
  lines.push(`Resume Hardware Workbench project "${name}" at ${dir}.`);
  lines.push('');
  lines.push(
    'Read the project files first: hwb.yaml, spec/*.md, decisions/log.jsonl, events/*.jsonl, locks/*.yaml, reports/, bom/variants/<variant>/versions/, and doc-locks.json if present.',
  );
  const docs = (input.docs ?? []).map((d) => d.path).filter(Boolean);
  if (docs.length) {
    lines.push(`Indexed files: ${docs.slice(0, 12).join(', ')}${docs.length > 12 ? ', …' : ''}`);
  }
  const workspaceHref = buildWorkspaceHref('home', {
    project: projectId,
    variant: input.variantId ?? null,
  });
  const workspaceApi = `${apiUrls.workspaceProject(projectId)}/overview|spec|bench`;
  const projectFiles = `${apiUrls.project(projectId)}/content?path=<path>`;
  lines.push(`Workspace: ${workspaceHref} (API: ${workspaceApi}; raw files: ${projectFiles}).`);
  const needs = (input.needsYou ?? []).map((n) => (typeof n.title === 'string' ? n.title.trim() : '')).filter(Boolean);
  if (needs.length) lines.push(`Open human actions (Needs you): ${needs.join('; ')}.`);
  lines.push(
    'Respect human-only physical-fact locks and doc freezes; append new events/comments/decisions to the files where applicable.',
  );
  return lines.join('\n');
}

export function buildKickoffPrompt(
  dir: string,
  name?: string | null,
  options?: {
    schematic?: string;
    pcb?: string;
    edaGitPolicy?: string;
    verificationMode?: string;
    buildMedium?: string;
    deskMode?: string;
    variantName?: string;
    /** The project files exist already: the agent must not create them again. */
    created?: boolean;
  } | null,
): string {
  const folder = dir.trim() || '<project folder>';
  const namePart = name && name.trim() ? ` Project name: ${name.trim()}.` : '';
  const lines = [
    `Kickoff a new Hardware Workbench project at ${folder}.${namePart}`,
    options?.created
      ? '1. The project files already exist in that folder: do not scaffold it again.'
      : `1. Confirm the folder is new or empty, then scaffold it (workspace Create project or \`hwb project new ${folder} --full\`).`,
    '2. Read hwb.yaml and docs/conventions/workspace-files.md.',
    '3. Interview me on goals, I/O, power, enclosure, constraints and open questions.',
    '4. Also ask the build configuration questions (docs/conventions/kickoff-questionnaire.md): build medium (breadboard/perfboard/PCB), breadboard or PCB only (no breadboard for SMD), and SMD assembly strategy (direct footprints vs breakout adapters such as SparkFun BOB; record breakouts + modules/<id>.yaml when breakout). Record answers as decisions and update hwb.yaml (build_medium/desk/assembly) and variant meta overrides.',
    '5. Write the outcomes to spec/*.md, decisions/log.jsonl, events/session.jsonl and spec/open-questions.md.',
    'Physical-fact locks stay human-only; do not mark them locked yourself.',
  ];
  if (
    options &&
    (options.schematic ||
      options.pcb ||
      options.edaGitPolicy ||
      options.verificationMode ||
      options.buildMedium ||
      options.deskMode ||
      options.variantName)
  ) {
    const bits = [
      `schematic adapter=${options.schematic ?? 'easyeda-mcp'}`,
      `pcb adapter=${options.pcb ?? 'easyeda-mcp'}`,
      `EDA git policy=${options.edaGitPolicy ?? 'ignore'}`,
    ];
    if (options.verificationMode) bits.push(`verification mode=${options.verificationMode}`);
    if (options.buildMedium) bits.push(`build medium=${options.buildMedium}`);
    if (options.deskMode) bits.push(`desk mode=${options.deskMode}`);
    if (options.variantName) bits.push(`variant=${options.variantName}`);
    lines.splice(2, 0, `Project defaults: ${bits.join(', ')}.`);
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Clipboard
// ---------------------------------------------------------------------------

/** The modifier key as this computer prints it, for shortcut hints. */
export const modKeyLabel = (): string => (/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+');

/** Copy via ctx.copy. When the browser blocks it, show the text selected so it can be copied by hand. */
export async function copyWithToast(
  ctx: Pick<WorkspacePageContext, 'copy' | 'toast'>,
  text: string,
  okMessage = 'Copied to clipboard',
): Promise<boolean> {
  try {
    await ctx.copy(text);
    ctx.toast(okMessage, 'ok');
    return true;
  } catch {
    const area = el('textarea', { class: 'ws-copy-text', readonly: true, rows: '12', 'aria-label': 'Text to copy' });
    area.value = text;
    openModal({
      title: 'Copy this text',
      body: [
        el('p', { class: 'small' }, `The browser blocked the copy. Press ${modKeyLabel()}C to copy the text.`),
        area,
      ],
    });
    area.select();
    return false;
  }
}

// ---------------------------------------------------------------------------
// Form errors
// ---------------------------------------------------------------------------

/** Long text cut to two lines; a click or Enter shows all of it. */
export function clampText(text: string): HTMLElement {
  return text.length > 160
    ? el('details', { class: 'clamp' }, el('summary', {}, el('span', {}, text)))
    : el('span', {}, text);
}

export const needsYouLabel = (count: number): string => (count === 1 ? '1 item needs you' : `${count} items need you`);

/** Show an error under a form control and link it for screen readers; an empty message clears it. */
export function setFieldError(control: HTMLElement, message: string): void {
  const id = `${control.id}-error`;
  const describedBy = (control.getAttribute('aria-describedby') ?? '').split(' ').filter((ref) => ref && ref !== id);
  let node = document.getElementById(id);
  if (message) {
    if (!node) {
      node = el('p', { class: 'form-error', id, role: 'alert' });
      control.closest('.field, .settings-tool')?.append(node);
    }
    node.textContent = message;
    control.setAttribute('aria-invalid', 'true');
    describedBy.push(id);
  } else {
    node?.remove();
    control.removeAttribute('aria-invalid');
  }
  if (describedBy.length) control.setAttribute('aria-describedby', describedBy.join(' '));
  else control.removeAttribute('aria-describedby');
}

// ---------------------------------------------------------------------------
// Page building blocks
// ---------------------------------------------------------------------------

export function pageHead(opts: { title: string; status?: Child[]; lead?: string; actions?: Child[] }): HTMLElement {
  const head = el('header', { class: 'page-head' });
  const grow = el('div', { class: 'grow' });
  const heading = el('div', { class: 'page-title' }, el('h1', { tabindex: '-1' }, opts.title));
  if (opts.status) appendChildren(heading, opts.status);
  grow.appendChild(heading);
  if (opts.lead) grow.appendChild(el('p', { class: 'lead' }, opts.lead));
  head.appendChild(grow);
  const actions = (opts.actions ?? []).filter(
    (a): a is Exclude<Child, null | undefined | false> => a !== null && a !== undefined && a !== false,
  );
  if (actions.length) {
    const wrap = el('div', { class: 'actions' });
    appendChildren(wrap, actions);
    head.appendChild(wrap);
  }
  return head;
}

/** Fills `host` with the first `size` rows and a button that adds the next ones. */
export function fillInSteps<T>(host: HTMLElement, items: readonly T[], row: (item: T) => HTMLElement, size = 50): void {
  let shown = 0;
  const more = el('button', { type: 'button', class: 'show-more' });
  const add = (): void => {
    more.before(...items.slice(shown, shown + size).map(row));
    shown += size;
    more.hidden = shown >= items.length;
    more.textContent = `Show more (${items.length - shown} left)`;
  };
  more.addEventListener('click', () => {
    const last = more.previousElementSibling;
    add();
    last?.nextElementSibling?.querySelector<HTMLElement>('a, button')?.focus();
  });
  host.replaceChildren(more);
  add();
}

/** Menu in a native <details>: closes after a choice, on Escape and on a press outside. */
export function dropdown(summary: HTMLElement, panel: HTMLElement): HTMLDetailsElement {
  const menu = el('details', { class: 'menu' }, summary, panel) as HTMLDetailsElement;
  panel.addEventListener('click', (event) => {
    if ((event.target as Element).closest('a, button')) menu.open = false;
  });
  menu.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !menu.open) return;
    menu.open = false;
    summary.focus();
  });
  const onPress = (event: Event): void => {
    if (!menu.contains(event.target as Node)) menu.open = false;
  };
  menu.addEventListener('toggle', () => {
    if (menu.open) {
      document.addEventListener('pointerdown', onPress);
      // On a narrow page the button wraps to the left: open the panel to the right instead.
      panel.classList.toggle('from-left', summary.getBoundingClientRect().right < panel.offsetWidth);
    } else {
      document.removeEventListener('pointerdown', onPress);
    }
  });
  return menu;
}

export function sectionTitle(title: string, aside?: Child): HTMLElement {
  return el('div', { class: 'section-title' }, el('h2', {}, title), aside ?? null);
}

export function loadingBlock(label = 'Loading…'): HTMLElement {
  const box = el('div', { class: 'card pad ws-loading', role: 'status', 'aria-live': 'polite' });
  box.append(el('span', { class: 'ws-spinner', 'aria-hidden': 'true' }), el('span', {}, label));
  return box;
}

export function errorBlock(
  message: string,
  opts: { title?: string; retry?: () => void; links?: Child[] } = {},
): HTMLElement {
  const callout = el('div', { class: 'callout bad ws-error-boundary', role: 'alert' });
  const body = el('div', { class: 'stack-sm', style: { minWidth: '0', flex: '1' } });
  if (opts.title) body.appendChild(el('strong', {}, opts.title));
  body.appendChild(el('div', {}, message));
  const actions = el('div', { class: 'actions' });
  if (opts.retry) {
    const btn = el('button', { type: 'button', class: 'btn sm', 'data-testid': 'retry-page' }, 'Retry');
    btn.addEventListener('click', () => opts.retry?.());
    actions.appendChild(btn);
  }
  if (opts.links?.length) appendChildren(actions, opts.links);
  if (actions.childNodes.length) body.appendChild(actions);
  callout.appendChild(body);
  return callout;
}

export function emptyBlock(title: string, detail?: string, ...actions: HTMLElement[]): HTMLElement {
  const box = el('div', { class: 'card pad stack-sm ws-empty' });
  box.appendChild(el('h2', { class: 'ws-empty-title' }, title));
  if (detail) box.appendChild(el('p', { class: 'small mut' }, detail));
  if (actions.length) box.appendChild(el('div', { class: 'actions' }, ...actions));
  return box;
}

export function kvRow(key: string, value: Child, opts: { mono?: boolean } = {}): HTMLElement {
  const valueNode = el('span', { class: opts.mono ? 'mono' : '' });
  appendChildren(valueNode, [value]);
  return el('div', { class: 'r' }, el('span', { class: 'k' }, key), valueNode);
}

export function fileBadge(pathOrName: string, kind?: string | null): HTMLElement {
  return el('span', { class: 'fi', 'aria-hidden': 'true' }, fileTypeLabel(pathOrName, kind));
}

/** Resolve a needs-you item to a relevant page/route (or explicit target). */
export function needsTarget(
  item: { kind?: string | null; target?: string | null },
  ctx: Pick<WorkspacePageContext, 'hrefFor' | 'projectId' | 'variantId'>,
): { href: string; label: string; external: boolean } {
  const kind = typeof item.kind === 'string' ? item.kind : '';
  const labels: Record<string, string> = {
    lock: 'Review evidence',
    open_question: 'Open questions',
    order_mapping: 'Open orders',
    finding: 'Review finding',
  };
  const fallbackPages: Record<string, PageId> = { open_question: 'spec', order_mapping: 'bom' };
  const label = labels[kind] ?? 'Open';
  const target = typeof item.target === 'string' ? item.target.trim() : '';
  if (target) {
    if (/^https?:\/\//i.test(target)) return { href: target, label, external: true };
    if (target.startsWith('/')) return { href: target, label, external: false };
    if (target.startsWith('#')) {
      return { href: `${ctx.hrefFor('home')}${target}`, label, external: false };
    }
    const [base, hash] = target.split('#');
    if (isPageId(base)) {
      return {
        href: `${ctx.hrefFor(base)}${hash ? `#${hash}` : ''}`,
        label,
        external: false,
      };
    }
  }
  // Locks are reviewed and signed in the Locks drawer of the 3D desk, for PCB-only variants too.
  if (target.startsWith('locks/')) {
    return {
      href: deskHref({ project: ctx.projectId, variant: ctx.variantId, panel: 'locks' }),
      label,
      external: true,
    };
  }
  const page = fallbackPages[kind] ?? 'home';
  return { href: `${ctx.hrefFor(page)}${kind === 'open_question' ? '#questions' : ''}`, label, external: false };
}

// ---------------------------------------------------------------------------
// Accessible tabs (role=tablist/tab/tabpanel + arrow keys)
// ---------------------------------------------------------------------------

export type TabDef = {
  id: string;
  label: string;
  count?: string | number;
  content: HTMLElement | (() => HTMLElement);
};

export type TabsController = {
  element: HTMLElement;
  select(id: string): void;
  activeId(): string;
};

export function createTabs(
  tabs: TabDef[],
  opts: { label?: string; initial?: string; idPrefix?: string } = {},
): TabsController {
  const prefix = opts.idPrefix ?? `ws-tabs-${Math.random().toString(36).slice(2, 8)}`;
  const wrapper = el('div', { class: 'ws-tabs' });
  const tablist = el('div', {
    class: 'tabs',
    role: 'tablist',
    'aria-label': opts.label ?? 'Sections',
  });
  const buttons: Record<string, HTMLButtonElement> = {};
  const panels: Record<string, HTMLElement> = {};
  let active = '';

  const select = (id: string, moveFocus = false): void => {
    if (!buttons[id]) return;
    active = id;
    for (const [tabId, btn] of Object.entries(buttons)) {
      const on = tabId === id;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-selected', String(on));
      btn.tabIndex = on ? 0 : -1;
      if (panels[tabId]) panels[tabId].hidden = !on;
    }
    if (moveFocus) buttons[id]?.focus();
  };

  tabs.forEach((tab, index) => {
    const btn = el(
      'button',
      {
        type: 'button',
        class: 'tab',
        role: 'tab',
        id: `${prefix}-tab-${tab.id}`,
        'aria-controls': `${prefix}-panel-${tab.id}`,
        'aria-selected': 'false',
        tabindex: index === 0 ? '0' : '-1',
        dataset: { tab: tab.id },
      },
      tab.label,
    ) as HTMLButtonElement;
    if (tab.count !== undefined) btn.appendChild(el('span', { class: 'n' }, String(tab.count)));
    btn.addEventListener('click', () => select(tab.id));
    btn.addEventListener('keydown', (event: KeyboardEvent) => {
      const keys = tabs.map((t) => t.id);
      const at = keys.indexOf(active);
      let next = -1;
      if (event.key === 'ArrowRight') next = (at + 1) % keys.length;
      else if (event.key === 'ArrowLeft') next = (at - 1 + keys.length) % keys.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = keys.length - 1;
      if (next >= 0) {
        event.preventDefault();
        select(keys[next]!, true);
      }
    });
    tablist.appendChild(btn);
    buttons[tab.id] = btn;
    const panel = el('div', {
      class: 'tab-panel',
      role: 'tabpanel',
      id: `${prefix}-panel-${tab.id}`,
      'aria-labelledby': `${prefix}-tab-${tab.id}`,
      tabindex: '0',
    });
    const content = typeof tab.content === 'function' ? tab.content() : tab.content;
    if (content) panel.appendChild(content);
    panels[tab.id] = panel;
  });

  wrapper.append(tablist, ...tabs.map((t) => panels[t.id]!));
  const initial = opts.initial && buttons[opts.initial] ? opts.initial : (tabs[0]?.id ?? '');
  if (initial) select(initial);
  return { element: wrapper, select: (id) => select(id), activeId: () => active };
}

// ---------------------------------------------------------------------------
// Modal dialog (native <dialog>: focus trap, Escape and top layer come from the browser)
// ---------------------------------------------------------------------------

/** Open a modal dialog. It closes on Escape or a backdrop click, removes itself, and gives focus back to its opener. */
export function openModal(options: {
  title: string;
  body: Node | Node[];
  actions?: Node[];
  className?: string;
  onClose?: () => void;
}): { dialog: HTMLDialogElement; close: () => void } {
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const titleId = `ws-modal-title-${Math.random().toString(36).slice(2, 8)}`;
  const closeBtn = el(
    'button',
    { type: 'button', class: 'icon-btn', 'aria-label': 'Close dialog', title: 'Close' },
    icon('close'),
  );
  const content = el('div', { class: 'ws-modal-body' }, options.body);
  if (options.actions?.length) content.append(el('div', { class: 'ws-modal-actions' }, options.actions));
  const dialog = el(
    'dialog',
    { class: `ws-modal${options.className ? ` ${options.className}` : ''}`, 'aria-labelledby': titleId },
    el('div', { class: 'ws-modal-head' }, el('h2', { id: titleId }, options.title), closeBtn),
    content,
  );

  let finished = false;
  const finish = (): void => {
    if (finished) return;
    finished = true;
    // The toast region moves into the open dialog (see the shell); keep it when the dialog goes away.
    const toasts = dialog.querySelector('#ws-toast-region');
    if (toasts) document.body.append(toasts);
    dialog.remove();
    if (opener?.isConnected) opener.focus();
    options.onClose?.();
  };
  const close = (): void => {
    dialog.close();
    finish(); // the native `close` event arrives later
  };
  dialog.addEventListener('close', finish);
  closeBtn.addEventListener('click', close);
  // A text selection that starts inside and ends on the backdrop also clicks the dialog: ignore it.
  let pressedInside = false;
  dialog.addEventListener('mousedown', (event) => {
    pressedInside = event.target !== dialog;
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog && !pressedInside) close();
  });

  document.body.append(dialog);
  dialog.showModal();
  content.querySelector<HTMLElement>('input, select, textarea, button, a[href]')?.focus();
  return { dialog, close };
}

// ---------------------------------------------------------------------------
// Accessible command palette (dialog + focus trap + Escape + arrows)
// ---------------------------------------------------------------------------

export type PaletteCommand = {
  id?: string;
  label: string;
  sub?: string;
  group?: string;
  keywords?: string;
  run: () => void | Promise<void>;
};

export type PaletteController = { close(): void };

export function openPalette(
  commands: PaletteCommand[],
  opts: { label?: string; placeholder?: string; onClose?: () => void } = {},
): PaletteController {
  const previous =
    typeof document !== 'undefined' && document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const backdrop = el('div', { class: 'palette-backdrop' });
  const dialog = el('div', {
    class: 'palette',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': opts.label ?? 'Command palette',
  });
  const input = el('input', {
    type: 'search',
    placeholder: opts.placeholder ?? 'Jump to page or action…',
    'aria-label': 'Search commands',
    autocomplete: 'off',
    spellcheck: 'false',
  }) as HTMLInputElement;
  const list = el('div', { class: 'palette-list', role: 'listbox', 'aria-label': 'Commands' });
  dialog.append(input, list);
  backdrop.appendChild(dialog);

  let items: PaletteCommand[] = [];
  let active = 0;
  let closed = false;

  const focusables = (): HTMLElement[] => {
    const nodes = Array.from(
      dialog.querySelectorAll<HTMLElement>('input, button, a[href], [tabindex]:not([tabindex="-1"])'),
    ).filter((node) => !node.hasAttribute('disabled') && !node.hidden);
    return nodes.length ? nodes : [input];
  };

  const syncActiveClasses = (): void => {
    const nodes = Array.from(list.querySelectorAll<HTMLButtonElement>('[data-index]'));
    for (const node of nodes) {
      const index = Number(node.dataset.index ?? '0');
      const on = index === active;
      node.classList.toggle('sel', on);
      node.setAttribute('aria-selected', String(on));
      if (on) node.scrollIntoView?.({ block: 'nearest' });
    }
  };

  const activate = (command: PaletteCommand | undefined): void => {
    if (!command) return;
    close();
    void command.run();
  };

  const filter = (): void => {
    const query = input.value.trim().toLowerCase();
    items = commands.filter((command) => {
      if (!query) return true;
      const hay =
        `${command.label} ${command.sub ?? ''} ${command.group ?? ''} ${command.keywords ?? ''}`.toLowerCase();
      return query
        .split(/\s+/)
        .filter(Boolean)
        .every((term) => hay.includes(term));
    });
    active = 0;
    list.replaceChildren();
    if (!items.length) {
      list.appendChild(el('div', { class: 'palette-empty', role: 'presentation' }, 'No matching command'));
      return;
    }
    items.forEach((command, index) => {
      const button = el(
        'button',
        {
          type: 'button',
          class: `palette-item${index === active ? ' sel' : ''}`,
          role: 'option',
          'aria-selected': String(index === active),
          'data-index': index,
        },
        el('span', {}, command.label),
        el('span', { class: 'p-sub' }, [command.group, command.sub].filter(Boolean).join(' · ')),
      );
      button.addEventListener('click', () => activate(command));
      button.addEventListener('mousemove', () => {
        if (active !== index) {
          active = index;
          syncActiveClasses();
        }
      });
      list.appendChild(button);
    });
  };

  function onDocKeydown(event: KeyboardEvent): void {
    if (closed) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  }

  function close(): void {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onDocKeydown, true);
    backdrop.remove();
    opts.onClose?.();
    if (previous && previous.isConnected) previous.focus?.();
  }

  dialog.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!items.length) return;
      event.preventDefault();
      active = event.key === 'ArrowDown' ? (active + 1) % items.length : (active - 1 + items.length) % items.length;
      syncActiveClasses();
      return;
    }
    if (event.key === 'Enter') {
      if (event.target === input && items[active]) {
        event.preventDefault();
        activate(items[active]);
      }
      return;
    }
    if (event.key === 'Tab') {
      const nodes = focusables();
      if (nodes.length <= 1) {
        event.preventDefault();
        input.focus();
        return;
      }
      const current = nodes.indexOf(document.activeElement as HTMLElement);
      if (event.shiftKey) {
        if (current <= 0) {
          event.preventDefault();
          nodes[nodes.length - 1]!.focus();
        }
      } else if (current === -1 || current >= nodes.length - 1) {
        event.preventDefault();
        nodes[0]!.focus();
      }
    }
  });

  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) close();
  });
  input.addEventListener('input', filter);
  document.addEventListener('keydown', onDocKeydown, true);

  filter();
  document.body.appendChild(backdrop);
  input.focus();
  return { close };
}

// Re-exported for pages that only import ui.ts.
export { stagePage };
