import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mockWorkspaceHref, surfaceRedirect } from '../scripts/vite-surface-routing';

const ROOT = join(import.meta.dirname, '..');

describe('dev surface routing', () => {
  it('sends the root to the application, not the desk', () => {
    expect(surfaceRedirect('/')).toEqual({ status: 302, location: '/app/' });
    expect(surfaceRedirect('/?page=projects')).toEqual({ status: 302, location: '/app/?page=projects' });
    expect(surfaceRedirect('/?project=demo-pedal&variant=prototype-v1')).toEqual({
      status: 302,
      location: '/app/?project=demo-pedal&variant=prototype-v1',
    });

    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    expect(html).toContain('url=/app/');
    expect(html).toContain("location.replace('/app/'");
    expect(html).not.toContain('url=/desk/');
    expect(html).not.toContain("location.replace('/desk/'");
  });

  it('normalizes trailing slashes and preserves queries', () => {
    expect(surfaceRedirect('/app?page=bom&project=demo-pedal')).toEqual({
      status: 302,
      location: '/app/?page=bom&project=demo-pedal',
    });
    expect(surfaceRedirect('/desk?project=demo-pedal&embed=breadboard')).toEqual({
      status: 302,
      location: '/desk/?project=demo-pedal&embed=breadboard',
    });
  });

  it('keeps links from before the routes moved working', () => {
    const to = (from: string): string | undefined => surfaceRedirect(from)?.location;
    expect(to('/workspace/?page=bom&project=p&variant=v')).toBe('/app/?page=bom&project=p&variant=v');
    expect(to('/workspace?page=bom&project=p')).toBe('/app/?page=bom&project=p');
    for (const query of [
      'project=p&embed=bench',
      'circuit=a/b',
      'netlist=x',
      'desk=x',
      'new',
      'project=p&panel=locks',
    ]) {
      expect(to(`/app/?${query}`)).toBe(`/desk/?${query}`);
    }
    // A project without a page is the application's own URL: it opens the project home.
    expect(to('/app/?project=p&variant=v')).toBeUndefined();
    expect(to('/app/?page=bench&project=p')).toBeUndefined();
  });

  it('redirects design-lab mock pages to real workspace routes', () => {
    expect(surfaceRedirect('/docs/workbench/mock/projects.html')).toEqual({
      status: 302,
      location: '/app/?page=projects',
    });
    expect(surfaceRedirect('/docs/workbench/mock/kickoff.html')).toEqual({
      status: 302,
      location: '/app/?page=kickoff',
    });
    expect(surfaceRedirect('/docs/workbench/mock/project-home.html')).toEqual({
      status: 302,
      location: '/app/?page=home&project=demo-pedal&variant=prototype-v1',
    });
    expect(surfaceRedirect('/docs/workbench/mock/bredbord.html')).toEqual({
      status: 302,
      location: '/app/?page=bredbord&project=demo-pedal&variant=prototype-v1',
    });
    expect(surfaceRedirect('/docs/workbench/mock/')).toEqual({
      status: 302,
      location: '/app/?page=projects',
    });
    expect(mockWorkspaceHref('bench-multimeter.html')).toBe('/app/?page=bench&project=demo-pedal&variant=prototype-v1');
    expect(mockWorkspaceHref('unknown.html')).toBe('/app/?page=projects');
  });

  it('leaves real app assets and APIs untouched', () => {
    expect(surfaceRedirect('/app/index.html')).toBeNull();
    expect(surfaceRedirect('/desk/index.html')).toBeNull();
    expect(surfaceRedirect('/api/projects')).toBeNull();
    expect(surfaceRedirect('/docs/workbench/mock/mock.css')).toBeNull();
    expect(surfaceRedirect('/src/main.ts')).toBeNull();
  });
});
