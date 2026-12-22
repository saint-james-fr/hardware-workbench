import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { isDeskSkipped } from '../engine/compile/intent/desk-policy.js';
import type { NetlistDoc } from '../engine/compile/intent/parse-doc.js';
import {
  VARIANT_ID_PATTERN,
  adaptersCompatible,
  isEdaAdapterId,
  isEdaGitPolicy,
  resolveEffectiveEda,
} from './eda-config.ts';
import { PART_LIST } from '../engine/parts.js';
import {
  bomCurrentPath,
  bomVariantCurrentRel,
  bomVariantDirRel,
  bomVariantVersionRel,
  bomVersionPath,
  isValidBomRevisionId,
  isValidBomVariant,
  listBomVariantIds,
  locateBomRevision,
  migrateLegacyBom,
  validateBomRevisions,
} from './bom.js';
import { PROJECT_BUILD_MEDIA, isProjectBuildMedium, type ProjectBuildMedium } from './bom-extras.js';
import {
  ASSEMBLY_SMD_MODES,
  BUILD_MEDIA,
  DESK_MODES,
  isAssemblySmd,
  isBuildMedium,
  isDeskMode,
  normalizeAssemblyConfig,
  resolveEffectiveBuildConfig,
  type AssemblyConfig,
  type DeskMode,
} from '../shared/build-config.js';
import { validateModules } from './modules.js';
import {
  VISUALIZATION_ADAPTER_IDS,
  validateVisualizationBlock,
  validateVisualizationProject,
  type VisualizationConfig,
} from './visualization.ts';
import {
  isContainedPath,
  parseStrictIsoTimestamp,
  pdfPageTextSha256,
  quoteMatchesPageText,
  readPdfPageText,
  validateDatasheets,
} from './datasheet.js';
import {
  customSectionNames,
  listNormalizedDatasheets,
  validateNormalizedDatasheets,
  type NormalizedDatasheetCounts,
} from './datasheet-normalized.js';
import { evidenceSha256, pinoutSha256 } from './lock-hashes.js';
import { validateBenchChecklist } from './bench.js';
import { buildHeaStatus, HEA_ADVISORY_NOTE, type HeaStatus } from './hea.ts';
import { sidecarStale } from './desk-state.js';
import { appendDecisionEvent } from './tool-log.js';
import { mergeBenchScenarioResults, parseDebugScenarioYaml } from '../shared/debug-scenarios.js';
import {
  isVerificationMode,
  isValidVariantName,
  verificationModeOption,
  type VerificationMode,
} from '../shared/workspace-settings.js';

const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const PROJECT_TEMPLATE_DIR = join(REPO_ROOT, 'docs/conventions/templates/project');

export type Severity = 'error' | 'warning' | 'info';

export type Finding = {
  code: string;
  severity: Severity;
  ref: string;
  message: string;
  expected?: string;
  actual?: string;
  next_action?: string;
};

export type GitPolicy = 'track' | 'ignore' | 'manifest_only';
export type ProjectMode = 'full' | 'desk';

export type HwbManifest = {
  name: string;
  mode: ProjectMode;
  build_medium?: ProjectBuildMedium;
  /** Project default bredbord desk/layout mode: `auto` (desk on) or `skip` (PCB-only). */
  desk?: DeskMode;
  /** Project default SMD assembly strategy (`smd`, `breakouts`). */
  assembly?: AssemblyConfig;
  adapters: { schematic: string; pcb: string };
  visualizer: { repo: string; circuits_dir: string };
  eda?: { project_dir: string; git_policy: GitPolicy };
  /** Optional product-visualization adapter config (`visualization.adapter: none|blender`). */
  visualization?: Partial<VisualizationConfig>;
};

export type HwbContext = {
  projectDir: string;
  manifest: HwbManifest | null;
  specFiles: string[];
  /** Full spec markdown contents so a cold agent can resume without filesystem reads first. */
  specDocs: { path: string; content: string }[];
  notes: { path: string; content: string; exists: boolean };
  comments: Record<string, unknown>[];
  docLocks: Record<string, unknown>;
  circuits: string[];
  scenarios: {
    id: string;
    path: string;
    title: string;
    steps: number;
    errors: number;
    passed: number;
    failed: number;
  }[];
  decisions: Record<string, unknown>[];
  openQuestions: Record<string, unknown>[];
  toolRuns: Record<string, unknown>[];
  bench: Record<string, unknown>[];
  locks: { ref: string; mpn: string; status: string }[];
  normalizedDatasheets: {
    mpn: string;
    path: string;
    identity: {
      manufacturer: string;
      title?: string;
      category: string;
      package: string;
      revision?: string;
    } | null;
    counts: NormalizedDatasheetCounts | null;
    gaps: { parameter?: string; section?: string; reason: string }[];
    customSections: string[];
  }[];
  bom: {
    variant: string | null;
    revision: string | null;
    reason: string | null;
    versions: string[];
    variants: string[];
  };
  edaManifest: Record<string, unknown> | null;
  hea: HeaStatus;
  findings: Finding[];
};

const ADAPTERS = new Set(['easyeda-mcp', 'kicad', 'skidl', 'import-only']);
const GIT_POLICIES = new Set<GitPolicy>(['track', 'ignore', 'manifest_only']);
const LOCK_STATUSES = new Set(['draft', 'locked', 'stale']);
const BENCH_RESULTS = new Set(['pass', 'fail', 'skip']);

const FULL_PROJECT_DIRS = [
  'spec',
  'circuits',
  'datasheets',
  'decisions',
  'events',
  'eda',
  'locks',
  'orders',
  'pcb/versions',
  'reports',
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

const readText = (path: string): string | null => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
};

const parseYamlObject = (
  path: string,
  ref: string,
  codePrefix: string,
  findings: Finding[],
): Record<string, unknown> | null => {
  const text = readText(path);
  if (text === null) return null;
  try {
    const parsed: unknown = parseYaml(text);
    if (!isRecord(parsed)) {
      findings.push({
        code: `${codePrefix}_INVALID`,
        severity: 'error',
        ref,
        message: 'YAML root must be a mapping/object',
      });
      return null;
    }
    return parsed;
  } catch (error) {
    findings.push({
      code: `${codePrefix}_PARSE`,
      severity: 'error',
      ref,
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
};

export const validateManifest = (projectDir: string, findings: Finding[]): HwbManifest | null => {
  const path = join(projectDir, 'hwb.yaml');
  const raw = parseYamlObject(path, 'hwb.yaml', 'HWB_MANIFEST', findings);
  if (raw === null) {
    if (!existsSync(path)) {
      findings.push({
        code: 'HWB_MANIFEST_MISSING',
        severity: 'error',
        ref: 'hwb.yaml',
        message: 'hwb.yaml is required at the project root',
        next_action: 'Copy docs/conventions/templates/project/hwb.yaml or run `hwb project new <dir>`',
      });
    }
    return null;
  }

  const requireString = (value: unknown, ref: string): string | null => {
    if (isNonEmptyString(value)) return value;
    findings.push({
      code: 'HWB_MANIFEST_FIELD',
      severity: 'error',
      ref: 'hwb.yaml',
      message: `${ref} must be a non-empty string`,
      next_action: `Set ${ref} in hwb.yaml`,
    });
    return null;
  };

  const name = requireString(raw.name, 'name');
  const modeValue = raw.mode;
  let mode: ProjectMode | null = null;
  if (modeValue === 'full' || modeValue === 'desk') mode = modeValue;
  else {
    findings.push({
      code: 'HWB_MANIFEST_FIELD',
      severity: 'error',
      ref: 'hwb.yaml',
      message: 'mode must be `full` or `desk`',
      actual: String(modeValue),
      next_action: 'Set mode: full (default) or mode: desk',
    });
  }

  const adaptersRaw = isRecord(raw.adapters) ? raw.adapters : null;
  if (adaptersRaw === null) {
    findings.push({
      code: 'HWB_MANIFEST_FIELD',
      severity: 'error',
      ref: 'hwb.yaml',
      message: 'adapters.schematic and adapters.pcb are required',
    });
  }

  let buildMedium: ProjectBuildMedium | undefined;
  if (raw.build_medium !== undefined) {
    if (isProjectBuildMedium(raw.build_medium)) buildMedium = raw.build_medium;
    else {
      findings.push({
        code: 'HWB_BUILD_MEDIUM_INVALID',
        severity: 'error',
        ref: 'hwb.yaml',
        message: `build_medium must be one of: ${PROJECT_BUILD_MEDIA.join(', ')}`,
        actual: String(raw.build_medium),
        next_action: 'Set build_medium to breadboard | perfboard | pcb (or remove it)',
      });
    }
  }
  let deskMode: DeskMode | undefined;
  if (raw.desk !== undefined) {
    if (isDeskMode(raw.desk)) deskMode = raw.desk;
    else {
      findings.push({
        code: 'HWB_DESK_MODE_INVALID',
        severity: 'error',
        ref: 'hwb.yaml',
        message: `desk must be one of: ${DESK_MODES.join(', ')}`,
        actual: String(raw.desk),
        next_action: 'Set desk to auto (desk on) or skip (PCB-only) — or remove it',
      });
    }
  }
  let assembly: AssemblyConfig | undefined;
  if (raw.assembly !== undefined) {
    if (!isRecord(raw.assembly)) {
      findings.push({
        code: 'HWB_ASSEMBLY_INVALID',
        severity: 'error',
        ref: 'hwb.yaml#assembly',
        message: 'assembly must be a mapping/object with optional smd and breakouts',
        actual: JSON.stringify(raw.assembly),
      });
    } else {
      const rawAssembly = raw.assembly;
      if (rawAssembly.smd !== undefined && !isAssemblySmd(rawAssembly.smd)) {
        findings.push({
          code: 'HWB_ASSEMBLY_SMD_INVALID',
          severity: 'error',
          ref: 'hwb.yaml#assembly.smd',
          message: `assembly.smd must be one of: ${ASSEMBLY_SMD_MODES.join(', ')}`,
          actual: String(rawAssembly.smd),
          next_action: 'Use direct | breakout | mixed or remove it',
        });
      }
      if (
        rawAssembly.breakouts !== undefined &&
        (!Array.isArray(rawAssembly.breakouts) || !rawAssembly.breakouts.every((item) => isNonEmptyString(item)))
      ) {
        findings.push({
          code: 'HWB_ASSEMBLY_BREAKOUTS_INVALID',
          severity: 'error',
          ref: 'hwb.yaml#assembly.breakouts',
          message: 'assembly.breakouts must be a list of module ids',
          actual: JSON.stringify(rawAssembly.breakouts),
          next_action: 'List module ids recorded under modules/<id>.yaml',
        });
      }
      const normalized = normalizeAssemblyConfig(rawAssembly);
      if (Object.keys(normalized).length > 0) assembly = normalized;
    }
  }
  const checkAdapter = (key: 'schematic' | 'pcb'): string | null => {
    const value = adaptersRaw?.[key];
    if (typeof value === 'string' && ADAPTERS.has(value)) return value;
    findings.push({
      code: 'HWB_ADAPTER_INVALID',
      severity: 'error',
      ref: 'hwb.yaml',
      message: `adapters.${key} must be one of: ${[...ADAPTERS].join(', ')}`,
      actual: String(value),
      next_action: `Set adapters.${key} in hwb.yaml`,
    });
    return null;
  };
  const schematic = checkAdapter('schematic');
  const pcb = checkAdapter('pcb');

  const visualizerRaw = isRecord(raw.visualizer) ? raw.visualizer : null;
  const visualizerRepo = requireString(visualizerRaw?.repo, 'visualizer.repo');
  const circuitsDir = requireString(visualizerRaw?.circuits_dir, 'visualizer.circuits_dir');

  let eda: HwbManifest['eda'];
  if (isRecord(raw.eda)) {
    const projectDirValue = requireString(raw.eda.project_dir, 'eda.project_dir');
    const policyValue = raw.eda.git_policy;
    if (typeof policyValue !== 'string' || !GIT_POLICIES.has(policyValue as GitPolicy)) {
      findings.push({
        code: 'HWB_EDA_POLICY_INVALID',
        severity: 'error',
        ref: 'hwb.yaml',
        message: `eda.git_policy must be one of: ${[...GIT_POLICIES].join(', ')}`,
        actual: String(policyValue),
        next_action: 'Set eda.git_policy in hwb.yaml (default: ignore)',
      });
    }
    if (projectDirValue !== null && typeof policyValue === 'string' && GIT_POLICIES.has(policyValue as GitPolicy)) {
      eda = { project_dir: projectDirValue, git_policy: policyValue as GitPolicy };
    }
  }

  let visualization: Partial<VisualizationConfig> | undefined;
  if (raw.visualization !== undefined) {
    const checked = validateVisualizationBlock(raw.visualization);
    for (const issue of checked.issues) findings.push(issue);
    visualization = checked.config;
  }

  if (
    name === null ||
    mode === null ||
    schematic === null ||
    pcb === null ||
    visualizerRepo === null ||
    circuitsDir === null
  ) {
    return null;
  }

  return {
    name,
    mode,
    ...(buildMedium !== undefined ? { build_medium: buildMedium } : {}),
    ...(deskMode !== undefined ? { desk: deskMode } : {}),
    ...(assembly !== undefined ? { assembly } : {}),
    adapters: { schematic, pcb },
    visualizer: { repo: visualizerRepo, circuits_dir: circuitsDir },
    ...(eda !== undefined ? { eda } : {}),
    ...(visualization !== undefined ? { visualization } : {}),
  };
};

type JsonlStream = {
  path: string;
  required: string[];
  validate: (record: Record<string, unknown>, ref: string, findings: Finding[]) => void;
};

const BY_VALUES = new Set(['human', 'agent', 'tool']);
const JSONL_COMMON_NONEMPTY = ['kind'] as const;

const pushJsonlType = (ref: string, key: string, expected: string, actual: unknown, findings: Finding[]): void => {
  findings.push({
    code: 'JSONL_FIELD_TYPE',
    severity: 'error',
    ref,
    message: `Field \`${key}\` must be ${expected}`,
    actual: JSON.stringify(actual),
    next_action: 'See docs/conventions/schemas/jsonl-events.schema.json',
  });
};

const pushJsonlValue = (ref: string, message: string, actual: unknown, findings: Finding[]): void => {
  findings.push({
    code: 'JSONL_FIELD_VALUE',
    severity: 'error',
    ref,
    message,
    actual: typeof actual === 'string' ? actual : JSON.stringify(actual),
  });
};

const checkJsonlCommon = (record: Record<string, unknown>, ref: string, findings: Finding[]): void => {
  for (const key of JSONL_COMMON_NONEMPTY) {
    if (record[key] !== undefined && !isNonEmptyString(record[key])) {
      pushJsonlType(ref, key, 'a non-empty string', record[key], findings);
    }
  }
  if (record.ts !== undefined) {
    if (record.ts === null || parseStrictIsoTimestamp(record.ts) === null) {
      findings.push({
        code: 'JSONL_TS_FORMAT',
        severity: 'error',
        ref,
        message: '`ts` must be a strict ISO-8601 timestamp (e.g. 2026-12-19T00:49:00Z)',
        actual: String(record.ts),
        next_action: 'Use YYYY-MM-DDTHH:MM:SSZ (UTC) or an explicit offset',
      });
    }
  }
  if (record.scene !== undefined) {
    if (record.scene === null || typeof record.scene !== 'number' || !Number.isInteger(record.scene)) {
      pushJsonlType(ref, 'scene', 'an integer 1..7', record.scene, findings);
    } else if (record.scene < 1 || record.scene > 7) {
      pushJsonlValue(ref, '`scene` must be an integer between 1 and 7', record.scene, findings);
    }
  }
  if (record.by !== undefined) {
    if (typeof record.by !== 'string' || !BY_VALUES.has(record.by)) {
      pushJsonlValue(ref, '`by` must be one of: human, agent, tool', record.by, findings);
    }
  }
  if (record.actor !== undefined && !isNonEmptyString(record.actor)) {
    pushJsonlType(ref, 'actor', 'a non-empty string', record.actor, findings);
  }
  if (record.seeded !== undefined) {
    if (typeof record.seeded !== 'boolean') {
      pushJsonlType(ref, 'seeded', 'a boolean', record.seeded, findings);
    }
  }
};

const checkStringField = (record: Record<string, unknown>, key: string, ref: string, findings: Finding[]): void => {
  if (record[key] !== undefined && !isNonEmptyString(record[key])) {
    pushJsonlType(ref, key, 'a non-empty string', record[key], findings);
  }
};

const checkStringArrayField = (
  record: Record<string, unknown>,
  key: string,
  ref: string,
  findings: Finding[],
): void => {
  const value = record[key];
  if (value === undefined) return;
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    pushJsonlType(ref, key, 'an array of strings', value, findings);
  }
};

const checkObjectField = (record: Record<string, unknown>, key: string, ref: string, findings: Finding[]): void => {
  const value = record[key];
  if (value === undefined) return;
  if (!isRecord(value)) pushJsonlType(ref, key, 'an object', value, findings);
};

const checkBooleanField = (record: Record<string, unknown>, key: string, ref: string, findings: Finding[]): void => {
  const value = record[key];
  if (value === undefined) return;
  if (typeof value !== 'boolean') pushJsonlType(ref, key, 'a boolean', value, findings);
};

const checkResultEnum = (record: Record<string, unknown>, ref: string, findings: Finding[]): void => {
  if (record.result === undefined || record.result === null) return;
  if (typeof record.result !== 'string') {
    pushJsonlType(ref, 'result', 'one of pass | fail | skip', record.result, findings);
    return;
  }
  if (!BENCH_RESULTS.has(record.result)) {
    pushJsonlValue(ref, `result must be one of: ${[...BENCH_RESULTS].join(', ')}`, record.result, findings);
  }
};

const JSONL_STREAMS: JsonlStream[] = [
  {
    path: 'decisions/log.jsonl',
    required: ['ts', 'kind', 'topic', 'decision'],
    validate: (record, ref, findings) => {
      checkJsonlCommon(record, ref, findings);
      checkStringField(record, 'topic', ref, findings);
      checkStringField(record, 'decision', ref, findings);
      checkStringArrayField(record, 'rejected', ref, findings);
      checkStringArrayField(record, 'refs', ref, findings);
    },
  },
  {
    path: 'events/tool.jsonl',
    required: ['ts', 'kind', 'tool'],
    validate: (record, ref, findings) => {
      checkJsonlCommon(record, ref, findings);
      checkStringField(record, 'tool', ref, findings);
      checkObjectField(record, 'inputs', ref, findings);
      checkObjectField(record, 'outputs', ref, findings);
      if (record.exit !== undefined && record.exit !== null) {
        if (typeof record.exit !== 'number' || !Number.isInteger(record.exit)) {
          pushJsonlType(ref, 'exit', 'an integer', record.exit, findings);
        }
      }
      if (record.duration_ms !== undefined && record.duration_ms !== null) {
        if (typeof record.duration_ms !== 'number' || !Number.isFinite(record.duration_ms)) {
          pushJsonlType(ref, 'duration_ms', 'a number', record.duration_ms, findings);
        }
      }
      checkStringField(record, 'note', ref, findings);
    },
  },
  {
    path: 'events/session.jsonl',
    required: ['ts', 'kind', 'body'],
    validate: (record, ref, findings) => {
      checkJsonlCommon(record, ref, findings);
      checkStringField(record, 'body', ref, findings);
      checkBooleanField(record, 'needs_you', ref, findings);
      checkBooleanField(record, 'resolved', ref, findings);
    },
  },
  {
    path: 'events/bench.jsonl',
    required: ['ts', 'kind', 'step', 'result'],
    validate: (record, ref, findings) => {
      checkJsonlCommon(record, ref, findings);
      if (record.step !== undefined && record.step !== null) {
        const validStep =
          (typeof record.step === 'number' && Number.isInteger(record.step)) ||
          (typeof record.step === 'string' && record.step.trim().length > 0);
        if (!validStep) pushJsonlType(ref, 'step', 'an integer or non-empty string', record.step, findings);
      }
      checkResultEnum(record, ref, findings);
      checkObjectField(record, 'measurement', ref, findings);
      checkStringField(record, 'note', ref, findings);
      checkStringArrayField(record, 'selection', ref, findings);
    },
  },
  {
    path: 'events/locks.jsonl',
    required: ['ts', 'kind', 'ref', 'mpn', 'locked', 'by'],
    validate: (record, ref, findings) => {
      checkJsonlCommon(record, ref, findings);
      if (record.kind !== undefined && record.kind !== null) {
        if (typeof record.kind !== 'string') {
          pushJsonlType(ref, 'kind', 'one of lock | unlock', record.kind, findings);
        } else if (record.kind !== 'lock' && record.kind !== 'unlock') {
          pushJsonlValue(ref, 'kind must be one of: lock, unlock', record.kind, findings);
        }
      }
      checkStringField(record, 'ref', ref, findings);
      checkStringField(record, 'mpn', ref, findings);
      if (record.locked !== undefined && typeof record.locked !== 'boolean') {
        pushJsonlType(ref, 'locked', 'a boolean', record.locked, findings);
      }
      if (record.by !== undefined && record.by !== 'human') {
        pushJsonlValue(ref, '`by` must be "human" for lock events', record.by, findings);
      }
      if (
        typeof record.locked === 'boolean' &&
        (record.kind === 'lock' || record.kind === 'unlock') &&
        record.locked !== (record.kind === 'lock')
      ) {
        pushJsonlValue(ref, '`locked` must be true for kind: lock and false for kind: unlock', record.locked, findings);
      }
      for (const key of ['pinout_sha256', 'evidence_sha256'] as const) {
        if (record[key] === undefined || record[key] === null) continue;
        const value = record[key];
        if (typeof value !== 'string' || !/^[0-9a-f]{64}$/i.test(value)) {
          pushJsonlType(ref, key, 'a 64-character hex sha256 digest', value, findings);
        }
      }
      checkStringField(record, 'reason', ref, findings);
      checkStringField(record, 'note', ref, findings);
    },
  },
];

const validateJsonl = (projectDir: string, stream: JsonlStream, findings: Finding[]): void => {
  const text = readText(join(projectDir, stream.path));
  if (text === null) return;
  const lines = text.split(/\r?\n/);
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed.length === 0) return;
    const ref = `${stream.path}:${index + 1}`;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (error) {
      findings.push({
        code: 'JSONL_PARSE',
        severity: 'error',
        ref,
        message: error instanceof Error ? error.message : String(error),
        next_action: 'One JSON object per line, valid JSON, no trailing commas',
      });
      return;
    }
    if (!isRecord(parsed)) {
      findings.push({
        code: 'JSONL_NOT_OBJECT',
        severity: 'error',
        ref,
        message: 'Each JSONL line must be a JSON object',
      });
      return;
    }
    for (const key of stream.required) {
      if (!(key in parsed) || parsed[key] === null || parsed[key] === '') {
        findings.push({
          code: 'JSONL_FIELD_MISSING',
          severity: 'error',
          ref,
          message: `Missing required field \`${key}\` for ${stream.path}`,
          expected: stream.required.join(', '),
          actual: Object.keys(parsed).join(', ') || '(empty)',
          next_action: `Add \`${key}\` (see docs/conventions/jsonl-events.md)`,
        });
      }
    }
    stream.validate(parsed, ref, findings);
  });
};

type CircuitPartUse = {
  circuit: string;
  spec: Record<string, unknown>;
  usedPins: Set<string>;
  allPinsUnconnected: boolean;
};

const sortPins = (pins: Iterable<string>): string[] =>
  [...pins].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

const normalizeMpn = (value: string): string => value.trim().toUpperCase();

const normalizePackage = (value: string): string =>
  value
    .trim()
    .toUpperCase()
    .replace(/[\s_-]+/g, '');

const KNOWN_DIP_PACKAGES: ReadonlyMap<string, string> = new Map(
  PART_LIST.flatMap((def) => {
    if (def.kind !== 'dip') return [];
    const pkg = `DIP-${def.pins}`;
    return [def.id, def.title, def.label].map((name) => [normalizeMpn(name), pkg] as const);
  }),
);

const deriveCircuitPackage = (spec: Record<string, unknown>): string | null => {
  if (isNonEmptyString(spec.package)) return spec.package.trim();
  if (typeof spec.type === 'string') {
    if (spec.type === 'dip') {
      if (typeof spec.pins === 'number' && Number.isFinite(spec.pins)) {
        return `DIP-${spec.pins}`;
      }
      if (isNonEmptyString(spec.part)) {
        const known = KNOWN_DIP_PACKAGES.get(normalizeMpn(spec.part));
        if (known !== undefined) return known;
      }
    }
    const dipMatch = /^dip-(\d+)$/i.exec(spec.type);
    if (dipMatch !== null) return `DIP-${dipMatch[1]}`;
  }
  return null;
};

const isDipCircuitPart = (spec: Record<string, unknown>): boolean =>
  typeof spec.type === 'string' && (spec.type === 'dip' || /^dip-\d+$/i.test(spec.type));

const isRelativePathInsideProject = (root: string, candidate: string): boolean => {
  if (candidate.includes('\0') || isAbsolute(candidate)) return false;
  const abs = resolve(root, candidate);
  return isContainedPath(root, abs);
};

const reportCircuitParse = (
  circuit: string,
  error: unknown,
  findings: Finding[] | null,
  reported: Set<string> | null,
): void => {
  if (findings === null) return;
  if (reported !== null) {
    if (reported.has(circuit)) return;
    reported.add(circuit);
  }
  findings.push({
    code: 'CIRCUIT_YAML_PARSE',
    severity: 'error',
    ref: circuit,
    message: `Circuit YAML parse error: ${error instanceof Error ? error.message : String(error)}`,
    next_action: 'Fix the YAML syntax and re-run `hwb validate`',
  });
};

const collectCircuitParts = (
  projectDir: string,
  findings: Finding[] | null = null,
  reported: Set<string> | null = null,
): Map<string, CircuitPartUse[]> | null => {
  const circuitsDir = join(projectDir, 'circuits');
  if (!existsSync(circuitsDir)) return null;
  const uses = new Map<string, CircuitPartUse[]>();
  let sawParts = false;
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
        continue;
      }
      if (!entry.name.endsWith('.yaml') || entry.name === 'library.yaml') continue;
      const circuit = relative(projectDir, abs).split('\\').join('/');
      try {
        const parsed: unknown = parseYaml(readFileSync(abs, 'utf8'));
        if (!isRecord(parsed) || !isRecord(parsed.parts)) continue;
        if (Object.keys(parsed.parts).length > 0) sawParts = true;
        const nets = isRecord(parsed.nets) ? parsed.nets : {};
        const unconnected = Array.isArray(parsed.unconnected) ? parsed.unconnected : [];
        for (const [partRef, rawSpec] of Object.entries(parsed.parts)) {
          const spec = isRecord(rawSpec) ? rawSpec : {};
          const usedPins = new Set<string>();
          let allPinsUnconnected = false;
          const prefix = `${partRef}.`;
          for (const pins of Object.values(nets)) {
            if (!Array.isArray(pins)) continue;
            for (const pin of pins) {
              if (typeof pin === 'string' && pin.startsWith(prefix)) {
                usedPins.add(pin.slice(prefix.length));
              }
            }
          }
          for (const entry of unconnected) {
            if (typeof entry !== 'string') continue;
            if (entry === `${partRef}.*`) {
              allPinsUnconnected = true;
            } else if (entry.startsWith(prefix)) {
              usedPins.add(entry.slice(prefix.length));
            }
          }
          const list = uses.get(partRef) ?? [];
          list.push({ circuit, spec, usedPins, allPinsUnconnected });
          uses.set(partRef, list);
        }
      } catch (error) {
        reportCircuitParse(circuit, error, findings, reported);
      }
    }
  };
  walk(circuitsDir);
  return sawParts ? uses : null;
};

const LOCK_EVIDENCE_SIDECAR_PATTERN = /^datasheets\/[^/\\]+\.sha256\.json$/;

const validateEvidenceSidecar = (
  projectDir: string,
  relPath: string,
  absPath: string,
  lock: Record<string, unknown>,
  entry: Record<string, unknown>,
  entryRef: string,
  findings: Finding[],
): Record<string, unknown> | null => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(absPath, 'utf8'));
  } catch (error) {
    findings.push({
      code: 'LOCK_EVIDENCE_SIDECAR',
      severity: 'error',
      ref: entryRef,
      message: `Evidence sidecar is not valid JSON (${relPath}): ${error instanceof Error ? error.message : String(error)}`,
      next_action: 'Write a datasheet sidecar with JSON, or re-run `hwb datasheet fetch`',
    });
    return null;
  }
  if (!isRecord(parsed)) {
    findings.push({
      code: 'LOCK_EVIDENCE_SIDECAR',
      severity: 'error',
      ref: entryRef,
      message: `Evidence sidecar must be a JSON object (${relPath})`,
    });
    return null;
  }
  const requiredFields = ['mpn', 'file', 'sha256', 'source', 'fetched_at'] as const;
  for (const key of requiredFields) {
    if (!isNonEmptyString(parsed[key])) {
      findings.push({
        code: 'LOCK_EVIDENCE_SIDECAR_FIELD',
        severity: 'error',
        ref: entryRef,
        message: `Evidence sidecar ${relPath} requires non-empty \`${key}\``,
      });
    }
  }
  if (
    parsed.bytes === undefined ||
    typeof parsed.bytes !== 'number' ||
    !Number.isInteger(parsed.bytes) ||
    parsed.bytes < 0
  ) {
    findings.push({
      code: 'LOCK_EVIDENCE_SIDECAR_FIELD',
      severity: 'error',
      ref: entryRef,
      message: `Evidence sidecar ${relPath} requires non-negative integer \`bytes\``,
      actual: String(parsed.bytes),
    });
  }
  if (isNonEmptyString(parsed.sha256) && !/^[0-9a-f]{64}$/i.test(parsed.sha256)) {
    findings.push({
      code: 'LOCK_EVIDENCE_SIDECAR_FIELD',
      severity: 'error',
      ref: entryRef,
      message: `Evidence sidecar ${relPath} \`sha256\` must be a 64-character hex digest`,
      actual: parsed.sha256,
    });
  }
  if (isNonEmptyString(parsed.fetched_at) && parseStrictIsoTimestamp(parsed.fetched_at) === null) {
    findings.push({
      code: 'LOCK_EVIDENCE_SIDECAR_FIELD',
      severity: 'error',
      ref: entryRef,
      message: `Evidence sidecar ${relPath} \`fetched_at\` must be a strict ISO-8601 timestamp`,
      actual: parsed.fetched_at,
    });
  }
  if (isNonEmptyString(parsed.file) && !isRelativePathInsideProject(projectDir, parsed.file)) {
    findings.push({
      code: 'LOCK_EVIDENCE_SIDECAR_FIELD',
      severity: 'error',
      ref: entryRef,
      message: `Evidence sidecar ${relPath} \`file\` must stay inside the project`,
      actual: parsed.file,
    });
  }

  const sidecarMpn = isNonEmptyString(parsed.mpn) ? parsed.mpn : null;
  const lockMpn = isNonEmptyString(lock.mpn) ? lock.mpn : null;
  const evidenceMpn = isNonEmptyString(entry.mpn) ? entry.mpn : null;
  if (sidecarMpn !== null && lockMpn !== null && normalizeMpn(sidecarMpn) !== normalizeMpn(lockMpn)) {
    findings.push({
      code: 'LOCK_EVIDENCE_MPN_MISMATCH',
      severity: 'error',
      ref: entryRef,
      message: `Evidence sidecar MPN ${sidecarMpn} does not match lock mpn ${lockMpn}`,
      expected: lockMpn,
      actual: sidecarMpn,
      next_action: 'Point the lock at the sidecar for its own MPN',
    });
  }
  if (sidecarMpn !== null && evidenceMpn !== null && normalizeMpn(sidecarMpn) !== normalizeMpn(evidenceMpn)) {
    findings.push({
      code: 'LOCK_EVIDENCE_MPN_MISMATCH',
      severity: 'error',
      ref: entryRef,
      message: `Evidence sidecar MPN ${sidecarMpn} does not match evidence mpn ${evidenceMpn}`,
      expected: evidenceMpn,
      actual: sidecarMpn,
      next_action: 'Align the evidence mpn with the datasheet sidecar',
    });
  }
  return parsed;
};

const parseEvidencePage = (value: unknown): number | null => {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= 1 ? value : null;
  }
  if (typeof value === 'string') {
    const match = /^\s*(?:p(?:age)?\.?\s*)?(\d+)\s*$/i.exec(value);
    if (!match) return null;
    const page = Number(match[1]);
    return Number.isInteger(page) && page >= 1 ? page : null;
  }
  return null;
};

const validateEvidenceQuote = (
  projectDir: string,
  lock: Record<string, unknown>,
  entry: Record<string, unknown>,
  entryRef: string,
  sidecar: Record<string, unknown> | null,
  findings: Finding[],
): void => {
  const hasQuote = entry.quote !== undefined && entry.quote !== null;
  const hasPageHash = entry.pdf_page_text_sha256 !== undefined && entry.pdf_page_text_sha256 !== null;
  if (!hasQuote && !hasPageHash) return;
  const page = parseEvidencePage(entry.page);
  if (page === null) {
    findings.push({
      code: 'LOCK_EVIDENCE_QUOTE_UNVERIFIED',
      severity: 'warning',
      ref: entryRef,
      message: 'Cannot verify evidence quote/page hash without a numeric `page`',
      expected: 'numeric page on the evidence entry',
      actual: String(entry.page ?? '(missing)'),
      next_action: 'Add a numeric `page` to the evidence entry or remove quote/pdf_page_text_sha256',
    });
    return;
  }
  let pdfRel: string | null = null;
  if (sidecar !== null && isNonEmptyString(sidecar.file) && isRelativePathInsideProject(projectDir, sidecar.file)) {
    pdfRel = sidecar.file;
  } else if (isNonEmptyString(lock.mpn) && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(lock.mpn.trim())) {
    const candidate = `datasheets/${lock.mpn.trim()}.pdf`;
    if (existsSync(resolve(projectDir, candidate))) pdfRel = candidate;
  }
  if (pdfRel === null) {
    findings.push({
      code: 'LOCK_EVIDENCE_QUOTE_UNVERIFIED',
      severity: 'warning',
      ref: entryRef,
      message: `Cannot verify evidence quote/page hash for page ${page}: datasheet PDF path unavailable`,
      expected: 'evidence sha256_file sidecar pointing at a datasheet PDF inside the project',
      actual: '(no PDF path)',
      next_action: 'Reference datasheets/<MPN>.sha256.json in the evidence entry and keep the PDF on disk',
    });
    return;
  }
  const pdfAbs = resolve(projectDir, pdfRel);
  if (!isContainedPath(projectDir, pdfAbs)) {
    findings.push({
      code: 'LOCK_EVIDENCE_QUOTE_UNVERIFIED',
      severity: 'warning',
      ref: entryRef,
      message: `Cannot verify evidence quote/page hash: PDF path escapes project (${pdfRel})`,
      actual: pdfRel,
      next_action: 'Point evidence sha256_file at a datasheet sidecar inside the project',
    });
    return;
  }
  const result = readPdfPageText(pdfAbs, page);
  if (!result.ok) {
    findings.push({
      code: 'LOCK_EVIDENCE_QUOTE_UNVERIFIED',
      severity: 'warning',
      ref: entryRef,
      message: `Cannot verify evidence quote/page hash on page ${page} of ${pdfRel}: ${result.message}`,
      expected: `pdftotext -layout -f ${page} -l ${page} ${pdfRel} -`,
      actual: result.code,
      next_action:
        'Install poppler-utils (pdftotext) and keep the datasheet PDF on disk, or remove quote/pdf_page_text_sha256 from the evidence entry',
    });
    return;
  }
  if (hasQuote && isNonEmptyString(entry.quote) && !quoteMatchesPageText(entry.quote, result.text)) {
    findings.push({
      code: 'LOCK_EVIDENCE_QUOTE_MISMATCH',
      severity: 'error',
      ref: entryRef,
      message: `Evidence quote not found on page ${page} of ${pdfRel} (whitespace/case-normalized substring check)`,
      expected: `quote present on page ${page}`,
      actual: entry.quote.length > 160 ? `${entry.quote.slice(0, 157)}...` : entry.quote,
      next_action: `Fix the quote/page citation or re-extract page ${page} with \`pdftotext -layout -f ${page} -l ${page} ${pdfRel} -\``,
    });
  }
  if (hasPageHash && typeof entry.pdf_page_text_sha256 === 'string') {
    const expected = pdfPageTextSha256(result.text);
    const actual = entry.pdf_page_text_sha256.trim().toLowerCase();
    if (actual !== expected) {
      findings.push({
        code: 'LOCK_EVIDENCE_PAGE_HASH_MISMATCH',
        severity: 'error',
        ref: entryRef,
        message: `Evidence pdf_page_text_sha256 differs from canonical page ${page} text of ${pdfRel}`,
        expected,
        actual: entry.pdf_page_text_sha256,
        next_action: `Recompute pdf_page_text_sha256 from \`pdftotext -layout -f ${page} -l ${page} ${pdfRel} -\` (trim/collapse whitespace per line, drop empty lines, join with \\n)`,
      });
    }
  }
};

const validateLocks = (
  projectDir: string,
  findings: Finding[],
  reportedCircuits: Set<string> = new Set(),
  strict = false,
): void => {
  const dir = join(projectDir, 'locks');
  if (!existsSync(dir)) return;
  const circuitParts = collectCircuitParts(projectDir, findings, reportedCircuits);
  const files = readdirSync(dir).filter((name) => name.endsWith('.yaml') && !name.startsWith('_'));
  for (const file of files) {
    const ref = `locks/${file}`;
    const lock = parseYamlObject(join(dir, file), ref, 'LOCK', findings);
    if (lock === null) continue;
    for (const key of ['ref', 'mpn', 'status']) {
      if (!isNonEmptyString(lock[key])) {
        findings.push({
          code: 'LOCK_FIELD_MISSING',
          severity: 'error',
          ref,
          message: `Lock requires \`${key}\``,
          next_action: 'See docs/conventions/locks.md',
        });
      }
    }
    if (typeof lock.status === 'string' && !LOCK_STATUSES.has(lock.status)) {
      findings.push({
        code: 'LOCK_STATUS_INVALID',
        severity: 'error',
        ref,
        message: `status must be one of: ${[...LOCK_STATUSES].join(', ')}`,
        actual: lock.status,
      });
    }
    if (strict && lock.status === 'draft') {
      findings.push({
        code: 'LOCK_NOT_LOCKED',
        severity: 'error',
        ref,
        message: 'Strict gate: lock is still draft — a human must lock it before validation passes',
        actual: 'draft',
        next_action: 'Human reviews the datasheet and locks the pinout in the workspace lock UI',
      });
    }
    if (!isRecord(lock.pinout)) {
      findings.push({
        code: 'LOCK_FIELD_MISSING',
        severity: 'error',
        ref,
        message: 'Lock requires a `pinout` mapping',
      });
    } else if (lock.status === 'locked' && Object.keys(lock.pinout).length === 0) {
      findings.push({
        code: 'LOCK_PINOUT_EMPTY',
        severity: 'error',
        ref,
        message: 'A locked component needs at least one pinout entry',
      });
    }
    if (!Array.isArray(lock.evidence)) {
      findings.push({
        code: 'LOCK_FIELD_MISSING',
        severity: 'error',
        ref,
        message: 'Lock requires an `evidence` list',
      });
    } else {
      if (lock.status === 'locked' && lock.evidence.length === 0) {
        findings.push({
          code: 'LOCK_EVIDENCE_EMPTY',
          severity: 'error',
          ref,
          message: 'A locked component needs at least one evidence entry',
        });
      }
      lock.evidence.forEach((entry, index) => {
        const entryRef = `${ref}#evidence[${index}]`;
        if (!isRecord(entry)) {
          findings.push({
            code: 'LOCK_EVIDENCE_INVALID',
            severity: 'error',
            ref: entryRef,
            message: 'Lock evidence entry must be a mapping/object',
          });
          return;
        }
        if (!isNonEmptyString(entry.type)) {
          findings.push({
            code: 'LOCK_EVIDENCE_FIELD',
            severity: 'error',
            ref: entryRef,
            message: 'Lock evidence entry requires non-empty `type`',
          });
        }
        if (entry.mpn !== undefined && !isNonEmptyString(entry.mpn)) {
          findings.push({
            code: 'LOCK_EVIDENCE_FIELD',
            severity: 'error',
            ref: entryRef,
            message: '`mpn` must be a non-empty string when present',
          });
        }
        if (entry.sha256 !== undefined && !isNonEmptyString(entry.sha256)) {
          findings.push({
            code: 'LOCK_EVIDENCE_FIELD',
            severity: 'error',
            ref: entryRef,
            message: '`sha256` must be a non-empty string when present',
          });
        }
        if (entry.quote !== undefined && !isNonEmptyString(entry.quote)) {
          findings.push({
            code: 'LOCK_EVIDENCE_FIELD',
            severity: 'error',
            ref: entryRef,
            message: '`quote` must be a non-empty string when present',
          });
        }
        if (entry.pdf_page_text_sha256 !== undefined && !isNonEmptyString(entry.pdf_page_text_sha256)) {
          findings.push({
            code: 'LOCK_EVIDENCE_FIELD',
            severity: 'error',
            ref: entryRef,
            message: '`pdf_page_text_sha256` must be a non-empty string when present',
          });
        }
        let sidecarRecord: Record<string, unknown> | null = null;
        if (entry.sha256_file !== undefined) {
          if (!isNonEmptyString(entry.sha256_file)) {
            findings.push({
              code: 'LOCK_EVIDENCE_FIELD',
              severity: 'error',
              ref: entryRef,
              message: '`sha256_file` must be a non-empty relative path',
            });
          } else {
            const rawPath = entry.sha256_file;
            const abs = resolve(projectDir, rawPath);
            if (!LOCK_EVIDENCE_SIDECAR_PATTERN.test(rawPath) || !isContainedPath(projectDir, abs)) {
              findings.push({
                code: 'LOCK_EVIDENCE_PATH',
                severity: 'error',
                ref: entryRef,
                message: '`sha256_file` must be a relative path matching datasheets/*.sha256.json inside the project',
                actual: rawPath,
                next_action: 'Reference `datasheets/<MPN>.sha256.json` from the evidence entry',
              });
            } else if (!existsSync(abs) || !statSync(abs).isFile()) {
              findings.push({
                code: 'LOCK_EVIDENCE_MISSING',
                severity: 'error',
                ref: entryRef,
                message: `Evidence datasheet sidecar is missing: ${rawPath}`,
                expected: rawPath,
                next_action: 'Run `hwb datasheet fetch` or fix the sidecar path',
              });
            } else {
              const sidecar = validateEvidenceSidecar(projectDir, rawPath, abs, lock, entry, entryRef, findings);
              sidecarRecord = sidecar;
              if (sidecar !== null && lock.status === 'locked') {
                if (!isNonEmptyString(entry.sha256)) {
                  findings.push({
                    code: 'LOCK_EVIDENCE_UNBOUND',
                    severity: 'warning',
                    ref: entryRef,
                    message:
                      'Locked evidence references a datasheet sidecar but lacks `sha256` digest binding to the sidecar',
                    expected: isNonEmptyString(sidecar.sha256) ? sidecar.sha256 : 'sha256 from sidecar',
                    actual: '(missing)',
                    next_action: `Add \`sha256: <sidecar sha256>\` to the evidence entry (see ${rawPath})`,
                  });
                } else if (
                  isNonEmptyString(sidecar.sha256) &&
                  entry.sha256.trim().toLowerCase() !== sidecar.sha256.trim().toLowerCase()
                ) {
                  findings.push({
                    code: 'LOCK_STALE_EVIDENCE',
                    severity: 'warning',
                    ref: entryRef,
                    message:
                      'Lock evidence digest differs from the datasheet sidecar — mark the lock stale for human re-lock',
                    expected: sidecar.sha256,
                    actual: entry.sha256,
                    next_action: 'Human reviews the datasheet evidence, then sets status: stale and re-locks',
                  });
                }
                const fetchedMs = parseStrictIsoTimestamp(sidecar.fetched_at);
                const lockedMs = parseStrictIsoTimestamp(lock.locked_at);
                if (fetchedMs === null) {
                  findings.push({
                    code: 'LOCK_STALE_DATASHEET',
                    severity: 'warning',
                    ref: entryRef,
                    message:
                      'Datasheet sidecar `fetched_at` is missing or not a strict ISO timestamp — freshness cannot be verified (failing closed)',
                    expected: `valid fetched_at <= ${String(lock.locked_at ?? '(missing locked_at)')}`,
                    actual: String(sidecar.fetched_at ?? '(missing)'),
                    next_action: 'Re-fetch the datasheet and have a human re-lock with valid timestamps',
                  });
                } else if (lockedMs === null) {
                  findings.push({
                    code: 'LOCK_STALE_DATASHEET',
                    severity: 'warning',
                    ref: entryRef,
                    message:
                      'Lock `locked_at` is missing or not a strict ISO timestamp — datasheet freshness cannot be verified (failing closed)',
                    expected: `valid locked_at >= ${String(sidecar.fetched_at)}`,
                    actual: String(lock.locked_at ?? '(missing)'),
                    next_action: 'Fix locked_at to a strict ISO timestamp and have a human re-lock',
                  });
                } else if (fetchedMs > lockedMs) {
                  findings.push({
                    code: 'LOCK_STALE_DATASHEET',
                    severity: 'warning',
                    ref: entryRef,
                    message:
                      'Datasheet sidecar was fetched after the lock timestamp — mark the lock stale for human re-lock',
                    expected: `fetched_at <= ${String(lock.locked_at)}`,
                    actual: String(sidecar.fetched_at),
                    next_action: 'Human reviews the refreshed datasheet, then sets status: stale and re-locks',
                  });
                }
              }
            }
          }
        } else if (lock.status === 'locked') {
          findings.push({
            code: 'LOCK_EVIDENCE_UNHASHED',
            severity: 'warning',
            ref: entryRef,
            message: 'Locked evidence has no `sha256_file` datasheet sidecar',
            next_action: 'Reference `datasheets/<MPN>.sha256.json` from the evidence entry',
          });
        }
        validateEvidenceQuote(projectDir, lock, entry, entryRef, sidecarRecord, findings);
      });
    }
    const expectedPinoutHash = pinoutSha256(isRecord(lock.pinout) ? lock.pinout : {});
    const expectedEvidenceHash = evidenceSha256(Array.isArray(lock.evidence) ? lock.evidence : []);
    const hasHashKey = (key: 'pinout_sha256' | 'evidence_sha256'): boolean =>
      Object.prototype.hasOwnProperty.call(lock, key) && lock[key] !== undefined && lock[key] !== null;
    if (hasHashKey('pinout_sha256')) {
      const rawHash = lock.pinout_sha256;
      const actual = typeof rawHash === 'string' ? rawHash.trim().toLowerCase() : String(rawHash);
      if (typeof rawHash !== 'string' || actual !== expectedPinoutHash) {
        findings.push({
          code: 'LOCK_PINOUT_HASH_MISMATCH',
          severity: 'error',
          ref,
          message: 'Lock `pinout_sha256` does not match the canonical pinout serialization',
          expected: expectedPinoutHash,
          actual: typeof rawHash === 'string' ? rawHash : String(rawHash),
          next_action:
            'Recompute pinout_sha256 from the lock pinout (sorted keys) or re-lock as a human; see docs/conventions/locks.md',
        });
      }
    }
    if (hasHashKey('evidence_sha256')) {
      const rawHash = lock.evidence_sha256;
      const actual = typeof rawHash === 'string' ? rawHash.trim().toLowerCase() : String(rawHash);
      if (typeof rawHash !== 'string' || actual !== expectedEvidenceHash) {
        findings.push({
          code: 'LOCK_EVIDENCE_HASH_MISMATCH',
          severity: 'error',
          ref,
          message: 'Lock `evidence_sha256` does not match the canonical evidence serialization',
          expected: expectedEvidenceHash,
          actual: typeof rawHash === 'string' ? rawHash : String(rawHash),
          next_action:
            'Recompute evidence_sha256 from the lock evidence entries or re-lock as a human; see docs/conventions/locks.md',
        });
      }
    }
    if (lock.status === 'locked') {
      const missingHashes: string[] = [];
      if (!isNonEmptyString(lock.pinout_sha256)) missingHashes.push('pinout_sha256');
      if (!isNonEmptyString(lock.evidence_sha256)) missingHashes.push('evidence_sha256');
      if (missingHashes.length > 0) {
        findings.push({
          code: 'LOCK_HASH_UNBOUND',
          severity: 'warning',
          ref,
          message: `Locked lock is missing content-addressed hash field(s): ${missingHashes.join(', ')}`,
          expected: `pinout_sha256: ${expectedPinoutHash}\nevidence_sha256: ${expectedEvidenceHash}`,
          actual: missingHashes.join(', '),
          next_action:
            'Re-lock as a human (the lock flow writes both hashes) or backfill the reported canonical hashes; see docs/conventions/locks.md',
        });
      }
    }
    if (isRecord(lock.pinout) && lock.status === 'locked') {
      for (const [pin, fn] of Object.entries(lock.pinout)) {
        if (!isNonEmptyString(fn)) {
          findings.push({
            code: 'LOCK_PINOUT_FIELD',
            severity: 'error',
            ref: `${ref}#pinout.${pin}`,
            message: 'Pinout entries must be non-empty strings',
          });
        }
      }
    }
    const uses = circuitParts !== null && isNonEmptyString(lock.ref) ? (circuitParts.get(lock.ref) ?? []) : [];
    if (circuitParts !== null && isNonEmptyString(lock.ref) && uses.length === 0) {
      findings.push({
        code: 'LOCK_REF_NOT_IN_CIRCUIT',
        severity: 'error',
        ref,
        message: `Lock ref ${lock.ref} does not appear in any circuits/**/*.yaml parts`,
        expected: lock.ref,
        actual: [...circuitParts.keys()].sort().join(', ') || '(no circuit parts)',
        next_action: 'Fix the lock ref or add the part to the circuit netlist',
      });
    }
    if (uses.length > 0) {
      if (isRecord(lock.pinout)) {
        const usedPins = new Set<string>();
        let allPinsUnconnected = false;
        for (const use of uses) {
          for (const pin of use.usedPins) usedPins.add(pin);
          if (use.allPinsUnconnected) allPinsUnconnected = true;
        }
        const lockPins = new Set(Object.keys(lock.pinout));
        const missing = sortPins([...usedPins].filter((pin) => !lockPins.has(pin)));
        if (missing.length > 0) {
          findings.push({
            code: 'LOCK_PINOUT_MISSING',
            severity: 'error',
            ref,
            message: `Lock pinout does not cover ${lock.ref} pin(s) used in circuit nets/unconnected`,
            expected: missing.join(', '),
            actual: `pinout keys: ${sortPins(lockPins).join(', ') || '(none)'}`,
            next_action:
              'Add the missing pin(s) to the lock from the datasheet pinout, or fix the circuit pin reference',
          });
        }
        if (!allPinsUnconnected) {
          const extra = sortPins([...lockPins].filter((pin) => !usedPins.has(pin)));
          if (extra.length > 0) {
            findings.push({
              code: 'LOCK_PINOUT_EXTRA',
              severity: 'error',
              ref,
              message: `Lock pinout has ${lock.ref} pin(s) not used in circuit nets or unconnected`,
              expected: sortPins(usedPins).join(', ') || '(no pins used)',
              actual: extra.join(', '),
              next_action: `Declare unused pins in \`unconnected\` (or \`${lock.ref}.*\`) or correct the lock pinout`,
            });
          }
        }
      }
      for (const use of uses) {
        const circuitMpn = isNonEmptyString(use.spec.mpn)
          ? use.spec.mpn.trim()
          : isNonEmptyString(use.spec.part)
            ? use.spec.part.trim()
            : null;
        if (circuitMpn !== null && isNonEmptyString(lock.mpn) && normalizeMpn(circuitMpn) !== normalizeMpn(lock.mpn)) {
          findings.push({
            code: 'LOCK_MPN_MISMATCH',
            severity: 'error',
            ref,
            message: `Lock mpn ${lock.mpn} does not match ${lock.ref} part in ${use.circuit}`,
            expected: lock.mpn,
            actual: circuitMpn,
            next_action: 'Align the lock mpn or the circuit part, or move the lock to the correct ref',
          });
        }
        if (isNonEmptyString(lock.package)) {
          const circuitPackage = deriveCircuitPackage(use.spec);
          if (circuitPackage !== null) {
            if (normalizePackage(circuitPackage) !== normalizePackage(lock.package)) {
              findings.push({
                code: 'LOCK_PACKAGE_MISMATCH',
                severity: 'error',
                ref,
                message: `Lock package ${lock.package} does not match ${lock.ref} package in ${use.circuit}`,
                expected: lock.package,
                actual: circuitPackage,
                next_action: 'Align the lock package or the circuit part package',
              });
            }
          } else if (lock.status === 'locked' && isDipCircuitPart(use.spec)) {
            findings.push({
              code: 'LOCK_PACKAGE_UNVERIFIED',
              severity: 'warning',
              ref,
              message: `Lock package ${lock.package} could not be verified for ${lock.ref} in ${use.circuit} (DIP part has no derivable package)`,
              expected: lock.package,
              actual: 'unknown (add `package`, `pins`, or use a known catalog part)',
              next_action:
                'Add `pins`/`package` to the circuit part or use a known catalog part so package mismatch can be checked',
            });
          }
        }
      }
    }
    if (lock.status === 'locked') {
      if (!isNonEmptyString(lock.locked_at)) {
        findings.push({
          code: 'LOCK_FIELD_MISSING',
          severity: 'error',
          ref,
          message: 'A locked component requires `locked_at`',
        });
      } else if (parseStrictIsoTimestamp(lock.locked_at) === null) {
        findings.push({
          code: 'LOCK_AT_FORMAT',
          severity: 'warning',
          ref,
          message: '`locked_at` must be a strict ISO-8601 timestamp (YYYY-MM-DDTHH:MM:SSZ)',
          actual: lock.locked_at,
        });
      }
      if (lock.locked_by !== 'human') {
        findings.push({
          code: 'LOCK_LOCKED_BY',
          severity: 'error',
          ref,
          message: 'Only a human can lock physical facts (`locked_by: human`)',
          actual: String(lock.locked_by),
        });
      }
    }
  }
};

const validateCircuitNetlists = (
  projectDir: string,
  findings: Finding[],
  reportedCircuits: Set<string> = new Set(),
  manifest: HwbManifest | null = null,
): void => {
  const circuitsDir = join(projectDir, 'circuits');
  if (!existsSync(circuitsDir)) return;
  const projectDefaults = manifest
    ? {
        buildMedium: manifest.build_medium ?? null,
        deskMode: manifest.desk ?? null,
        assembly: manifest.assembly ?? null,
      }
    : {};
  const moduleExists = (id: string): boolean =>
    existsSync(join(projectDir, 'modules', `${id}.yaml`)) || existsSync(join(projectDir, 'modules', `${id}.yml`));
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
        continue;
      }
      if (!entry.name.endsWith('.yaml') || entry.name === 'library.yaml') continue;
      const circuit = relative(projectDir, abs).split('\\').join('/');
      let parsed: unknown;
      try {
        parsed = parseYaml(readFileSync(abs, 'utf8'));
      } catch (error) {
        reportCircuitParse(circuit, error, findings, reportedCircuits);
        continue;
      }
      if (!isRecord(parsed)) {
        findings.push({
          code: 'CIRCUIT_YAML_INVALID',
          severity: 'error',
          ref: circuit,
          message: 'Circuit YAML root must be a mapping/object',
          next_action: 'Fix the circuit YAML root object',
        });
        continue;
      }
      if (!isRecord(parsed.parts)) continue;
      const metaRaw = parsed.meta;
      const variantConfig = resolveEffectiveBuildConfig(projectDefaults, {
        buildMedium: isRecord(metaRaw) && isBuildMedium(metaRaw.build_medium) ? metaRaw.build_medium : null,
        layout: isRecord(metaRaw) ? metaRaw.layout : undefined,
        desk: isRecord(metaRaw) ? metaRaw.desk : undefined,
        assembly: isRecord(metaRaw) ? normalizeAssemblyConfig(metaRaw.assembly) : {},
      });
      if (variantConfig.deskSkipped) {
        findings.push({
          code: 'DESK_BREDBORD_SKIPPED',
          severity: 'info',
          ref: circuit,
          message: 'Variant opts out of bredbord desk auto-place and geometry LVS (PCB/EDA-authoritative lane)',
          expected: 'PCB-only variant (project desk/build_medium default or variant meta.layout: netlist)',
          actual: `bredbord desk skipped (source: ${variantConfig.deskSource})`,
          next_action: 'Use Schematic/PCB pages and EDA exports for verification; do not chase bb830 auto-place errors',
        });
      }
      if (isRecord(metaRaw)) {
        if (metaRaw.build_medium !== undefined && !isBuildMedium(metaRaw.build_medium)) {
          findings.push({
            code: 'VARIANT_BUILD_MEDIUM_INVALID',
            severity: 'error',
            ref: `${circuit}#meta.build_medium`,
            message: `meta.build_medium must be one of: ${BUILD_MEDIA.join(', ')}`,
            actual: String(metaRaw.build_medium),
            next_action: 'Set meta.build_medium override or remove it',
          });
        }
        if (
          metaRaw.desk !== undefined &&
          !isDeskMode(metaRaw.desk) &&
          !(isRecord(metaRaw.desk) && (metaRaw.desk.skip === undefined || typeof metaRaw.desk.skip === 'boolean'))
        ) {
          findings.push({
            code: 'VARIANT_DESK_MODE_INVALID',
            severity: 'error',
            ref: `${circuit}#meta.desk`,
            message: 'meta.desk must be auto | skip or a desk mapping ({ skip, boards })',
            actual: JSON.stringify(metaRaw.desk),
            next_action: 'Use meta.desk: auto | skip or meta.layout: desk | netlist',
          });
        }
        if (metaRaw.assembly !== undefined) {
          if (!isRecord(metaRaw.assembly)) {
            findings.push({
              code: 'VARIANT_ASSEMBLY_INVALID',
              severity: 'error',
              ref: `${circuit}#meta.assembly`,
              message: 'meta.assembly must be a mapping/object with optional smd and breakouts',
              actual: JSON.stringify(metaRaw.assembly),
            });
          } else {
            const assemblyRaw = metaRaw.assembly;
            if (assemblyRaw.smd !== undefined && !isAssemblySmd(assemblyRaw.smd)) {
              findings.push({
                code: 'VARIANT_ASSEMBLY_SMD_INVALID',
                severity: 'error',
                ref: `${circuit}#meta.assembly.smd`,
                message: `meta.assembly.smd must be one of: ${ASSEMBLY_SMD_MODES.join(', ')}`,
                actual: String(assemblyRaw.smd),
              });
            }
            if (assemblyRaw.breakouts !== undefined) {
              if (
                !Array.isArray(assemblyRaw.breakouts) ||
                !assemblyRaw.breakouts.every((item) => isNonEmptyString(item))
              ) {
                findings.push({
                  code: 'VARIANT_ASSEMBLY_BREAKOUTS_INVALID',
                  severity: 'error',
                  ref: `${circuit}#meta.assembly.breakouts`,
                  message: 'meta.assembly.breakouts must be a list of module ids',
                  actual: JSON.stringify(assemblyRaw.breakouts),
                });
              } else {
                for (const id of assemblyRaw.breakouts) {
                  if (!moduleExists(String(id))) {
                    findings.push({
                      code: 'ASSEMBLY_BREAKOUT_MISSING',
                      severity: 'warning',
                      ref: `${circuit}#meta.assembly.breakouts`,
                      message: `Breakout module record not found for "${String(id)}"`,
                      expected: `modules/${String(id)}.yaml with pad → leg map`,
                      next_action: 'Create the module record or fix the id',
                    });
                  }
                }
              }
            }
          }
        }
        for (const [ref, spec] of Object.entries(parsed.parts)) {
          if (!isRecord(spec) || spec.module === undefined) continue;
          if (!isNonEmptyString(spec.module)) {
            findings.push({
              code: 'CIRCUIT_MODULE_INVALID',
              severity: 'error',
              ref: `${circuit}#parts.${ref}.module`,
              message: 'Part `module` must be a module id string',
              actual: String(spec.module),
              next_action: 'Reference modules/<id>.yaml by its id',
            });
          } else if (!moduleExists(spec.module.trim())) {
            findings.push({
              code: 'CIRCUIT_MODULE_MISSING',
              severity: 'warning',
              ref: `${circuit}#parts.${ref}.module`,
              message: `Part references missing module record: ${spec.module.trim()}`,
              expected: `modules/${spec.module.trim()}.yaml`,
              next_action: 'Add the breakout/module record or fix the reference',
            });
          }
        }
      }
      if (isRecord(metaRaw) && metaRaw.eda !== undefined) {
        if (!isRecord(metaRaw.eda)) {
          findings.push({
            code: 'EDA_VARIANT_META_INVALID',
            severity: 'error',
            ref: `${circuit}#meta.eda`,
            message: 'Variant meta.eda must be a mapping/object',
            next_action: 'Use meta.eda: { adapters, project_dir, project_name, git_policy }',
          });
        } else {
          const edaMeta = metaRaw.eda;
          if (edaMeta.adapters !== undefined) {
            if (!isRecord(edaMeta.adapters)) {
              findings.push({
                code: 'EDA_VARIANT_META_INVALID',
                severity: 'error',
                ref: `${circuit}#meta.eda.adapters`,
                message: 'Variant meta.eda.adapters must be a mapping with schematic and/or pcb',
                next_action: 'Set meta.eda.adapters.schematic / meta.eda.adapters.pcb',
              });
            } else {
              for (const key of ['schematic', 'pcb'] as const) {
                const value = edaMeta.adapters[key];
                if (value === undefined) continue;
                if (!isEdaAdapterId(value)) {
                  findings.push({
                    code: 'EDA_VARIANT_ADAPTER_INVALID',
                    severity: 'error',
                    ref: `${circuit}#meta.eda.adapters.${key}`,
                    message: `meta.eda.adapters.${key} must be one of: ${[...ADAPTERS].join(', ')}`,
                    actual: String(value),
                    next_action: 'Fix the variant adapter id or remove the override',
                  });
                }
              }
            }
          }
          if (edaMeta.project_dir !== undefined) {
            if (!isNonEmptyString(edaMeta.project_dir)) {
              findings.push({
                code: 'EDA_VARIANT_META_INVALID',
                severity: 'error',
                ref: `${circuit}#meta.eda.project_dir`,
                message: 'meta.eda.project_dir must be a non-empty project-relative path',
                actual: String(edaMeta.project_dir),
              });
            } else if (
              isAbsolute(edaMeta.project_dir) ||
              !isRelativePathInsideProject(projectDir, edaMeta.project_dir)
            ) {
              findings.push({
                code: 'EDA_VARIANT_META_INVALID',
                severity: 'error',
                ref: `${circuit}#meta.eda.project_dir`,
                message: 'meta.eda.project_dir must stay inside the project',
                actual: edaMeta.project_dir,
              });
            }
          }
          if (edaMeta.project_name !== undefined) {
            if (!isNonEmptyString(edaMeta.project_name) || !VARIANT_ID_PATTERN.test(edaMeta.project_name)) {
              findings.push({
                code: 'EDA_VARIANT_META_INVALID',
                severity: 'error',
                ref: `${circuit}#meta.eda.project_name`,
                message: 'meta.eda.project_name must be a simple name (letters, digits, . _ -)',
                actual: String(edaMeta.project_name),
              });
            }
          }
          if (edaMeta.git_policy !== undefined && !isEdaGitPolicy(edaMeta.git_policy)) {
            findings.push({
              code: 'EDA_VARIANT_META_INVALID',
              severity: 'error',
              ref: `${circuit}#meta.eda.git_policy`,
              message: `meta.eda.git_policy must be one of: ${[...GIT_POLICIES].join(', ')}`,
              actual: String(edaMeta.git_policy),
              next_action: 'Set track | ignore | manifest_only',
            });
          }
        }
      }
      const partRefs = new Set(Object.keys(parsed.parts));
      const pinToNets = new Map<string, string[]>();
      if (isRecord(parsed.nets)) {
        for (const [netName, pins] of Object.entries(parsed.nets)) {
          if (!Array.isArray(pins)) continue;
          for (const pin of pins) {
            if (typeof pin !== 'string' || pin.trim() === '') continue;
            const dot = pin.indexOf('.');
            const partRef = dot > 0 ? pin.slice(0, dot) : pin;
            if (dot <= 0 || !partRefs.has(partRef)) {
              findings.push({
                code: 'CIRCUIT_PIN_UNKNOWN_PART',
                severity: 'error',
                ref: `${circuit}#nets.${netName}`,
                message: `Net ${netName} references a pin whose part is not declared in parts: ${pin}`,
                expected: `pin of one of: ${[...partRefs].sort().join(', ') || '(no parts)'}`,
                actual: pin,
                next_action: 'Add the part to circuits/**/*.yaml parts or fix the pin reference',
              });
              continue;
            }
            const list = pinToNets.get(pin) ?? [];
            // Duplicate occurrences of the same pin inside one net are harmless; count distinct nets only.
            if (!list.includes(netName)) list.push(netName);
            pinToNets.set(pin, list);
          }
        }
      }
      for (const [pin, netNames] of pinToNets) {
        if (netNames.length > 1) {
          findings.push({
            code: 'CIRCUIT_PIN_MULTI_NET',
            severity: 'error',
            ref: `${circuit}`,
            message: `Pin ${pin} appears in multiple nets: ${netNames.join(', ')}`,
            expected: 'Each pin belongs to at most one net (or unconnected)',
            actual: netNames.join(', '),
            next_action: 'Move the pin to a single net or remove the duplicate entry',
          });
        }
      }
      if (Array.isArray(parsed.unconnected)) {
        for (const entry of parsed.unconnected) {
          if (typeof entry !== 'string' || entry.trim() === '') continue;
          const wildcard = entry.endsWith('.*');
          const base = wildcard ? entry.slice(0, -2) : entry;
          const dot = base.indexOf('.');
          const partRef = dot > 0 ? base.slice(0, dot) : base;
          if (!partRefs.has(partRef)) {
            findings.push({
              code: 'CIRCUIT_UNCONNECTED_UNKNOWN_PART',
              severity: 'error',
              ref: `${circuit}#unconnected`,
              message: `Unconnected declaration references an undeclared part: ${entry}`,
              expected: `part ref from: ${[...partRefs].sort().join(', ') || '(no parts)'}`,
              actual: entry,
              next_action: 'Add the part to parts or fix the unconnected reference',
            });
            continue;
          }
          if (wildcard) {
            // Compiler semantics: `REF.*` covers only pins of REF not otherwise declared in nets.
            // Connected pins are allowed; only an unknown ref is an error (handled above).
            continue;
          }
          if (pinToNets.has(entry)) {
            findings.push({
              code: 'CIRCUIT_PIN_CONNECTED_AND_UNCONNECTED',
              severity: 'error',
              ref: `${circuit}#unconnected`,
              message: `Pin ${entry} is declared connected in net(s) ${pinToNets.get(entry)!.join(', ')} and also in unconnected`,
              expected: 'Connected pins are not listed in unconnected',
              actual: entry,
              next_action: 'Remove the pin from unconnected or from the net',
            });
          }
        }
      }
    }
  };
  walk(circuitsDir);
};

/**
 * A desk sidecar (`circuits/<variant>.desk.json`) older than its YAML: the netlist changed outside the
 * desk. Not an error — the desk recompiles and carries details over on the next open — but worth
 * knowing (desk-only parts/instruments may need a look).
 */
const validateDeskSidecars = (projectDir: string, findings: Finding[], manifest: HwbManifest | null = null): void => {
  const circuitsDir = join(projectDir, 'circuits');
  if (!existsSync(circuitsDir)) return;
  const projectDefaults = manifest
    ? { buildMedium: manifest.build_medium ?? null, deskMode: manifest.desk ?? null }
    : {};
  for (const name of readdirSync(circuitsDir)
    .filter((n) => n.endsWith('.yaml') && n !== 'library.yaml')
    .sort()) {
    const rel = `circuits/${name}`;
    const yamlAbs = join(circuitsDir, name);
    let yamlDoc: NetlistDoc | null = null;
    try {
      const parsed: unknown = parseYaml(readFileSync(yamlAbs, 'utf8'));
      yamlDoc = parsed !== null && typeof parsed === 'object' ? (parsed as NetlistDoc) : null;
    } catch {
      yamlDoc = null;
    }
    if (yamlDoc !== null && isDeskSkipped(yamlDoc, projectDefaults)) {
      const sidecar = join(projectDir, rel.replace(/\.ya?ml$/, '.desk.json'));
      if (existsSync(sidecar)) {
        findings.push({
          code: 'DESK_SIDECAR_ON_SKIPPED',
          severity: 'warning',
          ref: relative(projectDir, sidecar).split('\\').join('/'),
          message: 'A desk sidecar exists but this variant skips the bredbord desk (project/variant PCB-only mode)',
          expected: 'No desk autosave for PCB-only variants',
          actual: 'circuits/*.desk.json present',
          next_action: 'Remove the sidecar or open a breadboard/perfboard variant for desk work',
        });
      }
      continue;
    }
    if (!sidecarStale(projectDir, rel)) continue;
    findings.push({
      code: 'DESK_SIDECAR_STALE',
      severity: 'warning',
      ref: rel.replace(/\.ya?ml$/, '.desk.json'),
      message: 'The desk sidecar was saved for an older version of this YAML (the netlist changed outside the desk)',
      next_action: 'Open the variant on the desk once (it reconciles and re-saves), or check `hwb desk history`',
    });
  }
};

const validateBom = (projectDir: string, findings: Finding[]): void => {
  // Upgrade legacy project-level BOMs lazily before validating (idempotent; keeps projects clean).
  try {
    migrateLegacyBom(projectDir);
  } catch {
    /* migration conflicts are surfaced by the legacy file validation below */
  }
  for (const variant of listBomVariantIds(projectDir)) {
    const currentRel = bomVariantCurrentRel(variant);
    const currentPath = bomCurrentPath(projectDir, variant);
    if (!existsSync(currentPath)) {
      const versionsDir = join(projectDir, bomVariantDirRel(variant), 'versions');
      const hasVersions = existsSync(versionsDir) && readdirSync(versionsDir).some((name) => /\.ya?ml$/i.test(name));
      findings.push({
        code: 'BOM_CURRENT_MISSING',
        severity: hasVersions ? 'error' : 'warning',
        ref: currentRel,
        message: `Variant ${variant} BOM needs a current.yaml pointer`,
        next_action: `Create ${currentRel} or run \`hwb bom new-revision --variant ${variant} --reason ...\``,
      });
      continue;
    }
    const current = parseYamlObject(currentPath, currentRel, 'BOM_CURRENT', findings);
    if (current === null) continue;
    if (current.variant !== undefined && current.variant !== variant) {
      findings.push({
        code: 'BOM_VARIANT_MISMATCH',
        severity: 'error',
        ref: currentRel,
        message: 'current.yaml variant must match its folder',
        expected: variant,
        actual: String(current.variant),
      });
    }
    if (current.revision === null || current.revision === undefined) {
      findings.push({
        code: 'BOM_NOT_INITIALIZED',
        severity: 'warning',
        ref: currentRel,
        message: `No BOM revision selected yet for ${variant} (\`revision: null\`)`,
        next_action: `Create ${bomVariantDirRel(variant)}/versions/<id>.yaml and point revision at it`,
      });
    } else if (!isNonEmptyString(current.revision)) {
      findings.push({
        code: 'BOM_CURRENT_FIELD',
        severity: 'error',
        ref: currentRel,
        message: 'revision must be a string revision id or null',
      });
    } else if (!isValidBomRevisionId(current.revision.trim())) {
      findings.push({
        code: 'BOM_CURRENT_FIELD',
        severity: 'error',
        ref: currentRel,
        message: 'revision must look like YYYY-MM-DD-<suffix>',
        expected: 'YYYY-MM-DD-<suffix>',
        actual: current.revision,
        next_action: `Point ${currentRel} at an existing BOM revision id`,
      });
    } else {
      const revision = current.revision.trim();
      const versionPath = bomVersionPath(projectDir, variant, revision);
      if (!existsSync(versionPath)) {
        findings.push({
          code: 'BOM_VERSION_MISSING',
          severity: 'error',
          ref: currentRel,
          message: `Current BOM revision file does not exist: ${bomVariantVersionRel(variant, revision)}`,
          actual: current.revision,
          next_action: `Create the revision file or fix ${currentRel}`,
        });
      }
    }
  }
  findings.push(...validateBomRevisions(projectDir));
};

const validateEdaExportList = (
  projectDir: string,
  exportsValue: unknown,
  refPrefix: string,
  findings: Finding[],
): void => {
  if (exportsValue === undefined) return;
  if (!Array.isArray(exportsValue)) {
    findings.push({
      code: 'EDA_EXPORTS_INVALID',
      severity: 'error',
      ref: refPrefix,
      message: '`exports` must be a list',
    });
    return;
  }
  exportsValue.forEach((entry, index) => {
    const ref = `${refPrefix}[${index}]`;
    if (!isRecord(entry)) {
      findings.push({
        code: 'EDA_EXPORT_INVALID',
        severity: 'error',
        ref,
        message: 'EDA export entry must be a mapping/object',
      });
      return;
    }
    for (const key of ['ts', 'kind', 'path'] as const) {
      if (!isNonEmptyString(entry[key])) {
        findings.push({
          code: 'EDA_EXPORT_FIELD',
          severity: 'error',
          ref,
          message: `EDA export requires non-empty \`${key}\``,
        });
      }
    }
    if (!isNonEmptyString(entry.sha256) || !/^[0-9a-f]{64}$/i.test(entry.sha256)) {
      findings.push({
        code: 'EDA_EXPORT_FIELD',
        severity: 'error',
        ref,
        message: 'EDA export requires a 64-character hex `sha256`',
        actual: String(entry.sha256),
      });
    }
    if (isNonEmptyString(entry.path)) {
      const abs = resolve(projectDir, entry.path);
      if (!isRelativePathInsideProject(projectDir, entry.path)) {
        findings.push({
          code: 'EDA_EXPORT_PATH',
          severity: 'error',
          ref,
          message: 'EDA export path must stay inside the project',
          actual: entry.path,
        });
      } else if (!existsSync(abs)) {
        findings.push({
          code: 'EDA_EXPORT_MISSING',
          severity: 'warning',
          ref,
          message: `EDA export file is missing on disk: ${entry.path}`,
          next_action: 'Re-export the artifact or fix the manifest path',
        });
      } else if (isNonEmptyString(entry.sha256) && /^[0-9a-f]{64}$/i.test(entry.sha256)) {
        const actual = createHash('sha256').update(readFileSync(abs)).digest('hex');
        if (actual.toLowerCase() !== entry.sha256.toLowerCase()) {
          findings.push({
            code: 'EDA_EXPORT_HASH_MISMATCH',
            severity: 'error',
            ref,
            message: `EDA export hash does not match ${entry.path}`,
            expected: entry.sha256,
            actual,
            next_action: 'Re-export or update the manifest hash deliberately',
          });
        }
      }
    }
  });
};

const collectVariantMetaEdaIds = (projectDir: string): string[] => {
  const dir = join(projectDir, 'circuits');
  if (!existsSync(dir)) return [];
  const ids: string[] = [];
  const walk = (current: string): void => {
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const abs = join(current, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
        continue;
      }
      if (!entry.name.endsWith('.yaml') || entry.name === 'library.yaml') continue;
      try {
        const parsed: unknown = parseYaml(readFileSync(abs, 'utf8'));
        if (!isRecord(parsed)) continue;
        const meta = isRecord(parsed.meta) ? parsed.meta : null;
        if (meta !== null && isRecord(meta.eda)) {
          ids.push(entry.name.replace(/\.ya?ml$/i, ''));
        }
      } catch {
        // parse errors are reported by validateCircuitNetlists
      }
    }
  };
  walk(dir);
  return [...new Set(ids)].sort();
};

const validateEda = (projectDir: string, manifest: HwbManifest | null, findings: Finding[]): void => {
  const path = join(projectDir, 'eda/manifest.yaml');
  if (!existsSync(path)) {
    if (manifest?.mode === 'full') {
      findings.push({
        code: 'EDA_MANIFEST_MISSING',
        severity: 'error',
        ref: 'eda/manifest.yaml',
        message: 'eda/manifest.yaml must always be in git, even when the EDA project folder is ignored',
        next_action: 'Copy docs/conventions/templates/project/eda/manifest.yaml',
      });
    }
    return;
  }
  const eda = parseYamlObject(path, 'eda/manifest.yaml', 'EDA_MANIFEST', findings);
  if (eda === null || manifest === undefined) return;
  if (manifest?.eda !== undefined) {
    if (typeof eda.project_dir === 'string' && eda.project_dir !== manifest.eda.project_dir) {
      findings.push({
        code: 'EDA_PROJECT_DIR_MISMATCH',
        severity: 'error',
        ref: 'eda/manifest.yaml',
        message: 'project_dir differs from hwb.yaml eda.project_dir',
        expected: manifest.eda.project_dir,
        actual: eda.project_dir,
        next_action: 'Align hwb.yaml and eda/manifest.yaml',
      });
    }
    if (typeof eda.git_policy === 'string' && eda.git_policy !== manifest.eda.git_policy) {
      findings.push({
        code: 'EDA_GIT_POLICY_MISMATCH',
        severity: 'warning',
        ref: 'eda/manifest.yaml',
        message: 'git_policy differs from hwb.yaml eda.git_policy',
        expected: manifest.eda.git_policy,
        actual: eda.git_policy,
        next_action: 'Align hwb.yaml and eda/manifest.yaml',
      });
    }
  }
  validateEdaExportList(projectDir, eda.exports, 'eda/manifest.yaml#exports', findings);

  const variantEntries = eda.variants === undefined ? null : isRecord(eda.variants) ? eda.variants : undefined;
  if (variantEntries === undefined) {
    findings.push({
      code: 'EDA_VARIANTS_INVALID',
      severity: 'error',
      ref: 'eda/manifest.yaml#variants',
      message: '`variants` must be a mapping keyed by variant id',
      next_action: 'Use variants: { <variant-id>: { adapter, project_dir, git_policy, schematic, pcb, exports } }',
    });
  }
  if (manifest !== null && variantEntries !== null && variantEntries !== undefined) {
    const hwbRaw: Record<string, unknown> = {
      name: manifest.name,
      adapters: manifest.adapters,
      ...(manifest.eda !== undefined ? { eda: manifest.eda } : {}),
    };
    for (const [variantId, rawEntry] of Object.entries(variantEntries)) {
      const entryRef = `eda/manifest.yaml#variants.${variantId}`;
      if (!VARIANT_ID_PATTERN.test(variantId)) {
        findings.push({
          code: 'EDA_VARIANT_ID',
          severity: 'error',
          ref: entryRef,
          message: 'Variant manifest key must be a simple variant id (letters, digits, . _ -)',
          actual: variantId,
        });
      }
      if (!isRecord(rawEntry)) {
        findings.push({
          code: 'EDA_VARIANT_ENTRY_INVALID',
          severity: 'error',
          ref: entryRef,
          message: 'Manifest variant entry must be a mapping/object',
        });
        continue;
      }
      if (rawEntry.adapter !== undefined && !isEdaAdapterId(rawEntry.adapter)) {
        findings.push({
          code: 'EDA_VARIANT_ADAPTER_INVALID',
          severity: 'error',
          ref: `${entryRef}.adapter`,
          message: `Variant manifest adapter must be one of: ${[...ADAPTERS].join(', ')}`,
          actual: String(rawEntry.adapter),
        });
      }
      if (rawEntry.project_dir !== undefined) {
        if (
          !isNonEmptyString(rawEntry.project_dir) ||
          isAbsolute(rawEntry.project_dir) ||
          !isRelativePathInsideProject(projectDir, rawEntry.project_dir)
        ) {
          findings.push({
            code: 'EDA_VARIANT_PROJECT_DIR_INVALID',
            severity: 'error',
            ref: `${entryRef}.project_dir`,
            message: 'Variant manifest project_dir must be a project-relative path inside the project',
            actual: String(rawEntry.project_dir),
          });
        }
      }
      if (
        rawEntry.project_name !== undefined &&
        (!isNonEmptyString(rawEntry.project_name) || !VARIANT_ID_PATTERN.test(rawEntry.project_name))
      ) {
        findings.push({
          code: 'EDA_VARIANT_META_INVALID',
          severity: 'error',
          ref: `${entryRef}.project_name`,
          message: 'Variant manifest project_name must be a simple name (letters, digits, . _ -)',
          actual: String(rawEntry.project_name),
        });
      }
      if (rawEntry.git_policy !== undefined && !isEdaGitPolicy(rawEntry.git_policy)) {
        findings.push({
          code: 'EDA_VARIANT_META_INVALID',
          severity: 'error',
          ref: `${entryRef}.git_policy`,
          message: `Variant manifest git_policy must be one of: ${[...GIT_POLICIES].join(', ')}`,
          actual: String(rawEntry.git_policy),
        });
      }
      validateEdaExportList(projectDir, rawEntry.exports, `${entryRef}.exports`, findings);
      // BOM is variant-scoped and layout/PCB edits can change parts/footprints/DNP.
      // When the manifest links a variant schematic/PCB to a BOM revision, that link
      // must resolve to a revision in this variant's own BOM chain.
      for (const sectionKey of ['schematic', 'pcb'] as const) {
        const section = rawEntry[sectionKey];
        if (!isRecord(section) || section.bom_revision === undefined) continue;
        const fieldRef = `${entryRef}.${sectionKey}.bom_revision`;
        const bomRevision = section.bom_revision;
        if (!isNonEmptyString(bomRevision) || !isValidBomRevisionId(bomRevision.trim())) {
          findings.push({
            code: 'EDA_BOM_REVISION_INVALID',
            severity: 'error',
            ref: fieldRef,
            message: 'Manifest BOM revision link must look like YYYY-MM-DD-<suffix>',
            actual: String(bomRevision),
            next_action: `Create/link a revision under bom/variants/${variantId}/versions/ and update eda/manifest.yaml`,
          });
          continue;
        }
        const linkedRevision = bomRevision.trim();
        let located: unknown = null;
        try {
          located = locateBomRevision(projectDir, linkedRevision, variantId);
        } catch {
          located = null;
        }
        if (located === null) {
          findings.push({
            code: 'EDA_BOM_REVISION_MISSING',
            severity: 'error',
            ref: fieldRef,
            message: `Manifest links variant ${variantId} ${sectionKey} to missing BOM revision ${linkedRevision}`,
            next_action: `Create the revision with \`hwb bom new-revision --variant ${variantId} --reason ...\` or fix the manifest link`,
          });
          continue;
        }
        const bomCurrent = readYamlObject(join(projectDir, bomVariantCurrentRel(variantId)));
        const currentRevision =
          bomCurrent !== null && isNonEmptyString(bomCurrent.revision) ? bomCurrent.revision.trim() : null;
        if (currentRevision !== null && currentRevision !== linkedRevision) {
          findings.push({
            code: 'EDA_BOM_REVISION_STALE',
            severity: 'warning',
            ref: fieldRef,
            message: `Manifest links ${sectionKey} to BOM revision ${linkedRevision}, but ${variantId} current BOM is ${currentRevision}`,
            expected: currentRevision,
            actual: linkedRevision,
            next_action: `Review the BOM diff and update eda/manifest.yaml variants.${variantId}.${sectionKey}.bom_revision to ${currentRevision}`,
          });
        }
      }

      const effective = resolveEffectiveEda(projectDir, { hwb: hwbRaw, variant: variantId });
      if (
        isNonEmptyString(rawEntry.project_dir) &&
        effective.project_dir !== null &&
        rawEntry.project_dir !== effective.project_dir
      ) {
        findings.push({
          code: 'EDA_PROJECT_DIR_MISMATCH',
          severity: 'error',
          ref: entryRef,
          message: `variants.${variantId}.project_dir differs from effective EDA config`,
          expected: effective.project_dir,
          actual: rawEntry.project_dir,
          next_action:
            'Align circuits/' + variantId + '.yaml meta.eda.project_dir with eda/manifest.yaml variants.' + variantId,
        });
      }
      if (
        isNonEmptyString(rawEntry.git_policy) &&
        effective.git_policy !== null &&
        rawEntry.git_policy !== effective.git_policy
      ) {
        findings.push({
          code: 'EDA_GIT_POLICY_MISMATCH',
          severity: 'warning',
          ref: entryRef,
          message: `variants.${variantId}.git_policy differs from effective EDA git policy`,
          expected: effective.git_policy,
          actual: rawEntry.git_policy,
          next_action:
            'Align circuits/' + variantId + '.yaml meta.eda.git_policy with eda/manifest.yaml variants.' + variantId,
        });
      }
      if (isNonEmptyString(rawEntry.adapter) && isEdaAdapterId(rawEntry.adapter)) {
        const targets = [effective.adapters.schematic, effective.adapters.pcb].filter(
          (value): value is string => value !== null,
        );
        if (targets.length > 0 && !targets.some((target) => adaptersCompatible(rawEntry.adapter as string, target))) {
          findings.push({
            code: 'EDA_VARIANT_ADAPTER_MISMATCH',
            severity: 'error',
            ref: entryRef,
            message: `variants.${variantId}.adapter (${rawEntry.adapter}) does not match effective adapters (${targets.join(' / ')})`,
            next_action: 'Align the variant manifest adapter with meta.eda.adapters / hwb.yaml adapters',
          });
        }
      }
    }
  }
  for (const variantId of collectVariantMetaEdaIds(projectDir)) {
    const hasEntry = variantEntries !== null && variantEntries !== undefined && isRecord(variantEntries[variantId]);
    if (!hasEntry) {
      findings.push({
        code: 'EDA_VARIANT_MANIFEST_MISSING',
        severity: 'warning',
        ref: `circuits/${variantId}.yaml#meta.eda`,
        message: `Variant ${variantId} declares meta.eda overrides but eda/manifest.yaml has no variants.${variantId} entry`,
        next_action: `Add variants.${variantId} to eda/manifest.yaml`,
      });
    }
  }
};

const LINK_SKIP_DIRS = new Set(['.git', 'node_modules', 'dist']);
const isExternalLink = (target: string): boolean =>
  /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('//') || target.startsWith('#');
const stripLinkTarget = (target: string): string => {
  const clean = target.split('#')[0]!.split('?')[0]!;
  try {
    return decodeURIComponent(clean);
  } catch {
    return clean;
  }
};
const linkTargetExists = (projectDir: string, fromFileRel: string, target: string, rootRelative = false): boolean => {
  if (isExternalLink(target)) return true;
  const clean = stripLinkTarget(target);
  if (!clean) return true;
  const abs =
    rootRelative || clean.startsWith('/')
      ? resolve(projectDir, clean.replace(/^\/+/, ''))
      : resolve(dirname(join(projectDir, fromFileRel)), clean);
  if (!isContainedPath(projectDir, abs)) return false;
  return existsSync(abs);
};

/** Project docs and BOM links must point at files that exist (or at external URLs/anchors). */
const validateLinks = (projectDir: string, findings: Finding[]): void => {
  const markdownFiles: string[] = [];
  const walk = (dirRel: string): void => {
    const absDir = dirRel ? join(projectDir, dirRel) : projectDir;
    let entries;
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (LINK_SKIP_DIRS.has(ent.name)) continue;
      const rel = dirRel ? `${dirRel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        if (!dirRel && ent.name !== 'spec' && ent.name !== 'reports') continue;
        walk(rel);
        continue;
      }
      if (!ent.isFile() || !/\.md$/i.test(ent.name)) continue;
      if (!dirRel && ent.name !== 'README.md' && ent.name !== 'AGENTS.md') continue;
      markdownFiles.push(rel);
    }
  };
  walk('');
  for (const rel of markdownFiles.sort()) {
    const text = readText(join(projectDir, rel));
    if (text === null) continue;
    for (const match of text.matchAll(/!?\[[^\]]*\]\(([^)\s]+)\)/g)) {
      const target = match[1]!;
      if (isExternalLink(target)) continue;
      if (linkTargetExists(projectDir, rel, target)) continue;
      findings.push({
        code: 'DOC_LINK_MISSING',
        severity: 'warning',
        ref: rel,
        message: `Markdown link target is missing: ${target}`,
        actual: target,
        next_action: 'Create the target file or point the link at an existing project file',
      });
    }
  }

  const bomVersionFiles: string[] = [];
  const legacyVersionsDir = join(projectDir, 'bom/versions');
  if (existsSync(legacyVersionsDir)) {
    for (const name of readdirSync(legacyVersionsDir)
      .filter((f) => f.endsWith('.yaml'))
      .sort()) {
      bomVersionFiles.push(`bom/versions/${name}`);
    }
  }
  for (const variant of listBomVariantIds(projectDir)) {
    const dir = join(projectDir, bomVariantDirRel(variant), 'versions');
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)
      .filter((f) => /\.ya?ml$/i.test(f))
      .sort()) {
      bomVersionFiles.push(`${bomVariantDirRel(variant)}/versions/${name}`);
    }
  }
  for (const rel of bomVersionFiles) {
    const raw = parseYamlObject(join(projectDir, rel), rel, 'BOM_VERSION', []);
    if (raw === null || !isRecord(raw.links)) continue;
    for (const [key, value] of Object.entries(raw.links)) {
      if (typeof value !== 'string' || !value.trim() || isExternalLink(value)) continue;
      if (linkTargetExists(projectDir, rel, value, true)) continue;
      findings.push({
        code: 'BOM_LINK_MISSING',
        severity: 'warning',
        ref: `${rel}:links.${key}`,
        message: `BOM link target is missing: ${value}`,
        actual: value,
        next_action: 'Create the linked file or update the BOM links field',
      });
    }
  }
};

const validateSpec = (projectDir: string, findings: Finding[]): void => {
  const dir = join(projectDir, 'spec');
  if (!existsSync(dir)) return;
  const files = readdirSync(dir).filter((name) => name.endsWith('.md'));
  if (files.length === 0) {
    findings.push({
      code: 'SPEC_EMPTY',
      severity: 'warning',
      ref: 'spec/',
      message: 'No spec markdown files yet (scene 1)',
      next_action: 'Draft spec/goals.md and spec/open-questions.md',
    });
  }
  const hasBenchmark = files.some((name) => /benchmark/i.test(name));
  if (!hasBenchmark) {
    findings.push({
      code: 'BENCHMARK_MISSING',
      severity: 'warning',
      ref: 'spec/',
      message: 'No circuit/parts benchmark found — reference pass is required before BOM/parts selection',
      next_action: 'Draft spec/circuit-benchmark.md (see docs/conventions/benchmark.md)',
    });
  }
};

export type BenchmarkState = {
  present: boolean;
  placeholder: boolean;
  ready: boolean;
  path: string | null;
};

const BENCHMARK_PLACEHOLDER_MARKERS = [
  '{{project}}',
  'What circuit/parts decision is being benchmarked',
  'Example design / vendor build doc',
];

/** Whether a real (non-placeholder) circuit/parts benchmark exists under spec/. */
export const benchmarkState = (projectDir: string): BenchmarkState => {
  const dir = join(resolve(projectDir), 'spec');
  if (!existsSync(dir)) return { present: false, placeholder: false, ready: false, path: null };
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.md') && /benchmark/i.test(name))
    .sort();
  if (files.length === 0) return { present: false, placeholder: false, ready: false, path: null };
  const states = files.map((name) => {
    const text = readFileSync(join(dir, name), 'utf8').trim();
    const hasBodyContent = text
      .replace(/^---[\s\S]*?---/, '')
      .split('\n')
      .some((line) => {
        const trimmed = line.trim();
        return trimmed.length > 0 && !trimmed.startsWith('#');
      });
    const placeholder =
      text.length === 0 || !hasBodyContent || BENCHMARK_PLACEHOLDER_MARKERS.some((marker) => text.includes(marker));
    return { name, placeholder };
  });
  const ready = states.find((state) => !state.placeholder);
  return ready !== undefined
    ? { present: true, placeholder: false, ready: true, path: `spec/${ready.name}` }
    : { present: true, placeholder: true, ready: false, path: `spec/${states[0]!.name}` };
};

const ORDER_MAPPING_STATUSES = new Set([
  'needs-human-check',
  'matched',
  'ok',
  'resolved',
  'unresolved',
  'mismatch',
  'waived',
]);

const readBomItemsByRef = (
  projectDir: string,
  revision: string,
  variant?: string | null,
): Map<string, string> | null => {
  if (!isValidBomRevisionId(revision)) return null;
  const location = locateBomRevision(projectDir, revision, variant);
  if (location === null) return null;
  try {
    const parsed: unknown = parseYaml(readFileSync(location.abs, 'utf8'));
    if (!isRecord(parsed) || !Array.isArray(parsed.items)) return null;
    const map = new Map<string, string>();
    for (const item of parsed.items) {
      if (!isRecord(item) || !isNonEmptyString(item.ref)) continue;
      map.set(item.ref.trim(), isNonEmptyString(item.mpn) ? item.mpn.trim() : '');
    }
    return map;
  } catch {
    return null;
  }
};

const validateOrders = (projectDir: string, findings: Finding[]): void => {
  const dir = join(projectDir, 'orders');
  if (!existsSync(dir)) return;
  const orderDirs = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  for (const orderDir of orderDirs) {
    const rel = `orders/${orderDir}/index.yaml`;
    const abs = join(projectDir, rel);
    if (!existsSync(abs)) continue;
    const index = parseYamlObject(abs, rel, 'ORDER_INDEX', findings);
    if (index === null) continue;

    for (const key of ['order_id', 'vendor', 'bom_revision'] as const) {
      if (!isNonEmptyString(index[key])) {
        findings.push({
          code: 'ORDER_INDEX_FIELD',
          severity: 'error',
          ref: rel,
          message: `Order index requires non-empty \`${key}\``,
        });
      }
    }
    if (index.placed !== undefined && index.placed !== null && parseStrictIsoTimestamp(index.placed) === null) {
      findings.push({
        code: 'ORDER_INDEX_FIELD',
        severity: 'error',
        ref: rel,
        message: 'Order index `placed` must be a strict ISO-8601 timestamp',
        actual: String(index.placed),
      });
    }

    const bomRevision = isNonEmptyString(index.bom_revision) ? index.bom_revision.trim() : null;
    let bomItems: Map<string, string> | null = null;
    if (bomRevision !== null) {
      if (!isValidBomRevisionId(bomRevision)) {
        findings.push({
          code: 'ORDER_INDEX_FIELD',
          severity: 'error',
          ref: rel,
          message: 'Order `bom_revision` must look like YYYY-MM-DD-<suffix>',
          expected: 'YYYY-MM-DD-<suffix>',
          actual: bomRevision,
          next_action: 'Point bom_revision at an existing BOM revision id',
        });
      } else {
        const orderVariantRaw = isNonEmptyString(index.variant) ? index.variant.trim() : null;
        if (index.variant !== undefined && index.variant !== null && !isValidBomVariant(orderVariantRaw)) {
          findings.push({
            code: 'ORDER_INDEX_FIELD',
            severity: 'error',
            ref: rel,
            message: 'Order `variant` must be a simple variant id when present',
            expected: 'variant id matching circuits/<variant>.yaml',
            actual: String(index.variant),
            next_action: 'Set variant to the BOM variant this order was placed against',
          });
        } else {
          const location = locateBomRevision(projectDir, bomRevision, orderVariantRaw);
          if (location === null) {
            findings.push({
              code: 'ORDER_BOM_REVISION_MISSING',
              severity: 'error',
              ref: rel,
              message: `Order references missing BOM revision: ${bomRevision}${orderVariantRaw ? ` (variant ${orderVariantRaw})` : ''}`,
              expected: orderVariantRaw
                ? bomVariantVersionRel(orderVariantRaw, bomRevision)
                : `bom/variants/<variant>/versions/${bomRevision}.yaml`,
              actual: bomRevision,
              next_action: 'Point bom_revision/variant at an existing BOM revision or restore the revision file',
            });
          } else if (orderVariantRaw !== null && location.variant !== orderVariantRaw) {
            findings.push({
              code: 'ORDER_BOM_REVISION_MISSING',
              severity: 'error',
              ref: rel,
              message: `Order variant ${orderVariantRaw} does not contain BOM revision ${bomRevision}`,
              expected: bomVariantVersionRel(orderVariantRaw, bomRevision),
              actual: location.rel,
              next_action: 'Fix order variant/bom_revision or restore the revision file',
            });
          } else {
            bomItems = readBomItemsByRef(projectDir, bomRevision, location.variant);
          }
        }
      }
    }

    if (index.files !== undefined) {
      if (!Array.isArray(index.files)) {
        findings.push({
          code: 'ORDER_INDEX_FIELD',
          severity: 'error',
          ref: rel,
          message: 'Order index `files` must be a list when present',
        });
      } else {
        index.files.forEach((file, i) => {
          if (!isRecord(file)) {
            findings.push({
              code: 'ORDER_INDEX_FIELD',
              severity: 'error',
              ref: `${rel}#files[${i}]`,
              message: 'Order file entry must be a mapping/object',
            });
            return;
          }
          if (!isNonEmptyString(file.path)) {
            findings.push({
              code: 'ORDER_INDEX_FIELD',
              severity: 'error',
              ref: `${rel}#files[${i}]`,
              message: 'Order file entry requires non-empty `path`',
            });
          } else if (!isRelativePathInsideProject(projectDir, file.path)) {
            findings.push({
              code: 'ORDER_FILE_PATH',
              severity: 'error',
              ref: `${rel}#files[${i}]`,
              message: 'Order file path must stay inside the project',
              actual: file.path,
            });
          }
          // Missing blobs are intentionally not errors: order PDF/CSV files may be gitignored or
          // absent from seeded/waived historical orders; the manifest stays the source of truth.
        });
      }
    }

    if (!Array.isArray(index.lines)) {
      findings.push({
        code: 'ORDER_INDEX_FIELD',
        severity: 'error',
        ref: rel,
        message: 'Order index requires a `lines` list',
      });
    } else {
      index.lines.forEach((line, i) => {
        const lineRef = `${rel}#lines[${i}]`;
        if (!isRecord(line)) {
          findings.push({
            code: 'ORDER_LINE_INVALID',
            severity: 'error',
            ref: lineRef,
            message: 'Order line must be a mapping/object',
          });
          return;
        }
        const orderLine = line.order_line;
        if (!((typeof orderLine === 'number' && Number.isInteger(orderLine)) || isNonEmptyString(orderLine))) {
          findings.push({
            code: 'ORDER_LINE_FIELD',
            severity: 'error',
            ref: lineRef,
            message: 'Order line requires integer/non-empty `order_line`',
          });
        }
        const bomRef = isNonEmptyString(line.bom_ref) ? line.bom_ref.trim() : null;
        const lineMpn = isNonEmptyString(line.mpn) ? line.mpn.trim() : null;
        if (bomRef === null) {
          findings.push({
            code: 'ORDER_LINE_FIELD',
            severity: 'error',
            ref: lineRef,
            message: 'Order line requires non-empty `bom_ref`',
          });
        }
        if (lineMpn === null) {
          findings.push({
            code: 'ORDER_LINE_FIELD',
            severity: 'error',
            ref: lineRef,
            message: 'Order line requires non-empty `mpn`',
          });
        }
        if (line.qty !== undefined && (typeof line.qty !== 'number' || !Number.isFinite(line.qty) || line.qty <= 0)) {
          findings.push({
            code: 'ORDER_LINE_FIELD',
            severity: 'error',
            ref: lineRef,
            message: 'Order line `qty` must be a positive number when present',
            actual: String(line.qty),
          });
        }
        if (bomItems !== null && bomRef !== null) {
          if (!bomItems.has(bomRef)) {
            findings.push({
              code: 'ORDER_LINE_REF_MISMATCH',
              severity: 'error',
              ref: lineRef,
              message: `Order line ref ${bomRef} does not exist in BOM revision ${bomRevision ?? ''}`,
              expected: [...bomItems.keys()].sort().join(', ') || '(no BOM items)',
              actual: bomRef,
              next_action: 'Fix the order line bom_ref or map the order to the BOM revision it actually used',
            });
          } else if (lineMpn !== null) {
            const bomMpn = bomItems.get(bomRef) ?? '';
            if (bomMpn !== '' && normalizeMpn(bomMpn) !== normalizeMpn(lineMpn)) {
              findings.push({
                code: 'ORDER_LINE_MPN_MISMATCH',
                severity: 'error',
                ref: lineRef,
                message: `Order line MPN ${lineMpn} does not match BOM ${bomRevision} ${bomRef} MPN ${bomMpn}`,
                expected: bomMpn,
                actual: lineMpn,
                next_action: 'Fix the order line mpn or map the order to the BOM revision it actually used',
              });
            }
          }
        }
      });
    }

    if (!isRecord(index.mapping)) {
      findings.push({
        code: 'ORDER_INDEX_FIELD',
        severity: 'error',
        ref: rel,
        message: 'Order index requires a `mapping` object with `status`',
      });
    } else {
      const mapping = index.mapping;
      if (!isNonEmptyString(mapping.status)) {
        findings.push({
          code: 'ORDER_MAPPING_FIELD',
          severity: 'error',
          ref: rel,
          message: 'Order mapping requires non-empty `status`',
        });
      } else if (!ORDER_MAPPING_STATUSES.has(mapping.status)) {
        findings.push({
          code: 'ORDER_MAPPING_STATUS_INVALID',
          severity: 'error',
          ref: rel,
          message: `Order mapping status must be one of: ${[...ORDER_MAPPING_STATUSES].join(', ')}`,
          actual: mapping.status,
        });
      }
      if (mapping.bom_revision !== undefined && mapping.bom_revision !== null) {
        if (!isNonEmptyString(mapping.bom_revision)) {
          findings.push({
            code: 'ORDER_MAPPING_FIELD',
            severity: 'error',
            ref: rel,
            message: 'Order mapping `bom_revision` must be a non-empty string when present',
          });
        } else {
          const mappedRev = mapping.bom_revision.trim();
          const orderVariant =
            isNonEmptyString(index.variant) && isValidBomVariant(index.variant.trim()) ? index.variant.trim() : null;
          if (!isValidBomRevisionId(mappedRev) || locateBomRevision(projectDir, mappedRev, orderVariant) === null) {
            findings.push({
              code: 'ORDER_MAPPING_BOM_REVISION_MISSING',
              severity: 'error',
              ref: rel,
              message: `Order mapping references missing BOM revision: ${mappedRev}`,
              expected: orderVariant
                ? bomVariantVersionRel(orderVariant, mappedRev)
                : `bom/variants/<variant>/versions/${mappedRev}.yaml`,
              actual: mappedRev,
            });
          }
        }
      }
    }
  }
};

export const validateProject = (
  projectDir: string,
  options: { strict?: boolean } = {},
): { findings: Finding[]; manifest: HwbManifest | null } => {
  const findings: Finding[] = [];
  const strict = options.strict === true;
  const root = resolve(projectDir);
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    findings.push({
      code: 'PROJECT_DIR_MISSING',
      severity: 'error',
      ref: root,
      message: 'Project directory does not exist',
    });
    return { findings, manifest: null };
  }

  const manifest = validateManifest(root, findings);

  if (manifest?.mode === 'full') {
    for (const dir of FULL_PROJECT_DIRS) {
      if (!existsSync(join(root, dir)) || !statSync(join(root, dir)).isDirectory()) {
        findings.push({
          code: 'DIR_MISSING',
          severity: 'error',
          ref: `${dir}/`,
          message: 'Required project directory is missing',
          expected: `${dir}/`,
          next_action: `mkdir -p ${dir}`,
        });
      }
    }
  }

  for (const stream of JSONL_STREAMS) validateJsonl(root, stream, findings);
  if (manifest?.mode === 'full') {
    validateBom(root, findings);
    validateSpec(root, findings);
  }
  validateModules(root, findings);
  const reportedCircuits = new Set<string>();
  validateCircuitNetlists(root, findings, reportedCircuits, manifest);
  validateDeskSidecars(root, findings, manifest);
  validateLocks(root, findings, reportedCircuits, strict);
  validateEda(root, manifest, findings);
  validateVisualizationProject(root, manifest ? { visualization: manifest.visualization } : null, findings);
  validateOrders(root, findings);
  findings.push(...validateDatasheets(root));
  findings.push(...validateNormalizedDatasheets(root));
  validateLinks(root, findings);
  findings.push(...validateBenchChecklist(root));

  // Strict gate: warnings become errors (documents/benchmark/lock warnings all block).
  if (strict) {
    for (const finding of findings) {
      if (finding.severity === 'warning') finding.severity = 'error';
    }
  }
  return { findings, manifest };
};

const readJsonl = (path: string): Record<string, unknown>[] => {
  const text = readText(path);
  if (text === null) return [];
  const records: Record<string, unknown>[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (isRecord(parsed)) records.push(parsed);
    } catch {
      // validateProject reports parse errors; context stays best-effort
    }
  }
  return records;
};

const readYamlObject = (path: string): Record<string, unknown> | null => {
  const text = readText(path);
  if (text === null) return null;
  try {
    const parsed: unknown = parseYaml(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

export const buildContext = (projectDir: string): HwbContext => {
  const root = resolve(projectDir);
  const { findings, manifest } = validateProject(root);

  const specDir = join(root, 'spec');
  const specFiles = existsSync(specDir)
    ? readdirSync(specDir)
        .filter((name) => name.endsWith('.md'))
        .sort()
        .map((name) => `spec/${name}`)
    : [];
  const specDocs = specFiles.map((file) => ({
    path: file,
    content: readText(join(root, file)) ?? '',
  }));

  const notesPath = 'notes/notes.md';
  const notesContent = readText(join(root, notesPath));

  const docLocksText = readText(join(root, 'doc-locks.json'));
  let docLocks: Record<string, unknown> = {};
  if (docLocksText !== null) {
    try {
      const parsed: unknown = JSON.parse(docLocksText);
      if (isRecord(parsed) && isRecord(parsed.locks)) docLocks = parsed.locks;
    } catch {
      docLocks = {};
    }
  }

  const circuitsDir = join(root, 'circuits');
  const circuits: string[] = [];
  const walkCircuits = (dir: string, rel: string): void => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.')) continue;
      const childAbs = join(dir, entry.name);
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walkCircuits(childAbs, childRel);
      else if (/\.ya?ml$/i.test(entry.name) && entry.name !== 'library.yaml') circuits.push(`circuits/${childRel}`);
    }
  };
  walkCircuits(circuitsDir, '');

  const benchEvents = readJsonl(join(root, 'events/bench.jsonl'));
  const scenariosDir = join(root, 'reports/debug-scenarios');
  const scenarioFiles = existsSync(scenariosDir)
    ? readdirSync(scenariosDir, { withFileTypes: true })
        .filter((entry) => entry.isFile() && /\.ya?ml$/i.test(entry.name) && !entry.name.startsWith('.'))
        .map((entry) => entry.name)
        .sort()
    : [];
  const scenarios = scenarioFiles.map((file) => {
    const path = `reports/debug-scenarios/${file}`;
    const text = readText(join(scenariosDir, file)) ?? '';
    const parsed = parseDebugScenarioYaml(text, { sourcePath: path });
    const stem = file.replace(/\.ya?ml$/i, '');
    if (!parsed.ok) {
      return {
        id: stem,
        path,
        title: stem,
        steps: 0,
        errors: parsed.errors.length,
        passed: 0,
        failed: 0,
      };
    }
    const merged = mergeBenchScenarioResults([parsed.scenario], benchEvents);
    const steps = (merged.scenarios[0]?.steps ?? []) as Array<{ status?: 'pass' | 'fail' | 'skip' | null }>;
    return {
      id: parsed.scenario.id,
      path,
      title: parsed.scenario.title,
      steps: parsed.scenario.steps.length,
      errors: 0,
      passed: steps.filter((step) => step.status === 'pass').length,
      failed: steps.filter((step) => step.status === 'fail').length,
    };
  });

  const session = readJsonl(join(root, 'events/session.jsonl'));
  const openQuestions = session.filter(
    (event) => (event.kind === 'open_question' || event.needs_you === true) && event.resolved !== true,
  );

  try {
    migrateLegacyBom(root);
  } catch {
    /* validation reports migration conflicts */
  }
  const bomVariantIds = listBomVariantIds(root);
  const bomVariant = bomVariantIds[0] ?? null;
  const bomCurrent = bomVariant === null ? null : readYamlObject(bomCurrentPath(root, bomVariant));
  const versionsDir = bomVariant === null ? null : join(root, bomVariantDirRel(bomVariant), 'versions');
  const versions =
    versionsDir !== null && existsSync(versionsDir)
      ? readdirSync(versionsDir)
          .filter((name) => /\.ya?ml$/i.test(name))
          .map((name) => name.replace(/\.ya?ml$/i, ''))
          .sort()
      : [];

  const locksDir = join(root, 'locks');
  const locks = existsSync(locksDir)
    ? readdirSync(locksDir)
        .filter((name) => name.endsWith('.yaml') && !name.startsWith('_'))
        .sort()
        .flatMap((file) => {
          const lock = readYamlObject(join(locksDir, file));
          if (lock === null) return [];
          return [
            {
              ref: String(lock.ref ?? ''),
              mpn: String(lock.mpn ?? ''),
              status: String(lock.status ?? ''),
            },
          ];
        })
    : [];

  const normalizedDatasheets = listNormalizedDatasheets(root, { verifyQuotes: false }).map((loaded) => ({
    mpn: loaded.mpn,
    path: loaded.path,
    identity: loaded.document?.identity ?? null,
    counts: loaded.counts,
    gaps: loaded.document?.gaps ?? [],
    customSections: loaded.document !== null ? customSectionNames(loaded.document) : [],
  }));

  return {
    projectDir: root,
    manifest,
    specFiles,
    specDocs,
    notes: { path: notesPath, content: notesContent ?? '', exists: notesContent !== null },
    comments: readJsonl(join(root, 'events/comments.jsonl')).slice(-20),
    docLocks,
    circuits: circuits.sort(),
    scenarios,
    decisions: readJsonl(join(root, 'decisions/log.jsonl')),
    openQuestions,
    toolRuns: readJsonl(join(root, 'events/tool.jsonl')),
    bench: benchEvents,
    locks,
    normalizedDatasheets,
    bom: {
      variant: bomVariant,
      revision: typeof bomCurrent?.revision === 'string' ? bomCurrent.revision : null,
      reason: typeof bomCurrent?.reason === 'string' ? bomCurrent.reason : null,
      versions,
      variants: bomVariantIds,
    },
    edaManifest: readYamlObject(join(root, 'eda/manifest.yaml')),
    hea: buildHeaStatus(root, bomVariant),
    findings,
  };
};

const stringifyValue = (value: unknown): string => {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
};

export const formatContextMarkdown = (context: HwbContext): string => {
  const lines: string[] = [];
  const name = context.manifest?.name ?? '(unknown project)';
  lines.push(`# HWB context — ${name}`, '');
  if (context.manifest !== null) {
    lines.push(
      `- **Mode:** ${context.manifest.mode}`,
      `- **Build medium:** ${context.manifest.build_medium ?? '(unset)'}`,
      `- **Desk mode default:** ${context.manifest.desk ?? '(auto)'}`,
      `- **Assembly default:** ${context.manifest.assembly ? JSON.stringify(context.manifest.assembly) : '(unset)'}`,
      `- **Adapters:** schematic=\`${context.manifest.adapters.schematic}\`, pcb=\`${context.manifest.adapters.pcb}\``,
      `- **Visualizer:** \`${context.manifest.visualizer.repo}\` (\`${context.manifest.visualizer.circuits_dir}\`)`,
    );
    if (context.manifest.eda !== undefined) {
      lines.push(
        `- **EDA storage:** \`${context.manifest.eda.project_dir}\` (git_policy=\`${context.manifest.eda.git_policy}\`)`,
      );
    }
  }
  lines.push('');

  lines.push('## Spec', '');
  lines.push(
    context.specFiles.length === 0
      ? '- (no spec markdown yet)'
      : context.specFiles.map((file) => `- \`${file}\``).join('\n'),
  );
  for (const doc of context.specDocs) {
    const content = doc.content.trim();
    if (!content) continue;
    const excerpt =
      content.length > 1200
        ? `${content.slice(0, 1200)}\n\n… (truncated; read \`${doc.path}\` for the full spec)`
        : content;
    lines.push('', `### \`${doc.path}\``, '', excerpt);
  }
  lines.push('');

  if (context.notes.exists && context.notes.content.trim()) {
    const content = context.notes.content.trim();
    const excerpt =
      content.length > 2000 ? `${content.slice(0, 2000)}\n\n… (truncated; read \`${context.notes.path}\`)` : content;
    lines.push('## Notes', '', excerpt, '');
  }

  lines.push('## Current BOM', '');
  lines.push(`- **Variant:** ${context.bom.variant ?? '(none)'}`);
  lines.push(`- **Revision:** ${context.bom.revision ?? '(not initialized)'}`);
  lines.push(`- **Reason:** ${context.bom.reason ?? '—'}`);
  lines.push(
    `- **Versions on disk:** ${context.bom.versions.length === 0 ? '(none)' : context.bom.versions.map((v) => `\`${v}\``).join(', ')}`,
  );
  lines.push('');

  lines.push('## Locks', '');
  lines.push(
    context.locks.length === 0
      ? '- (no locks yet — human gate G2 open)'
      : context.locks.map((lock) => `- \`${lock.ref}\` ${lock.mpn} — ${lock.status.toUpperCase()}`).join('\n'),
  );
  lines.push('');

  lines.push('## Normalized datasheets', '');
  if (context.normalizedDatasheets.length === 0) {
    lines.push(
      '- (none — author one with `hwb datasheet normalize <MPN> --file <draft.json>`; schema/checklists in docs/conventions/datasheets.md)',
    );
  } else {
    for (const sheet of context.normalizedDatasheets) {
      const identity = sheet.identity;
      const identityText =
        identity !== null
          ? `${identity.manufacturer} — ${identity.category} — ${identity.package}${identity.revision !== undefined ? ` (${identity.revision})` : ''}`
          : 'invalid/incomplete';
      lines.push(`- \`${sheet.mpn}\` — \`${sheet.path}\` — ${identityText}`);
      if (sheet.counts !== null) {
        lines.push(
          `  - counts: ${sheet.counts.pins} pins, ${sheet.counts.absolute_maximum} abs-max, ${sheet.counts.recommended_operating} recommended, ${sheet.counts.electrical} electrical, ${sheet.counts.mechanical} mechanical, ${sheet.counts.custom_sections} custom section(s), ${sheet.counts.gaps} gap(s)`,
        );
      }
      if (sheet.customSections.length > 0) {
        lines.push(`  - custom sections: ${sheet.customSections.map((name) => `\`${name}\``).join(', ')}`);
      }
      if (sheet.gaps.length > 0) {
        lines.push(
          `  - gaps: ${sheet.gaps.map((gap) => `${gap.parameter ?? gap.section ?? '?'} — ${gap.reason}`).join('; ')}`,
        );
      }
    }
    lines.push(
      '- Advisory only (never a lock): read `datasheets/normalized/<MPN>.json` (or `hwb file read`) for values + citations.',
    );
  }
  lines.push('');

  const docLockEntries = Object.entries(context.docLocks).sort(([a], [b]) => a.localeCompare(b));
  lines.push('## Docs, comments & circuits', '');
  if (docLockEntries.length === 0) {
    lines.push('- **Doc locks:** (none)');
  } else {
    lines.push(
      '- **Doc locks:** ' +
        docLockEntries
          .map(([path, raw]) => {
            const lock = isRecord(raw) ? raw : {};
            const state = lock.locked === true ? 'locked' : 'unlocked';
            const by = typeof lock.by === 'string' ? ` by ${lock.by}` : '';
            const note = typeof lock.note === 'string' && lock.note.trim() ? ` — ${lock.note.trim()}` : '';
            return `\`${path}\` (${state}${by}${note})`;
          })
          .join(', '),
    );
  }
  lines.push(
    context.circuits.length === 0
      ? '- **Circuits:** (none)'
      : `- **Circuits:** ${context.circuits.map((path) => `\`${path}\``).join(', ')}`,
  );
  if (context.scenarios.length === 0) {
    lines.push('- **Bench scenarios:** (none)');
  } else {
    for (const scenario of context.scenarios) {
      lines.push(
        `- **Scenario \`${scenario.id}\`:** ${scenario.title} — ${scenario.steps} step(s), ${scenario.passed} pass, ${scenario.failed} fail${scenario.errors > 0 ? `, ${scenario.errors} schema error(s)` : ''} (\`${scenario.path}\`)`,
      );
    }
  }
  if (context.comments.length === 0) {
    lines.push('- **Recent comments:** (none)');
  } else {
    for (const raw of context.comments.slice(-8)) {
      const doc = stringifyValue(raw.doc);
      const body = stringifyValue(raw.body);
      const by = raw.by === 'agent' ? 'agent' : 'human';
      lines.push(`- **Comment on \`${doc}\` (${by}):** ${body}`);
    }
  }
  lines.push('');

  lines.push('## Recent decisions', '');
  const recentDecisions = context.decisions.slice(-8);
  lines.push(
    recentDecisions.length === 0
      ? '- (none logged)'
      : recentDecisions
          .map((event) => {
            const topic = stringifyValue(event.topic);
            const decision = stringifyValue(event.decision);
            const scene = event.scene !== undefined ? ` (scene ${stringifyValue(event.scene)})` : '';
            return `- ${topic}: ${decision}${scene}`;
          })
          .join('\n'),
  );
  lines.push('');

  lines.push('## Open questions / NEEDS YOU', '');
  lines.push(
    context.openQuestions.length === 0
      ? '- (none)'
      : context.openQuestions
          .map((event) => {
            const flag = event.needs_you === true ? ' **[NEEDS YOU]**' : '';
            return `- ${stringifyValue(event.body)}${flag}`;
          })
          .join('\n'),
  );
  lines.push('');

  lines.push('## Recent tool runs', '');
  const recentTools = context.toolRuns.slice(-8);
  lines.push(
    recentTools.length === 0
      ? '- (none logged)'
      : recentTools
          .map((event) => {
            const exit = event.exit !== undefined ? ` (exit ${stringifyValue(event.exit)})` : '';
            return `- ${stringifyValue(event.tool)}${exit} — ${stringifyValue(event.ts)}`;
          })
          .join('\n'),
  );
  lines.push('');

  lines.push('## Bench (last entries)', '');
  const recentBench = context.bench.slice(-5);
  lines.push(
    recentBench.length === 0
      ? '- (none logged)'
      : recentBench
          .map(
            (event) =>
              `- step ${stringifyValue(event.step)}: ${stringifyValue(event.result)}${event.note !== undefined ? ` — ${stringifyValue(event.note)}` : ''}`,
          )
          .join('\n'),
  );
  lines.push('');

  lines.push('## EDA manifest', '');
  if (context.edaManifest === null) {
    lines.push('- (missing)');
  } else {
    const exportsValue = context.edaManifest.exports;
    const exportCount = Array.isArray(exportsValue) ? exportsValue.length : 0;
    lines.push(
      `- **Project dir:** \`${stringifyValue(context.edaManifest.project_dir)}\``,
      `- **Git policy:** \`${stringifyValue(context.edaManifest.git_policy)}\``,
      `- **Last opened session:** ${stringifyValue(context.edaManifest.last_opened_session)}`,
      `- **Exports in manifest:** ${exportCount}`,
    );
  }
  lines.push('');

  lines.push('## HEA reference & advisory', '');
  lines.push(
    `- **Reference:** \`${context.hea.catalog.source}\` (${context.hea.catalog.skills.length} skills, ${context.hea.catalog.templates.length} templates, ${context.hea.catalog.calculators.length} calculators)`,
  );
  lines.push(`- **Variant scope:** \`${context.hea.variant ?? '(none)'}\``);
  lines.push(
    `- **Reports found:** ${context.hea.reports.length === 0 ? '(none)' : context.hea.reports.map((report) => `\`${report.path}\`${report.status ? ` (${report.status})` : ''}${report.stale ? ' STALE' : ''}`).join(', ')}`,
  );
  for (const item of context.hea.recommended) {
    lines.push(
      `- **${item.kind}:** \`${item.path}\` (${item.present ? 'present' : 'missing'}; template \`${item.template}\`)`,
    );
  }
  if (context.hea.advisory.length > 0) {
    for (const line of context.hea.advisory) lines.push(`- ADVISORY: ${line}`);
  } else {
    lines.push('- ADVISORY: HEA reports present and current');
  }
  lines.push(`- **Rule:** ${HEA_ADVISORY_NOTE}`);
  lines.push('');

  const errors = context.findings.filter((finding) => finding.severity === 'error');
  const warnings = context.findings.filter((finding) => finding.severity === 'warning');
  lines.push('## Convention check', '');
  lines.push(`- Errors: **${errors.length}**, warnings: **${warnings.length}**`);
  for (const finding of errors.slice(0, 10)) {
    lines.push(`- ERROR \`${finding.code}\` ${finding.ref}: ${finding.message}`);
  }
  for (const finding of warnings.slice(0, 10)) {
    lines.push(`- WARN \`${finding.code}\` ${finding.ref}: ${finding.message}`);
  }
  lines.push('');
  return lines.join('\n');
};

export const PROJECT_ADAPTERS = ['easyeda-mcp', 'kicad', 'skidl', 'import-only'] as const;
export type ProjectAdapter = (typeof PROJECT_ADAPTERS)[number];
export const PROJECT_GIT_POLICIES = ['track', 'ignore', 'manifest_only'] as const;
export type ProjectGitPolicy = (typeof PROJECT_GIT_POLICIES)[number];

export type CreateProjectOptions = {
  name?: string;
  visualizerRepo?: string;
  buildMedium?: ProjectBuildMedium;
  /** Project default desk mode: auto (desk on) or skip (PCB-only). */
  deskMode?: DeskMode;
  /** Project default SMD assembly strategy. */
  assembly?: AssemblyConfig;
  schematicAdapter?: ProjectAdapter;
  pcbAdapter?: ProjectAdapter;
  edaGitPolicy?: ProjectGitPolicy;
  /** Optional visualization adapter (`none` default or `blender`). */
  visualizationAdapter?: (typeof VISUALIZATION_ADAPTER_IDS)[number];
  /** Create a starter netlist at `circuits/<variant>.yaml` (workspace scaffold passes the default). */
  variantName?: string;
  /**
   * Verification mode recorded as the initial `verification.mode` decision. When omitted the
   * scaffold keeps decisions/log.jsonl empty (CLI/tests without workspace defaults).
   */
  verificationMode?: VerificationMode;
  /** Optional human author name attached as `actor` to scaffold events. */
  authorName?: string;
};

const assertAdapterChoice = (value: string, label: string): ProjectAdapter => {
  if (!(PROJECT_ADAPTERS as readonly string[]).includes(value)) {
    throw new Error(`${label} must be one of: ${PROJECT_ADAPTERS.join(', ')} (got: ${value})`);
  }
  return value as ProjectAdapter;
};

const assertGitPolicyChoice = (value: string): ProjectGitPolicy => {
  if (!(PROJECT_GIT_POLICIES as readonly string[]).includes(value)) {
    throw new Error(`edaGitPolicy must be one of: ${PROJECT_GIT_POLICIES.join(', ')} (got: ${value})`);
  }
  return value as ProjectGitPolicy;
};

export const createProject = (targetDir: string, options: CreateProjectOptions = {}): string => {
  const target = resolve(targetDir);
  if (existsSync(target) && statSync(target).isDirectory() && readdirSync(target).length > 0) {
    throw new Error(`Target directory is not empty: ${target}`);
  }
  const slug = options.name ?? target.split('/').filter(Boolean).at(-1) ?? 'project';
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) {
    throw new Error(`Project name must be kebab-case (got: ${slug})`);
  }
  const schematicAdapter = assertAdapterChoice(options.schematicAdapter ?? 'easyeda-mcp', 'schematicAdapter');
  const pcbAdapter = assertAdapterChoice(options.pcbAdapter ?? 'easyeda-mcp', 'pcbAdapter');
  const edaGitPolicy = assertGitPolicyChoice(options.edaGitPolicy ?? 'ignore');
  const visualizationAdapter = options.visualizationAdapter ?? 'none';
  if (!(VISUALIZATION_ADAPTER_IDS as readonly string[]).includes(visualizationAdapter)) {
    throw new Error(
      `visualizationAdapter must be one of: ${VISUALIZATION_ADAPTER_IDS.join(', ')} (got: ${String(visualizationAdapter)})`,
    );
  }
  const buildMedium = options.buildMedium;
  if (buildMedium !== undefined && !isProjectBuildMedium(buildMedium)) {
    throw new Error(`buildMedium must be one of: ${PROJECT_BUILD_MEDIA.join(', ')} (got: ${String(buildMedium)})`);
  }
  const deskMode = options.deskMode;
  if (deskMode !== undefined && !isDeskMode(deskMode)) {
    throw new Error(`deskMode must be one of: ${DESK_MODES.join(', ')} (got: ${String(deskMode)})`);
  }
  const assembly = options.assembly !== undefined ? normalizeAssemblyConfig(options.assembly) : undefined;
  if (assembly && assembly.smd !== undefined && !isAssemblySmd(assembly.smd)) {
    throw new Error(`assembly.smd must be one of: ${ASSEMBLY_SMD_MODES.join(', ')} (got: ${String(assembly.smd)})`);
  }
  if (
    assembly &&
    assembly.breakouts !== undefined &&
    (!Array.isArray(assembly.breakouts) || !assembly.breakouts.every((id) => typeof id === 'string' && id.trim()))
  ) {
    throw new Error('assembly.breakouts must be a list of module ids');
  }
  const variantName = options.variantName;
  if (variantName !== undefined && !isValidVariantName(variantName)) {
    throw new Error(`variantName must be a short variant id (letters, digits, . _ -; got: ${variantName})`);
  }
  const verificationMode = options.verificationMode;
  if (verificationMode !== undefined && !isVerificationMode(verificationMode)) {
    throw new Error(`verificationMode must be one of: full-bench, desk-analysis (got: ${String(verificationMode)})`);
  }
  const authorName = typeof options.authorName === 'string' ? options.authorName.trim() : '';
  if (authorName.length > 80 || /[\r\n\0]/.test(authorName)) {
    throw new Error('authorName must be a single-line string of at most 80 characters');
  }
  mkdirSync(dirname(target), { recursive: true });
  cpSync(PROJECT_TEMPLATE_DIR, target, { recursive: true });

  // New projects start with an empty decisions stream (no copied example decisions).
  mkdirSync(join(target, 'decisions'), { recursive: true });
  const exampleLog = join(target, 'decisions/log.example.jsonl');
  if (existsSync(exampleLog)) rmSync(exampleLog, { force: true });
  writeFileSync(join(target, 'decisions/log.jsonl'), '', 'utf8');

  for (const dir of FULL_PROJECT_DIRS) {
    const abs = join(target, dir);
    mkdirSync(abs, { recursive: true });
    if (readdirSync(abs).length === 0) writeFileSync(join(abs, '.gitkeep'), '', 'utf8');
  }

  const visualizerRepo = options.visualizerRepo ?? REPO_ROOT;
  const replacements: [string, string][] = [
    ['{{project}}', slug],
    ['my-project', slug],
    ['/absolute/path/to/hardware-workbench', visualizerRepo],
    ['eda/PROJECT', `eda/${slug}`],
  ];
  const replacementFiles = [
    'hwb.yaml',
    'AGENTS.md',
    'eda/manifest.yaml',
    'spec/benchmark.md',
    'spec/goals.md',
    'spec/signal-chain.md',
    'spec/power.md',
    'spec/open-questions.md',
    'spec/pcb-plan.md',
  ];
  for (const rel of replacementFiles) {
    const path = join(target, rel);
    let text = readFileSync(path, 'utf8');
    for (const [from, to] of replacements) text = text.replaceAll(from, to);
    if (rel === 'hwb.yaml') {
      text = text
        .replace(/^(\s*schematic:\s*)\S+/m, `$1${schematicAdapter}`)
        .replace(/^(\s*pcb:\s*)\S+/m, `$1${pcbAdapter}`)
        .replace(/^(\s*git_policy:\s*)\S+/m, `$1${edaGitPolicy}`);
      text = text.replace(/^#\s*build_medium:.*\n/m, '');
      if (buildMedium !== undefined) {
        if (/^build_medium:/m.test(text)) {
          text = text.replace(/^build_medium:\s*\S+.*$/m, `build_medium: ${buildMedium}`);
        } else {
          text = text.replace(/^(mode:.*)$/m, `$1\nbuild_medium: ${buildMedium}`);
        }
      }
      text = text.replace(/^#\s*desk:.*\n/m, '').replace(/^#\s*assembly:.*\n/m, '');
      if (deskMode !== undefined) {
        if (/^desk:/m.test(text)) {
          text = text.replace(/^desk:\s*\S+.*$/m, `desk: ${deskMode}`);
        } else {
          text = text.replace(/^(mode:.*)$/m, `$1\ndesk: ${deskMode}`);
        }
      }
      if (assembly !== undefined && Object.keys(assembly).length > 0) {
        const block = stringifyYaml({ assembly }).trimEnd();
        text = text.replace(/^(mode:.*)$/m, `$1\n${block.replace(/\n/g, '\n')}`);
      }
      if (visualizationAdapter !== 'none') {
        const visBlock = stringifyYaml({
          visualization: {
            adapter: visualizationAdapter,
            project_dir: 'visualization',
            output_dir: 'visualization/renders',
            renderer: 'cycles',
            device: 'cpu',
          },
        }).trimEnd();
        text = text.replace(/^(visualizer:\s*\n(?:\s+.*\n)+)/m, `$1\n${visBlock}\n`);
      }
    }
    if (rel === 'eda/manifest.yaml') {
      text = text
        .replace(/^adapter:\s*\S+/m, `adapter: ${schematicAdapter}`)
        .replace(/^git_policy:\s*\S+/m, `git_policy: ${edaGitPolicy}`);
    }
    writeFileSync(path, text, 'utf8');
  }

  if (visualizationAdapter === 'blender') {
    mkdirSync(join(target, 'visualization'), { recursive: true });
    writeFileSync(
      join(target, 'visualization/README.md'),
      '# Product visualization (Blender + Cycles)\n\nRun `hwb visualization status --smoke` to verify Blender, render with the project headless script, then sync hashed renders with `hwb visualization sync --revision <id> --file <path>:<kind>`.\nSee `hardware-workbench/docs/conventions/visualization.md` and `.cursor/skills/hardware-product-visualization/SKILL.md`.\n',
      'utf8',
    );
  }

  // Starter netlist variant so a workspace project opens with a named circuit instead of an empty list.
  if (variantName !== undefined) {
    const starterPath = join(target, 'circuits', `${variantName}.yaml`);
    if (!existsSync(starterPath)) {
      writeFileSync(
        starterPath,
        [
          `# Starter netlist for ${slug} — add parts and nets (agents) or wire on the desk.`,
          `name: ${slug} — ${variantName}`,
          'parts: {}',
          'nets: {}',
          'unconnected: []',
          '',
        ].join('\n'),
        'utf8',
      );
    }
    const variantBomDir = join(target, 'bom/variants', variantName);
    mkdirSync(join(variantBomDir, 'versions'), { recursive: true });
    writeFileSync(
      join(variantBomDir, 'current.yaml'),
      `variant: ${variantName}\nrevision: null\nreason: "not initialized"\nsince: null\n`,
      'utf8',
    );
  }

  if (verificationMode !== undefined) {
    const mode = verificationModeOption(verificationMode);
    appendDecisionEvent(target, {
      scene: 1,
      by: 'human',
      ...(authorName ? { actor: authorName } : {}),
      topic: 'verification.mode',
      decision: mode.decision,
      refs: ['docs/conventions/verification-policy.md'],
    });
  }
  return target;
};

export const conventionsTemplateDir = (): string => PROJECT_TEMPLATE_DIR;

/** Temp helper kept out of tests so tests do not need to know absolute repo paths. */
export const makeTempProject = (options: CreateProjectOptions = {}): string => {
  const base = mkdtempSync(join(tmpdir(), 'hwb-project-'));
  return createProject(join(base, options.name ?? 'test-project'), options);
};
