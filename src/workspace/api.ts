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
//   POST /api/workspace/scaffold                     (ScaffoldRequest)

import type { WorkspaceApi } from './types';
import type { ProjectDetail, ProjectListResult, ProjectSummary } from '../ui/project-client';
import type {
  BenchWorkspaceView,
  CommentRequest,
  DecisionEntry,
  DecisionRequest,
  DocComment,
  DocEditRequest,
  DocLock,
  DocLockRequest,
  ScaffoldRequest,
  ScaffoldResult,
  SpecDocView,
  SpecWorkspaceView,
  WorkspaceBenchEventInput,
  WorkspaceOverview,
} from '../shared/workspace-types';

export const WORKSPACE_TOKEN_HEADER = 'X-HWB-Workspace-Token';
export const WORKSPACE_TOKEN_META = 'hwb-workspace-token';
export const WORKSPACE_API_BASE = '/api/workspace';

const enc = (value: string): string => encodeURIComponent(value);

/** Pure URL builders (exported for focused tests). */
export const workspaceUrls = {
  projects: (): string => '/api/projects',
  project: (projectId: string): string => `/api/projects/${enc(projectId)}`,
  content: (projectId: string, path: string): string =>
    `/api/projects/${enc(projectId)}/content?path=${enc(path)}`,
  overview: (projectId: string): string =>
    `${WORKSPACE_API_BASE}/projects/${enc(projectId)}/overview`,
  spec: (projectId: string): string => `${WORKSPACE_API_BASE}/projects/${enc(projectId)}/spec`,
  bench: (projectId: string): string => `${WORKSPACE_API_BASE}/projects/${enc(projectId)}/bench`,
  saveSpec: (projectId: string, path: string): string =>
    `${WORKSPACE_API_BASE}/projects/${enc(projectId)}/spec?path=${enc(path)}`,
  comments: (projectId: string): string =>
    `${WORKSPACE_API_BASE}/projects/${enc(projectId)}/comments`,
  docLock: (projectId: string, path: string): string =>
    `${WORKSPACE_API_BASE}/projects/${enc(projectId)}/doc-lock?path=${enc(path)}`,
  decisions: (projectId: string): string =>
    `${WORKSPACE_API_BASE}/projects/${enc(projectId)}/decisions`,
  benchEvents: (projectId: string): string =>
    `${WORKSPACE_API_BASE}/projects/${enc(projectId)}/bench`,
  reveal: (projectId: string): string => `${WORKSPACE_API_BASE}/projects/${enc(projectId)}/reveal`,
  scaffold: (): string => `${WORKSPACE_API_BASE}/scaffold`,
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

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export type WorkspaceApiOptions = {
  /** Override token lookup for tests or embedders. */
  token?: () => string;
  /** Override fetch (defaults to globalThis.fetch). */
  fetcher?: typeof fetch;
};

export function createWorkspaceApi(options: WorkspaceApiOptions = {}): WorkspaceApi {
  const token = options.token ?? workspaceToken;
  const doFetch: typeof fetch =
    options.fetcher ?? ((input, init) => globalThis.fetch(input, init));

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
      throw new Error(
        `Could not reach the workspace server (${url}): ${errorMessage(error)}`,
      );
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
      throw new Error(
        `Could not reach the workspace server (${url}): ${errorMessage(error)}`,
      );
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
      return requestJson<ProjectDetail>(
        workspaceUrls.project(id),
        undefined,
        `Could not load project ${id}`,
      );
    },

    async overview(projectId: string): Promise<WorkspaceOverview> {
      return requestJson<WorkspaceOverview>(
        workspaceUrls.overview(projectId),
        undefined,
        'Could not load project overview',
      );
    },

    async spec(projectId: string): Promise<SpecWorkspaceView> {
      return requestJson<SpecWorkspaceView>(
        workspaceUrls.spec(projectId),
        undefined,
        'Could not load spec workspace',
      );
    },

    async revealPath(projectId: string, path: string): Promise<{ ok: boolean; path: string }> {
      return requestJson<{ ok: boolean; path: string }>(
        workspaceUrls.reveal(projectId),
        mutation('POST', { path }),
        'Could not reveal project folder',
      );
    },

    async bench(projectId: string): Promise<BenchWorkspaceView> {
      return requestJson<BenchWorkspaceView>(
        workspaceUrls.bench(projectId),
        undefined,
        'Could not load bench workspace',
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

    async logBench(
      projectId: string,
      input: WorkspaceBenchEventInput,
    ): Promise<{ event: Record<string, unknown> }> {
      return requestJson<{ event: Record<string, unknown> }>(
        workspaceUrls.benchEvents(projectId),
        mutation('POST', input),
        'Could not log bench event',
      );
    },

    async scaffoldProject(input: ScaffoldRequest): Promise<ScaffoldResult> {
      return requestJson<ScaffoldResult>(
        workspaceUrls.scaffold(),
        mutation('POST', input),
        'Could not create project',
      );
    },

    async fetchText(projectId: string, path: string): Promise<string> {
      return requestText(
        workspaceUrls.content(projectId, path),
        undefined,
        `Could not read ${path}`,
      );
    },

    contentUrl(projectId: string, path: string): string {
      return workspaceUrls.content(projectId, path);
    },
  };
}
