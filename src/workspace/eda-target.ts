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
  const scoped = folder ? edaDocs.filter((doc) => doc.path === folder || doc.path.startsWith(`${folder}/`)) : edaDocs;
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

export type PcbEdaTarget = {
  kind: 'easyeda' | 'kicad' | 'none';
  folder: string | null;
  primaryPath: string | null;
  primaryLabel: string;
  primaryUrl: string | null;
  pcbPath: string | null;
  pcbLabel: string;
  pcbUrl: string | null;
  manifestPath: string | null;
  manifestUrl: string | null;
  /** Declared PCB source that is missing on disk, when one exists. */
  missingSource: string | null;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const nonEmpty = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

const manifestPcbSource = (manifest: Record<string, unknown> | null | undefined): string | null => {
  if (!isRecord(manifest)) return null;
  const pcb = isRecord(manifest.pcb) ? manifest.pcb : null;
  return nonEmpty(pcb?.source);
};

const folderScoped = <T extends { path: string }>(docs: T[], folder: string | null): T[] => {
  if (!folder) return [];
  const prefix = folder.replace(/\/+$/, '');
  return docs.filter((doc) => doc.path === prefix || doc.path.startsWith(`${prefix}/`));
};

/**
 * Resolve the real local PCB/EDA files for the selected variant: the EDA project
 * index (`.eprj3` / `.kicad_pro`) and the PCB document (`.epcb2` / `.kicad_pcb`).
 * Never falls back to the generic easyeda.com website.
 */
export function resolvePcbEdaTarget(
  overview: WorkspaceOverview,
  projectId: string,
  ctx: WorkspacePageContext,
): PcbEdaTarget {
  const docs = overview.project?.docs ?? [];
  const edaDocs = docs.filter((doc) => doc.group === 'eda' && doc.path !== 'eda/manifest.yaml');
  const artifactPaths = new Set((overview.artifacts ?? []).map((artifact) => artifact.path));
  const docPaths = new Set(docs.map((doc) => doc.path));
  const readiness = overview.pcbReadiness ?? null;
  const pcbSummary = overview.pcb ?? null;
  const manifestObject = isRecord(pcbSummary?.manifest) ? pcbSummary.manifest : null;
  const adapter =
    overview.effectiveEda?.adapters?.pcb ??
    readiness?.adapter ??
    nonEmpty(manifestObject?.adapter) ??
    overview.project?.adapters?.pcb ??
    overview.project?.adapters?.schematic ??
    overview.schematic?.adapter ??
    null;

  const declaredSource =
    nonEmpty(pcbSummary?.source) ?? nonEmpty(readiness?.pcbSource) ?? manifestPcbSource(pcbSummary?.manifest);
  const candidatePcbPath = nonEmpty(readiness?.pcbPath) ?? declaredSource;
  const exists = (rel: string): boolean =>
    docPaths.has(rel) || artifactPaths.has(rel) || (readiness?.pcbPath === rel && readiness?.pcbExists === true);

  let family: 'easyeda' | 'kicad' | 'none' =
    adapter === 'easyeda-mcp'
      ? 'easyeda'
      : adapter === 'kicad' || adapter === 'skidl'
        ? 'kicad'
        : /\.epcb2?$/i.test(candidatePcbPath ?? '')
          ? 'easyeda'
          : /\.kicad_pcb$/i.test(candidatePcbPath ?? '')
            ? 'kicad'
            : edaDocs.some((doc) => /\.(eprj3|eproj3|epro|eprj|epcb2)$/i.test(doc.path))
              ? 'easyeda'
              : edaDocs.some((doc) => /\.(kicad_pro|kicad_pcb)$/i.test(doc.path))
                ? 'kicad'
                : 'none';

  let pcbPath: string | null = null;
  let missingSource: string | null = null;
  if (candidatePcbPath && exists(candidatePcbPath)) pcbPath = candidatePcbPath;
  else if (candidatePcbPath) missingSource = candidatePcbPath;

  const projectDirCandidates = [
    nonEmpty(pcbSummary?.projectDir),
    nonEmpty(overview.effectiveEda?.projectDir),
    nonEmpty(readiness?.projectDir),
    nonEmpty(overview.schematic?.projectPath),
    pcbPath ? dirnameOf(pcbPath) : null,
  ].filter((value): value is string => value !== null);

  if (!pcbPath) {
    const exts = family === 'easyeda' ? ['.epcb2'] : family === 'kicad' ? ['.kicad_pcb'] : ['.epcb2', '.kicad_pcb'];
    for (const folder of projectDirCandidates) {
      const hit = folderScoped(edaDocs, folder).find((doc) => exts.some((ext) => doc.path.toLowerCase().endsWith(ext)));
      if (hit) {
        pcbPath = hit.path;
        missingSource = null;
        break;
      }
    }
    if (!pcbPath) {
      const hit = edaDocs.find((doc) => exts.some((ext) => doc.path.toLowerCase().endsWith(ext)));
      if (hit) {
        pcbPath = hit.path;
        missingSource = null;
      }
    }
  }

  if (family === 'none') {
    if (/\.epcb2$/i.test(pcbPath ?? '') || /\.eprj3?$/i.test(pcbPath ?? '')) family = 'easyeda';
    else if (/\.kicad_pcb$/i.test(pcbPath ?? '')) family = 'kicad';
  }

  const pcbFolder = pcbPath ? dirnameOf(pcbPath) : null;
  const searchFolders = [...new Set([pcbFolder, ...projectDirCandidates].filter((v): v is string => Boolean(v)))];
  const projectExts =
    family === 'easyeda'
      ? ['.eprj3', '.eproj3', '.epro', '.eprj']
      : family === 'kicad'
        ? ['.kicad_pro']
        : ['.eprj3', '.kicad_pro'];
  let projectDoc: { path: string } | null = null;
  for (const folder of searchFolders) {
    projectDoc =
      folderScoped(edaDocs, folder).find((doc) => projectExts.some((ext) => doc.path.toLowerCase().endsWith(ext))) ??
      null;
    if (projectDoc) break;
  }

  const hrefFor = (rel: string): string => {
    const artifact = findArtifactByPath(overview.artifacts ?? [], rel);
    return artifact?.url ?? ctx.api.contentUrl(projectId, rel);
  };

  const primaryPath = projectDoc?.path ?? null;
  const primaryLabel =
    family === 'easyeda' ? 'Open EasyEDA project' : family === 'kicad' ? 'Open KiCad project' : 'Open EDA project';
  const pcbLabel = family === 'easyeda' ? 'Open EasyEDA PCB' : family === 'kicad' ? 'Open KiCad PCB' : 'Open PCB file';
  const manifestExists = docPaths.has('eda/manifest.yaml') || artifactPaths.has('eda/manifest.yaml');

  return {
    kind: family,
    folder: pcbFolder ?? (primaryPath ? dirnameOf(primaryPath) : null) ?? projectDirCandidates[0] ?? null,
    primaryPath,
    primaryLabel,
    primaryUrl: primaryPath ? hrefFor(primaryPath) : null,
    pcbPath,
    pcbLabel,
    pcbUrl: pcbPath ? hrefFor(pcbPath) : null,
    manifestPath: manifestExists ? 'eda/manifest.yaml' : null,
    manifestUrl: manifestExists ? hrefFor('eda/manifest.yaml') : null,
    missingSource,
  };
}
