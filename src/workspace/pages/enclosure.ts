// Enclosure: the optional 3D-printed parts of the active variant. Shows the built revision in 3D, what the check
// measured, the files to print and the commands. Read-only: `hwb enclosure build` makes a revision.

import '../enclosure.css';
import type { EnclosureFinding, EnclosureView, WorkspaceOverview } from '../../shared/workspace-types';
import { PAGE_LABELS } from '../../shared/urls';
import type { EnclosureViewer } from '../enclosure-view';
import type { WorkspacePageContext, WorkspacePageModule } from '../types';
import {
  copyWithToast,
  el,
  errorBlock,
  formatTimestamp,
  kvRow,
  loadPageOverview,
  loadingBlock,
  pageHead,
  quoteCliArg,
  statusChip,
} from '../ui';

let mountSeq = 0;
let viewer: EnclosureViewer | null = null;

const STATE: Record<EnclosureView['state'], { label: string; tone: string }> = {
  off: { label: 'Not used', tone: '' },
  invalid: { label: 'Needs a fix', tone: 'bad' },
  'no-spec': { label: 'No spec', tone: '' },
  'not-built': { label: 'Not built', tone: 'warn' },
  stale: { label: 'Out of date', tone: 'warn' },
  ready: { label: 'Checked', tone: 'ok' },
};

const OPT_IN = 'enclosure:\n  adapter: build123d';

/** `enc-<today>-a`, or the next letter when the built revision already has it. */
export const nextRevision = (built: string | null, today: string): string => {
  const letter = built?.startsWith(`enc-${today}-`) ? built.slice(-1) : '';
  return `enc-${today}-${/^[a-y]$/.test(letter) ? String.fromCharCode(letter.charCodeAt(0) + 1) : 'a'}`;
};

export const enclosureCommands = (
  dir: string,
  view: EnclosureView,
  today: string,
): { build: string; check: string } => {
  const scope = `--variant ${view.variant} --project ${quoteCliArg(dir || '<project-dir>')}`;
  return {
    build: `npm run hwb -- enclosure build ${scope} --revision ${nextRevision(view.revision, today)}`,
    check: `npm run hwb -- enclosure check ${scope}`,
  };
};

export const enclosurePrompt = (dir: string, view: EnclosureView): string =>
  [
    `Design the 3D-printed enclosure of variant \`${view.variant}\` in ${dir || '<project-dir>'}.`,
    '',
    '- Read `.agents/skills/hardware-enclosure/SKILL.md` and `docs/conventions/enclosure.md` in hardware-workbench first.',
    '- Ask me about the shape before you write anything: what holds the board, what stays reachable, how it opens.',
    `- Put every size in \`${view.specPath}\` with its datasheet source. Mark a size that has no source as assumed.`,
    '- Build it, look at every finding, and report what is still an assumption. Do not waive a finding yourself.',
  ].join('\n');

const head = (view: EnclosureView | null, actions: HTMLElement[] = []): HTMLElement =>
  pageHead({
    eyebrow: 'PROJECT · OPTIONAL',
    title: PAGE_LABELS.enclosure,
    lead: view?.configured
      ? `3D-printed parts for ${view.variant ?? 'this project'}, checked against its own board and connectors.`
      : '3D-printed case, tray or stand for one variant of the board.',
    actions,
  });

const card = (title: string, body: HTMLElement[], testId: string, aside?: HTMLElement): HTMLElement =>
  el(
    'section',
    { class: 'card', 'data-testid': testId },
    el('div', { class: 'card-h' }, el('h2', {}, title), aside ?? null),
    ...body,
  );

const copyButton = (ctx: WorkspacePageContext, label: string, text: string, testId: string, cls = ''): HTMLElement => {
  const button = el('button', { type: 'button', class: `btn sm${cls}`, 'data-testid': testId }, label);
  button.addEventListener('click', () => void copyWithToast(ctx, text, `${label.replace(/^Copy /, '')} copied`));
  return button;
};

const commandRow = (ctx: WorkspacePageContext, label: string, text: string, testId: string): HTMLElement =>
  el('div', { class: 'stack-sm' }, el('pre', { class: 'enc-code' }, text), copyButton(ctx, label, text, testId));

const findingRow = (finding: EnclosureFinding): HTMLElement =>
  el(
    'li',
    { class: `callout ${finding.severity === 'error' ? 'bad' : 'warn'}` },
    el(
      'div',
      {},
      el('strong', {}, finding.ref),
      ` — ${finding.message}`,
      finding.expected === undefined
        ? null
        : ` (expected ${String(finding.expected)}, found ${String(finding.actual ?? '—')})`,
      finding.next_action === undefined ? null : el('div', { class: 'small' }, finding.next_action),
      el('div', { class: 'small mono' }, finding.code),
    ),
  );

const NODE_LABELS: Record<string, string> = { board: 'Board', components: 'Components', faceplate: 'Faceplate' };

function viewerCard(view: EnclosureView, url: string): HTMLElement {
  const stage = el('div', { class: 'enc-stage', 'data-testid': 'enclosure-stage' }, loadingBlock('Loading 3D view…'));
  const tools = el('div', { class: 'enc-tools' });
  const token = mountSeq;
  void (async () => {
    try {
      const { openEnclosureViewer } = await import('../enclosure-view');
      const opened = await openEnclosureViewer(stage, url);
      if (token !== mountSeq) return opened.dispose();
      viewer = opened;
      for (const name of opened.groups) {
        const box = el('input', { type: 'checkbox', checked: true });
        box.addEventListener('change', () => opened.show(name, box.checked));
        tools.append(el('label', {}, box, NODE_LABELS[name] ?? name.replace(/^part:/, '')));
      }
      const slider = el('input', { type: 'range', min: '0', max: '1', step: '0.01', value: '0' });
      slider.addEventListener('input', () => opened.explode(Number(slider.value)));
      tools.append(el('label', {}, 'Take apart', slider));
    } catch (error) {
      if (token !== mountSeq) return;
      const reason = error instanceof Error ? error.message : String(error);
      stage.replaceChildren(el('p', { class: 'small mut', role: 'status' }, `The 3D view did not load: ${reason}`));
    }
  })();
  const aside = el(
    'span',
    { class: 'small mut' },
    `Revision ${view.revision} · ${formatTimestamp(view.builtAt ?? '')}`,
  );
  return card('3D view', [stage, tools], 'enclosure-viewer', aside);
}

const mmOf = (value: number | null): string => (value === null ? '—' : `${value} mm`);

const partCard = (name: string, view: EnclosureView): HTMLElement => {
  const part = view.parts[name]!;
  const links = ['stl', '3mf', 'step'].flatMap((ext) => {
    const file = view.files.find((item) => item.kind === `${name}.${ext}`);
    if (!file?.url) return [];
    const download = `${view.variant}-${name}-${view.revision}.${ext}`;
    return [el('a', { class: 'btn sm', href: file.url, download }, `${ext.toUpperCase()} ↓`)];
  });
  return card(
    name,
    [
      el(
        'div',
        { class: 'card-b stack' },
        el(
          'div',
          { class: 'kv' },
          kvRow('Size', `${part.size_mm.join(' × ')} mm`),
          kvRow('Weight, solid', `${part.mass_g} g`),
          kvRow('Layers', String(part.layers)),
          kvRow('Thinnest wall', mmOf(part.thinnest_wall_mm)),
          kvRow('Widest bridge', mmOf(part.widest_bridge_mm)),
          kvRow(
            'Nearest part',
            part.nearest_component === null ? '—' : `${part.nearest_component}, ${mmOf(part.nearest_component_mm)}`,
          ),
          kvRow('Thread engaged', mmOf(part.screw_engagement_mm)),
        ),
        el('div', { class: 'enc-files' }, ...links),
      ),
    ],
    `enclosure-part-${name}`,
  );
};

const printerCard = (view: EnclosureView): HTMLElement => {
  const { printer } = view;
  return card(
    'Printer',
    [
      el(
        'div',
        { class: 'card-b stack-sm' },
        el(
          'div',
          { class: 'kv' },
          kvRow('Bed', `${printer.bed_mm.join(' × ')} mm`),
          kvRow('Nozzle', `${printer.nozzle_mm} mm`),
          kvRow('Layer', `${printer.layer_mm} mm`),
          kvRow('Material', printer.material),
        ),
        el(
          'p',
          { class: 'small mut' },
          printer.simulated
            ? `${printer.name}. No real printer yet: these limits only feed the check. Change them in hwb.yaml.`
            : printer.name,
        ),
      ),
    ],
    'enclosure-printer',
    printer.simulated ? statusChip('Simulated', 'warn', true) : undefined,
  );
};

function setupCard(ctx: WorkspacePageContext, view: EnclosureView, dir: string): HTMLElement {
  const off = view.state === 'off';
  const step = (done: boolean, ...text: Array<string | HTMLElement>): HTMLElement =>
    el('li', {}, ...text, done ? ' — done' : '');
  return el(
    'section',
    { class: 'card pad stack', 'data-testid': 'enclosure-empty' },
    el('h2', { class: 'ws-empty-title' }, off ? 'This project has no enclosure' : 'No enclosure for this variant yet'),
    el(
      'p',
      { class: 'small mut' },
      off
        ? 'That is fine: it is optional. Turn it on if you want a printed case, tray or stand.'
        : 'Each variant has its own: another board has other holes and connectors.',
    ),
    el(
      'ol',
      { class: 'enc-steps small' },
      step(view.configured, 'Turn it on in ', el('code', {}, 'hwb.yaml'), '.'),
      step(view.engineReady, 'Install the CAD engine once: ', el('code', {}, 'npm run enclosure:setup'), '.'),
      step(
        view.specExists,
        'Give the sizes from the datasheets in ',
        el('code', {}, view.specPath ?? 'spec/enclosures/'),
        '.',
      ),
      step(false, 'Build. A revision is kept only when the check passes.'),
    ),
    off ? commandRow(ctx, 'Copy settings', OPT_IN, 'enclosure-copy-opt-in') : null,
    view.variant === null
      ? null
      : el(
          'div',
          { class: 'actions' },
          copyButton(ctx, 'Copy agent prompt', enclosurePrompt(dir, view), 'enclosure-copy-prompt', ' primary'),
        ),
  );
}

function render(
  root: HTMLElement,
  ctx: WorkspacePageContext,
  overview: WorkspaceOverview,
  onRefresh: () => void,
): void {
  const view = overview.enclosure;
  if (!view) {
    root.replaceChildren(
      head(null),
      errorBlock('The server sent no enclosure data. Restart it.', { retry: onRefresh }),
    );
    return;
  }
  const dir = overview.project.dir ?? '';
  const refresh = el('button', { type: 'button', class: 'btn sm', 'data-testid': 'enclosure-refresh' }, 'Refresh');
  refresh.addEventListener('click', onRefresh);
  const state = STATE[view.state];
  const status = statusChip(state.label, state.tone);
  status.dataset.testid = 'enclosure-state';

  const errors = view.findings.filter((finding) => finding.severity === 'error');
  const findings = [...errors, ...view.findings.filter((finding) => finding.severity !== 'error')];
  const assembly = view.files.find((file) => file.kind === 'assembly.glb')?.url;
  const content: Array<HTMLElement | null> = [head(view, [status, refresh])];
  if (view.revision === null && view.state !== 'not-built') content.push(setupCard(ctx, view, dir));
  if (assembly) content.push(viewerCard(view, assembly));
  if (findings.length > 0) {
    content.push(
      card(
        'Findings',
        [el('ul', { class: 'card-b enc-findings' }, ...findings.map(findingRow))],
        'enclosure-findings',
        el('span', { class: 'small mut' }, `${errors.length} to fix, ${findings.length - errors.length} to confirm`),
      ),
    );
  }
  if (view.configured) {
    content.push(
      el(
        'div',
        { class: 'enc-grid' },
        ...Object.keys(view.parts).map((name) => partCard(name, view)),
        printerCard(view),
      ),
    );
  }
  if (view.specExists && view.configured) {
    const commands = enclosureCommands(dir, view, new Date().toISOString().slice(0, 10));
    content.push(
      card(
        view.revision === null ? 'Build it' : 'Build again',
        [
          el(
            'div',
            { class: 'card-b stack' },
            commandRow(ctx, 'Copy build command', commands.build, 'enclosure-copy-build'),
            view.revision === null
              ? null
              : commandRow(ctx, 'Copy check command', commands.check, 'enclosure-copy-check'),
            el(
              'p',
              { class: 'small mut' },
              'The check works on the exported files. It cannot tell how a real print shrinks: print a test corner first.',
            ),
          ),
        ],
        'enclosure-commands',
        view.engineReady ? undefined : statusChip('Engine not installed: npm run enclosure:setup', 'warn', true),
      ),
    );
  }
  root.replaceChildren(...content.filter((node) => node !== null));
}

const closeViewer = (): void => {
  mountSeq += 1;
  viewer?.dispose();
  viewer = null;
};

async function load(root: HTMLElement, ctx: WorkspacePageContext, fresh = false): Promise<void> {
  closeViewer();
  const token = mountSeq;
  if (!ctx.projectId) {
    root.replaceChildren(head(null), errorBlock('No project selected. Choose a project from Projects.'));
    return;
  }
  const again = (): void => void load(root, ctx, true);
  root.replaceChildren(head(null), loadingBlock('Loading enclosure…'));
  try {
    const overview = await loadPageOverview(ctx, ctx.projectId, ctx.variantId, fresh);
    if (token === mountSeq) render(root, ctx, overview, again);
  } catch (error) {
    if (token !== mountSeq) return;
    const message = error instanceof Error ? error.message : String(error);
    root.replaceChildren(head(null), errorBlock(message, { title: 'Enclosure unavailable', retry: again }));
  }
}

export const page: WorkspacePageModule = {
  mount: (root, ctx) => load(root, ctx),
  unmount: closeViewer,
};
