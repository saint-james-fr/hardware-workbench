// Workspace-level defaults used when scaffolding new hardware projects.
// Pure data + helpers shared by the dev API (Node) and the workspace SPA (browser).

export const PROJECT_ADAPTERS = ['easyeda-mcp', 'kicad', 'skidl', 'import-only'] as const;
export type ProjectAdapterId = (typeof PROJECT_ADAPTERS)[number];

export const EDA_GIT_POLICIES = ['track', 'ignore', 'manifest_only'] as const;
export type EdaGitPolicy = (typeof EDA_GIT_POLICIES)[number];

export type WorkspaceSettings = {
  adapters: {
    schematic: ProjectAdapterId;
    pcb: ProjectAdapterId;
  };
  edaGitPolicy: EdaGitPolicy;
};

export type WorkspaceSettingsResponse = {
  settings: WorkspaceSettings;
  defaults: WorkspaceSettings;
};

/** Template defaults applied by `hwb project new` when nothing else is configured. */
export const DEFAULT_WORKSPACE_SETTINGS: Readonly<WorkspaceSettings> = {
  adapters: { schematic: 'easyeda-mcp', pcb: 'easyeda-mcp' },
  edaGitPolicy: 'ignore',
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

export const isProjectAdapterId = (value: unknown): value is ProjectAdapterId =>
  typeof value === 'string' && (PROJECT_ADAPTERS as readonly string[]).includes(value);

export const isEdaGitPolicy = (value: unknown): value is EdaGitPolicy =>
  typeof value === 'string' && (EDA_GIT_POLICIES as readonly string[]).includes(value);

export const cloneWorkspaceSettings = (settings: WorkspaceSettings): WorkspaceSettings => ({
  adapters: { schematic: settings.adapters.schematic, pcb: settings.adapters.pcb },
  edaGitPolicy: settings.edaGitPolicy,
});

export const defaultWorkspaceSettings = (): WorkspaceSettings =>
  cloneWorkspaceSettings(DEFAULT_WORKSPACE_SETTINGS as WorkspaceSettings);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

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
  return settings;
};

export const adapterOption = (value: ProjectAdapterId): AdapterOption =>
  ADAPTER_OPTIONS.find((option) => option.value === value) ?? ADAPTER_OPTIONS[0]!;

export const gitPolicyOption = (value: EdaGitPolicy): GitPolicyOption =>
  EDA_GIT_POLICY_OPTIONS.find((option) => option.value === value) ?? EDA_GIT_POLICY_OPTIONS[0]!;

export const summarizeWorkspaceSettings = (settings: WorkspaceSettings): string =>
  `schematic ${settings.adapters.schematic} · pcb ${settings.adapters.pcb} · EDA git ${settings.edaGitPolicy}`;
