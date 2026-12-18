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
  'history',
  'artifacts',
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

  it('has no broken local links or asset references in mock pages', () => {
    const files = readdirSync(MOCK_DIR).filter((f) => f.endsWith('.html'));
    for (const file of files) {
      const html = readFileSync(join(MOCK_DIR, file), 'utf8');
      for (const m of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
        const ref = m[1]!;
        if (/^(https?:|mailto:|#)/.test(ref)) continue;
        const path = ref.split('#')[0]!.split('?')[0]!;
        if (!path) continue;
        expect(existsSync(join(MOCK_DIR, path)), `${file} -> ${path}`).toBe(true);
      }
    }
  });

  it('keeps the removed virtual point-multimeter tool out of the desk UI', () => {
    const html = readFileSync(join(import.meta.dirname, '../app/index.html'), 'utf8');
    expect(html).not.toContain('id="t-measure"');
    expect(html).not.toContain('id="measure-panel"');
    expect(existsSync(join(import.meta.dirname, '../src/engine/virtual-meter.ts'))).toBe(false);
    expect(existsSync(join(import.meta.dirname, '../src/ui/measure-panel.ts'))).toBe(false);
  });
});
