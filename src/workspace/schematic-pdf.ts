// Finds the schematic PDFs among a project's artifacts and ranks them for the active variant.

import type { ArtifactEntry } from '../shared/workspace-types';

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
  if (variantId && artifact.path.includes(variantId)) score += 4;
  if (variantId && artifact.path.endsWith(`${variantId}.pdf`)) score += 2;
  if (/single-page|archive|backup|old/i.test(artifact.path)) score -= 1;
  if (/(^|\/)reports\/schematic\//i.test(artifact.path)) score += 2;
  if (!/hea/i.test(artifact.path)) score += 1;
  return score;
};

export const selectSchematicPdfs = (artifacts: ArtifactEntry[], variantId: string | null): ArtifactEntry[] =>
  artifacts
    .filter(isSchematicPdfArtifact)
    .slice()
    .sort((a, b) => pdfScore(b, variantId) - pdfScore(a, variantId) || a.path.localeCompare(b.path));
