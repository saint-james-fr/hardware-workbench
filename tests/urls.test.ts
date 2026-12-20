import { describe, expect, it } from 'vitest';
import {
  API_BASE,
  APP_PATH,
  DESK_PAGES,
  DESK_ONE_SHOT_PARAMS,
  DESK_PERSISTENT_PARAMS,
  EMBED_PATH,
  EMBED_SCHEMATIC_PATH,
  PAGE_IDS,
  WORKSPACE_PATH,
  apiUrls,
  assetUrls,
  buildDeskUrl,
  buildWorkspaceHref,
  canonicalDeskUrl,
  deskHref,
  deskSearch,
  embedClasses,
  embedModeOf,
  embedPageHref,
  isAppSurfacePath,
  isWorkspaceRoutePath,
  isWorkspaceSurfacePath,
  normalizeCircuitQueryPath,
  parseDeskUrl,
  parseEmbedPageUrl,
  parseWorkspaceRoute,
  removeUrlParams,
  searchParamsOf,
  supplierUrls,
  updateDeskUrl,
  workspaceRouteHref,
} from '../src/shared/urls';

describe('surface paths', () => {
  it('exposes canonical entry paths and path detection helpers', () => {
    expect(APP_PATH).toBe('/app/');
    expect(WORKSPACE_PATH).toBe('/workspace/');
    expect(EMBED_PATH).toBe('/embed/');
    expect(EMBED_SCHEMATIC_PATH).toBe('/embed/schematic.html');

    expect(isAppSurfacePath('/app')).toBe(true);
    expect(isAppSurfacePath('/app/')).toBe(true);
    expect(isAppSurfacePath('/app/index.html')).toBe(true);
    expect(isAppSurfacePath('/application')).toBe(false);

    expect(isWorkspaceSurfacePath('/workspace')).toBe(true);
    expect(isWorkspaceSurfacePath('/workspace/')).toBe(true);
    expect(isWorkspaceSurfacePath('/workspace/index.html')).toBe(true);
    expect(isWorkspaceSurfacePath('/other')).toBe(false);

    expect(isWorkspaceRoutePath('/workspace')).toBe(true);
    expect(isWorkspaceRoutePath('/workspace/')).toBe(true);
    expect(isWorkspaceRoutePath('/workspace/index.html')).toBe(false);
  });
});

describe('query helpers', () => {
  it('extracts a query from bare values, paths and full URLs and trims blanks', () => {
    expect(searchParamsOf('?page=spec&project=demo-pedal').get('project')).toBe('demo-pedal');
    expect(searchParamsOf('page=spec').get('page')).toBe('spec');
    expect(searchParamsOf('/workspace/?page=spec#needs').get('page')).toBe('spec');
    expect(searchParamsOf('http://localhost:5173/app/?embed=bench').get('embed')).toBe('bench');

    expect(removeUrlParams('http://localhost:5173/app/?embed=bench&panel=docs&project=p#debug', ['panel'])).toBe(
      'http://localhost:5173/app/?embed=bench&project=p#debug',
    );
  });
});

describe('desk app URL contract', () => {
  it('parses every documented desk param and folds the legacy board alias', () => {
    const state = parseDeskUrl(
      '?project=demo-pedal&board=legacy-variant&embed=breadboard&panel=docs&circuit=demo-pedal/prototype-v1&open=local-1&example=2&netlist=foo&desk=bar&new',
      '#debug',
    );
    expect(state).toEqual({
      circuit: 'demo-pedal/prototype-v1',
      project: 'demo-pedal',
      variant: 'legacy-variant',
      embed: { active: true, kind: 'breadboard', value: 'breadboard' },
      panel: 'docs',
      open: 'local-1',
      new: true,
      example: 2,
      netlist: 'foo',
      desk: 'bar',
      debug: true,
      opening: true,
    });
  });

  it('treats blank values as absent and rejects non-integer example indexes', () => {
    const state = parseDeskUrl('?project=%20%20&variant=&example=abc&embed=%20');
    expect(state.project).toBeNull();
    expect(state.variant).toBeNull();
    expect(state.example).toBeNull();
    expect(state.embed).toEqual({ active: false, kind: 'generic', value: null });
    expect(state.opening).toBe(false);
  });

  it('flags opening URLs only when a circuit/project is requested', () => {
    expect(parseDeskUrl('').opening).toBe(false);
    expect(parseDeskUrl('?panel=docs').opening).toBe(false);
    for (const search of ['?circuit=x', '?open=id', '?new', '?example=0', '?netlist=a', '?desk=a', '?project=p']) {
      expect(parseDeskUrl(search).opening).toBe(true);
    }
  });

  it('builds canonical desk hrefs in a fixed param order with URLSearchParams encoding', () => {
    expect(deskSearch()).toBe('');
    expect(deskHref()).toBe('/app/');
    expect(
      deskHref({
        project: 'a b&c',
        variant: 'v/1',
        circuit: 'circuits/foo.yaml',
        embed: 'bench',
        panel: 'docs',
      }),
    ).toBe('/app/?project=a+b%26c&variant=v%2F1&circuit=circuits%2Ffoo.yaml&embed=bench&panel=docs');
    expect(deskHref({ new: true })).toBe('/app/?new');
    expect(deskHref({ example: 0 })).toBe('/app/?example=0');
    expect(deskHref({ project: 'p', hash: 'debug' })).toBe('/app/?project=p#debug');
  });

  it('builds workspace embed URLs with buildDeskUrl', () => {
    expect(buildDeskUrl('demo-pedal', 'prototype-v1', 'breadboard')).toBe(
      '/app/?project=demo-pedal&variant=prototype-v1&embed=breadboard',
    );
    expect(buildDeskUrl('demo-pedal', null, 'bench')).toBe('/app/?project=demo-pedal&embed=bench');
    expect(buildDeskUrl('demo-pedal', '  ', 'bench')).toBe('/app/?project=demo-pedal&embed=bench');
    expect(buildDeskUrl('a b&c', 'v/1', 'bench')).toBe('/app/?project=a+b%26c&variant=v%2F1&embed=bench');
  });

  it('canonicalizes the address: strips one-shot params, unknown params and legacy aliases', () => {
    expect(
      canonicalDeskUrl(
        'http://localhost:5173/app/?board=legacy&circuit=x&open=1&new&example=0&netlist=a&desk=b&project=p&embed=bench&panel=docs&unknown=1#debug',
      ),
    ).toBe('/app/?project=p&variant=legacy&embed=bench&panel=docs#debug');
    expect(canonicalDeskUrl('/app/?project=p')).toBe('/app/?project=p');
    expect(canonicalDeskUrl('/app/?circuit=demo-pedal/prototype-v1')).toBe('/app/');
  });

  it('updates persistent desk state without losing embed/panel/hash', () => {
    expect(
      updateDeskUrl('/app/?embed=breadboard&panel=docs&board=old#debug', {
        project: 'demo-pedal',
        variant: 'prototype-v1',
      }),
    ).toBe('/app/?project=demo-pedal&variant=prototype-v1&embed=breadboard&panel=docs#debug');
    expect(updateDeskUrl('/app/?project=old', { project: null, variant: null })).toBe('/app/');
  });

  it('keeps the documented param lists exported for callers/tests', () => {
    expect(DESK_ONE_SHOT_PARAMS).toEqual(['circuit', 'open', 'new', 'netlist', 'desk', 'example']);
    expect(DESK_PERSISTENT_PARAMS).toEqual(['project', 'variant', 'embed', 'panel']);
  });
});

describe('embed mode and standalone embed URLs', () => {
  it('classifies embed values and classes consistently', () => {
    expect(embedModeOf('')).toEqual({ active: false, kind: 'generic', value: null });
    expect(embedModeOf('?project=p')).toEqual({ active: false, kind: 'generic', value: null });
    expect(embedModeOf('?embed=breadboard')).toEqual({ active: true, kind: 'breadboard', value: 'breadboard' });
    expect(embedModeOf('?embed=bench&project=p')).toEqual({ active: true, kind: 'bench', value: 'bench' });
    expect(embedModeOf('?embed=1')).toEqual({ active: true, kind: 'generic', value: '1' });
    expect(embedClasses(embedModeOf('?embed=breadboard'))).toEqual(['embed', 'embed-breadboard']);
    expect(embedClasses(embedModeOf('?embed=bench'))).toEqual(['embed', 'embed-bench']);
    expect(embedClasses(embedModeOf('?embed=1'))).toEqual(['embed']);
    expect(embedClasses(embedModeOf(''))).toEqual([]);
  });

  it('parses and builds the standalone embed page query', () => {
    expect(parseEmbedPageUrl('')).toEqual({ play: false });
    expect(parseEmbedPageUrl('?play')).toEqual({ play: true });
    expect(embedPageHref()).toBe('/embed/');
    expect(embedPageHref({ play: true })).toBe('/embed/?play');
  });
});

describe('workspace route contract', () => {
  it('lists pages and routes global pages without project scope', () => {
    expect(PAGE_IDS).toContain('settings');
    expect(DESK_PAGES).toEqual(['bredbord', 'bench']);
    expect(parseWorkspaceRoute('?page=kickoff&project=p&variant=v')).toEqual({
      page: 'kickoff',
      project: null,
      variant: null,
    });
    expect(parseWorkspaceRoute('?page=spec&project=p&variant=v')).toEqual({
      page: 'spec',
      project: 'p',
      variant: 'v',
    });
    expect(parseWorkspaceRoute('?page=spec')).toEqual({ page: 'projects', project: null, variant: null });
  });

  it('builds canonical workspace hrefs with optional hashes', () => {
    expect(workspaceRouteHref({ page: 'home', project: 'p', variant: 'v' }, { hash: 'needs' })).toBe(
      '/workspace/?page=home&project=p&variant=v#needs',
    );
    expect(buildWorkspaceHref('spec', { project: 'a b', variant: 'v/1', hash: '#top' })).toBe(
      '/workspace/?page=spec&project=a+b&variant=v%2F1#top',
    );
  });
});

describe('API and asset URL builders', () => {
  it('encodes every path segment and query value', () => {
    expect(API_BASE.workspace).toBe('/api/workspace');
    expect(apiUrls.projects()).toBe('/api/projects');
    expect(apiUrls.project('a/b')).toBe('/api/projects/a%2Fb');
    expect(apiUrls.projectContent('demo-pedal', 'datasheets/PT2399.pdf')).toBe(
      '/api/projects/demo-pedal/content?path=datasheets%2FPT2399.pdf',
    );
    expect(apiUrls.projectLock('p', 'locks/u2.yaml')).toBe('/api/projects/p/lock?path=locks%2Fu2.yaml');
    expect(apiUrls.projectBench('p')).toBe('/api/projects/p/bench');

    expect(apiUrls.workspaceProject('demo-pedal')).toBe('/api/workspace/projects/demo-pedal');
    expect(apiUrls.workspaceOverview('demo-pedal')).toBe('/api/workspace/projects/demo-pedal/overview');
    expect(apiUrls.workspaceSpec('demo-pedal')).toBe('/api/workspace/projects/demo-pedal/spec');
    expect(apiUrls.workspaceBench('demo-pedal')).toBe('/api/workspace/projects/demo-pedal/bench');
    expect(apiUrls.workspaceBom('demo-pedal')).toBe('/api/workspace/projects/demo-pedal/bom');
    expect(apiUrls.workspaceBom('demo-pedal', '2026-12-18-a')).toBe(
      '/api/workspace/projects/demo-pedal/bom?revision=2026-12-18-a',
    );
    expect(apiUrls.workspaceBomExport('demo-pedal')).toBe('/api/workspace/projects/demo-pedal/bom-export');
    expect(apiUrls.workspaceBomImport('demo-pedal')).toBe('/api/workspace/projects/demo-pedal/bom-import');
    expect(apiUrls.workspaceOrderAttach('demo-pedal')).toBe('/api/workspace/projects/demo-pedal/order-attach');
    expect(apiUrls.workspaceSaveSpec('demo-pedal', 'spec/goals.md')).toBe(
      '/api/workspace/projects/demo-pedal/spec?path=spec%2Fgoals.md',
    );
    expect(apiUrls.workspaceComments('demo-pedal')).toBe('/api/workspace/projects/demo-pedal/comments');
    expect(apiUrls.workspaceDocLock('demo-pedal', 'spec/goals.md')).toBe(
      '/api/workspace/projects/demo-pedal/doc-lock?path=spec%2Fgoals.md',
    );
    expect(apiUrls.workspaceDecisions('demo-pedal')).toBe('/api/workspace/projects/demo-pedal/decisions');
    expect(apiUrls.workspaceBenchEvents('demo-pedal')).toBe('/api/workspace/projects/demo-pedal/bench');
    expect(apiUrls.workspaceReveal('demo-pedal')).toBe('/api/workspace/projects/demo-pedal/reveal');
    expect(apiUrls.workspaceOpen('demo-pedal')).toBe('/api/workspace/projects/demo-pedal/open');
    expect(apiUrls.workspaceContent('demo-pedal', 'spec/goals.md')).toBe(
      '/api/workspace/projects/demo-pedal/content?path=spec%2Fgoals.md',
    );
    expect(apiUrls.workspaceScaffold()).toBe('/api/workspace/scaffold');
    expect(apiUrls.workspaceSettings()).toBe('/api/workspace/settings');
    expect(apiUrls.workspaceFs()).toBe('/api/workspace/fs');
    expect(apiUrls.workspaceFs('/tmp/a b')).toBe('/api/workspace/fs?path=%2Ftmp%2Fa%20b');

    expect(apiUrls.circuits()).toBe('/api/circuits');
    expect(apiUrls.circuitContent('circuits/a b.yaml')).toBe('/api/circuits/content?path=circuits%2Fa%20b.yaml');
    expect(apiUrls.circuitNetlist('breadboard-debug')).toBe('/circuits/breadboard-debug.yaml');
    expect(apiUrls.circuitDeskJson('breadboard-debug')).toBe('/circuits/breadboard-debug.breadboard.json');
    expect(apiUrls.agentWorkspaces()).toBe('/api/workspaces');
    expect(apiUrls.agentWorkspace('a b')).toBe('/api/workspaces/a%20b');

    expect(supplierUrls.digikey('SC0917')).toBe('https://www.digikey.com/en/products/result?keywords=SC0917');
    expect(supplierUrls.mouser('a b')).toBe('https://www.mouser.com/c/?q=a%20b');

    expect(assetUrls.picoFirmware('micropython')).toBe('/pico/micropython.uf2');
    expect(assetUrls.picoFirmware('micropython', '/base/')).toBe('/base/pico/micropython.uf2');
  });
});

describe('circuit library query normalization', () => {
  it('maps slugs and repo paths to a canonical library path', () => {
    expect(normalizeCircuitQueryPath('clocker/clocker-breadboard-2x830')).toBe(
      'circuits/clocker/clocker-breadboard-2x830.yaml',
    );
    expect(normalizeCircuitQueryPath('/public/circuits/pico-blink.breadboard.json')).toBe(
      'public/circuits/pico-blink.breadboard.json',
    );
    expect(() => normalizeCircuitQueryPath('  ')).toThrow(/Empty circuit path/);
  });
});
