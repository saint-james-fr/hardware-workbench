/**
 * Count pages in a PDF without external tools.
 * Reads the page-tree `/Type /Pages ... /Count N` dictionaries and falls back to
 * `/Type /Page` object counts (covers single-page files without a page-tree count).
 */
export const countPdfPages = (input: Uint8Array | ArrayBuffer | string): number => {
  const buffer =
    typeof input === 'string'
      ? Buffer.from(input, 'latin1')
      : input instanceof ArrayBuffer
        ? Buffer.from(new Uint8Array(input))
        : Buffer.from(input);
  const text = buffer.toString('latin1');
  if (!text.includes('%PDF-')) return 0;
  const treeCounts = [...text.matchAll(/\/Type\s*\/Pages\b[\s\S]{0,600}?\/Count\s+(\d+)/g)]
    .map((match) => Number.parseInt(match[1]!, 10))
    .filter((value) => Number.isFinite(value) && value > 0);
  if (treeCounts.length > 0) return Math.max(...treeCounts);
  const pageObjects = [...text.matchAll(/\/Type\s*\/Page\b(?!s)/g)].length;
  return Math.max(1, pageObjects);
};
