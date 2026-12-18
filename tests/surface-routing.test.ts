import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mockWorkspaceHref, surfaceRedirect } from '../scripts/vite-surface-routing';

const ROOT = join(import.meta.dirname, '..');

describe('dev surface routing', () => {
  it('sends the root to the workspace app, not the legacy desk', () => {
    expect(surfaceRedirect('/')).toEqual({ status: 308, location: '/workspace/' });
    expect(surfaceRedirect('/?page=projects')).toEqual({ status: 308, location: '/workspace/?page=projects' });
    expect(surfaceRedirect('/?project=demo-pedal&variant=prototype-v1')).toEqual({
      status: 308,
      location: '/workspace/?project=demo-pedal&variant=prototype-v1',
    });

    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    expect(html).toContain('url=/workspace/');
    expect(html).toContain("location.replace('/workspace/'");
    expect(html).not.toContain('url=/app/');
    expect(html).not.toContain("location.replace('/app/'");
  });

  it('normalizes workspace/app trailing slashes and preserves queries', () => {
    expect(surfaceRedirect('/workspace?page=bom&project=demo-pedal')).toEqual({
      status: 308,
      location: '/workspace/?page=bom&project=demo-pedal',
    });
    expect(surfaceRedirect('/app?project=demo-pedal&embed=breadboard')).toEqual({
      status: 308,
      location: '/app/?project=demo-pedal&embed=breadboard',
    });
  });

  it('redirects design-lab mock pages to real workspace routes', () => {
    expect(surfaceRedirect('/docs/workbench/mock/projects.html')).toEqual({
      status: 308,
      location: '/workspace/?page=projects',
    });
    expect(surfaceRedirect('/docs/workbench/mock/kickoff.html')).toEqual({
      status: 308,
      location: '/workspace/?page=kickoff',
    });
    expect(surfaceRedirect('/docs/workbench/mock/project-home.html')).toEqual({
      status: 308,
      location: '/workspace/?page=home&project=demo-pedal&variant=prototype-v1',
    });
    expect(surfaceRedirect('/docs/workbench/mock/bredbord.html')).toEqual({
      status: 308,
      location: '/workspace/?page=bredbord&project=demo-pedal&variant=prototype-v1',
    });
    expect(surfaceRedirect('/docs/workbench/mock/')).toEqual({
      status: 308,
      location: '/workspace/?page=projects',
    });
    expect(mockWorkspaceHref('bench-multimeter.html')).toBe(
      '/workspace/?page=bench&project=demo-pedal&variant=prototype-v1',
    );
    expect(mockWorkspaceHref('unknown.html')).toBe('/workspace/?page=projects');
  });

  it('leaves real app assets and APIs untouched', () => {
    expect(surfaceRedirect('/workspace/index.html')).toBeNull();
    expect(surfaceRedirect('/app/index.html')).toBeNull();
    expect(surfaceRedirect('/api/projects')).toBeNull();
    expect(surfaceRedirect('/docs/workbench/mock/mock.css')).toBeNull();
    expect(surfaceRedirect('/src/main.ts')).toBeNull();
  });
});
