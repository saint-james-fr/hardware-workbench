import type { SchematicSummary, WorkspaceOverview } from '../shared/workspace-types';
import type { WorkspacePageContext } from './types';
import { findArtifactByPath, safeHttpUrl } from './ui';

function easyedaUrl(summary: SchematicSummary | null): string | null {
  const url = safeHttpUrl(summary?.easyedaUrl);
  if (!url) return null;
  try {
    const parsed = new URL(url);
    // Never send the user to the generic EasyEDA website instead of their project.
    if (/(^|\.)easyeda\.com$/i.test(parsed.hostname) && (parsed.pathname === '/' || parsed.pathname === '')) {
      return null;
    }
  } catch {
    return null;
  }
  return url;
}

export type EdaProjectTarget = {
  folder: string | null;
  primaryPath: string | null;
  primaryLabel: string;
  primaryUrl: string | null;
  kind: 'easyeda' | 'kicad' | 'url' | 'none';
};

const dirnameOf = (rel: string): string => {
  const clean = rel.replace(/\/+$/, '');
  const idx = clean.lastIndexOf('/');
  return idx > 0 ? clean.slice(0, idx) : clean;
};

/** Resolve a real local EDA project entry (file + folder), never the generic easyeda.com website. */
export function resolveEdaProjectTarget(
  overview: WorkspaceOverview,
  summary: SchematicSummary | null,
  projectId: string,
  ctx: WorkspacePageContext,
): EdaProjectTarget {
  const folder = summary?.projectPath?.trim() || null;
  const edaDocs = (overview.project.docs ?? []).filter(
    (doc) => doc.group === 'eda' && doc.path !== 'eda/manifest.yaml',
  );
  const scoped = folder
    ? edaDocs.filter((doc) => doc.path === folder || doc.path.startsWith(`${folder}/`))
    : edaDocs;
  const pick = (...exts: string[]) =>
    scoped.find((doc) => exts.some((ext) => doc.path.toLowerCase().endsWith(ext))) ?? null;
  const eprj = pick('.eprj3', '.eproj3', '.epro', '.eprj');
  const kicadPro = pick('.kicad_pro');
  const kicadSch = pick('.kicad_sch');
  const hrefFor = (rel: string): string => {
    const artifact = findArtifactByPath(overview.artifacts ?? [], rel);
    return artifact?.url ?? ctx.api.contentUrl(projectId, rel);
  };
  if (eprj) {
    return {
      folder: folder ?? dirnameOf(eprj.path),
      primaryPath: eprj.path,
      primaryLabel: 'Open EasyEDA project',
      primaryUrl: hrefFor(eprj.path),
      kind: 'easyeda',
    };
  }
  if (kicadPro || kicadSch) {
    const chosen = kicadPro ?? kicadSch!;
    return {
      folder: folder ?? dirnameOf(chosen.path),
      primaryPath: chosen.path,
      primaryLabel: kicadPro ? 'Open KiCad project' : 'Open KiCad schematic',
      primaryUrl: hrefFor(chosen.path),
      kind: 'kicad',
    };
  }
  const external = easyedaUrl(summary);
  if (external) {
    return {
      folder,
      primaryPath: null,
      primaryLabel: 'Open EDA project',
      primaryUrl: external,
      kind: 'url',
    };
  }
  return {
    folder,
    primaryPath: null,
    primaryLabel: 'EDA project',
    primaryUrl: null,
    kind: 'none',
  };
}
