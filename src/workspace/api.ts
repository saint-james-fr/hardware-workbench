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
import { apiUrls } from '../shared/urls';
import type { WorkspaceAsset } from '../shared/workspace-types';

export const WORKSPACE_TOKEN_HEADER = 'X-HWB-Workspace-Token';
export const WORKSPACE_TOKEN_META = 'hwb-workspace-token';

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

const tokenHeader = (token: string): Record<string, string> => (token ? { [WORKSPACE_TOKEN_HEADER]: token } : {});

/** Headers for JSON mutations: Content-Type + the workspace token when present. */
export const mutationHeaders = (token: string): Record<string, string> => ({
  'Content-Type': 'application/json',
  ...tokenHeader(token),
});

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

/** Turn an HTTP error response into a clear, human-friendly message (403 = the page holds an old token). */
export function humanizeApiError(
  status: number,
  bodyText: string | null | undefined,
  fallback = 'Request failed',
): string {
  const detail = extractApiError(bodyText);
  if (status === 403 && (!detail || /token/i.test(detail))) {
    return 'Not saved (403): this page was opened before the server restarted. Copy anything unsaved, reload the page and try again.';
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

  async function request(url: string, init: RequestInit | undefined, fallback: string): Promise<string> {
    let response: Response;
    try {
      response = await doFetch(url, init);
    } catch (error) {
      throw new Error(`Could not reach the workspace server (${url}): ${errorMessage(error)}`);
    }
    if (!response.ok) {
      throw Object.assign(new Error(await errorFor(response, fallback)), { status: response.status });
    }
    return response.text();
  }

  async function requestJson<T>(url: string, init: RequestInit | undefined, fallback: string): Promise<T> {
    const text = await request(url, init, fallback);
    if (!text.trim()) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Error(`The workspace server returned invalid JSON for ${url}`);
    }
  }

  const read = <T>(url: string, fallback: string): Promise<T> => requestJson<T>(url, undefined, fallback);
  const send = <T>(method: string, url: string, body: unknown, fallback: string): Promise<T> =>
    requestJson<T>(
      url,
      {
        method,
        headers: mutationHeaders(token()),
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      },
      fallback,
    );

  // The types come from `WorkspaceApi`.
  return {
    async listProjects() {
      const data = await read<Partial<Awaited<ReturnType<WorkspaceApi['listProjects']>>>>(
        apiUrls.projects(),
        'Could not load projects',
      );
      return {
        items: Array.isArray(data?.items) ? data.items : [],
        roots: Array.isArray(data?.roots) ? data.roots : [],
      };
    },
    fetchProject: (id) => read(apiUrls.project(id), `Could not load project ${id}`),
    overview: (id, variant) => read(apiUrls.workspaceOverview(id, variant), 'Could not load project overview'),
    spec: (id) => read(apiUrls.workspaceSpec(id), 'Could not load spec workspace'),
    revealPath: (id, path) => send('POST', apiUrls.workspaceReveal(id), { path }, 'Could not reveal project folder'),
    openInApp: (id, path) => send('POST', apiUrls.workspaceOpen(id), { path }, `Could not open ${path} in the EDA app`),
    deleteProject: (id) => send('DELETE', apiUrls.workspaceProject(id), undefined, `Could not delete project ${id}`),
    bench: (id, variant) => read(apiUrls.workspaceBench(id, variant), 'Could not load bench workspace'),
    bom: (id, revision, variant) => read(apiUrls.workspaceBom(id, revision, variant), 'Could not load BOM data'),
    newBomRevision: (id, input) =>
      send('POST', apiUrls.workspaceBomRevision(id), input, 'Could not create BOM revision'),
    createVariant: (id, input) => send('POST', apiUrls.workspaceVariants(id), input, 'Could not create variant'),
    updateProjectConfig: (id, input) =>
      send('POST', apiUrls.workspaceConfig(id), input, 'Could not update project configuration'),
    exportBom: (id, input) => send('POST', apiUrls.workspaceBomExport(id), input, 'Could not export BOM'),
    importBom: (id, input) => send('POST', apiUrls.workspaceBomImport(id), input, 'Could not import BOM'),
    attachOrder: (id, input) => send('POST', apiUrls.workspaceOrderAttach(id), input, 'Could not attach order'),
    emitSchematic: (id, input) =>
      send('POST', apiUrls.workspaceSchematicEmit(id), input, 'Could not emit schematic PDF'),
    saveSpec: (id, input) =>
      send('PUT', apiUrls.workspaceSaveSpec(id, input.path), input, 'Could not save spec document'),
    addComment: (id, input) => send('POST', apiUrls.workspaceComments(id), input, 'Could not add comment'),
    setDocLock: (id, path, input) =>
      send('PUT', apiUrls.workspaceDocLock(id, path), input, 'Could not update document lock'),
    addDecision: (id, input) => send('POST', apiUrls.workspaceDecisions(id), input, 'Could not add decision'),
    logBench: (id, input) => send('POST', apiUrls.workspaceBenchEvents(id), input, 'Could not log bench event'),
    notes: (id) => read(apiUrls.workspaceNotes(id), 'Could not load project notes'),
    saveNotes: (id, input) => send('PUT', apiUrls.workspaceNotes(id), input, 'Could not save project notes'),
    async uploadAsset(id, input) {
      const data = await send<{ asset?: WorkspaceAsset }>(
        'POST',
        apiUrls.workspaceAssets(id),
        input,
        'Could not upload image',
      );
      if (!data?.asset) throw new Error('The workspace server returned no uploaded asset');
      return data.asset;
    },
    scaffoldProject: (input) => send('POST', apiUrls.workspaceScaffold(), input, 'Could not create project'),
    listDirs: (path) =>
      requestJson(apiUrls.workspaceFs(path), { headers: tokenHeader(token()) }, 'Could not list folders'),
    getSettings: () => read(apiUrls.workspaceSettings(), 'Could not load workspace settings'),
    saveSettings: (input) => send('PUT', apiUrls.workspaceSettings(), input, 'Could not save workspace settings'),
    fetchText: (id, path) => request(apiUrls.projectContent(id, path), undefined, `Could not read ${path}`),
    contentUrl: (id, path) => apiUrls.projectContent(id, path),
    pdfInfo: (id, path) => read(apiUrls.workspacePdfInfo(id, path), `Could not read PDF info for ${path}`),
  };
}
