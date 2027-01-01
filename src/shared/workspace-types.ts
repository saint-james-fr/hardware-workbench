// Shared workspace/frontend data contracts (client + dev API). No Node imports here.

import type {
  EdaGitPolicy,
  ProjectAdapterId,
  VerificationMode,
  WorkspaceSettingsResponse,
  WorkspaceToolStatus,
} from './workspace-settings';
import type { AssemblyConfig, BuildConfigView, BuildMedium, DeskMode } from './build-config';

export * from './workspace-settings';
export * from './build-config';

export type StageId = 'kickoff' | 'spec' | 'bom' | 'eda' | 'bredbord' | 'pcb' | 'release';
export type StageState = 'done' | 'needs' | 'blank' | 'skipped';
export type ActorName = 'human' | 'agent' | 'tool' | 'compiler' | 'system';
export type DocActor = 'human' | 'agent';

export type StageRow = {
  id: StageId;
  state: StageState;
  latest: string;
  updated: string | null;
  href: string;
};

export type HistoryEvent = {
  id: string;
  ts: string;
  stage: StageId;
  title: string;
  detail: string;
  actor: ActorName;
  kind?: string;
  source?: 'decisions' | 'events' | 'bench' | 'locks' | 'docs';
};

export type ArtifactEntry = {
  path: string;
  label: string;
  group: string;
  kind: string;
  bytes: number;
  updatedAt: string | null;
  stage: StageId;
  url: string;
  editable?: boolean;
};

export type RenderMediaKind = 'image' | 'video' | 'other';

export type RenderEntryStatus = 'synced' | 'draft' | 'unverified' | 'missing' | 'hash-mismatch';

/** One product-visualization render surfaced by the workspace render gallery. */
export type RenderEntry = {
  path: string;
  /** Workspace content URL when the file exists on disk, else null. */
  url: string | null;
  /** Manifest `kind` (hero, exploded, top, …) or file stem for unsynced drafts. */
  kind: string;
  label: string;
  media: RenderMediaKind;
  variant: string | null;
  revision: string | null;
  ts: string | null;
  sha256: string | null;
  bytes: number | null;
  updatedAt: string | null;
  status: RenderEntryStatus;
  unsynced: boolean;
};

export type RenderGalleryView = {
  configured: boolean;
  adapter: string;
  projectDir: string;
  outputDir: string;
  manifestPath: string;
  manifestExists: boolean;
  revision: string | null;
  activeVariant: string | null;
  entries: RenderEntry[];
  warnings: string[];
};

export type EnclosureFinding = {
  code: string;
  severity: 'error' | 'warning';
  ref: string;
  message: string;
  expected?: unknown;
  actual?: unknown;
  next_action?: string;
};

export type EnclosurePrinter = {
  name: string;
  simulated: boolean;
  bed_mm: [number, number, number];
  nozzle_mm: number;
  layer_mm: number;
  material: string;
};

/** Measured on the exported files of one printed part. */
export type EnclosurePartReport = {
  kind: string;
  role: string;
  size_mm: number[];
  volume_cm3: number;
  /** Weight at 100 % infill: an upper bound. */
  mass_g: number;
  layers: number;
  thinnest_wall_mm: number;
  nearest_component: string | null;
  nearest_component_mm: number | null;
  widest_bridge_mm: number;
  screw_engagement_mm: number | null;
  triangles: number;
};

/** Optional 3D-printed enclosure of the active variant (docs/conventions/enclosure.md). */
export type EnclosureView = {
  configured: boolean;
  adapter: string;
  variant: string | null;
  state: 'off' | 'invalid' | 'no-spec' | 'not-built' | 'stale' | 'ready';
  specPath: string | null;
  specExists: boolean;
  manifestPath: string;
  revision: string | null;
  builtAt: string | null;
  printer: EnclosurePrinter;
  parts: Record<string, EnclosurePartReport>;
  files: Array<{ kind: string; path: string; sha256: string; url: string | null }>;
  findings: EnclosureFinding[];
  /** The Python environment of the adapter is installed on this machine. */
  engineReady: boolean;
};

export type BomItem = {
  ref: string;
  mpn: string;
  description: string;
  qty: number | string;
  footprint?: string;
  grade?: string;
  note?: string;
  /** Extra BOM metadata (see docs/conventions/bom.md): extra class and pack/coverage info. */
  kind?: string;
  needed_qty?: number;
  order_qty?: number;
  pack_size?: number;
  used_by?: string[];
  for_ref?: string;
  included_on?: string;
  /** Project-relative thumbnail served through the workspace content route, when mapped in assets/bom/manifest.yaml. */
  imageUrl?: string;
  imageAlt?: string;
  /** Datasheet artifact URL (local project PDF or external HTTP(S) URL). */
  datasheetUrl?: string;
  datasheetLabel?: string;
  /** Manufacturer/product/source URL from the BOM asset manifest. */
  sourceUrl?: string;
  sourceLabel?: string;
  /** Vendor search URL derived from the MPN (always present for a non-empty MPN). */
  searchUrl?: string;
};

export type BomSummary = {
  variant: string | null;
  revision: string | null;
  reason: string | null;
  currentFile: string | null;
  items: BomItem[];
  versions: string[];
  exports: string[];
  orders: string[];
};

export type BomVersionSummary = {
  revision: string;
  variant: string;
  reason: string | null;
  since: string | null;
  status: string | null;
  source: string | null;
  file: string | null;
  isCurrent: boolean;
  itemCount: number;
};

export type BomVersionDetail = {
  revision: string;
  variant: string;
  reason: string | null;
  since: string | null;
  status: string | null;
  source: string | null;
  file: string | null;
  links: Record<string, string>;
  items: BomItem[];
};

export type BomDiffChange = {
  field: string;
  before: string;
  after: string;
};

export type BomDiffEntry = {
  ref: string;
  status: 'added' | 'removed' | 'changed';
  changes: BomDiffChange[];
  before: BomItem | null;
  after: BomItem | null;
};

export type BomWorkspaceView = {
  projectId: string;
  variant: string | null;
  currentRevision: string | null;
  currentFile: string | null;
  versions: BomVersionSummary[];
  selected: BomVersionDetail | null;
  previousRevision: string | null;
  diff: BomDiffEntry[];
  exports: string[];
  orders: string[];
};

export type BomExportRequest = {
  vendor: 'digikey' | 'jlcpcb';
  revision?: string | null;
  variant?: string | null;
};

export type BomRevisionCreateRequest = {
  variant?: string | null;
  reason: string;
  from?: string | null;
  revision?: string | null;
  since?: string | null;
};

export type BomRevisionCreateResult = {
  variant: string;
  revision: string;
  from: string | null;
  versionPath: string;
  currentPath: string;
};

export type VariantCreateRequest = {
  id: string;
  name?: string | null;
  from?: string | null;
  copyLayout?: boolean;
  /** Optional variant build medium override; omit to inherit the project default. */
  buildMedium?: BuildMedium | null;
  /** Optional variant desk mode override; omit to inherit the project default. */
  deskMode?: DeskMode | null;
  /** Optional variant SMD assembly strategy override. */
  assembly?: AssemblyConfig | null;
};

export type VariantCreateResult = {
  id: string;
  name: string;
  path: string;
  bomCurrentPath: string;
};

export type BomExportResultView = {
  vendor: string;
  variant: string;
  revision: string;
  artifact: string;
  sha256: string;
  rows: number;
  format: string;
};

export type WorkspaceUploadFile = {
  name: string;
  dataUrl: string;
};

export type BomImportUploadRequest = {
  fileName: string;
  dataUrl: string;
  reason?: string | null;
  revision?: string | null;
  variant?: string | null;
};

export type BomImportUploadResult = {
  variant?: string | null;
  revision: string | null;
  versionPath: string | null;
  currentPath: string | null;
  items: number;
  warnings: Array<{ code: string; severity: string; row?: number; ref?: string; message: string }>;
  source: string;
  dryRun: boolean;
};

export type OrderAttachUploadRequest = {
  files: WorkspaceUploadFile[];
  vendor: string;
  bomRevision: string;
  variant?: string | null;
  kind?: 'parts' | 'pcb-fab';
  orderId?: string | null;
  placed?: string | null;
  note?: string | null;
};

export type OrderAttachUploadResult = {
  variant?: string | null;
  orderId: string;
  orderDir: string;
  indexPath: string;
  files: Array<{ path: string; role: string; in_git: boolean }>;
  mappingStatus: string;
  lines: Array<{ order_line: number; bom_ref: string | null; mpn: string; qty: number | null }>;
  warnings: string[];
};

export type SchematicSummary = {
  adapter: string | null;
  projectPath: string | null;
  manifest: Record<string, unknown> | null;
  artifacts: string[];
  status: string | null;
  easyedaUrl: string | null;
};

/** Emit the engine-drawn schematic PDF from a variant netlist (local, no EDA app involved). */
export type SchematicEmitRequest = {
  variantId?: string | null;
};

export type SchematicEmitResult = {
  variantId: string;
  source: string;
  artifact: string;
  url: string;
  sha256: string;
  bytes: number;
  emittedAt: string;
  title: string;
  sheets: number;
  symbols: number;
  nets: number;
};

export type PcbExportRow = {
  kind: string;
  path: string;
  sha256: string | null;
  ts: string | null;
};

export type PcbSummary = {
  revision: string | null;
  status: string | null;
  artifacts: string[];
  exports: Record<string, string>;
  manifest: Record<string, unknown> | null;
  /** Declared `pcb.source` from the variant manifest entry (EasyEDA `.epcb2` or KiCad `.kicad_pcb`). */
  source?: string | null;
  /** Variant EDA project dir (`manifest.project_dir` / `hwb.yaml eda.project_dir` / `meta.eda`). */
  projectDir?: string | null;
  /** PCB BOM revision linked in the manifest (`pcb.bom_revision`). */
  bomRevision?: string | null;
  /** DRC result text from `pcb.drc` or the versioned DRC report export. */
  drc?: string | null;
  /** Manifest `exports[]` rows filtered to PCB exports, including sha256/ts. */
  exportRows?: PcbExportRow[];
};

/** Effective EDA configuration for the selected variant (hwb.yaml defaults + circuits/<variant>.yaml meta.eda). */
export type EffectiveEdaView = {
  variant: string | null;
  adapters: { schematic: string | null; pcb: string | null };
  projectDir: string | null;
  projectName: string | null;
  gitPolicy: string | null;
};

/** Read-only PCB emit readiness (hwb pcb emit); embedded in workspace overview. */
export type PcbReadiness = {
  variant?: string | null;
  adapter: string | null;
  projectDir: string | null;
  indexPath: string | null;
  indexExists: boolean;
  pcbPath: string | null;
  pcbExists: boolean;
  manifestPath: string;
  manifestExists: boolean;
  manifestAdapter: string | null;
  revision: string | null;
  pcbStatus: string | null;
  schematicStatus: string | null;
  schematicReady: boolean;
  exports: number;
  gerberPresent: boolean;
  status: string;
  message: string;
  /** Declared `pcb.source` from the variant manifest entry. */
  pcbSource?: string | null;
  /** PCB BOM revision linked in the manifest (`pcb.bom_revision`). */
  bomRevision?: string | null;
  /** DRC result text from `pcb.drc` or the versioned DRC report export. */
  drc?: string | null;
  /** Result of `hwb pcb fab-check` on the variant's board; null when it does not apply (no KiCad board). */
  fabCheck?: { status: 'pass' | 'fail'; errors: number; warnings: number } | null;
};

export type DocComment = {
  id: string;
  ts: string;
  by: DocActor;
  /** Configured human author name (`actor` field), when set in workspace settings. */
  actor?: string;
  doc: string;
  quote?: string;
  body: string;
  parent?: string;
  /** Project-relative image paths attached to the comment (e.g. assets/notes/<hash>.png). */
  images?: string[];
};

export type DocLock = {
  locked: boolean;
  by: string;
  /** Configured human author name (`actor` field), when set in workspace settings. */
  actor?: string;
  at: string;
  note?: string;
};

export type DocLocksFile = {
  version: 1;
  locks: Record<string, DocLock>;
};

export type SpecDocView = {
  path: string;
  title: string;
  content: string;
  updatedAt: string | null;
  edited: boolean;
  locked: boolean;
  lock?: DocLock | null;
};

export type DecisionEntry = {
  ts?: string;
  kind?: string;
  by?: string;
  /** An agent wrote down a decision that the human made. */
  via?: 'agent';
  /** Configured human author name (`actor` field), when set in workspace settings. */
  actor?: string;
  topic?: string;
  decision?: string;
  rejected?: string[];
  refs?: string[];
  scene?: number;
  seeded?: boolean;
  supersedes?: string;
  [key: string]: unknown;
};

export type DebugProbePoint = {
  ref?: string;
  pin?: string | number;
  hole?: string;
  net?: string;
};

export type DebugInstrument = {
  kind: 'multimeter';
  /** Engine meter mode: off/dcv/acv/hz/ohm/diode/cont/ma/a. */
  mode: string;
};

export type DebugExpect = {
  min?: number;
  max?: number;
  unit?: string;
};

export type DebugStep = {
  step: number | string;
  title: string;
  detail?: string;
  explain?: string;
  refs?: string[];
  probes?: { red?: DebugProbePoint; black?: DebugProbePoint };
  instrument?: DebugInstrument;
  /** Human-readable expected result (display only). */
  expected?: string;
  /** Optional structured numeric range used by validation, the simulator cross-check and suggestions. */
  expect?: DebugExpect;
  /** Optional answer shape for the Bench panel. */
  answer?: 'pass-fail' | 'number' | 'text';
};

export type DebugScenario = {
  id: string;
  title: string;
  createdBy: string;
  goal?: string;
  /** Variant the scenario belongs to; absent = project-wide (shown under every variant). */
  variant?: string;
  selection?: string[];
  steps: DebugStep[];
  sourcePath?: string;
  errors?: string[];
};

export type DebugScenarioView = DebugScenario & {
  steps: Array<
    DebugStep & {
      status: 'pass' | 'fail' | 'skip' | null;
      lastEvent?: Record<string, unknown> | null;
    }
  >;
  lastEvent?: Record<string, unknown> | null;
};

export type ProjectLockView = {
  path: string;
  ref: string;
  mpn: string;
  package: string | null;
  status: string;
  effectiveStatus: string;
  staleReason: string | null;
  [key: string]: unknown;
};

export type ProjectDocView = {
  path: string;
  label: string;
  group: string;
  kind: string;
  bytes: number;
};

export type ProjectLike = {
  id: string;
  name: string;
  dir: string;
  mode: string | null;
  buildMedium?: BuildMedium | null;
  deskMode?: DeskMode | null;
  assembly?: AssemblyConfig;
  adapters: { schematic: string | null; pcb: string | null };
  variants: Array<{
    id: string;
    name: string;
    path: string;
    kind?: string;
    deskLayoutMode?: 'desk' | 'skip' | 'auto' | 'partial';
    buildMedium?: BuildMedium | null;
    buildMediumSource?: 'variant' | 'project' | 'unset';
    deskSource?: 'variant' | 'project' | 'build_medium' | 'default';
    assembly?: AssemblyConfig;
    assemblySource?: 'variant' | 'project' | 'unset';
    mirrorPath?: string | null;
  }>;
  bomRevision: string | null;
  locks: ProjectLockView[];
  needsYou: Array<{ id: string; kind: string; title: string; detail: string; target?: string }>;
  docs: ProjectDocView[];
  context: Record<string, unknown> | null;
  edaManifest: Record<string, unknown> | null;
};

export type WorkspaceOverview = {
  projectId: string;
  variantId: string | null;
  generatedAt: string;
  project: ProjectLike;
  stages: StageRow[];
  recent: HistoryEvent[];
  history: HistoryEvent[];
  artifacts: ArtifactEntry[];
  renders?: RenderGalleryView | null;
  enclosure?: EnclosureView | null;
  bom: BomSummary | null;
  schematic: SchematicSummary | null;
  pcb: PcbSummary | null;
  pcbReadiness: PcbReadiness | null;
  effectiveEda: EffectiveEdaView;
  buildConfig?: BuildConfigView;
  docLocks: Record<string, DocLock>;
  needsYou: Array<{ id: string; kind: string; title: string; detail: string; target?: string }>;
};

export type SpecWorkspaceView = {
  docs: SpecDocView[];
  decisions: DecisionEntry[];
  comments: DocComment[];
  docLocks: Record<string, DocLock>;
  openQuestions: Array<Record<string, unknown>>;
};

export type BenchWorkspaceView = {
  scenarios: DebugScenarioView[];
  events: Array<Record<string, unknown>>;
  defaultScenarioId: string | null;
};

export type ScaffoldRequest = {
  dir: string;
  name?: string;
  /** Optional per-project EDA adapter overrides; defaults come from workspace settings. */
  adapters?: {
    schematic?: ProjectAdapterId;
    pcb?: ProjectAdapterId;
  };
  /** Optional per-project EDA git policy override; default comes from workspace settings. */
  edaGitPolicy?: EdaGitPolicy;
  /** Optional verification mode override; default comes from workspace settings. */
  verificationMode?: VerificationMode;
  /** Optional project default build medium; missing: from workspace settings, `null`: not set. */
  buildMedium?: BuildMedium | null;
  /** Optional project default desk mode; missing: from workspace settings, `null`: not set. */
  deskMode?: DeskMode | null;
  /** Optional project default SMD assembly strategy override. */
  assembly?: AssemblyConfig;
};

export type ProjectConfigUpdateRequest = {
  project?: {
    buildMedium?: BuildMedium | null;
    deskMode?: DeskMode | null;
    assembly?: AssemblyConfig | null;
  };
  variant?: {
    id: string;
    buildMedium?: BuildMedium | null;
    deskMode?: DeskMode | null;
    assembly?: AssemblyConfig | null;
  };
};

/** Extra status included by GET/PUT /api/workspace/settings for the local toolchain. */
export type DirectoryListingEntry = { name: string; path: string };

export type DirectoryListing = {
  path: string;
  name: string;
  parent: string | null;
  home: string;
  dirs: DirectoryListingEntry[];
};

export type WorkspaceSettingsApiResponse = WorkspaceSettingsResponse & {
  toolsStatus?: WorkspaceToolStatus[];
  envOverride?: boolean;
  effectiveRoots?: string[];
};

export type ScaffoldResult = {
  id: string;
  dir: string;
  name: string;
};

export type DocEditRequest = {
  path: string;
  content: string;
  /** The text the page showed: when the file holds another one, the save is refused (409 `DOC_CHANGED`). */
  baseContent?: string;
  summary?: string;
};

export type CommentRequest = {
  doc: string;
  body: string;
  quote?: string;
  parent?: string;
  images?: string[];
};

export type DocLockRequest = {
  locked: boolean;
  note?: string;
};

export type DecisionRequest = {
  topic: string;
  decision: string;
  rejected?: string[];
  refs?: string[];
  scene?: number;
  supersedes?: string;
  note?: string;
};

export type WorkspaceBenchEventInput = {
  scenario?: string;
  step: number | string;
  result: 'pass' | 'fail' | 'skip';
  measurement?: Record<string, unknown>;
  note?: string;
  selection?: string[];
  probes?: unknown;
  images?: string[];
};

/** Uploaded project image stored under assets/notes/ (content-addressed, agent-readable). */
export type WorkspaceAsset = {
  path: string;
  url: string;
  sha256: string;
  bytes: number;
  contentType: string;
};

export type WorkspaceAssetUploadRequest = {
  /** Raster image data URL (`data:image/png;base64,…`). */
  dataUrl: string;
};

/** One persistent project notebook stored at notes/notes.md. */
export type ProjectNotes = {
  path: string;
  content: string;
  exists: boolean;
  updatedAt: string | null;
};

/** The whole notebook, or one note to add after whatever the file holds now. */
export type NotesEditRequest = { summary?: string } & (
  { content: string; /** As in `DocEditRequest`. */ baseContent?: string } | { append: string }
);
