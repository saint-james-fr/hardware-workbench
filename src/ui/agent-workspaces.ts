import { withoutBenchLeads } from '../engine/circuit';
import type { CircuitDoc } from '../engine/circuit.js';
import { readDoc } from '../engine/document.js';
import { safeFileName } from './dom.js';
import { apiUrls } from '../shared/urls';

export type WorkspaceMeta = { slug: string; name: string; updatedAt: number };

const STORAGE_KEY = 'hardware-workbench/agent-out-mirror';
const SLUG = /^[\w.-]+$/;

export const slugFromName = (name: string | undefined): string => {
  const base = safeFileName(name?.trim() || 'circuit', 'circuit')
    .toLowerCase()
    .replace(/\s+/g, '-');
  return base
    .replace(/[^a-z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 64);
};

type Mirror = { items: WorkspaceMeta[]; docs: Record<string, CircuitDoc> };

const readMirror = (): Mirror => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { items: [], docs: {} };
    const p = JSON.parse(raw) as Mirror;
    return {
      items: Array.isArray(p.items) ? p.items : [],
      docs: p.docs && typeof p.docs === 'object' ? p.docs : {},
    };
  } catch {
    return { items: [], docs: {} };
  }
};

const writeMirror = (m: Mirror): void => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(m));
};

const mergeItem = (items: WorkspaceMeta[], meta: WorkspaceMeta): WorkspaceMeta[] => {
  const rest = items.filter((i) => i.slug !== meta.slug);
  return [meta, ...rest].sort((a, b) => b.updatedAt - a.updatedAt);
};

export const listWorkspaces = async (): Promise<WorkspaceMeta[]> => {
  try {
    const r = await fetch(apiUrls.agentWorkspaces());
    if (r.ok) {
      const data = (await r.json()) as { items?: WorkspaceMeta[] };
      return data.items ?? [];
    }
  } catch {
    /* offline / preview */
  }
  return readMirror().items;
};

const parseDoc = (doc: CircuitDoc): CircuitDoc => {
  const read = readDoc(doc);
  if ('error' in read) throw new Error(read.error);
  return read.doc;
};

export const loadWorkspace = async (slug: string): Promise<CircuitDoc> => {
  if (!SLUG.test(slug)) throw new Error('That is not a saved desk name');
  try {
    const r = await fetch(apiUrls.agentWorkspace(slug));
    if (r.ok) return parseDoc((await r.json()) as CircuitDoc);
  } catch {
    /* try mirror */
  }
  const doc = readMirror().docs[slug];
  if (!doc) throw new Error('Saved desk not found');
  return parseDoc(doc);
};

export const saveWorkspace = async (slug: string, doc: CircuitDoc): Promise<'disk' | 'browser'> => {
  if (!SLUG.test(slug)) throw new Error('Use only letters, numbers, dots, dashes and underscores');
  const name = doc.name?.trim() || slug;
  const updatedAt = Date.now();
  const stored = withoutBenchLeads(doc);
  const body = JSON.stringify(stored);
  let disk = false;
  try {
    const r = await fetch(apiUrls.agentWorkspace(slug), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
    disk = r.ok;
  } catch {
    /* mirror only */
  }
  const m = readMirror();
  m.docs[slug] = structuredClone(stored);
  m.items = mergeItem(m.items, { slug, name, updatedAt });
  writeMirror(m);
  return disk ? 'disk' : 'browser';
};
