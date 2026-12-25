// Finds the schematic PDFs of the active variant among a project's artifacts.

import type { ArtifactEntry } from '../shared/workspace-types';
import { variantOfPath } from './pcb-model';

const isSchematicPdfArtifact = (artifact: ArtifactEntry): boolean => {
  if (!/\.pdf($|[?#])/i.test(artifact.path)) return false;
  if (/(^|\/)pcb\//i.test(artifact.path)) return false;
  return (
    /schematic/i.test(artifact.path) ||
    /schematic/i.test(artifact.kind ?? '') ||
    /schematic/i.test(artifact.label ?? '') ||
    /(^|\/)reports\/hea\//i.test(artifact.path)
  );
};

const pdfScore = (artifact: ArtifactEntry, variantId: string | null): number => {
  let score = 0;
  if (variantId && artifact.path.endsWith(`${variantId}.pdf`)) score += 2;
  if (/single-page|archive|backup|old/i.test(artifact.path)) score -= 1;
  if (/(^|\/)reports\/schematic\//i.test(artifact.path)) score += 2;
  if (!/hea/i.test(artifact.path)) score += 1;
  return score;
};

/**
 * PDFs that name the active variant, best first. A PDF that names no variant is only listed when the
 * project has a single one; the others stay reachable on the Artifacts page.
 */
export const selectSchematicPdfs = (
  artifacts: ArtifactEntry[],
  variantId: string | null,
  variantIds: readonly string[],
): ArtifactEntry[] =>
  artifacts
    .filter(isSchematicPdfArtifact)
    .filter((artifact) => {
      const owner = variantOfPath(artifact.path, variantIds);
      return owner === null ? variantIds.length <= 1 : owner === variantId;
    })
    .sort((a, b) => pdfScore(b, variantId) - pdfScore(a, variantId) || a.path.localeCompare(b.path));
