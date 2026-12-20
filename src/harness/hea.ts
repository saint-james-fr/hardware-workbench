import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type HeaSkillInfo = {
  name: string;
  description: string;
  path: string;
  references: string[];
  version: string | null;
};

export type HeaTemplateInfo = {
  name: string;
  title: string;
  path: string;
};

export type HeaCalculatorId = 'ampacity' | 'cpwg' | 'thermal-tj';

export type HeaCalculatorInfo = {
  id: HeaCalculatorId;
  script: string;
  description: string;
  usage: string;
  allowedFlags: string[];
  booleanFlags: string[];
};

export type HeaReportInfo = {
  path: string;
  title: string;
  kind: 'electrical-audit' | 'dfm-report' | 'other';
  variant: string | null;
  status: string | null;
  revision: string | null;
  date: string | null;
  auditor: string | null;
  tags: { verifiedFact: number; manufacturingRisk: number; unverifiedHypothesis: number };
  modifiedAt: string;
  timestampMs: number;
  newerInputs: string[];
  stale: boolean;
  legacyPath: boolean;
};

export type HeaRecommendedReport = {
  kind: 'electrical-audit' | 'dfm-report';
  path: string;
  template: string;
  present: boolean;
};

export type HeaStatus = {
  projectDir: string;
  variant: string | null;
  catalog: {
    source: string;
    skills: HeaSkillInfo[];
    templates: HeaTemplateInfo[];
    calculators: HeaCalculatorInfo[];
  };
  reports: HeaReportInfo[];
  recommended: HeaRecommendedReport[];
  ready: boolean;
  advisory: string[];
};

export type HeaAuditSummary = {
  ready: boolean;
  electricalReport: string | null;
  dfmReport: string | null;
  advisory: string[];
};

export type HeaCatalog = HeaStatus['catalog'];

export type HeaCalculatorResult = {
  calculator: HeaCalculatorId;
  command: string;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  ok: boolean;
};

export const HEA_REPORT_DIR = 'reports/hea';
export const HEA_ADVISORY_NOTE =
  'HEA is the engineering reference for pre-layout/pre-fab review: run its audit, fix or explicitly waive findings, and rerun until clean. Findings are advisory and never promote to human locks.';

const ROOT_FROM_MODULE = resolve(fileURLToPath(new URL('../..', import.meta.url)));

export const heaRootDir = (): string => {
  const override = process.env.HWB_HEA_DIR;
  if (override && override.trim()) return resolve(override);
  return join(ROOT_FROM_MODULE, 'docs/workbench/hea');
};

const CALCULATORS: Record<HeaCalculatorId, HeaCalculatorInfo> = {
  ampacity: {
    id: 'ampacity',
    script: 'calc_ampacity.py',
    description: 'IPC-2152 PCB trace width and current capacity calculator.',
    usage: 'hwb hea calc ampacity -i <A> [-dt <C>] [-oz <oz>] [--internal]',
    allowedFlags: ['-i', '--current', '-dt', '--delta-t', '-oz', '--copper-oz', '--internal'],
    booleanFlags: ['--internal'],
  },
  cpwg: {
    id: 'cpwg',
    script: 'calc_cpwg.py',
    description: 'Coplanar waveguide with ground characteristic impedance calculator.',
    usage: 'hwb hea calc cpwg -w <mm> -s <mm> -H <mm> [-e <er>] [-t <mm>]',
    allowedFlags: ['-w', '--width', '-s', '--gap', '-H', '--height', '-e', '--er', '-t', '--copper'],
    booleanFlags: [],
  },
  'thermal-tj': {
    id: 'thermal-tj',
    script: 'calc_thermal_tj.py',
    description: 'Linear regulator power dissipation and junction temperature evaluator.',
    usage: 'hwb hea calc thermal-tj --vin <V> --vout <V> --iout <A> [--iq <mA>] [--pkg <pkg>] [--ta <C>]',
    allowedFlags: ['--vin', '--vout', '--iout', '--iq', '--pkg', '--ta'],
    booleanFlags: [],
  },
};

const readFrontmatter = (
  markdown: string,
): { name: string | null; description: string | null; version: string | null } => {
  if (!markdown.startsWith('---')) return { name: null, description: null, version: null };
  const end = markdown.indexOf('\n---', 3);
  if (end < 0) return { name: null, description: null, version: null };
  const block = markdown.slice(3, end);
  const lines = block.split(/\r?\n/);
  let name: string | null = null;
  let description: string | null = null;
  let version: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!match) continue;
    const key = match[1]!;
    let value = match[2]!.trim();
    if (value === '>-' || value === '>' || value === '|') {
      const parts: string[] = [];
      while (i + 1 < lines.length && /^\s+/.test(lines[i + 1]!)) {
        i += 1;
        parts.push(lines[i]!.trim());
      }
      value = parts.join(' ');
    } else {
      value = value.replace(/^['"]|['"]$/g, '');
    }
    if (key === 'name') name = value;
    if (key === 'description') description = value;
    if (key === 'version') version = value;
  }
  return { name, description, version };
};

const listSkillReferences = (skillDir: string): string[] => {
  const dir = join(skillDir, 'references');
  if (!existsSync(dir)) return [];
  try {
    return readdirSync(dir)
      .filter((name) => /\.(md|ya?ml|json)$/i.test(name))
      .sort()
      .map((name) => join('references', name));
  } catch {
    return [];
  }
};

const listProjectVariantIds = (projectDir: string): string[] => {
  const dir = join(projectDir, 'circuits');
  if (!existsSync(dir)) return [];
  try {
    return readdirSync(dir)
      .filter((name) => /\.ya?ml$/i.test(name) && !name.endsWith('.desk.yaml'))
      .map((name) => name.replace(/\.ya?ml$/i, ''))
      .sort();
  } catch {
    return [];
  }
};

const variantFromReportPath = (projectDir: string, relPath: string, variants: string[]): string | null => {
  let best: string | null = null;
  for (const variant of variants) {
    if (relPath === variant || relPath.includes(variant)) {
      if (best === null || variant.length > best.length) best = variant;
    }
  }
  if (best !== null) return best;
  const base = relative(join(projectDir, 'reports'), join(projectDir, relPath)).replace(/\\/g, '/');
  const guess = base
    .split('/')
    .at(-1)
    ?.match(/^([A-Za-z0-9._-]+?)-(?:electrical|dfm|hea|audit)/)?.[1];
  if (!guess) return null;
  if (variants.includes(guess)) return guess;
  return variants.length === 0 ? guess : null;
};

const parseReport = (
  projectDir: string,
  relPath: string,
  variants: string[],
  legacyPath: boolean,
): HeaReportInfo | null => {
  const abs = join(projectDir, relPath);
  if (!existsSync(abs)) return null;
  let markdown: string;
  let timestampMs: number;
  try {
    markdown = readFileSync(abs, 'utf8');
    timestampMs = statSync(abs).mtimeMs;
  } catch {
    return null;
  }
  const firstHeading = markdown.split(/\r?\n/).find((line) => /^#\s+/.test(line));
  const title = firstHeading ? firstHeading.replace(/^#\s+/, '').trim() : (relPath.split('/').at(-1) ?? relPath);
  const field = (label: string): string | null => {
    const re = new RegExp(`\\*\\*${label}:\\*\\*\\s*([^\\n]+)`, 'i');
    const match = re.exec(markdown);
    if (!match) return null;
    return (
      match[1]!
        .replace(/\s*<!--.*?-->\s*$/i, '')
        .replace(/^`|`$/g, '')
        .trim() || null
    );
  };
  const statusMatch = /\*\*Overall Status:\*\*\s*([^\n]+)/i.exec(markdown);
  const statusText = statusMatch
    ? statusMatch[1]!
        .split(/\s+—\s+/)[0]!
        .replace(/\*\*/g, '')
        .trim()
    : null;
  const kind: HeaReportInfo['kind'] = /dfm-report|pcb-dfm|\bdfm\b/i.test(`${relPath} ${title}`)
    ? 'dfm-report'
    : /electrical|schematic-review|hea-audit|audit/i.test(`${relPath} ${title}`)
      ? 'electrical-audit'
      : 'other';
  const variant = variantFromReportPath(projectDir, relPath, variants);
  const newerInputs: string[] = [];
  const candidates = [
    ...variants.map((id) => `circuits/${id}.yaml`),
    'eda/manifest.yaml',
    ...(variant ? [`bom/variants/${variant}/current.yaml`] : []),
  ];
  for (const candidate of candidates) {
    const candidateAbs = join(projectDir, candidate);
    if (!existsSync(candidateAbs)) continue;
    try {
      if (statSync(candidateAbs).mtimeMs > timestampMs + 1000) newerInputs.push(candidate);
    } catch {
      /* ignore unreadable input */
    }
  }
  return {
    path: relPath,
    title,
    kind,
    variant,
    status: statusText || field('Status'),
    revision: field('Revision'),
    date: field('Date'),
    auditor: field('Auditor'),
    tags: {
      verifiedFact: (markdown.match(/\[VERIFIED FACT\]/g) ?? []).length,
      manufacturingRisk: (markdown.match(/\[MANUFACTURING RISK\]/g) ?? []).length,
      unverifiedHypothesis: (markdown.match(/\[UNVERIFIED HYPOTHESIS\]/g) ?? []).length,
    },
    modifiedAt: new Date(timestampMs).toISOString(),
    timestampMs,
    newerInputs,
    stale: newerInputs.length > 0,
    legacyPath,
  };
};

const discoverHeaReports = (projectDir: string, variants: string[]): HeaReportInfo[] => {
  const reports: HeaReportInfo[] = [];
  const seen = new Set<string>();
  const addDir = (relDir: string, predicate: (name: string) => boolean, legacy: boolean): void => {
    const absDir = join(projectDir, relDir);
    if (!existsSync(absDir)) return;
    let names: string[];
    try {
      names = readdirSync(absDir)
        .filter((name) => /\.md$/i.test(name) && predicate(name))
        .sort();
    } catch {
      return;
    }
    for (const name of names) {
      const rel = `${relDir}/${name}`;
      if (seen.has(rel)) continue;
      seen.add(rel);
      const info = parseReport(projectDir, rel, variants, legacy);
      if (info) reports.push(info);
    }
  };
  addDir(HEA_REPORT_DIR, () => true, false);
  addDir('reports/schematic', (name) => /(hea|audit)/i.test(name), true);
  return reports.sort((a, b) => b.timestampMs - a.timestampMs || a.path.localeCompare(b.path));
};

export const readHeaCatalog = (): HeaCatalog => {
  const root = heaRootDir();
  const skillsDir = join(root, 'skills');
  const templatesDir = join(root, 'templates');
  const skills: HeaSkillInfo[] = [];
  if (existsSync(skillsDir)) {
    for (const name of readdirSync(skillsDir).sort()) {
      const dir = join(skillsDir, name);
      const file = join(dir, 'SKILL.md');
      if (!existsSync(file)) continue;
      let markdown = '';
      try {
        markdown = readFileSync(file, 'utf8');
      } catch {
        continue;
      }
      const meta = readFrontmatter(markdown);
      skills.push({
        name: meta.name ?? name,
        description: meta.description ?? '',
        path: `docs/workbench/hea/skills/${name}/SKILL.md`,
        references: listSkillReferences(dir),
        version: meta.version,
      });
    }
  }
  const templates: HeaTemplateInfo[] = [];
  if (existsSync(templatesDir)) {
    for (const name of readdirSync(templatesDir)
      .filter((entry) => /\.md$/i.test(entry))
      .sort()) {
      let markdown = '';
      try {
        markdown = readFileSync(join(templatesDir, name), 'utf8');
      } catch {
        continue;
      }
      const heading = markdown.split(/\r?\n/).find((line) => /^#\s+/.test(line));
      templates.push({
        name: name.replace(/\.md$/i, ''),
        title: heading ? heading.replace(/^#\s+/, '').trim() : name,
        path: `docs/workbench/hea/templates/${name}`,
      });
    }
  }
  const calculators = Object.values(CALCULATORS).map((info) => ({ ...info }));
  return { source: 'docs/workbench/hea', skills, templates, calculators };
};

export const buildHeaStatus = (projectDir: string, variant: string | null = null): HeaStatus => {
  const root = resolve(projectDir);
  const variants = listProjectVariantIds(root);
  const selectedVariant = variant ?? variants[0] ?? null;
  const catalog = readHeaCatalog();
  const allReports = discoverHeaReports(root, variants);
  const reports = selectedVariant
    ? allReports.filter((report) => report.variant === null || report.variant === selectedVariant)
    : allReports;
  const electricalPath = selectedVariant
    ? `${HEA_REPORT_DIR}/${selectedVariant}-electrical-audit.md`
    : `${HEA_REPORT_DIR}/electrical-audit.md`;
  const dfmPath = selectedVariant
    ? `${HEA_REPORT_DIR}/${selectedVariant}-dfm-report.md`
    : `${HEA_REPORT_DIR}/dfm-report.md`;
  const hasElectrical = reports.some((report) => report.kind === 'electrical-audit');
  const hasDfm = reports.some((report) => report.kind === 'dfm-report');
  const recommended: HeaRecommendedReport[] = [
    {
      kind: 'electrical-audit',
      path: electricalPath,
      template: 'electrical-audit-template.md',
      present: hasElectrical,
    },
    {
      kind: 'dfm-report',
      path: dfmPath,
      template: 'dfm-report-template.md',
      present: hasDfm,
    },
  ];
  const advisory: string[] = [];
  if (!hasElectrical) {
    advisory.push(
      `No HEA electrical audit report for ${selectedVariant ?? 'this project'} yet — run the schematic-review-audit skill and save ${electricalPath}.`,
    );
  }
  if (!hasDfm) {
    advisory.push(`No HEA PCB DFM report yet — run the pcb-dfm-jlcpcb skill before fab/order and save ${dfmPath}.`);
  }
  const stale = reports.filter((report) => report.stale);
  for (const report of stale) {
    advisory.push(`${report.path} is older than ${report.newerInputs.join(', ')} — rerun HEA and refresh the report.`);
  }
  return {
    projectDir: root,
    variant: selectedVariant,
    catalog,
    reports,
    recommended,
    ready: hasElectrical && !stale.some((report) => report.kind === 'electrical-audit'),
    advisory,
  };
};

export const formatHeaCatalogMarkdown = (catalog: HeaCatalog): string => {
  const lines: string[] = [];
  lines.push('# HEA catalog', '');
  lines.push(`Source: \`${catalog.source}\` (vendored snapshot, MIT; advisory reference).`, '');
  lines.push('## Skills', '');
  for (const skill of catalog.skills) {
    lines.push(
      `- \`${skill.name}\` — ${skill.description || '(no description)'}${skill.references.length > 0 ? ` (${skill.references.length} reference file(s))` : ''}`,
    );
  }
  lines.push('', '## Templates', '');
  for (const template of catalog.templates) {
    lines.push(`- \`${template.name}\` — ${template.title} (\`${template.path}\`)`);
  }
  lines.push('', '## Calculators', '');
  for (const calculator of catalog.calculators) {
    lines.push(`- \`${calculator.id}\` — ${calculator.description} Usage: \`${calculator.usage}\``);
  }
  lines.push('');
  return lines.join('\n');
};

export const formatHeaStatusMarkdown = (status: HeaStatus): string => {
  const lines: string[] = [];
  lines.push(`# HEA status — ${status.variant ?? 'project'}`, '');
  lines.push(
    `- **Reference:** \`${status.catalog.source}\` — ${status.catalog.skills.length} skills, ${status.catalog.templates.length} templates, ${status.catalog.calculators.length} calculators`,
  );
  lines.push(
    `- **Electrical audit:** ${status.recommended.find((r) => r.kind === 'electrical-audit')?.present ? 'present' : 'MISSING'}`,
  );
  lines.push(
    `- **DFM report:** ${status.recommended.find((r) => r.kind === 'dfm-report')?.present ? 'present' : 'MISSING'}`,
  );
  lines.push('');
  lines.push('## Reports', '');
  lines.push(
    status.reports.length === 0
      ? '- (none)'
      : status.reports
          .map(
            (report) =>
              `- \`${report.path}\` — ${report.title}${report.status ? ` · ${report.status}` : ''}${report.stale ? ` · STALE (${report.newerInputs.join(', ')})` : ''}${report.legacyPath ? ' · legacy path' : ''}`,
          )
          .join('\n'),
  );
  lines.push('');
  lines.push('## Recommended paths', '');
  for (const item of status.recommended) {
    lines.push(`- \`${item.path}\` — ${item.kind} (template \`${item.template}\`)${item.present ? '' : ' — missing'}`);
  }
  lines.push('');
  lines.push('## Advisory', '');
  lines.push(
    ...(status.advisory.length === 0
      ? ['- (none — HEA reports present and current)']
      : status.advisory.map((line) => `- ${line}`)),
  );
  lines.push('');
  lines.push(`Reference rule: ${HEA_ADVISORY_NOTE}`);
  lines.push('');
  return lines.join('\n');
};

export const summarizeHea = (status: HeaStatus): HeaAuditSummary => {
  const electrical = status.recommended.find((item) => item.kind === 'electrical-audit');
  const dfm = status.recommended.find((item) => item.kind === 'dfm-report');
  return {
    ready: status.ready,
    electricalReport: electrical?.present ? electrical.path : null,
    dfmReport: dfm?.present ? dfm.path : null,
    advisory: status.advisory,
  };
};

const pythonCommand = (): string => process.env.HWB_PYTHON || 'python3';

const parseScriptArgs = (calculator: HeaCalculatorId, args: readonly unknown[]): string[] => {
  const meta = CALCULATORS[calculator];
  const allowed = new Set(meta.allowedFlags);
  const bools = new Set(meta.booleanFlags);
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const raw = args[i];
    if (typeof raw !== 'string' && typeof raw !== 'number' && typeof raw !== 'boolean') {
      throw new Error('HEA calculator arguments must be strings, numbers, or booleans');
    }
    if (typeof raw === 'boolean') {
      if (!raw) continue;
      throw new Error('Boolean calculator arguments are only accepted as explicit flags');
    }
    const token = String(raw);
    if (/[\r\n\0]/.test(token)) throw new Error('HEA calculator argument contains invalid characters');
    if (!token.startsWith('-')) throw new Error(`Unexpected HEA calculator value: ${token}; use ${meta.usage}`);
    if (!allowed.has(token))
      throw new Error(`Unknown flag ${token} for ${calculator}; allowed: ${meta.allowedFlags.join(', ')}`);
    out.push(token);
    if (bools.has(token)) continue;
    const value = args[i + 1];
    if (value === undefined || value === null || typeof value === 'boolean') {
      throw new Error(`Flag ${token} requires a value`);
    }
    const valueText = String(value);
    if (/[\r\n\0]/.test(valueText)) throw new Error('HEA calculator value contains invalid characters');
    out.push(valueText);
    i += 1;
  }
  return out;
};

export const heaCalculatorArgsFromInput = (calculator: HeaCalculatorId, input: Record<string, unknown>): string[] => {
  const meta = CALCULATORS[calculator];
  const map: Record<string, string> = {
    current: '-i',
    i: '-i',
    deltaT: '-dt',
    'delta-t': '-dt',
    dt: '-dt',
    copperOz: '-oz',
    'copper-oz': '-oz',
    oz: '-oz',
    internal: '--internal',
    width: '-w',
    w: '-w',
    gap: '-s',
    s: '-s',
    height: '-H',
    H: '-H',
    er: '-e',
    e: '-e',
    copper: '-t',
    t: '-t',
    vin: '--vin',
    vout: '--vout',
    iout: '--iout',
    iq: '--iq',
    pkg: '--pkg',
    ta: '--ta',
  };
  const args: string[] = [];
  for (const [key, value] of Object.entries(input)) {
    const flag = map[key];
    if (flag === undefined || !meta.allowedFlags.includes(flag)) {
      throw new Error(`Unknown argument ${key} for ${calculator}`);
    }
    if (flag === '--internal') {
      if (value === true) args.push(flag);
      else if (value !== false) throw new Error('`internal` must be a boolean');
      continue;
    }
    if (value === undefined || value === null || value === '') continue;
    if (typeof value !== 'string' && typeof value !== 'number') {
      throw new Error(`Argument ${key} must be a string or number`);
    }
    args.push(flag, String(value));
  }
  return parseScriptArgs(calculator, args);
};

export const runHeaCalculator = (
  calculator: HeaCalculatorId,
  rawArgs: readonly unknown[] = [],
): HeaCalculatorResult => {
  const meta = CALCULATORS[calculator];
  if (!meta) throw new Error(`Unknown HEA calculator: ${String(calculator)}`);
  const root = heaRootDir();
  const script = join(root, 'scripts', meta.script);
  if (!existsSync(script)) throw new Error(`HEA calculator script not found: ${relative(process.cwd(), script)}`);
  const args = parseScriptArgs(calculator, rawArgs);
  const python = pythonCommand();
  const result = spawnSync(python, [script, ...args], {
    encoding: 'utf8',
    timeout: 15_000,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
  });
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  return {
    calculator,
    command: `${python} ${relative(process.cwd(), script)} ${args.join(' ')}`.trim(),
    exitCode: result.status,
    stdout,
    stderr,
    ok: result.status === 0,
  };
};

export const isHeaCalculatorId = (value: unknown): value is HeaCalculatorId =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(CALCULATORS, value);

export const heaReportConventionForVariant = (variant: string | null): HeaRecommendedReport[] => [
  {
    kind: 'electrical-audit',
    path: variant ? `${HEA_REPORT_DIR}/${variant}-electrical-audit.md` : `${HEA_REPORT_DIR}/electrical-audit.md`,
    template: 'electrical-audit-template.md',
    present: false,
  },
  {
    kind: 'dfm-report',
    path: variant ? `${HEA_REPORT_DIR}/${variant}-dfm-report.md` : `${HEA_REPORT_DIR}/dfm-report.md`,
    template: 'dfm-report-template.md',
    present: false,
  },
];

export const heaReportExists = (projectDir: string, relPath: string): boolean => existsSync(join(projectDir, relPath));
