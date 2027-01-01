// Safe markdown rendering for project markdown (notes notebook, spec preview): links and images
// resolve relative to the document path, images only from project assets/ raster files.

import { renderMarkdownHtml } from '../ui/markdown';
import { resolveProjectDocTarget } from '../shared/project-links';
import type { WorkspaceApi } from './types';

/** A file that a project document may link to; the content route serves these folders. */
export const isProjectDocPath = (path: string): boolean =>
  /^(?:spec|notes|reports|bom|decisions|events|datasheets|orders|eda|circuits)\//.test(path);

export const PROJECT_IMAGE_PATH_RE = /^assets\/.*\.(png|jpe?g|webp|gif)$/i;

export function renderProjectMarkdownHtml(
  markdown: string,
  options: { api: WorkspaceApi; projectId: string; docPath: string },
): string {
  return renderMarkdownHtml(markdown, {
    resolveLink: (href) => {
      const target = resolveProjectDocTarget(options.docPath, href);
      if (!target) return null;
      if (!PROJECT_IMAGE_PATH_RE.test(target) && !isProjectDocPath(target)) return null;
      return { href: options.api.contentUrl(options.projectId, target) };
    },
    resolveImage: (href) => {
      const target = resolveProjectDocTarget(options.docPath, href);
      if (!target || !PROJECT_IMAGE_PATH_RE.test(target)) return null;
      return options.api.contentUrl(options.projectId, target);
    },
  });
}
