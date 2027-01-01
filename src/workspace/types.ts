// Workspace page module contract shared by the shell/router and page implementations.
// No framework: each page mounts DOM into the shell's root and cleans up on unmount.

import type { PageId } from '../shared/urls';
import type { ProjectDetail, ProjectSummary } from '../shared/project-types';
import type {
  BenchWorkspaceView,
  BomExportRequest,
  BomExportResultView,
  BomImportUploadRequest,
  BomImportUploadResult,
  BomRevisionCreateRequest,
  BomRevisionCreateResult,
  BomWorkspaceView,
  VariantCreateRequest,
  VariantCreateResult,
  ProjectConfigUpdateRequest,
  CommentRequest,
  DocComment,
  DecisionEntry,
  DecisionRequest,
  DocEditRequest,
  DocLock,
  DocLockRequest,
  ScaffoldRequest,
  ScaffoldResult,
  SchematicEmitRequest,
  SchematicEmitResult,
  SpecDocView,
  SpecWorkspaceView,
  WorkspaceAsset,
  WorkspaceAssetUploadRequest,
  WorkspaceBenchEventInput,
  OrderAttachUploadRequest,
  OrderAttachUploadResult,
  WorkspaceOverview,
  ProjectNotes,
  NotesEditRequest,
  WorkspaceSettings,
  WorkspaceSettingsApiResponse,
  DirectoryListing,
} from '../shared/workspace-types';

export type { PageId };

export type WorkspaceApi = {
  listProjects(): Promise<{ items: ProjectSummary[]; roots: string[] }>;
  fetchProject(id: string): Promise<ProjectDetail>;
  overview(projectId: string, variant?: string | null): Promise<WorkspaceOverview>;
  spec(projectId: string): Promise<SpecWorkspaceView>;
  bench(projectId: string, variant?: string | null): Promise<BenchWorkspaceView>;
  bom(projectId: string, revision?: string | null, variant?: string | null): Promise<BomWorkspaceView>;
  newBomRevision(projectId: string, input: BomRevisionCreateRequest): Promise<BomRevisionCreateResult>;
  createVariant(projectId: string, input: VariantCreateRequest): Promise<VariantCreateResult>;
  updateProjectConfig(
    projectId: string,
    input: ProjectConfigUpdateRequest,
  ): Promise<{ project: Record<string, unknown>; variant: string | null; changed: string[] }>;
  exportBom(projectId: string, input: BomExportRequest): Promise<BomExportResultView>;
  importBom(projectId: string, input: BomImportUploadRequest): Promise<BomImportUploadResult>;
  emitSchematic(projectId: string, input: SchematicEmitRequest): Promise<SchematicEmitResult>;
  attachOrder(projectId: string, input: OrderAttachUploadRequest): Promise<OrderAttachUploadResult>;
  saveSpec(projectId: string, input: DocEditRequest): Promise<{ doc: SpecDocView }>;
  addComment(projectId: string, input: CommentRequest): Promise<{ comment: DocComment }>;
  setDocLock(
    projectId: string,
    path: string,
    input: DocLockRequest,
  ): Promise<{ lock: DocLock; docLocks: Record<string, DocLock> }>;
  addDecision(projectId: string, input: DecisionRequest): Promise<{ decision: DecisionEntry }>;
  logBench(projectId: string, input: WorkspaceBenchEventInput): Promise<{ event: Record<string, unknown> }>;
  notes(projectId: string): Promise<ProjectNotes>;
  saveNotes(projectId: string, input: NotesEditRequest): Promise<ProjectNotes>;
  uploadAsset(projectId: string, input: WorkspaceAssetUploadRequest): Promise<WorkspaceAsset>;
  scaffoldProject(input: ScaffoldRequest): Promise<ScaffoldResult>;
  listDirs(path?: string | null): Promise<DirectoryListing>;
  getSettings(): Promise<WorkspaceSettingsApiResponse>;
  saveSettings(input: WorkspaceSettings): Promise<WorkspaceSettingsApiResponse & { settings: WorkspaceSettings }>;
  fetchText(projectId: string, path: string): Promise<string>;
  contentUrl(projectId: string, path: string): string;
  pdfInfo(projectId: string, path: string): Promise<{ path: string; pages: number }>;
  revealPath(projectId: string, path: string): Promise<{ ok: boolean; path: string }>;
  openInApp(projectId: string, path: string): Promise<{ ok: boolean; path: string; opened?: string; app: string }>;
  deleteProject(projectId: string): Promise<{ ok: boolean; id: string; dir: string; trashedTo: string }>;
};

export type ToastTone = 'info' | 'ok' | 'warn' | 'bad';

export type WorkspacePageContext = {
  page: PageId;
  /** Null on Projects/Kickoff when no project is selected. */
  projectId: string | null;
  variantId: string | null;
  project: ProjectDetail | null;
  projects: ProjectSummary[];
  api: WorkspaceApi;
  /**
   * Shared project overview for this route: the shell and the page reuse the same request,
   * and `fresh` bypasses the shared promise after a mutation.
   */
  loadOverview?(fresh?: boolean): Promise<WorkspaceOverview>;
  navigate(page: PageId, options?: { project?: string | null; variant?: string | null }): void;
  setVariant(variantId: string | null): void;
  refreshShell(): Promise<void>;
  toast(message: string, tone?: ToastTone): void;
  copy(text: string): Promise<void>;
  hrefFor(page: PageId, options?: { project?: string | null; variant?: string | null }): string;
};

/** What a page inside a project gets: `normalizeWorkspaceRoute` sends a route without a project to Projects. */
export type ProjectPageContext = WorkspacePageContext & { projectId: string };

export type WorkspacePageModule = {
  mount(root: HTMLElement, ctx: WorkspacePageContext): Promise<void> | void;
  unmount?(): void;
};
