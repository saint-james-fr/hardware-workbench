import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const MOCK_DIR = join(import.meta.dirname, '../docs/workbench/mock');
const PAGES = [
  'index',
  'directions',
  'projects',
  'project-home',
  'kickoff',
  'spec',
  'bom',
  'schematic',
  'bredbord',
  'bench',
  'pcb',
  'renders',
  'history',
  'artifacts',
  'notes',
];

describe('design-lab mock suite', () => {
  it('includes the full multi-page experience prototype and directions lab', () => {
    for (const page of PAGES) {
      expect(existsSync(join(MOCK_DIR, `${page}.html`)), `${page}.html exists`).toBe(true);
    }
    expect(existsSync(join(MOCK_DIR, 'DESIGN-BRIEF.md'))).toBe(true);
    expect(existsSync(join(MOCK_DIR, 'mock.css'))).toBe(true);
    expect(existsSync(join(MOCK_DIR, 'mock.js'))).toBe(true);
    const index = readFileSync(join(MOCK_DIR, 'index.html'), 'utf8');
    expect(index).toContain('directions.html');
    expect(index).toContain('project-home.html');
    expect(index).toContain('docs/workbench/mock/');
  });

  it('has no broken local links, anchors or asset references in mock pages', () => {
    const files = readdirSync(MOCK_DIR).filter((f) => f.endsWith('.html'));
    const idsByFile = new Map(
      files.map((file) => {
        const html = readFileSync(join(MOCK_DIR, file), 'utf8');
        return [file, new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]!))];
      }),
    );
    for (const file of files) {
      const html = readFileSync(join(MOCK_DIR, file), 'utf8');
      for (const m of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
        const ref = m[1]!;
        // A bare '#' is a dead placeholder link; page anchors must resolve to an existing id.
        expect(ref, `${file} has a placeholder link`).not.toBe('#');
        if (ref.startsWith('#')) {
          expect(idsByFile.get(file)!.has(ref.slice(1)), `${file} -> ${ref}`).toBe(true);
          continue;
        }
        if (/^(https?:|mailto:|https?:\/\/)/.test(ref)) continue;
        expect(/^javascript:/i.test(ref), `${file} has a javascript link`).toBe(false);
        const path = ref.split('#')[0]!.split('?')[0]!;
        if (!path) continue;
        if (path.startsWith('/api/projects/')) {
          // Project file links are served from the linked project root by the dev API.
          expect(path, `${file} -> ${path}`).toMatch(/^\/api\/projects\/[\w.-]+\/content$/);
          expect(ref, `${file} -> ${ref}`).toContain('path=');
          continue;
        }
        expect(existsSync(join(MOCK_DIR, path)), `${file} -> ${path}`).toBe(true);
      }
    }
  });

  it('does not hardcode dead datasheet URLs or document paths', () => {
    const files = readdirSync(MOCK_DIR).filter((f) => f.endsWith('.html'));
    for (const file of files) {
      const html = readFileSync(join(MOCK_DIR, file), 'utf8');
      expect(html, `${file} links PT2399 to the wrong TI datasheet`).not.toContain('ti.com/lit/ds/symlink/pt2399.pdf');
      expect(html, `${file} uses a stale EDA project path`).not.toContain('eda/demo-pedal.eprj3');
    }
  });

  it('implements the validated v2 design direction', () => {
    const read = (name: string) => readFileSync(join(MOCK_DIR, name), 'utf8');
    const projects = read('projects.html');
    expect(projects).not.toContain('Desk experiments');
    expect(projects).not.toContain('Circuit library');
    expect(projects).not.toContain('data-palette');
    expect(projects).toContain('New project');
    expect(projects).toContain('clocker');

    const kickoff = read('kickoff.html');
    expect(kickoff).not.toContain('Guided kickoff interview');
    expect(kickoff).not.toContain('Gates after scaffold');
    expect(kickoff).toContain('Choose a folder');
    expect(kickoff).toContain('Will create');

    const home = read('project-home.html');
    expect(home).not.toContain('gate-strip');
    expect(home).not.toContain('Variants</h2>');
    expect(home).toContain('Project status');
    expect(home).toContain('data-variant-select');
    expect(home).toContain('2026-12-18 13:27:03');

    const spec = read('spec.html');
    expect(spec).toContain('data-doc-lock');
    expect(spec).toContain('contenteditable="true"');
    expect(spec).toContain('decision-item');
    expect(spec).toContain('data-comment-add');

    const bom = read('bom.html');
    expect(bom).toContain('part-thumb');
    expect(bom.match(/>New revision…<\/button>/g)?.length).toBe(1);
    expect(bom.match(/>Export DigiKey CSV<\/button>/g)?.length).toBe(1);

    const schematic = read('schematic.html');
    expect(schematic).not.toContain('Recent tool runs');
    expect(schematic).not.toContain('Explain notes');
    expect(schematic).not.toContain('Copy emit command');
    expect(schematic).not.toContain('Data sources');
    expect(schematic).toContain('demo-pedal-schematic.svg');
    expect(schematic).toContain('>Emit<');
    expect(schematic).toContain('Download PDF');
    expect(schematic).toContain('Open EasyEDA project');
    expect(schematic).toContain('Copy agent prompt');
    expect(schematic).toContain('Handoff &amp; files');

    const bredbord = read('bredbord.html');
    expect(bredbord).toContain('<iframe');
    expect(bredbord).toContain('project=demo-pedal&amp;variant=prototype-v1');
    expect(bredbord).toContain('data-guide');
    expect(bredbord).toContain('Debug scenario');
    expect(bredbord).toContain('Component-only 3D');
    expect(bredbord).toContain('data-show-desk');
    expect(bredbord).not.toContain('gate-strip');
    expect(read('bench.html')).toContain('bredbord.html#debug');

    const history = read('history.html');
    expect(history).toContain('2026-12-18 13:27:03');
    expect(history).not.toContain('02:00 UTC');
    expect(history).toContain('Copy resume prompt');
    expect(history).toContain('Observability files');
    expect(history).not.toContain('<aside class="rail">');

    const artifacts = read('artifacts.html');
    expect(artifacts).toContain('file-item');
    expect(artifacts).toContain('data-artifact-search');
    expect(artifacts).toContain('data-artifact-filter');
    expect(artifacts).toContain('data-artifact-sort');
    expect(artifacts).not.toContain('id="preview"');

    const renders = read('renders.html');
    expect(renders).toContain('render-card');
    expect(renders).toContain('render-toolbar');
    expect(renders).toContain('Draft · unsynced');
    expect(renders).toContain('Hash mismatch');
    expect(renders).toContain('File missing on disk');
  });

  it('includes the notes & images add-on mock with self-contained scenes and paste affordances', () => {
    const notes = readFileSync(join(MOCK_DIR, 'notes.html'), 'utf8');
    expect(notes).toContain('data-notes-panel');
    expect(notes).toContain('data-scene-btn="spec"');
    expect(notes).toContain('data-scene-btn="bench"');
    expect(notes).toContain('data-scene-btn="gallery"');
    expect(notes).toContain('data-simulate-paste="note"');
    expect(notes).toContain('assets/notes/');
    expect(notes).not.toMatch(/<link[^>]+href="\.\/mock\.css"/);
    expect(notes).not.toContain('<img src=');
  });

  it('keeps the removed virtual point-multimeter tool out of the desk UI', () => {
    const html = readFileSync(join(import.meta.dirname, '../app/index.html'), 'utf8');
    expect(html).not.toContain('id="t-measure"');
    expect(html).not.toContain('id="measure-panel"');
    expect(existsSync(join(import.meta.dirname, '../src/engine/virtual-meter.ts'))).toBe(false);
    expect(existsSync(join(import.meta.dirname, '../src/ui/measure-panel.ts'))).toBe(false);
  });
});
