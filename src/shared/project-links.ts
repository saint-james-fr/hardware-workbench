// Project-document links: resolve a markdown link against the project tree and only ever
// produce a URL for a file that actually exists in the project index.

import { apiUrls } from './urls';

export type ProjectDocLike = {
  readonly path: string;
  readonly group: string;
  readonly kind: string;
};

/** Collapse `.`/`..` and keep the result project-relative; null if it would escape the root. */
export const normalizeProjectPath = (input: string): string | null => {
  const parts: string[] = [];
  for (const segment of input.replace(/\\/g, '/').split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (parts.length === 0) return null;
      parts.pop();
      continue;
    }
    if (segment.includes('\0')) return null;
    parts.push(segment);
  }
  return parts.join('/');
};

/** Resolve a relative markdown link from `currentPath` to a project-relative target path. */
export const resolveProjectDocTarget = (currentPath: string, href: string): string | null => {
  const raw = href.trim();
  if (!raw || raw.startsWith('#')) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith('//')) return null;
  const withoutQuery = raw.split('#')[0]!.split('?')[0]!;
  if (!withoutQuery) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(withoutQuery);
  } catch {
    decoded = withoutQuery;
  }
  if (decoded.startsWith('/')) return normalizeProjectPath(decoded.slice(1));
  const dir = currentPath.includes('/') ? currentPath.slice(0, currentPath.lastIndexOf('/')) : '';
  return normalizeProjectPath(dir ? `${dir}/${decoded}` : decoded);
};

export const projectContentUrl = (projectId: string, path: string): string => apiUrls.projectContent(projectId, path);

/** The stored PDF one piece of a lock's evidence cites, opened at the cited page. */
export const lockEvidenceUrl = (
  projectId: string,
  docs: readonly ProjectDocLike[],
  mpn: string,
  evidence: Record<string, unknown>,
): string | null => {
  const sidecar = typeof evidence.sha256_file === 'string' ? evidence.sha256_file : '';
  const part = /^datasheets\/(.+)\.sha256\.json$/.exec(sidecar)?.[1] ?? mpn;
  const url = localProjectDatasheetUrl(projectId, docs, part);
  const page = Number(evidence.page);
  return url && Number.isInteger(page) && page > 0 ? `${url}#page=${page}` : url;
};

/** Link to a datasheet already fetched into the project, if the project has one for this part. */
export const localProjectDatasheetUrl = (
  projectId: string,
  docs: readonly ProjectDocLike[],
  partId: string,
): string | null => {
  const wanted = `datasheets/${partId}.pdf`.toLowerCase();
  const entry = docs.find(
    (doc) => doc.group === 'datasheets' && doc.kind === 'pdf' && doc.path.toLowerCase() === wanted,
  );
  return entry ? projectContentUrl(projectId, entry.path) : null;
};
