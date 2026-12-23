// Browser-side calls to the dev project API (`/api/projects`). Types mirror
// src/harness/project-registry.ts without importing Node modules into the bundle.

import { apiUrls } from '../shared/urls';
import type { AssemblyConfig, BenchWorkspaceView, BuildMedium, DeskMode } from '../shared/workspace-types';

export type ProjectVariant = {
  id: string;
  name: string;
  path: string;
  kind: 'netlist';
  deskLayoutMode: 'desk' | 'skip' | 'auto' | 'partial';
  buildMedium?: BuildMedium | null;
  buildMediumSource?: 'variant' | 'project' | 'unset';
  deskSource?: 'variant' | 'project' | 'build_medium' | 'default';
  assembly?: AssemblyConfig;
  assemblySource?: 'variant' | 'project' | 'unset';
  mirrorPath: string | null;
};

export type ProjectDocEntry = {
  path: string;
  label: string;
  group:
    | 'spec'
    | 'notes'
    | 'bom'
    | 'locks'
    | 'events'
    | 'decisions'
    | 'reports'
    | 'datasheets'
    | 'orders'
    | 'eda'
    | 'circuits'
    | 'visualization';
  kind: 'markdown' | 'yaml' | 'json' | 'jsonl' | 'pdf' | 'csv' | 'text' | 'image' | 'video';
  bytes: number;
};

export type ProjectLock = {
  path: string;
  ref: string;
  mpn: string;
  package: string | null;
  status: 'draft' | 'locked' | 'stale';
  effectiveStatus: 'draft' | 'locked' | 'stale';
  staleReason: string | null;
  pinout: Record<string, string>;
  evidence: Record<string, unknown>[];
  locked_by: string | null;
  locked_at: string | null;
  note: string | null;
};

export type NeedsYouItem = {
  id: string;
  kind: 'lock' | 'open_question' | 'order_mapping' | 'finding';
  title: string;
  detail: string;
  target?: string;
};

export type ProjectSummary = {
  id: string;
  name: string;
  dir: string;
  mode: string | null;
  buildMedium?: BuildMedium | null;
  deskMode?: DeskMode | null;
  assembly?: AssemblyConfig;
  adapters: { schematic: string | null; pcb: string | null };
  circuitsDir: string;
  variants: ProjectVariant[];
  bomRevision: string | null;
  locks: ProjectLock[];
  needsYou: NeedsYouItem[];
};

export type ProjectDetail = ProjectSummary & {
  docs: ProjectDocEntry[];
  edaManifest: Record<string, unknown> | null;
};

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
  const r = await fetch(apiUrls.project(id));
  if (!r.ok) {
    const body = (await r.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Project not found: ${id}`);
  }
  return (await r.json()) as ProjectDetail;
};

export const fetchProjectNetlist = async (projectId: string, relPath: string): Promise<string> => {
  const r = await fetch(apiUrls.projectContent(projectId, relPath));
  if (!r.ok) {
    const body = (await r.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Project file not found: ${relPath}`);
  }
  return r.text();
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
