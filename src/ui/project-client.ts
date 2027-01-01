// Browser-side calls to the dev project API (`/api/projects`).

import { apiUrls } from '../shared/urls';
import type { ProjectDetail, ProjectLock, ProjectSummary } from '../shared/project-types';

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

const HUMAN_TOKEN_HEADER = 'X-HWB-Human-Token';

// The dev server injects a per-session token meta tag into the served app page.
// Sending it proves the request came from that page (same-origin human channel),
// not from an arbitrary local process forging `actor: 'human'`.
const humanChannelHeaders = (): Record<string, string> => {
  if (typeof document === 'undefined') return {};
  const token = document.querySelector('meta[name="hwb-human-token"]')?.getAttribute('content') ?? '';
  return token ? { [HUMAN_TOKEN_HEADER]: token } : {};
};

/** Signs or unsigns a lock. What was on screen goes along: the server refuses if the file differs. */
export const saveProjectLock = async (
  projectId: string,
  lock: ProjectLock,
  locked: boolean,
): Promise<{ lock: ProjectLock; project: ProjectSummary | null }> => {
  const { ref, mpn, pinout, evidence } = lock;
  const r = await fetch(apiUrls.projectLock(projectId, lock.path), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...humanChannelHeaders() },
    body: JSON.stringify({ locked, actor: 'human', seen: { ref, mpn, pinout, evidence } }),
  });
  if (!r.ok) {
    const body = (await r.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? 'Could not update lock');
  }
  return (await r.json()) as { lock: ProjectLock; project: ProjectSummary | null };
};
