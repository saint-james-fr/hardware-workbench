// Workspace API client implementing WorkspaceApi (src/workspace/types.ts).
//
// Reads:
//   GET /api/projects                               -> project list + roots
//   GET /api/projects/:id                           -> ProjectDetail
//   GET /api/projects/:id/content?path=...          -> raw file text / link
//   GET /api/workspace/projects/:id/overview|spec|bench
// Writes (require `X-HWB-Workspace-Token` from <meta name="hwb-workspace-token">):
//   PUT  /api/workspace/projects/:id/spec?path=...   (DocEditRequest)
//   POST /api/workspace/projects/:id/comments        (CommentRequest)
//   PUT  /api/workspace/projects/:id/doc-lock?path=  (DocLockRequest)
//   POST /api/workspace/projects/:id/decisions       (DecisionRequest)
//   POST /api/workspace/projects/:id/bench           (WorkspaceBenchEventInput)
//   POST /api/workspace/projects/:id/open            (open EDA/PCB file in desktop app)
//   POST /api/workspace/projects/:id/reveal          (reveal EDA folder in Finder/Explorer)
//   GET/PUT /api/workspace/projects/:id/notes        (ProjectNotes / NotesEditRequest)
//   POST /api/workspace/projects/:id/assets          (WorkspaceAssetUploadRequest)
//   POST /api/workspace/scaffold                     (ScaffoldRequest)
//   GET  /api/workspace/settings                     -> { settings, defaults }
//   PUT  /api/workspace/settings                     (WorkspaceSettings)

import type { WorkspaceApi } from './types';
import { API_BASE, apiUrls } from '../shared/urls';
import type { ProjectDetail, ProjectListResult, ProjectSummary } from '../ui/project-client';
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
  CommentRequest,
  DecisionEntry,
  DecisionRequest,
  DocComment,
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
  ProjectConfigUpdateRequest,
  WorkspaceOverview,
  ProjectNotes,
  NotesEditRequest,
  WorkspaceSettings,
  WorkspaceSettingsApiResponse,
  DirectoryListing,
} from '../shared/workspace-types';

export const WORKSPACE_TOKEN_HEADER = 'X-HWB-Workspace-Token';
export const WORKSPACE_TOKEN_META = 'hwb-workspace-token';
export const WORKSPACE_API_BASE = API_BASE.workspace;

/** Pure URL builders (aliases onto the shared `apiUrls` table, exported for focused tests). */
export const workspaceUrls = {
  projects: apiUrls.projects,
  project: apiUrls.project,
  content: apiUrls.projectContent,
  pdfInfo: apiUrls.workspacePdfInfo,
  overview: apiUrls.workspaceOverview,
  spec: apiUrls.workspaceSpec,
  bench: apiUrls.workspaceBench,
  bom: apiUrls.workspaceBom,
  bomRevision: apiUrls.workspaceBomRevision,
  bomExport: apiUrls.workspaceBomExport,
  bomImport: apiUrls.workspaceBomImport,
  variants: apiUrls.workspaceVariants,
  config: apiUrls.workspaceConfig,
  schematicEmit: apiUrls.workspaceSchematicEmit,
  orderAttach: apiUrls.workspaceOrderAttach,
  saveSpec: apiUrls.workspaceSaveSpec,
  comments: apiUrls.workspaceComments,
  docLock: apiUrls.workspaceDocLock,
  decisions: apiUrls.workspaceDecisions,
  benchEvents: apiUrls.workspaceBenchEvents,
  notes: apiUrls.workspaceNotes,
  assets: apiUrls.workspaceAssets,
  reveal: apiUrls.workspaceReveal,
  open: apiUrls.workspaceOpen,
  scaffold: apiUrls.workspaceScaffold,
  settings: apiUrls.workspaceSettings,
  fs: apiUrls.workspaceFs,
} as const;

/** Read the injected per-session workspace token (first non-empty matching meta tag). */
export function workspaceTokenFromDocument(doc: Document | null | undefined): string {
  if (!doc) return '';
  const metas = Array.from(doc.querySelectorAll(`meta[name="${WORKSPACE_TOKEN_META}"]`));
  for (const meta of metas) {
    const content = meta.getAttribute('content')?.trim();
    if (content) return content;
  }
  return '';
}

export function workspaceToken(): string {
  if (typeof document === 'undefined') return '';
  return workspaceTokenFromDocument(document);
}

/** Headers for JSON mutations: Content-Type + the workspace token when present. */
export function mutationHeaders(token: string): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers[WORKSPACE_TOKEN_HEADER] = token;
  return headers;
}

/** Extract the human-readable message from an API error body (JSON `error`/`message`, else text). */
export function extractApiError(bodyText: string | null | undefined): string {
  if (!bodyText) return '';
  const trimmed = bodyText.trim();
  if (!trimmed) return '';
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const rec = parsed as Record<string, unknown>;
      if (typeof rec.error === 'string' && rec.error.trim()) return rec.error.trim();
      if (typeof rec.message === 'string' && rec.message.trim()) return rec.message.trim();
    }
  } catch {
    // Not JSON: fall through to the plain text body.
  }
  return trimmed;
}

/** Turn an HTTP error response into a clear, human-friendly message (403 = missing token). */
export function humanizeApiError(
  status: number,
  bodyText: string | null | undefined,
  fallback = 'Request failed',
): string {
  const detail = extractApiError(bodyText);
  if (status === 403) {
    const suffix = detail ? ` Server said: ${detail}` : '';
    return `Write blocked (403): the workspace write token is missing or invalid.${suffix} Open /workspace/ directly from the dev server so it injects a fresh token, then retry.`;
  }
  if (detail) return detail;
  return `${fallback} (HTTP ${status})`;
}

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export type WorkspaceApiOptions = {
  /** Override token lookup for tests or embedders. */
  token?: () => string;
  /** Override fetch (defaults to globalThis.fetch). */
  fetcher?: typeof fetch;
};

export function createWorkspaceApi(options: WorkspaceApiOptions = {}): WorkspaceApi {
  const token = options.token ?? workspaceToken;
  const doFetch: typeof fetch = options.fetcher ?? ((input, init) => globalThis.fetch(input, init));

  async function errorFor(response: Response, fallback: string): Promise<string> {
    let text = '';
    try {
      text = await response.text();
    } catch {
      text = '';
    }
    return humanizeApiError(response.status, text, fallback);
  }

  async function requestJson<T>(url: string, init: RequestInit | undefined, fallback: string): Promise<T> {
    let response: Response;
    try {
      response = await doFetch(url, init);
    } catch (error) {
      throw new Error(`Could not reach the workspace server (${url}): ${errorMessage(error)}`);
    }
    if (!response.ok) throw new Error(await errorFor(response, fallback));
    const text = await response.text();
    if (!text.trim()) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Error(`The workspace server returned invalid JSON for ${url}`);
    }
  }

  async function requestText(url: string, init: RequestInit | undefined, fallback: string): Promise<string> {
    let response: Response;
    try {
      response = await doFetch(url, init);
    } catch (error) {
      throw new Error(`Could not reach the workspace server (${url}): ${errorMessage(error)}`);
    }
    if (!response.ok) throw new Error(await errorFor(response, fallback));
    return response.text();
  }

  const mutation = (method: string, body: unknown): RequestInit => ({
    method,
    headers: mutationHeaders(token()),
    body: JSON.stringify(body),
  });

  return {
    async listProjects(): Promise<ProjectListResult> {
      const data = await requestJson<{ items?: ProjectSummary[]; roots?: string[] }>(
        workspaceUrls.projects(),
        undefined,
        'Could not load projects',
      );
      return {
        items: Array.isArray(data?.items) ? data.items : [],
        roots: Array.isArray(data?.roots) ? data.roots : [],
      };
    },

    async fetchProject(id: string): Promise<ProjectDetail> {
      return requestJson<ProjectDetail>(workspaceUrls.project(id), undefined, `Could not load project ${id}`);
    },

    async overview(projectId: string, variant?: string | null): Promise<WorkspaceOverview> {
      return requestJson<WorkspaceOverview>(
        workspaceUrls.overview(projectId, variant),
        undefined,
        'Could not load project overview',
      );
    },

    async spec(projectId: string): Promise<SpecWorkspaceView> {
      return requestJson<SpecWorkspaceView>(workspaceUrls.spec(projectId), undefined, 'Could not load spec workspace');
    },

    async revealPath(projectId: string, path: string): Promise<{ ok: boolean; path: string }> {
      return requestJson<{ ok: boolean; path: string }>(
        workspaceUrls.reveal(projectId),
        mutation('POST', { path }),
        'Could not reveal project folder',
      );
    },

    async openInApp(
      projectId: string,
      path: string,
    ): Promise<{ ok: boolean; path: string; opened?: string; app: string }> {
      return requestJson<{ ok: boolean; path: string; opened?: string; app: string }>(
        workspaceUrls.open(projectId),
        mutation('POST', { path }),
        `Could not open ${path} in the EDA app`,
      );
    },

    async deleteProject(projectId: string): Promise<{ ok: boolean; id: string; dir: string; trashedTo: string }> {
      return requestJson<{ ok: boolean; id: string; dir: string; trashedTo: string }>(
        apiUrls.workspaceProject(projectId),
        { method: 'DELETE', headers: mutationHeaders(token()) },
        `Could not delete project ${projectId}`,
      );
    },

    async bench(projectId: string, variant?: string | null): Promise<BenchWorkspaceView> {
      return requestJson<BenchWorkspaceView>(
        workspaceUrls.bench(projectId, variant),
        undefined,
        'Could not load bench workspace',
      );
    },

    async bom(projectId: string, revision?: string | null, variant?: string | null): Promise<BomWorkspaceView> {
      return requestJson<BomWorkspaceView>(
        workspaceUrls.bom(projectId, revision, variant),
        undefined,
        'Could not load BOM data',
      );
    },

    async newBomRevision(projectId: string, input: BomRevisionCreateRequest): Promise<BomRevisionCreateResult> {
      return requestJson<BomRevisionCreateResult>(
        workspaceUrls.bomRevision(projectId),
        mutation('POST', input),
        'Could not create BOM revision',
      );
    },

    async createVariant(projectId: string, input: VariantCreateRequest): Promise<VariantCreateResult> {
      return requestJson<VariantCreateResult>(
        workspaceUrls.variants(projectId),
        mutation('POST', input),
        'Could not create variant',
      );
    },

    async updateProjectConfig(
      projectId: string,
      input: ProjectConfigUpdateRequest,
    ): Promise<{ project: Record<string, unknown>; variant: string | null; changed: string[] }> {
      return requestJson<{ project: Record<string, unknown>; variant: string | null; changed: string[] }>(
        workspaceUrls.config(projectId),
        mutation('POST', input),
        'Could not update project configuration',
      );
    },

    async exportBom(projectId: string, input: BomExportRequest): Promise<BomExportResultView> {
      return requestJson<BomExportResultView>(
        workspaceUrls.bomExport(projectId),
        mutation('POST', input),
        'Could not export BOM',
      );
    },

    async importBom(projectId: string, input: BomImportUploadRequest): Promise<BomImportUploadResult> {
      return requestJson<BomImportUploadResult>(
        workspaceUrls.bomImport(projectId),
        mutation('POST', input),
        'Could not import BOM',
      );
    },

    async attachOrder(projectId: string, input: OrderAttachUploadRequest): Promise<OrderAttachUploadResult> {
      return requestJson<OrderAttachUploadResult>(
        workspaceUrls.orderAttach(projectId),
        mutation('POST', input),
        'Could not attach order',
      );
    },

    async emitSchematic(projectId: string, input: SchematicEmitRequest): Promise<SchematicEmitResult> {
      return requestJson<SchematicEmitResult>(
        workspaceUrls.schematicEmit(projectId),
        mutation('POST', input),
        'Could not emit schematic PDF',
      );
    },

    async saveSpec(projectId: string, input: DocEditRequest): Promise<{ doc: SpecDocView }> {
      return requestJson<{ doc: SpecDocView }>(
        workspaceUrls.saveSpec(projectId, input.path),
        mutation('PUT', input),
        'Could not save spec document',
      );
    },

    async addComment(projectId: string, input: CommentRequest): Promise<{ comment: DocComment }> {
      return requestJson<{ comment: DocComment }>(
        workspaceUrls.comments(projectId),
        mutation('POST', input),
        'Could not add comment',
      );
    },

    async setDocLock(
      projectId: string,
      path: string,
      input: DocLockRequest,
    ): Promise<{ lock: DocLock; docLocks: Record<string, DocLock> }> {
      return requestJson<{ lock: DocLock; docLocks: Record<string, DocLock> }>(
        workspaceUrls.docLock(projectId, path),
        mutation('PUT', input),
        'Could not update document lock',
      );
    },

    async addDecision(projectId: string, input: DecisionRequest): Promise<{ decision: DecisionEntry }> {
      return requestJson<{ decision: DecisionEntry }>(
        workspaceUrls.decisions(projectId),
        mutation('POST', input),
        'Could not add decision',
      );
    },

    async logBench(projectId: string, input: WorkspaceBenchEventInput): Promise<{ event: Record<string, unknown> }> {
      return requestJson<{ event: Record<string, unknown> }>(
        workspaceUrls.benchEvents(projectId),
        mutation('POST', input),
        'Could not log bench event',
      );
    },

    async notes(projectId: string): Promise<ProjectNotes> {
      return requestJson<ProjectNotes>(workspaceUrls.notes(projectId), undefined, 'Could not load project notes');
    },

    async saveNotes(projectId: string, input: NotesEditRequest): Promise<ProjectNotes> {
      return requestJson<ProjectNotes>(
        workspaceUrls.notes(projectId),
        mutation('PUT', input),
        'Could not save project notes',
      );
    },

    async uploadAsset(projectId: string, input: WorkspaceAssetUploadRequest): Promise<WorkspaceAsset> {
      const data = await requestJson<{ asset: WorkspaceAsset }>(
        workspaceUrls.assets(projectId),
        mutation('POST', input),
        'Could not upload image',
      );
      if (!data || !data.asset) throw new Error('The workspace server returned no uploaded asset');
      return data.asset;
    },

    async scaffoldProject(input: ScaffoldRequest): Promise<ScaffoldResult> {
      return requestJson<ScaffoldResult>(workspaceUrls.scaffold(), mutation('POST', input), 'Could not create project');
    },

    async listDirs(dirPath?: string | null): Promise<DirectoryListing> {
      const tok = token();
      return requestJson<DirectoryListing>(
        workspaceUrls.fs(dirPath),
        { headers: tok ? { [WORKSPACE_TOKEN_HEADER]: tok } : {} },
        'Could not list folders',
      );
    },

    async getSettings(): Promise<WorkspaceSettingsApiResponse> {
      return requestJson<WorkspaceSettingsApiResponse>(
        workspaceUrls.settings(),
        undefined,
        'Could not load workspace settings',
      );
    },

    async saveSettings(input: WorkspaceSettings): Promise<WorkspaceSettingsApiResponse> {
      return requestJson<WorkspaceSettingsApiResponse>(
        workspaceUrls.settings(),
        mutation('PUT', input),
        'Could not save workspace settings',
      );
    },

    async fetchText(projectId: string, path: string): Promise<string> {
      return requestText(workspaceUrls.content(projectId, path), undefined, `Could not read ${path}`);
    },

    contentUrl(projectId: string, path: string): string {
      return workspaceUrls.content(projectId, path);
    },

    async pdfInfo(projectId: string, path: string): Promise<{ path: string; pages: number }> {
      return requestJson<{ path: string; pages: number }>(
        workspaceUrls.pdfInfo(projectId, path),
        undefined,
        `Could not read PDF info for ${path}`,
      );
    },
  };
}
