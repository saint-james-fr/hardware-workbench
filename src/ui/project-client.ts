// Browser-side calls to the dev project API (`/api/projects`).

import { apiUrls } from '../shared/urls';
import type { ProjectDetail, ProjectLock, ProjectSummary } from '../shared/project-types';
import type { BenchWorkspaceView } from '../shared/workspace-types';

export type ProjectListResult = { items: ProjectSummary[]; roots: string[] };

export const listProjects = async (): Promise<ProjectListResult> => {
  try {
    const r = await fetch(apiUrls.projects());
    if (!r.ok) return { items: [], roots: [] };
    const data = (await r.json()) as { items?: ProjectSummary[]; roots?: string[] };
    return { items: data.items ?? [], roots: data.roots ?? [] };
  } catch {
    return { items: [], roots: [] };
  }
};

export const fetchProject = async (id: string): Promise<ProjectDetail> => {
  const r = await fetch(apiUrls.project(id)).catch(() => {
    throw new Error('The server is not answering. Check that it is running, then reload.');
  });
  if (r.status === 404) throw new Error(`There is no project “${id}”`);
  if (!r.ok) {
    const body = (await r.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `The project ${id} could not be read`);
  }
  return (await r.json()) as ProjectDetail;
};

export const fetchProjectFile = async (projectId: string, relPath: string): Promise<Response> => {
  const r = await fetch(apiUrls.projectContent(projectId, relPath));
  if (!r.ok) {
    const body = (await r.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Project file not found: ${relPath}`);
  }
  return r;
};

const HUMAN_TOKEN_HEADER = 'X-HWB-Human-Token';

// The dev server injects a per-session token meta tag into the served app page.
// Sending it proves the request came from that page (same-origin human channel),
// not from an arbitrary local process forging `actor: 'human'`.
const humanChannelHeaders = (): Record<string, string> => {
  if (typeof document === 'undefined') return {};
  const token = document.querySelector('meta[name="hwb-human-token"]')?.getAttribute('content') ?? '';
  return token ? { [HUMAN_TOKEN_HEADER]: token } : {};
};

export const saveProjectLock = async (
  projectId: string,
  relPath: string,
  locked: boolean,
): Promise<{ lock: ProjectLock; project: ProjectSummary | null }> => {
  const r = await fetch(apiUrls.projectLock(projectId, relPath), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...humanChannelHeaders() },
    body: JSON.stringify({ locked, actor: 'human' }),
  });
  if (!r.ok) {
    const body = (await r.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? 'Could not update lock');
  }
  return (await r.json()) as { lock: ProjectLock; project: ProjectSummary | null };
};

export const fetchProjectBench = async (projectId: string, variantId?: string | null): Promise<BenchWorkspaceView> => {
  const r = await fetch(apiUrls.projectBench(projectId, variantId));
  if (!r.ok) {
    const body = (await r.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Could not load bench scenarios for ${projectId}`);
  }
  return (await r.json()) as BenchWorkspaceView;
};

export type BenchEventInput = {
  scenario?: string;
  step: number | string;
  result: 'pass' | 'fail' | 'skip';
  measurement?: Record<string, unknown>;
  note?: string;
  selection?: string[];
};

export const appendBenchEvent = async (
  projectId: string,
  input: BenchEventInput,
): Promise<{ event: Record<string, unknown> }> => {
  const r = await fetch(apiUrls.projectBench(projectId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...humanChannelHeaders() },
    body: JSON.stringify({ ...input, by: 'human' }),
  });
  if (!r.ok) {
    const body = (await r.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? 'Could not append bench event');
  }
  return (await r.json()) as { event: Record<string, unknown> };
};
