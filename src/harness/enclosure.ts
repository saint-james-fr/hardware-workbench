/**
 * Optional 3D-printed enclosure adapter (build123d). One spec per circuit variant,
 * `spec/enclosures/<variant>.yaml`, holds the datasheet sizes and the parts to print; built revisions are hashed and immutable under
 * `mechanical/versions/<variant>/<revision>/`. This module reads and validates files and never runs a tool;
 * `enclosure-build.ts` makes and checks the parts.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';

import { apiUrls } from '../shared/urls';
import { isNonEmptyString, isRecord } from '../shared/guards.ts';
import type { EnclosureFinding, EnclosurePartReport, EnclosurePrinter, EnclosureView } from '../shared/workspace-types';
import { mutableManifestScopeForVariant } from './eda-config.ts';
import { readCachedYamlObject } from './file-cache.ts';
import { cachedSha256Artifact, listVisualizationVariants } from './visualization.ts';

export const ENCLOSURE_ADAPTER_IDS = ['none', 'build123d'] as const;
export type EnclosureAdapterId = (typeof ENCLOSURE_ADAPTER_IDS)[number];

export const ENCLOSURE_ADAPTER_INFO: ReadonlyArray<{
  id: EnclosureAdapterId;
  role: 'enclosure';
  headless: boolean;
  notes: string;
}> = [
  { id: 'none', role: 'enclosure', headless: false, notes: 'Default: the project has no 3D-printed part.' },
  {
    id: 'build123d',
    role: 'enclosure',
    headless: true,
    notes:
      'Parametric parts as code (Python, OpenCascade): KiCad STEP + spec/enclosures/<variant>.yaml → STEP/STL/3MF, checked by `hwb enclosure check`.',
  },
];

export const formatEnclosureAdaptersMarkdown = (): string =>
  [
    '## Enclosure adapters',
    '',
    'Optional 3D-printed parts, one spec per circuit variant. Projects without an `enclosure` block stay on `none`.',
    '',
    '| Adapter | Role | Headless | Notes |',
    '| --- | --- | --- | --- |',
    ...ENCLOSURE_ADAPTER_INFO.map(
      (info) => `| \`${info.id}\` | ${info.role} | ${info.headless ? 'yes' : 'no'} | ${info.notes} |`,
    ),
    '',
  ].join('\n');

export const ENCLOSURE_CHECK_CODES = [
  'ENC_SPEC_MISSING',
  'ENC_SPEC_INVALID',
  'ENC_SOURCE_MISSING',
  'ENC_SIZE_MISSING',
  'ENC_PLUG_MISSING',
  'ENC_PLUG_ASSUMED',
  'ENC_SOLID',
  'ENC_CLASH',
  'ENC_CLEARANCE',
  'ENC_STACK',
  'ENC_PLUG_BLOCKED',
  'ENC_ASSEMBLY',
  'ENC_SCREW',
  'ENC_WALL',
  'ENC_BED',
  'ENC_OVERHANG',
  'ENC_MESH',
  'ENC_EXPORT_MISSING',
  'ENC_EXPORT_CHANGED',
  'ENC_STALE',
] as const;
export type EnclosureCheckCode = (typeof ENCLOSURE_CHECK_CODES)[number];

// ---- configuration ----

const text = z.string().trim().min(1);
const mm = z.number().positive();

const printerSchema = z.strictObject({
  name: text.default('Generic 256 mm printer'),
  /** No printer in the house yet: the profile only sets the limits of the checks. */
  simulated: z.boolean().default(true),
  bed_mm: z.tuple([mm, mm, mm]).default([256, 256, 256]),
  nozzle_mm: mm.default(0.4),
  layer_mm: mm.default(0.2),
  material: z.enum(['PLA', 'PETG', 'ABS', 'ASA']).default('PETG'),
});

const configSchema = z.strictObject({
  adapter: z.enum(ENCLOSURE_ADAPTER_IDS).default('none'),
  project_dir: text
    .refine((dir) => !/^[\\/]|(^|[\\/])\.\.([\\/]|$)/.test(dir), 'must stay inside the project')
    .default('mechanical'),
  python_path: text.nullable().default(null),
  printer: printerSchema.default(printerSchema.parse({})),
});
export type EnclosureConfig = z.infer<typeof configSchema>;

export type EnclosureIssue = {
  code: string;
  severity: 'error' | 'warning';
  ref: string;
  message: string;
  next_action?: string;
};

const issueRows = (error: z.ZodError, ref: string, code: string): EnclosureIssue[] =>
  error.issues.map((issue) => ({
    code,
    severity: 'error',
    ref: `${ref}${issue.path.length > 0 ? `.${issue.path.join('.')}` : ''}`,
    message: issue.message,
  }));

/** Validate the optional `hwb.yaml` `enclosure` block. */
export const validateEnclosureBlock = (raw: unknown): { config: EnclosureConfig; issues: EnclosureIssue[] } => {
  const parsed = configSchema.safeParse(raw ?? {});
  if (parsed.success) return { config: parsed.data, issues: [] };
  return {
    config: configSchema.parse({}),
    issues: issueRows(parsed.error, 'hwb.yaml#enclosure', 'HWB_ENCLOSURE_INVALID'),
  };
};

export const resolveEnclosureConfig = (projectDir: string): EnclosureConfig =>
  validateEnclosureBlock(readCachedYamlObject(join(projectDir, 'hwb.yaml'))?.enclosure).config;

// ---- spec/enclosures/<variant>.yaml ----

const point3 = z.tuple([z.number(), z.number(), z.number()]);
const solidSchema = z.union([
  /** [x0, y0, z0, x1, y1, z1] */
  z.strictObject({ box: z.tuple([z.number(), z.number(), z.number(), z.number(), z.number(), z.number()]) }),
  z.strictObject({ from: point3, to: point3, d: mm }),
]);
const partCommon = {
  /** `fitted` parts must let the board and the plugs in; `separate` ones (stand, travel case) only must not clash. */
  role: z.enum(['fitted', 'separate']).default('fitted'),
  /** Degrees around x, y, z that lay the part on the bed. */
  print_rotation: point3.default([0, 0, 0]),
};
const partSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('tray'),
    ...partCommon,
    wall_mm: mm.default(2.4),
    floor_mm: mm.default(2.4),
    /** Board edge to wall. */
    gap_mm: mm.default(0.5),
    /** Around connectors and plugs. */
    opening_gap_mm: mm.default(0.4),
    /** Height of the posts under the board. */
    post_height_mm: mm.default(6),
    post_d_mm: mm.default(10),
    /** Above the component side of the board; null = level with the top of the faceplate. */
    wall_top_mm: mm.nullable().default(null),
    /** Openings closer than this are joined. Neighbours of one connector type always are. */
    min_pillar_mm: mm.default(4),
    screw: z.strictObject({ d_mm: mm, head_d_mm: mm, length_mm: mm, engagement_mm: mm, source: text }),
  }),
  z.strictObject({
    kind: z.literal('script'),
    ...partCommon,
    /** Project Python file with `build(scene, params)`. */
    script: text.refine((path) => /\.py$/.test(path), 'must be a .py file'),
    params: z.record(z.string(), z.unknown()).default({}),
  }),
]);

/**
 * Sizes are in footprint millimetres as in `spec/fab-constraints` (x right, y down, rotation 0), z up from the
 * component side of the board. `envelopes` and `plugs` are keyed by ref or by KiCad footprint name; the ref wins.
 */
export const enclosureSpecSchema = z.strictObject({
  version: z.literal(1),
  variant: text,
  /** Main board to faceplate; required when the variant has a faceplate. */
  stack: z.strictObject({ standoff_mm: mm, source: text }).optional(),
  /** Parts on sockets: KiCad draws them on the board. */
  lifts: z.record(z.string(), z.strictObject({ mm, source: text })).default({}),
  envelopes: z.record(z.string(), z.strictObject({ solids: z.array(solidSchema).min(1), source: text })).default({}),
  /** The plug or cable in front of each `edge_connectors` entry of the fab constraints. */
  plugs: z
    .record(
      z.string(),
      z.strictObject({
        /** Centre line above the component side. */
        axis_mm: z.number(),
        /** Diameter, or [width, height]. */
        size_mm: z.union([mm, z.tuple([mm, mm])]),
        length_mm: mm.default(20),
        source: text,
        /** The size does not come from a drawing: warn until someone measures the real plug. */
        assumed: z.boolean().default(false),
      }),
    )
    .default({}),
  /** Refs without a 3D model that need no size, with the reason. */
  no_height: z.record(z.string(), text).default({}),
  parts: z
    .record(z.string().regex(/^[a-z][a-z0-9-]{0,31}$/), partSchema)
    .refine((parts) => Object.keys(parts).length > 0, 'at least one part'),
  limits: z
    .strictObject({ clearance_mm: mm.default(0.3), bridge_mm: mm.default(10), wall_mm: mm.optional() })
    .default({ clearance_mm: 0.3, bridge_mm: 10 }),
  waivers: z
    .array(z.strictObject({ code: z.enum(ENCLOSURE_CHECK_CODES), ref: text, reason: text, by: text }))
    .default([]),
});
export type EnclosureSpec = z.infer<typeof enclosureSpecSchema>;

export const enclosureSpecRel = (variant: string): string => `spec/enclosures/${variant}.yaml`;

// ---- sources ----

export const scopeSources = (root: string, variant: string): { pcb: string | null; face: string | null } => {
  const manifest = readCachedYamlObject(join(root, 'eda/manifest.yaml'));
  if (manifest === null) return { pcb: null, face: null };
  let scope: Record<string, unknown>;
  try {
    scope = mutableManifestScopeForVariant(manifest, variant);
  } catch {
    return { pcb: null, face: null };
  }
  const pcb = isRecord(scope.pcb) ? scope.pcb : {};
  return {
    pcb: isNonEmptyString(pcb.source) ? pcb.source.trim() : null,
    face: isNonEmptyString(pcb.faceplate_source) ? pcb.faceplate_source.trim() : null,
  };
};

/** Hash of the facts and of the source files, without running any tool: also used by status and the UI. */
export const inputHashes = (
  root: string,
  variant: string,
  config: EnclosureConfig,
  spec: EnclosureSpec,
): Record<string, string> => {
  const fab = readCachedYamlObject(join(root, `spec/fab-constraints/${variant}.yaml`));
  const facts = JSON.stringify([spec, config.printer, fab?.edge_connectors ?? null]);
  const inputs: Record<string, string> = { facts: createHash('sha256').update(facts).digest('hex') };
  const { pcb, face } = scopeSources(root, variant);
  const scripts = Object.values(spec.parts).flatMap((part) => (part.kind === 'script' ? [part.script] : []));
  for (const rel of [pcb, face, ...scripts]) {
    if (rel === null) continue;
    const abs = join(root, rel);
    inputs[rel] = existsSync(abs) ? cachedSha256Artifact(abs) : 'missing';
  }
  return inputs;
};

export const readSpec = (root: string, variant: string, findings: EnclosureFinding[]): EnclosureSpec | null => {
  const rel = enclosureSpecRel(variant);
  if (!existsSync(join(root, rel))) {
    findings.push({
      code: 'ENC_SPEC_MISSING',
      severity: 'error',
      ref: rel,
      message: 'this variant has no enclosure spec',
      next_action: 'Write it from the datasheets (docs/conventions/enclosure.md)',
    });
    return null;
  }
  const parsed = enclosureSpecSchema.safeParse(readCachedYamlObject(join(root, rel)));
  if (!parsed.success) {
    findings.push(...(issueRows(parsed.error, rel, 'ENC_SPEC_INVALID') as EnclosureFinding[]));
    return null;
  }
  if (parsed.data.variant !== variant) {
    findings.push({
      code: 'ENC_SPEC_INVALID',
      severity: 'error',
      ref: `${rel}.variant`,
      message: 'the spec is for another variant',
      expected: variant,
      actual: parsed.data.variant,
    });
    return null;
  }
  return parsed.data;
};

export const ENGINE_DIR = resolve(import.meta.dirname, '../../scripts/enclosure');

/** Python with build123d: `enclosure.python_path`, else the venv of the adapter. */
export const enclosurePython = (config: EnclosureConfig): string | null => {
  const python = config.python_path ?? join(ENGINE_DIR, '.venv/bin/python');
  return existsSync(python) ? python : null;
};

// ---- manifest ----

type ExportRow = { ts: string; kind: string; path: string; sha256: string; revision: string };

export const manifestRel = (config: EnclosureConfig): string => `${config.project_dir}/manifest.yaml`;

export const manifestScope = (
  root: string,
  config: EnclosureConfig,
  variant: string,
): Record<string, unknown> | null => {
  const manifest = readCachedYamlObject(join(root, manifestRel(config)));
  const scope = manifest && isRecord(manifest.variants) ? manifest.variants[variant] : null;
  return isRecord(scope) ? scope : null;
};

export const exportRows = (scope: Record<string, unknown> | null): ExportRow[] =>
  (Array.isArray(scope?.exports) ? scope.exports : []).filter(
    (row): row is ExportRow =>
      isRecord(row) && ['ts', 'kind', 'path', 'sha256', 'revision'].every((key) => isNonEmptyString(row[key])),
  );

export const exportFindings = (root: string, rows: ExportRow[]): EnclosureFinding[] =>
  rows.flatMap((row): EnclosureFinding[] => {
    const abs = resolve(root, row.path);
    if (!abs.startsWith(`${root}/`) || !existsSync(abs)) {
      return [
        { code: 'ENC_EXPORT_MISSING', severity: 'error', ref: row.path, message: 'the exported file is missing' },
      ];
    }
    return cachedSha256Artifact(abs) === row.sha256
      ? []
      : [
          {
            code: 'ENC_EXPORT_CHANGED',
            severity: 'error',
            ref: row.path,
            message: 'the file changed after it was built',
            next_action: 'Build a new revision; do not edit an exported file',
          },
        ];
  });

export type StoredReport = {
  variant: string;
  revision: string;
  built_at: string;
  status: 'pass' | 'fail';
  printer: EnclosurePrinter;
  inputs: Record<string, string>;
  parts: Record<string, EnclosurePartReport>;
  findings: EnclosureFinding[];
};

export const readReport = (root: string, rows: ExportRow[]): StoredReport | null => {
  const row = rows.find((item) => item.kind === 'report.json');
  if (row === undefined) return null;
  try {
    const parsed: unknown = JSON.parse(readFileSync(resolve(root, row.path), 'utf8'));
    return isRecord(parsed) && isRecord(parsed.parts) ? (parsed as StoredReport) : null;
  } catch {
    return null;
  }
};

export const staleFindings = (built: Record<string, string>, now: Record<string, string>): EnclosureFinding[] =>
  [...new Set([...Object.keys(built), ...Object.keys(now)])]
    .filter((key) => built[key] !== now[key])
    .map((key) => ({
      code: 'ENC_STALE',
      severity: 'error',
      ref: key === 'facts' ? 'spec, printer or connector openings' : key,
      message: 'changed after this enclosure was built',
      next_action: 'Build a new revision',
    }));

/** Cheap read model for the CLI status and the Enclosure page: files and hashes only, no CAD run. */
export const readEnclosureView = (
  projectDir: string,
  options: { variant: string | null; projectId?: string | null },
): EnclosureView => {
  const root = resolve(projectDir);
  const { config, issues } = validateEnclosureBlock(readCachedYamlObject(join(root, 'hwb.yaml'))?.enclosure);
  const { variant } = options;
  const view: EnclosureView = {
    configured: config.adapter !== 'none',
    adapter: config.adapter,
    variant,
    state: 'off',
    specPath: variant === null ? null : enclosureSpecRel(variant),
    specExists: variant !== null && existsSync(join(root, enclosureSpecRel(variant))),
    manifestPath: manifestRel(config),
    revision: null,
    builtAt: null,
    printer: config.printer,
    parts: {},
    files: [],
    findings: issues.map((issue): EnclosureFinding => ({ ...issue })),
    engineReady: enclosurePython(config) !== null,
  };
  if (issues.length > 0) return { ...view, state: 'invalid' };
  if (!view.configured || variant === null) return view;
  const spec = view.specExists ? readSpec(root, variant, view.findings) : null;
  const scope = manifestScope(root, config, variant);
  const revision = isNonEmptyString(scope?.revision) ? scope.revision : null;
  const rows = exportRows(scope).filter((row) => row.revision === revision);
  if (revision === null || rows.length === 0) {
    return { ...view, state: !view.specExists ? 'no-spec' : spec === null ? 'invalid' : 'not-built' };
  }
  const report = readReport(root, rows);
  const broken = exportFindings(root, rows);
  const stale = spec === null ? [] : staleFindings(report?.inputs ?? {}, inputHashes(root, variant, config, spec));
  const lost = new Set(broken.filter((f) => f.code === 'ENC_EXPORT_MISSING').map((f) => f.ref));
  return {
    ...view,
    revision,
    builtAt: report?.built_at ?? rows[0]!.ts,
    printer: report?.printer ?? config.printer,
    parts: report?.parts ?? {},
    files: rows.map((row) => ({
      kind: row.kind,
      path: row.path,
      sha256: row.sha256,
      url: options.projectId && !lost.has(row.path) ? apiUrls.workspaceContent(options.projectId, row.path) : null,
    })),
    findings: [...view.findings, ...broken, ...stale, ...(report?.findings ?? [])],
    state: spec === null || broken.length > 0 ? 'invalid' : stale.length > 0 ? 'stale' : 'ready',
  };
};

/** Findings for `hwb validate`. Silent for projects that did not opt in. */
export const validateEnclosureProject = (
  projectDir: string,
  findings: Array<Omit<EnclosureIssue, 'severity'> & { severity: 'error' | 'warning' | 'info' }>,
): void => {
  const root = resolve(projectDir);
  const raw = readCachedYamlObject(join(root, 'hwb.yaml'))?.enclosure;
  if (raw === undefined) return;
  const { config, issues } = validateEnclosureBlock(raw);
  findings.push(...issues);
  if (config.adapter === 'none' || issues.length > 0) return;
  const known = listVisualizationVariants(root);
  const manifest = readCachedYamlObject(join(root, manifestRel(config)));
  const built = manifest && isRecord(manifest.variants) ? Object.keys(manifest.variants) : [];
  for (const variant of built.filter((id) => !known.includes(id))) {
    findings.push({
      code: 'ENC_VARIANT_UNKNOWN',
      severity: 'warning',
      ref: `${manifestRel(config)}#variants.${variant}`,
      message: `no matching circuits/${variant}.yaml`,
    });
  }
  for (const variant of known) {
    const view = readEnclosureView(root, { variant });
    if (!view.specExists && view.revision === null) continue;
    for (const finding of view.findings) {
      if (finding.code === 'ENC_PLUG_ASSUMED') continue; // the enclosure check reports it
      findings.push({
        code: finding.code,
        // A stale enclosure does not make the project invalid: the board may still be moving.
        severity: finding.code === 'ENC_STALE' ? 'warning' : finding.severity,
        ref: `${variant}: ${finding.ref}`,
        message: finding.message,
        ...(finding.next_action ? { next_action: finding.next_action } : {}),
      });
    }
  }
};

const findingLine = (finding: EnclosureFinding): string => {
  const hints = [
    finding.expected !== undefined ? `expected=${String(finding.expected)}` : '',
    finding.actual !== undefined ? `actual=${String(finding.actual)}` : '',
    finding.next_action !== undefined ? `next=${finding.next_action}` : '',
  ].filter(Boolean);
  return `${finding.severity === 'error' ? 'ERROR' : 'WARN'} [${finding.code}] ${finding.ref}: ${finding.message}${hints.length > 0 ? ` (${hints.join('; ')})` : ''}`;
};

export const formatEnclosureReport = (result: {
  status: string;
  variant: string | null;
  revision: string | null;
  parts: Record<string, EnclosurePartReport>;
  findings: EnclosureFinding[];
}): string => {
  const errors = result.findings.filter((finding) => finding.severity === 'error').length;
  return [
    `Enclosure ${result.variant ?? '(no variant)'} ${result.revision ?? '(not built)'}: ${result.status.toUpperCase()} (${errors} errors, ${result.findings.length - errors} warnings)`,
    ...Object.entries(result.parts).map(
      ([name, part]) =>
        `  ${name}: ${part.size_mm.join(' × ')} mm, ${part.mass_g} g solid, thinnest wall ${part.thinnest_wall_mm} mm, nearest part ${part.nearest_component ?? '-'} ${part.nearest_component_mm ?? '-'} mm${part.screw_engagement_mm !== null ? `, ${part.screw_engagement_mm} mm of thread` : ''}`,
    ),
    ...result.findings.map(findingLine),
  ].join('\n');
};
