// Workspace-level defaults used when scaffolding new hardware projects.
// Pure data + helpers shared by the dev API (Node) and the workspace SPA (browser).

import {
  isBuildMedium,
  isDeskMode,
  normalizeAssemblyConfig,
  type AssemblyConfig,
  type BuildMedium,
  type DeskMode,
} from './build-config';
import { isRecord } from './guards';

export const PROJECT_ADAPTERS = ['easyeda-mcp', 'kicad', 'skidl', 'import-only'] as const;
export type ProjectAdapterId = (typeof PROJECT_ADAPTERS)[number];

export const EDA_GIT_POLICIES = ['track', 'ignore', 'manifest_only'] as const;
export type EdaGitPolicy = (typeof EDA_GIT_POLICIES)[number];

export const VERIFICATION_MODES = ['full-bench', 'desk-analysis'] as const;
export type VerificationMode = (typeof VERIFICATION_MODES)[number];

export const GATE_STRICTNESS = ['standard', 'strict'] as const;
export type GateStrictness = (typeof GATE_STRICTNESS)[number];

export const TOOL_KEYS = ['pdftotext', 'easyedaCli', 'kicadCli', 'skidlPython'] as const;
export type ToolKey = (typeof TOOL_KEYS)[number];
export type WorkspaceTools = Record<ToolKey, string>;

export type HistoryRetention = {
  /** Max desk history versions kept per variant; 0 disables the version-count limit. */
  deskHistoryMaxVersions: number;
  /** Max age (days) of unlabeled desk history versions; 0 disables the age limit. */
  deskHistoryMaxAgeDays: number;
};

export type WorkspaceSettings = {
  adapters: {
    schematic: ProjectAdapterId;
    pcb: ProjectAdapterId;
  };
  edaGitPolicy: EdaGitPolicy;
  /** Project root folders scanned for hwb.yaml projects (absolute or ~/...); empty = default root. */
  projectRoots: string[];
  /** Default verification mode recorded as `verification.mode` on new projects. */
  verificationMode: VerificationMode;
  /** Default project build medium (`null` = unset; agent/PO may set it during kickoff). */
  buildMedium: BuildMedium | null;
  /** Default project desk mode (`null` = derive from build medium / auto). */
  deskMode: DeskMode | null;
  /** Default project SMD assembly strategy. */
  assembly: AssemblyConfig;
  /** Default id for the first circuit variant scaffolded in a new project. */
  defaultVariantName: string;
  /** Human author name attached as `actor` to human workspace events; empty = generic `human`. */
  authorName: string;
  /** Validation strictness for gates: `strict` treats warnings as errors. */
  gateStrictness: GateStrictness;
  /** Machine-local toolchain paths; empty = auto-detect on PATH / platform default. */
  tools: WorkspaceTools;
  /** Prune limits for local desk version history. */
  retention: HistoryRetention;
};

/** Default root used when no project roots are configured (must match project-registry.ts). */
export const DEFAULT_PROJECT_ROOT = '~/hardware-projects';
export const DEFAULT_VARIANT_NAME = 'prototype-v1';
export const DEFAULT_DESK_HISTORY_MAX_VERSIONS = 100;
export const DEFAULT_DESK_HISTORY_MAX_AGE_DAYS = 90;

export type WorkspaceSettingsResponse = {
  settings: WorkspaceSettings;
  defaults: WorkspaceSettings;
};

export type WorkspaceToolStatus = {
  key: ToolKey;
  configured: string;
  resolved: string | null;
  available: boolean;
  version: string | null;
  detail: string | null;
};

/** Template defaults applied by `hwb project new` when nothing else is configured. */
export const DEFAULT_WORKSPACE_SETTINGS: Readonly<WorkspaceSettings> = {
  adapters: { schematic: 'easyeda-mcp', pcb: 'easyeda-mcp' },
  edaGitPolicy: 'ignore',
  projectRoots: [],
  verificationMode: 'full-bench',
  buildMedium: null,
  deskMode: null,
  assembly: {},
  defaultVariantName: DEFAULT_VARIANT_NAME,
  authorName: '',
  gateStrictness: 'standard',
  tools: { pdftotext: '', easyedaCli: '', kicadCli: '', skidlPython: '' },
  retention: {
    deskHistoryMaxVersions: DEFAULT_DESK_HISTORY_MAX_VERSIONS,
    deskHistoryMaxAgeDays: DEFAULT_DESK_HISTORY_MAX_AGE_DAYS,
  },
};

export type AdapterOption = {
  value: ProjectAdapterId;
  label: string;
  hint: string;
};

export const ADAPTER_OPTIONS: readonly AdapterOption[] = [
  {
    value: 'easyeda-mcp',
    label: 'EasyEDA Pro (MCP)',
    hint: 'Proof adapter — EasyEDA Pro folder project with CLI/MCP netlist, DRC and fab exports.',
  },
  {
    value: 'kicad',
    label: 'KiCad',
    hint: 'Product alternate — KiCad netlist, schematic and PCB path.',
  },
  {
    value: 'skidl',
    label: 'SKiDL',
    hint: 'Product alternate — Python netlist generator normalised through the KiCad importer.',
  },
  {
    value: 'import-only',
    label: 'Import only',
    hint: 'No native EDA editor — consume imported schematic/netlist/PCB exports only.',
  },
];

export type GitPolicyOption = {
  value: EdaGitPolicy;
  label: string;
  hint: string;
};

export const EDA_GIT_POLICY_OPTIONS: readonly GitPolicyOption[] = [
  {
    value: 'ignore',
    label: 'ignore (day-to-day)',
    hint: 'Day-to-day editing: the EDA folder is gitignored; eda/manifest.yaml stays in git.',
  },
  {
    value: 'track',
    label: 'track (proof snapshot)',
    hint: 'Proof snapshot / reproducible clone: the whole EDA project folder is committed.',
  },
  {
    value: 'manifest_only',
    label: 'manifest_only (strict)',
    hint: 'Strict: EDA files stay local and any export must be recorded in eda/manifest.yaml.',
  },
];

export type VerificationModeOption = {
  value: VerificationMode;
  label: string;
  hint: string;
  /** Gate-level details shown on the selectable card + Settings help. */
  details: readonly string[];
  /** Decision text written to `decisions/log.jsonl` (topic `verification.mode`) at scaffold. */
  decision: string;
};

export const VERIFICATION_MODE_OPTIONS: readonly VerificationModeOption[] = [
  {
    value: 'full-bench',
    label: 'Mode A — full bench',
    hint: 'Datasheet locks, physical bench measurements and human first power-up are all required.',
    details: [
      'G2: datasheet-analysis review + human pin locks required',
      'G5: physical bench checklist measurements required',
      'G6: human first power-up required',
      'Best when analog bench behavior is the proof (audio path, delays, power stages)',
    ],
    decision:
      'Mode A: full bench — datasheet-analysis review + human pin locks, physical bench measurements and human first power-up required.',
  },
  {
    value: 'desk-analysis',
    label: 'Mode B — desk + datasheet analysis',
    hint: 'Physical bench measurements are waived; datasheet locks and LVS/desk proof remain required.',
    details: [
      'G2: datasheet-analysis review + human pin locks required',
      'G5: physical bench measurements waived (record the waiver decision)',
      'LVS / breadboard proof + schematic/PCB netlist parity required',
      'G6: first power-up stays human-only if the board is built',
    ],
    decision:
      'Mode B: desk + datasheet analysis — physical bench measurements waived; datasheet-analysis review + human pin locks and LVS/desk proof required.',
  },
];

export type GateStrictnessOption = {
  value: GateStrictness;
  label: string;
  hint: string;
  details: readonly string[];
};

export const GATE_STRICTNESS_OPTIONS: readonly GateStrictnessOption[] = [
  {
    value: 'standard',
    label: 'Standard',
    hint: 'Warnings stay advisory; validation fails only on errors.',
    details: [
      '`hwb validate` fails on errors only',
      'Draft locks (`status: draft`) are reported by audit, not validation',
    ],
  },
  {
    value: 'strict',
    label: 'Strict',
    hint: 'Warnings block validation, and draft locks must be human-locked first.',
    details: [
      '`hwb validate` treats every warning as an error',
      'Any draft lock fails with `LOCK_NOT_LOCKED`',
      'Override for one CLI run with `hwb validate --strict`',
    ],
  },
];

export type ToolOption = {
  key: ToolKey;
  label: string;
  placeholder: string;
  /** Environment variable or wrapper that also selects this tool. */
  env: string;
  hint: string;
  install: string[];
  links: readonly { label: string; url: string }[];
};

export const TOOL_OPTIONS: readonly ToolOption[] = [
  {
    key: 'pdftotext',
    label: 'pdftotext (Poppler)',
    placeholder: 'pdftotext (on PATH) or /opt/homebrew/bin/pdftotext',
    env: 'PATH',
    hint: 'Extracts datasheet PDF page text for quote hashing and pin-table extraction (`hwb datasheet extract`, lock evidence checks).',
    install: [
      'macOS: brew install poppler',
      'Debian/Ubuntu: sudo apt install poppler-utils',
      'Fedora: sudo dnf install poppler-utils',
      'Windows: install Poppler for Windows and add its bin/ folder to PATH',
    ],
    links: [
      { label: 'Poppler downloads', url: 'https://poppler.freedesktop.org/' },
      { label: 'Homebrew poppler', url: 'https://formulae.brew.sh/formula/poppler' },
    ],
  },
  {
    key: 'easyedaCli',
    label: 'EasyEDA Pro executable',
    placeholder: '/Applications/EasyEDA-Pro.app/Contents/MacOS/EasyEDA-Pro',
    env: 'HWB_EASYEDA_CLI',
    hint: 'Used by `scripts/easyeda-cli.mjs` (CLI/MCP handoff for EasyEDA Pro folder projects). Install the EasyEDA Pro desktop client, then point this at its executable.',
    install: [
      'Download and install EasyEDA Pro (desktop client) from easyeda.com/pro',
      'macOS default: /Applications/EasyEDA-Pro.app/Contents/MacOS/EasyEDA-Pro',
      'Run through `node scripts/easyeda-cli.mjs doctor` with full filesystem access',
      'You can also select a custom path with HWB_EASYEDA_CLI',
    ],
    links: [
      { label: 'EasyEDA Pro download', url: 'https://easyeda.com/pro' },
      { label: 'EasyEDA Pro docs', url: 'https://docs.easyeda.com/en/Pro/' },
    ],
  },
  {
    key: 'kicadCli',
    label: 'KiCad CLI (kicad-cli)',
    placeholder: '/Applications/KiCad/KiCad.app/Contents/MacOS/kicad-cli',
    env: 'PATH',
    hint: 'KiCad command-line tool for schematic/PCB netlist, DRC and export steps on the KiCad adapter path.',
    install: [
      'macOS: brew install --cask kicad (or download from kicad.org)',
      'Linux: sudo apt install kicad (or your distro package)',
      'Windows: run the KiCad installer from kicad.org/download',
    ],
    links: [
      { label: 'KiCad downloads', url: 'https://www.kicad.org/download/' },
      { label: 'kicad-cli docs', url: 'https://docs.kicad.org/' },
    ],
  },
  {
    key: 'skidlPython',
    label: 'SKiDL Python interpreter',
    placeholder: '/usr/bin/python3 or .venv/bin/python',
    env: 'PATH',
    hint: 'Python interpreter with SKiDL installed for Python netlist generation on the SKiDL adapter path.',
    install: [
      'Install Python 3.10+ if needed',
      'Install SKiDL: python3 -m pip install skidl',
      'Point this at the interpreter (or venv python) that has skidl importable',
    ],
    links: [
      { label: 'SKiDL install docs', url: 'https://github.com/devbisme/skidl' },
      { label: 'SKiDL on PyPI', url: 'https://pypi.org/project/skidl/' },
    ],
  },
];

export const isProjectAdapterId = (value: unknown): value is ProjectAdapterId =>
  typeof value === 'string' && (PROJECT_ADAPTERS as readonly string[]).includes(value);

export const isEdaGitPolicy = (value: unknown): value is EdaGitPolicy =>
  typeof value === 'string' && (EDA_GIT_POLICIES as readonly string[]).includes(value);

export const isVerificationMode = (value: unknown): value is VerificationMode =>
  typeof value === 'string' && (VERIFICATION_MODES as readonly string[]).includes(value);

export const isGateStrictness = (value: unknown): value is GateStrictness =>
  typeof value === 'string' && (GATE_STRICTNESS as readonly string[]).includes(value);

/** Variant ids double as file names (`circuits/<id>.yaml`). */
export const VARIANT_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
export const isValidVariantName = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 64 && VARIANT_NAME_PATTERN.test(value);

/** Normalize a value into a clean list of unique project root paths. */
export const normalizeProjectRoots = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const roots: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const root = item.trim();
    if (!root || seen.has(root)) continue;
    seen.add(root);
    roots.push(root);
  }
  return roots;
};

export const normalizeToolPaths = (value: unknown): WorkspaceTools => {
  const out: WorkspaceTools = { ...DEFAULT_WORKSPACE_SETTINGS.tools };
  if (isRecord(value)) {
    for (const key of TOOL_KEYS) {
      if (typeof value[key] === 'string') out[key] = value[key]!.trim();
    }
  }
  return out;
};

export const RETENTION_LIMITS: Readonly<HistoryRetention> = {
  deskHistoryMaxVersions: 100000,
  deskHistoryMaxAgeDays: 36500,
};

const normalizePositiveInt = (value: unknown, fallback: number, max: number): number => {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) return fallback;
  if (value < 0 || value > max) return fallback;
  return value;
};

export const normalizeRetention = (value: unknown): HistoryRetention => {
  const defaults = { ...DEFAULT_WORKSPACE_SETTINGS.retention };
  if (!isRecord(value)) return defaults;
  return {
    deskHistoryMaxVersions: normalizePositiveInt(
      value.deskHistoryMaxVersions,
      defaults.deskHistoryMaxVersions,
      RETENTION_LIMITS.deskHistoryMaxVersions,
    ),
    deskHistoryMaxAgeDays: normalizePositiveInt(
      value.deskHistoryMaxAgeDays,
      defaults.deskHistoryMaxAgeDays,
      RETENTION_LIMITS.deskHistoryMaxAgeDays,
    ),
  };
};

export const cloneWorkspaceSettings = (settings: WorkspaceSettings): WorkspaceSettings => ({
  adapters: { schematic: settings.adapters.schematic, pcb: settings.adapters.pcb },
  edaGitPolicy: settings.edaGitPolicy,
  projectRoots: [...(settings.projectRoots ?? [])],
  verificationMode: settings.verificationMode,
  buildMedium: settings.buildMedium ?? null,
  deskMode: settings.deskMode ?? null,
  assembly: normalizeAssemblyConfig(settings.assembly),
  defaultVariantName: settings.defaultVariantName,
  authorName: settings.authorName,
  gateStrictness: settings.gateStrictness,
  tools: normalizeToolPaths(settings.tools),
  retention: normalizeRetention(settings.retention),
});

export const defaultWorkspaceSettings = (): WorkspaceSettings =>
  cloneWorkspaceSettings(DEFAULT_WORKSPACE_SETTINGS as WorkspaceSettings);

/**
 * Best-effort normalisation for reads / responses: missing or invalid fields fall back to
 * template defaults (per field). Writes validate strictly instead.
 */
export const normalizeWorkspaceSettings = (value: unknown): WorkspaceSettings => {
  const settings = defaultWorkspaceSettings();
  if (!isRecord(value)) return settings;
  const adapters = isRecord(value.adapters) ? value.adapters : {};
  if (isProjectAdapterId(adapters.schematic)) settings.adapters.schematic = adapters.schematic;
  if (isProjectAdapterId(adapters.pcb)) settings.adapters.pcb = adapters.pcb;
  if (isEdaGitPolicy(value.edaGitPolicy)) settings.edaGitPolicy = value.edaGitPolicy;
  settings.projectRoots = normalizeProjectRoots(value.projectRoots);
  if (isVerificationMode(value.verificationMode)) settings.verificationMode = value.verificationMode;
  if (isBuildMedium(value.buildMedium)) settings.buildMedium = value.buildMedium;
  if (isDeskMode(value.deskMode)) settings.deskMode = value.deskMode;
  settings.assembly = normalizeAssemblyConfig(value.assembly);
  if (isValidVariantName(value.defaultVariantName)) settings.defaultVariantName = value.defaultVariantName;
  if (typeof value.authorName === 'string' && value.authorName.trim().length <= 80) {
    settings.authorName = value.authorName.trim();
  }
  if (isGateStrictness(value.gateStrictness)) settings.gateStrictness = value.gateStrictness;
  settings.tools = normalizeToolPaths(value.tools);
  settings.retention = normalizeRetention(value.retention);
  return settings;
};

export const adapterOption = (value: ProjectAdapterId): AdapterOption =>
  ADAPTER_OPTIONS.find((option) => option.value === value) ?? ADAPTER_OPTIONS[0]!;

export const gitPolicyOption = (value: EdaGitPolicy): GitPolicyOption =>
  EDA_GIT_POLICY_OPTIONS.find((option) => option.value === value) ?? EDA_GIT_POLICY_OPTIONS[0]!;

export const verificationModeOption = (value: VerificationMode): VerificationModeOption =>
  VERIFICATION_MODE_OPTIONS.find((option) => option.value === value) ?? VERIFICATION_MODE_OPTIONS[0]!;

export const gateStrictnessOption = (value: GateStrictness): GateStrictnessOption =>
  GATE_STRICTNESS_OPTIONS.find((option) => option.value === value) ?? GATE_STRICTNESS_OPTIONS[0]!;

export const summarizeWorkspaceSettings = (
  settings: Pick<WorkspaceSettings, 'adapters' | 'edaGitPolicy'> &
    Partial<
      Pick<
        WorkspaceSettings,
        'verificationMode' | 'buildMedium' | 'deskMode' | 'defaultVariantName' | 'authorName' | 'gateStrictness'
      >
    >,
): string => {
  const parts = [
    `schematic ${settings.adapters.schematic}`,
    `pcb ${settings.adapters.pcb}`,
    `EDA git ${settings.edaGitPolicy}`,
  ];
  if (settings.verificationMode) parts.push(`verification ${settings.verificationMode}`);
  if (settings.buildMedium) parts.push(`build ${settings.buildMedium}`);
  if (settings.deskMode) parts.push(`desk ${settings.deskMode}`);
  if (settings.defaultVariantName) parts.push(`variant ${settings.defaultVariantName}`);
  if (settings.gateStrictness) parts.push(`gates ${settings.gateStrictness}`);
  if (settings.authorName) parts.push(`author ${settings.authorName}`);
  return parts.join(' · ');
};
