import { describe, expect, it } from 'vitest';
import { countPdfPages } from '../src/harness/pdf-pages';
import { pdfPageUrl } from '../src/workspace/preview-card';
import { selectSchematicPdfs } from '../src/workspace/schematic-pdf';
import type { ArtifactEntry } from '../src/shared/workspace-types';

const artifact = (path: string, extra: Partial<ArtifactEntry> = {}): ArtifactEntry => ({
  path,
  label: path,
  group: 'reports',
  kind: 'pdf',
  bytes: 100,
  updatedAt: '2026-12-19T00:00:00Z',
  stage: 'eda',
  url: `/api/workspace/projects/p/content?path=${encodeURIComponent(path)}`,
  editable: false,
  ...extra,
});

describe('PDF page count + schematic PDF selection', () => {
  it('counts pages from page-tree /Count and falls back to /Type /Page objects', () => {
    const multi = '%PDF-1.4\n1 0 obj\n<< /Type /Pages /Kids [2 0 R 3 0 R] /Count 6 >>\nendobj\n';
    expect(countPdfPages(multi)).toBe(6);
    const single = '%PDF-1.4\n1 0 obj\n<< /Type /Page /Parent 2 0 R >>\nendobj\n';
    expect(countPdfPages(single)).toBe(1);
    expect(countPdfPages('not a pdf')).toBe(0);
  });

  it('selects only the schematic PDFs of the active variant', () => {
    const artifacts = [
      artifact('reports/schematic/clocker-pcb-v2-kicad/clocker-pcb-v2-kicad.pdf'),
      artifact('reports/schematic/clocker-pcb-v2-easyeda/clocker-pcb-v2-easyeda.pdf'),
      artifact('pcb/versions/v1/board.pdf'),
      artifact('reports/hea/clocker-pcb-v2-advisory-audit.md', { kind: 'markdown' }),
    ];
    const ids = ['clocker-pcb-v2-easyeda', 'clocker-pcb-v2-kicad', 'clocker-perma'];
    const easy = selectSchematicPdfs(artifacts, 'clocker-pcb-v2-easyeda', ids);
    expect(easy.map((entry) => entry.path)).toEqual([
      'reports/schematic/clocker-pcb-v2-easyeda/clocker-pcb-v2-easyeda.pdf',
    ]);
    const kicad = selectSchematicPdfs(artifacts, 'clocker-pcb-v2-kicad', ids);
    expect(kicad.map((entry) => entry.path)).toEqual([
      'reports/schematic/clocker-pcb-v2-kicad/clocker-pcb-v2-kicad.pdf',
    ]);
    expect(selectSchematicPdfs(artifacts, 'clocker-perma', ids)).toEqual([]);
  });

  it('builds page-anchor URLs for multipage PDFs', () => {
    expect(pdfPageUrl('/content/foo.pdf', 3)).toBe('/content/foo.pdf#page=3&view=FitH&toolbar=1&navpanes=0');
    expect(pdfPageUrl('/content/foo.pdf#old', 2)).toBe('/content/foo.pdf#page=2&view=FitH&toolbar=1&navpanes=0');
  });
});
