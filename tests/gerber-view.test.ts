import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Window } from 'happy-dom';
import { describe, expect, it, vi } from 'vitest';
import { gerberZips, openInViewer } from '../src/workspace/gerber-view';
import type { PcbFileRow } from '../src/workspace/pcb-model';

const row = (path: string, patch: Partial<PcbFileRow> = {}): PcbFileRow => ({
  path,
  role: 'export',
  label: 'PCB file',
  kind: 'binary',
  bytes: 1,
  updatedAt: null,
  url: `/content?path=${path}`,
  sha256: null,
  exists: true,
  ...patch,
});

describe('Gerbers in 3D', () => {
  it('offers only Gerber zips that are on disk', () => {
    const rows = [
      row('pcb/MAIN_GERBERS_AND_DRILL.zip'),
      row('pcb/fab.zip', { label: 'Gerber' }),
      row('pcb/step-models.zip'),
      row('pcb/gerber-notes.txt'),
      row('pcb/lost-gerbers.zip', { exists: false, url: null }),
    ];
    expect(gerberZips(rows).map((r) => r.path)).toEqual(['pcb/MAIN_GERBERS_AND_DRILL.zip', 'pcb/fab.zip']);
  });

  it('hands the zip to the file input in 3D mode', () => {
    const window = new Window();
    window.document.body.innerHTML = '<input id="fileInput" type="file" multiple>';
    const set2D = vi.fn();
    const view = Object.assign(window, { __viewer: { set2D } });
    const names: string[] = [];
    const input = window.document.querySelector('input')!;
    input.addEventListener('change', () => names.push(...[...input.files!].map((f) => f.name)));
    openInViewer(view as never, 'main.zip', new ArrayBuffer(4));
    expect(names).toEqual(['main.zip']);
    expect(set2D).toHaveBeenCalledWith(false);
  });

  it('reports a viewer that did not start', () => {
    expect(() => openInViewer(new Window() as never, 'main.zip', new ArrayBuffer(4))).toThrow(/did not start/);
  });

  it('finds what it relies on in the bundled viewer page', () => {
    const html = readFileSync(join(import.meta.dirname, '../public/gerber-viewer/index.html'), 'utf8');
    expect(html).toContain('<input id="fileInput" type="file"');
    expect(html).toContain('document.getElementById("fileInput").onchange');
    expect(html).toMatch(/window\.__viewer = \{ state, setView, set2D,/);
    for (const part of ['<aside>', '<div class="toolbar">', '<button id="themeBtn"', '<div id="empty">']) {
      expect(html).toContain(part);
    }
    expect(html).toContain('indexedDB.open("gerber3d"');
  });
});
