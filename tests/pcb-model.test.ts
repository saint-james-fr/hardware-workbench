import { describe, expect, it } from 'vitest';

import type { ArtifactEntry, WorkspaceOverview } from '../src/shared/workspace-types';
import {
  buildPcbFilesView,
  pcbDrcOf,
  pcbDrcStatus,
  selectPcbPreviews,
  variantOfPath,
} from '../src/workspace/pcb-model';

const artifact = (path: string, extra: Partial<ArtifactEntry> = {}): ArtifactEntry => ({
  path,
  label: path,
  group: path.startsWith('reports/') ? 'reports' : path.startsWith('eda/') ? 'eda' : 'pcb',
  kind: path.endsWith('.pdf') ? 'pdf' : path.endsWith('.zip') ? 'binary' : 'text',
  bytes: 1024,
  updatedAt: '2026-12-20T10:00:00Z',
  stage: path.startsWith('pcb/') ? 'pcb' : 'eda',
  url: `/content/${path}`,
  ...extra,
});

const overview = (): WorkspaceOverview =>
  ({
    projectId: 'demo',
    variantId: 'prototype-v1',
    effectiveEda: { adapters: { schematic: 'kicad', pcb: 'kicad' }, projectDir: 'eda/kicad' },
    project: {
      dir: '/proj/demo',
      docs: [
        { path: 'eda/manifest.yaml', label: 'manifest', group: 'eda', kind: 'yaml', bytes: 10 },
        { path: 'eda/kicad/demo.kicad_pro', label: 'demo.kicad_pro', group: 'eda', kind: 'text', bytes: 10 },
        { path: 'eda/kicad/board.kicad_pcb', label: 'board.kicad_pcb', group: 'eda', kind: 'text', bytes: 10 },
      ],
      adapters: { schematic: 'kicad', pcb: 'kicad' },
    },
    artifacts: [
      artifact('eda/manifest.yaml'),
      artifact('eda/kicad/demo.kicad_pro'),
      artifact('eda/kicad/board.kicad_pcb'),
      artifact('pcb/versions/pcb-v1/board-gerbers.zip', { updatedAt: '2026-12-20T10:05:00Z' }),
      artifact('pcb/versions/pcb-v1/drc-report.txt'),
      artifact('pcb/versions/pcb-v1/board-preview-top.pdf'),
      artifact('pcb/versions/old-rev/old.zip'),
      artifact('pcb/other/unlisted.txt'),
      artifact('reports/previews/board-v1-top.png', { updatedAt: '2026-12-20T10:06:00Z' }),
      artifact('reports/previews/schematic-overview.png'),
    ],
    pcb: {
      revision: 'pcb-v1',
      status: 'ready',
      source: 'eda/kicad/board.kicad_pcb',
      projectDir: 'eda/kicad',
      bomRevision: '2026-12-19-a',
      artifacts: ['pcb/versions/pcb-v1/board-gerbers.zip', 'pcb/versions/pcb-v1/drc-report.txt'],
      exports: {
        gerber: 'pcb/versions/pcb-v1/board-gerbers.zip',
        'drc-report': 'pcb/versions/pcb-v1/drc-report.txt',
      },
      exportRows: [
        {
          kind: 'gerber',
          path: 'pcb/versions/pcb-v1/board-gerbers.zip',
          sha256: 'a'.repeat(64),
          ts: '2026-12-20T10:05:00Z',
        },
        {
          kind: 'drc-report',
          path: 'pcb/versions/pcb-v1/drc-report.txt',
          sha256: 'b'.repeat(64),
          ts: '2026-12-20T10:04:00Z',
        },
      ],
      manifest: { pcb: { revision: 'pcb-v1' } },
      drc: 'Found 0 DRC violations',
    },
    pcbReadiness: {
      adapter: 'kicad',
      projectDir: 'eda/kicad',
      indexPath: null,
      indexExists: false,
      pcbPath: 'eda/kicad/board.kicad_pcb',
      pcbExists: true,
      manifestPath: 'eda/manifest.yaml',
      manifestExists: true,
      manifestAdapter: 'kicad',
      revision: 'pcb-v1',
      pcbStatus: 'ready',
      schematicStatus: 'ready',
      schematicReady: true,
      exports: 2,
      gerberPresent: true,
      status: 'ready',
      message: 'ok',
    },
  }) as unknown as WorkspaceOverview;

describe('pcb model', () => {
  it('scopes files to the active variant revision and keeps other files separate', () => {
    const view = buildPcbFilesView(overview(), {
      variantId: 'prototype-v1',
      sources: {
        primaryPath: 'eda/kicad/demo.kicad_pro',
        pcbPath: 'eda/kicad/board.kicad_pcb',
        manifestPath: 'eda/manifest.yaml',
      },
    });
    expect(view.revision).toBe('pcb-v1');
    const primaryPaths = view.primary.map((row) => row.path);
    expect(primaryPaths).toContain('eda/kicad/board.kicad_pcb');
    expect(primaryPaths).toContain('eda/kicad/demo.kicad_pro');
    expect(primaryPaths).toContain('eda/manifest.yaml');
    expect(primaryPaths).toContain('pcb/versions/pcb-v1/board-gerbers.zip');
    expect(primaryPaths).toContain('pcb/versions/pcb-v1/drc-report.txt');
    expect(primaryPaths).not.toContain('pcb/versions/old-rev/old.zip');
    const gerber = view.primary.find((row) => row.path === 'pcb/versions/pcb-v1/board-gerbers.zip');
    expect(gerber).toMatchObject({
      role: 'export',
      label: 'Gerber',
      sha256: 'a'.repeat(64),
      exists: true,
      url: '/content/pcb/versions/pcb-v1/board-gerbers.zip',
    });
    const otherPaths = view.other.map((row) => row.path);
    expect(otherPaths).toEqual(expect.arrayContaining(['pcb/versions/old-rev/old.zip', 'pcb/other/unlisted.txt']));
    expect(view.latestUpdatedAt).toBe('2026-12-20T10:05:00Z');
  });

  it('marks a declared but missing PCB source without an open link', () => {
    const base = overview();
    const view = buildPcbFilesView(
      {
        ...base,
        pcbReadiness: { ...base.pcbReadiness!, pcbPath: 'eda/kicad/missing.kicad_pcb', pcbExists: false },
        pcb: { ...base.pcb!, source: 'eda/kicad/missing.kicad_pcb' },
      },
      {
        sources: { pcbPath: 'eda/kicad/missing.kicad_pcb' },
      },
    );
    const source = view.primary.find((row) => row.role === 'pcb-source');
    expect(source).toMatchObject({
      path: 'eda/kicad/missing.kicad_pcb',
      exists: false,
      url: null,
    });
  });

  it('selects board previews for the active revision and ignores schematics', () => {
    const previews = selectPcbPreviews(overview().artifacts, 'prototype-v1', 'pcb-v1');
    expect(previews.map((entry) => entry.path)).toEqual(['pcb/versions/pcb-v1/board-preview-top.pdf']);
    const fallback = selectPcbPreviews(overview().artifacts, 'prototype-v1', null);
    expect(fallback.map((entry) => entry.path)).toEqual([
      'pcb/versions/pcb-v1/board-preview-top.pdf',
      'reports/previews/board-v1-top.png',
    ]);
  });

  it('never shows the previews of another variant, nor a schematic, as board previews', () => {
    const artifacts = [
      artifact('pcb/versions/v1/schematic.pdf'),
      artifact('pcb/versions/v1/board-preview-top.pdf'),
      artifact('reports/previews/board-old.png'),
    ];
    const ids = ['main', 'main-tap'];
    expect(selectPcbPreviews(artifacts, 'main', 'v1', ids).map((a) => a.path)).toEqual([
      'pcb/versions/v1/board-preview-top.pdf',
    ]);
    expect(selectPcbPreviews(artifacts, 'main', 'v2', ids)).toEqual([]);
    expect(selectPcbPreviews(artifacts, 'main', null, ids)).toEqual([]);
    expect(variantOfPath('reports/schematic/main-tap-schematic.pdf', ids)).toBe('main-tap');
    expect(variantOfPath('reports/schematic/main-schematic.pdf', ids)).toBe('main');
    expect(variantOfPath('reports/schematic/domain.pdf', ids)).toBeNull();
  });

  it('reads a DRC result recorded per board and reports the worst one', () => {
    const withDrc = (drc: unknown): WorkspaceOverview => {
      const base = overview();
      return { ...base, pcb: { ...base.pcb!, drc: null, manifest: { pcb: { drc } } } };
    };
    expect(pcbDrcOf(withDrc({ main: '0 errors / 0 warnings / 0 unconnected' }))?.ok).toBe(true);
    expect(pcbDrcOf(withDrc({ main: '0 errors', faceplate: '2 errors' }))).toEqual({
      ok: false,
      label: 'DRC 2 errors',
    });
    expect(pcbDrcOf(withDrc({ main: '0 errors / 0 warnings / 3 unconnected' }))?.ok).toBe(false);
    expect(pcbDrcOf(withDrc({ erc: '0 errors' }))).toBeNull();
  });

  it('normalizes DRC results into chips', () => {
    expect(pcbDrcStatus(null)).toBeNull();
    expect(pcbDrcStatus('Found 0 DRC violations')).toEqual({ ok: true, label: 'DRC 0 errors' });
    expect(pcbDrcStatus('0 errors')).toEqual({ ok: true, label: 'DRC 0 errors' });
    expect(pcbDrcStatus('Found 2 DRC violations')).toEqual({ ok: false, label: 'DRC 2 errors' });
  });
});
