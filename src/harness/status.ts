import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { Finding } from './finding.ts';
import { benchmarkState, buildContext, type HwbContext } from './project';
import { HEA_ADVISORY_NOTE, type HeaStatus } from './hea.ts';
import { isRecord } from '../shared/guards.ts';

export type StatusNeedKind = 'validate' | 'lock' | 'open_question' | 'order_mapping';

export type StatusNeed = {
  kind: StatusNeedKind;
  title: string;
  detail: string;
  target?: string;
};

export type StatusOrder = {
  path: string;
  order_id: string | null;
  vendor: string | null;
  bom_revision: string | null;
  mapping_status: string | null;
  needs_check: boolean;
  seeded: boolean;
  waived: boolean;
};

export type HwbStatus = {
  projectDir: string;
  name: string;
  mode: string | null;
  bomRevision: string | null;
  bomReason: string | null;
  locks: HwbContext['locks'];
  orders: StatusOrder[];
  needsYou: StatusNeed[];
  gates: { id: string; done: boolean; detail: string }[];
  findings: Finding[];
  counts: { decisions: number; toolRuns: number; bench: number; specFiles: number; exports: number };
  eda: { git_policy: string | null; project_dir: string | null; exports: number } | null;
  hea: HeaStatus;
  next: string;
};

const readOrders = (root: string): StatusOrder[] => {
  const dir = join(root, 'orders');
  if (!existsSync(dir)) return [];
  const out: StatusOrder[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const rel = `orders/${entry.name}/index.yaml`;
    const abs = join(dir, entry.name, 'index.yaml');
    if (!existsSync(abs)) continue;
    let raw: Record<string, unknown> | null = null;
    try {
      const parsed: unknown = parseYaml(readFileSync(abs, 'utf8'));
      if (isRecord(parsed)) raw = parsed;
    } catch {
      /* validation reports malformed YAML; status stays best-effort */
    }
    const mapping = isRecord(raw?.mapping) ? raw.mapping : null;
    const status = typeof mapping?.status === 'string' ? mapping.status : null;
    const livePhysical = typeof mapping?.live_physical_order === 'string' ? mapping.live_physical_order : '';
    const mappingNote = typeof mapping?.note === 'string' ? mapping.note : '';
    const seeded =
      raw?.seeded === true ||
      mapping?.seeded === true ||
      /\bseeded\b/i.test(mappingNote) ||
      /\bseeded\b/i.test(livePhysical);
    const waived =
      mapping?.waived === true || /\bwaiv/i.test(livePhysical) || /\bwaiv/i.test(mappingNote) || raw?.waived === true;
    out.push({
      path: rel,
      order_id: typeof raw?.order_id === 'string' ? raw.order_id : null,
      vendor: typeof raw?.vendor === 'string' ? raw.vendor : null,
      bom_revision: typeof raw?.bom_revision === 'string' ? raw.bom_revision : null,
      mapping_status: status,
      needs_check: status !== null && status !== 'ok' && status !== 'matched',
      seeded,
      waived,
    });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
};

export const buildStatus = (projectDir: string, context: HwbContext = buildContext(projectDir)): HwbStatus => {
  const root = resolve(projectDir);
  const orders = readOrders(root);
  const errors = context.findings.filter((finding) => finding.severity === 'error');
  const warnings = context.findings.filter((finding) => finding.severity === 'warning');
  const needsYou: StatusNeed[] = [];
  if (errors.length > 0) {
    needsYou.push({
      kind: 'validate',
      title: `Fix ${errors.length} hwb validate error(s)`,
      detail: errors
        .slice(0, 5)
        .map((finding) => `${finding.code} (${finding.ref})`)
        .join(', '),
      target: 'hwb.yaml',
    });
  }
  for (const lock of context.locks) {
    if (lock.status !== 'locked') {
      needsYou.push({
        kind: 'lock',
        title: `Human lock gate — ${lock.ref} ${lock.mpn} is ${lock.status}`,
        detail: `locks/${lock.ref.toLowerCase()}-${lock.mpn.toLowerCase()}.yaml needs a human lock decision (PO-only)`,
        target: 'locks/',
      });
    }
  }
  for (const event of context.openQuestions) {
    needsYou.push({
      kind: 'open_question',
      title: typeof event.body === 'string' ? event.body : 'Open question',
      detail: `events/session.jsonl · ref ${String(event.ts)}${event.needs_you === true ? ' · NEEDS YOU' : ''}`,
      target: 'events/session.jsonl',
    });
  }
  for (const order of orders) {
    if (order.needs_check) {
      needsYou.push({
        kind: 'order_mapping',
        title: `Order mapping needs check — ${order.path}`,
        detail: `mapping.status: ${order.mapping_status ?? '(missing)'}`,
        target: order.path,
      });
    }
  }
  const exportsValue = context.edaManifest?.exports;
  const exportCount = Array.isArray(exportsValue) ? exportsValue.length : 0;
  const eda =
    context.edaManifest === null
      ? null
      : {
          git_policy: typeof context.edaManifest.git_policy === 'string' ? context.edaManifest.git_policy : null,
          project_dir: typeof context.edaManifest.project_dir === 'string' ? context.edaManifest.project_dir : null,
          exports: exportCount,
        };
  const benchmark = benchmarkState(root);
  const gates = [
    { id: 'validate', done: errors.length === 0, detail: `${errors.length} error(s), ${warnings.length} warning(s)` },
    {
      id: 'benchmark',
      done: benchmark.ready,
      detail: !benchmark.present
        ? 'no benchmark doc (scene 1)'
        : benchmark.placeholder
          ? `${benchmark.path} is still the template placeholder — complete the scene-1 reference benchmark`
          : (benchmark.path ?? 'benchmark ready'),
    },
    { id: 'bom', done: context.bom.revision !== null, detail: context.bom.revision ?? 'no current BOM' },
    {
      id: 'locks',
      done: context.locks.length > 0 && context.locks.every((lock) => lock.status === 'locked'),
      detail: `${context.locks.filter((lock) => lock.status === 'locked').length}/${context.locks.length} locked`,
    },
    {
      id: 'orders',
      done: orders.every((order) => !order.needs_check),
      detail: (() => {
        const needMapping = orders.filter((order) => order.needs_check).length;
        const seededOrders = orders.filter((order) => order.seeded).length;
        const waivedOrders = orders.filter((order) => order.waived).length;
        const bits = [`${orders.length} order(s)`, `${needMapping} need mapping`];
        if (seededOrders > 0) bits.push(`${seededOrders} seeded`);
        if (waivedOrders > 0) bits.push(`${waivedOrders} PO-waived (not live)`);
        return bits.join(', ');
      })(),
    },
    { id: 'eda', done: context.edaManifest !== null, detail: eda?.git_policy ?? 'no eda manifest' },
    {
      id: 'bench',
      done: context.bench.length > 0,
      detail: (() => {
        const total = context.bench.length;
        const seeded = context.bench.filter((event) => event.seeded === true).length;
        if (total === 0) return '0 bench step(s) logged';
        if (seeded === total) return `${total} bench step(s) logged — seeded (PO-waived, not live)`;
        if (seeded > 0) return `${total} bench step(s) logged (${seeded} seeded, ${total - seeded} live)`;
        return `${total} bench step(s) logged (live)`;
      })(),
    },
  ];
  let next = 'No blocking gates — continue the next roadmap item.';
  const first = needsYou[0];
  if (first !== undefined) {
    if (first.kind === 'validate') next = `Fix validation: run \`hwb validate\` and resolve ${first.title}`;
    else if (first.kind === 'lock') next = `${first.title} (human/PO action)`;
    else if (first.kind === 'open_question') next = `Resolve open question: ${first.title}`;
    else next = `${first.title} (update orders mapping before treating as PROOF)`;
  } else if (!benchmark.ready) {
    next =
      'Complete scene-1 kickoff: fill the circuit/parts reference benchmark (`spec/benchmark.md`, see docs/conventions/benchmark.md), then create the BOM (`hwb bom new-revision --reason ...`)';
  } else if (context.bom.revision === null) {
    next = 'Create a BOM revision (`hwb bom new-revision --reason ...`)';
  }
  return {
    projectDir: root,
    name: context.manifest?.name ?? '(unknown project)',
    mode: context.manifest?.mode ?? null,
    bomRevision: context.bom.revision,
    bomReason: context.bom.reason,
    locks: context.locks,
    orders,
    needsYou,
    gates,
    findings: context.findings,
    counts: {
      decisions: context.decisions.length,
      toolRuns: context.toolRuns.length,
      bench: context.bench.length,
      specFiles: context.specFiles.length,
      exports: exportCount,
    },
    eda,
    hea: context.hea,
    next,
  };
};

export const formatStatusMarkdown = (status: HwbStatus): string => {
  const lines: string[] = [];
  lines.push(`# HWB status — ${status.name}`, '');
  lines.push(
    `- **Mode:** ${status.mode ?? '—'} | **BOM:** ${status.bomRevision ?? '(none)'} | **EDA policy:** ${status.eda?.git_policy ?? '—'} | **Exports:** ${status.counts.exports}`,
  );
  lines.push(
    `- **Streams:** ${status.counts.decisions} decisions · ${status.counts.toolRuns} tool runs · ${status.counts.bench} bench steps · ${status.counts.specFiles} spec files`,
  );
  lines.push('');
  lines.push('## Gates', '');
  for (const gate of status.gates) lines.push(`- ${gate.done ? 'PASS' : 'OPEN'} \`${gate.id}\` — ${gate.detail}`);
  lines.push('');
  lines.push('## HEA reference', '');
  lines.push(
    `- **Catalog:** ${status.hea.catalog.skills.length} skills, ${status.hea.catalog.templates.length} templates, ${status.hea.catalog.calculators.length} calculators (\`${status.hea.catalog.source}\`)`,
  );
  lines.push(
    `- **Reports:** ${status.hea.reports.length === 0 ? '(none)' : status.hea.reports.map((report) => `\`${report.path}\`${report.status ? ` (${report.status})` : ''}${report.stale ? ' STALE' : ''}`).join(', ')}`,
  );
  lines.push(
    status.hea.advisory.length === 0
      ? '- (none — HEA reports present and current)'
      : status.hea.advisory.map((line) => `- ADVISORY: ${line}`).join('\n'),
  );
  lines.push(`- **Rule:** ${HEA_ADVISORY_NOTE}`);
  lines.push('');
  lines.push('## Needs you', '');
  lines.push(
    status.needsYou.length === 0
      ? '- (none)'
      : status.needsYou.map((need) => `- [${need.kind}] ${need.title} — ${need.detail}`).join('\n'),
  );
  lines.push('');
  lines.push(`**Next:** ${status.next}`, '');
  return lines.join('\n');
};

export const PRIME_SKILLS = [
  'hardware-workbench',
  'hardware-engineering-assistant',
  'hardware-datasheet',
  'hardware-pin-bridge',
  'hardware-bom-order',
  'hardware-eda-sync',
  'hardware-pcb-layout',
  'hardware-faceplate-design',
  'hardware-3d-model',
  'hardware-product-visualization',
  'hardware-enclosure',
  'hardware-artifact-export',
  'bredbord-visualization',
] as const;

export type PrimeResult = {
  skills: string[];
  status: HwbStatus;
  context: HwbContext;
};

export const primeProject = (projectDir: string): PrimeResult => {
  const root = resolve(projectDir);
  const context = buildContext(root);
  return { skills: [...PRIME_SKILLS], status: buildStatus(root, context), context };
};

export const formatPrimeMarkdown = (prime: PrimeResult): string => {
  const { status, context, skills } = prime;
  const lines: string[] = [];
  lines.push(`# HWB prime — ${status.name}`, '');
  lines.push('## Skills to load', '');
  for (const skill of skills) lines.push(`- \`${skill}\``);
  lines.push('');
  lines.push('## Project state', '');
  lines.push(
    `- **Adapters:** schematic=\`${context.manifest?.adapters.schematic ?? '—'}\`, pcb=\`${context.manifest?.adapters.pcb ?? '—'}\``,
  );
  lines.push(
    `- **BOM:** ${status.bomRevision ?? '(none)'}${status.bomReason !== null ? ` — ${status.bomReason}` : ''}`,
  );
  lines.push(
    `- **Locks:** ${
      status.locks.length === 0
        ? '(none)'
        : status.locks.map((lock) => `${lock.ref} ${lock.mpn} — ${lock.status}`).join(', ')
    }`,
  );
  lines.push(`- **EDA:** ${status.eda?.git_policy ?? '—'} (${status.counts.exports} export(s) hashed)`);
  lines.push(
    `- **HEA:** ${status.hea.reports.length === 0 ? 'no reports yet' : `${status.hea.reports.length} report(s)`} — run \`hwb hea status\` before PCB handoff/fab`,
  );
  lines.push(`- **Next:** ${status.next}`);
  lines.push('');
  lines.push('## Needs you', '');
  lines.push(
    status.needsYou.length === 0
      ? '- (none)'
      : status.needsYou.map((need) => `- ${need.title} — ${need.detail}`).join('\n'),
  );
  lines.push('');
  lines.push('## Recent decisions', '');
  const recent = context.decisions.slice(-5);
  lines.push(
    recent.length === 0
      ? '- (none)'
      : recent.map((event) => `- ${String(event.topic ?? 'decision')}: ${String(event.decision ?? '')}`).join('\n'),
  );
  lines.push('');
  lines.push('Run `hwb validate` before compile/LVS, then `hwb status` / `hwb context` as needed.');
  return lines.join('\n') + '\n';
};
