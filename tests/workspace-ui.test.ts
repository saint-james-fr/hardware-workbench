import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  WORKSPACE_TOKEN_HEADER,
  createWorkspaceApi,
  extractApiError,
  humanizeApiError,
  mutationHeaders,
  workspaceUrls,
} from '../src/workspace/api';
import {
  PAGE_IDS,
  buildWorkspaceHref,
  normalizeWorkspaceRoute,
  parseWorkspaceRoute,
  resolveVariant,
  routeFromHref,
  routeToSearch,
  routesEqual,
  stagePage,
} from '../src/workspace/router';
import {
  buildKickoffPrompt,
  buildResumePrompt,
  buildSpecHandoffPrompt,
  fileTypeLabel,
  formatBytes,
  formatTimestamp,
  isExternalUrl,
  openQuestionInfo,
  opensInNewTab,
  summarizeLocks,
} from '../src/workspace/ui';
import { filterAndSortArtifacts } from '../src/workspace/pages/artifacts';
import {
  defaultRenderScope,
  filterRenderEntries,
  humanizeRenderKind,
  renderEntryCounts,
  renderKindOptions,
  sortRenderEntries,
} from '../src/workspace/render-model';
import {
  filterObservabilityArtifacts,
  historyEventsForTab,
  isObservabilityArtifact,
} from '../src/workspace/pages/history';
import type {
  ArtifactEntry,
  HistoryEvent,
  RenderEntry,
  SchematicSummary,
  WorkspaceOverview,
} from '../src/shared/workspace-types';
import type { WorkspacePageContext } from '../src/workspace/types';
import { resolveEdaProjectTarget, resolvePcbEdaTarget } from '../src/workspace/eda-target';
import { buildScaffoldRequestPayload, kickoffOptionsFromSettings } from '../src/workspace/pages/kickoff';
import { settingsPayloadFromValues } from '../src/workspace/pages/settings';
import { defaultWorkspaceSettings } from '../src/shared/workspace-settings';

const ROOT = join(import.meta.dirname, '..');

describe('workspace router', () => {
  it('lists every page id including bredbord and bench', () => {
    expect(PAGE_IDS).toEqual([
      'projects',
      'kickoff',
      'settings',
      'home',
      'spec',
      'bom',
      'schematic',
      'bredbord',
      'bench',
      'pcb',
      'enclosure',
      'renders',
      'history',
      'artifacts',
    ]);
  });

  it('defaults to projects with no project, and home when a project is set', () => {
    expect(parseWorkspaceRoute('')).toEqual({ page: 'projects', project: null, variant: null });
    expect(parseWorkspaceRoute('?project=demo-pedal')).toEqual({
      page: 'home',
      project: 'demo-pedal',
      variant: null,
    });
  });

  it('keeps valid project pages and normalizes invalid params', () => {
    expect(parseWorkspaceRoute('?page=spec&project=demo-pedal&variant=prototype-v1')).toEqual({
      page: 'spec',
      project: 'demo-pedal',
      variant: 'prototype-v1',
    });
    // invalid page id falls back to home when a project is present
    expect(parseWorkspaceRoute('?page=nonsense&project=demo-pedal')).toEqual({
      page: 'home',
      project: 'demo-pedal',
      variant: null,
    });
    // project-scoped page without a project falls back to projects
    expect(parseWorkspaceRoute('?page=bom&variant=prototype-v1')).toEqual({
      page: 'projects',
      project: null,
      variant: null,
    });
    // projects/kickoff are workspace-level: project/variant scope is dropped
    expect(parseWorkspaceRoute('?page=kickoff&project=demo-pedal&variant=prototype-v1')).toEqual({
      page: 'kickoff',
      project: null,
      variant: null,
    });
    expect(normalizeWorkspaceRoute({ page: 'projects', project: 'demo-pedal' })).toEqual({
      page: 'projects',
      project: null,
      variant: null,
    });
    // settings is a workspace-level page too
    expect(parseWorkspaceRoute('?page=settings&project=demo-pedal&variant=prototype-v1')).toEqual({
      page: 'settings',
      project: null,
      variant: null,
    });
  });

  it('builds canonical deep-linkable hrefs', () => {
    expect(buildWorkspaceHref('home', { project: 'demo-pedal', variant: 'prototype-v1' })).toBe(
      '/app/?page=home&project=demo-pedal&variant=prototype-v1',
    );
    expect(buildWorkspaceHref('projects')).toBe('/app/?page=projects');
    expect(buildWorkspaceHref('spec', { project: 'a b', variant: 'v/1' })).toBe(
      '/app/?page=spec&project=a+b&variant=v%2F1',
    );
    expect(routeToSearch({ page: 'bom', project: 'p', variant: null })).toBe('?page=bom&project=p');
  });

  it('parses workspace hrefs and rejects other links', () => {
    expect(routeFromHref('/app/?page=bench&project=demo-pedal&variant=prototype-v1')).toEqual({
      page: 'bench',
      project: 'demo-pedal',
      variant: 'prototype-v1',
    });
    expect(routeFromHref('https://example.com/workspace/?page=spec')).toBeNull();
    expect(routeFromHref('/desk/?project=demo-pedal')).toBeNull();
  });

  it('resolves the global variant scope to a valid id or the project default', () => {
    const variants = [{ id: 'prototype-v1' }, { id: 'pcb-v1' }];
    expect(resolveVariant('pcb-v1', variants)).toBe('pcb-v1');
    expect(resolveVariant('missing', variants)).toBe('prototype-v1');
    expect(resolveVariant(null, variants)).toBe('prototype-v1');
    expect(resolveVariant(null, [])).toBeNull();
  });

  it('compares routes and maps stages to pages', () => {
    const a = { page: 'home' as const, project: 'p', variant: 'v' };
    expect(routesEqual(a, { ...a })).toBe(true);
    expect(routesEqual(a, { ...a, variant: null })).toBe(false);
    expect(stagePage('kickoff')).toBe('spec');
    expect(stagePage('spec')).toBe('spec');
    expect(stagePage('bom')).toBe('bom');
    expect(stagePage('eda')).toBe('schematic');
    expect(stagePage('bredbord')).toBe('bredbord');
    expect(stagePage('pcb')).toBe('pcb');
    expect(stagePage('release')).toBe('artifacts');
  });
});

describe('workspace API client', () => {
  it('constructs encoded URLs for reads, content and mutations', () => {
    expect(workspaceUrls.projects()).toBe('/api/projects');
    expect(workspaceUrls.project('demo-pedal')).toBe('/api/projects/demo-pedal');
    expect(workspaceUrls.content('demo-pedal', 'datasheets/PT2399.pdf')).toBe(
      '/api/projects/demo-pedal/content?path=datasheets%2FPT2399.pdf',
    );
    expect(workspaceUrls.overview('demo-pedal')).toBe('/api/workspace/projects/demo-pedal/overview');
    expect(workspaceUrls.saveSpec('demo-pedal', 'spec/goals.md')).toBe(
      '/api/workspace/projects/demo-pedal/spec?path=spec%2Fgoals.md',
    );
    expect(workspaceUrls.docLock('demo-pedal', 'spec/goals.md')).toBe(
      '/api/workspace/projects/demo-pedal/doc-lock?path=spec%2Fgoals.md',
    );
    expect(workspaceUrls.comments('demo-pedal')).toBe('/api/workspace/projects/demo-pedal/comments');
    expect(workspaceUrls.decisions('demo-pedal')).toBe('/api/workspace/projects/demo-pedal/decisions');
    expect(workspaceUrls.bom('demo-pedal')).toBe('/api/workspace/projects/demo-pedal/bom');
    expect(workspaceUrls.bom('demo-pedal', '2026-12-18-a')).toBe(
      '/api/workspace/projects/demo-pedal/bom?revision=2026-12-18-a',
    );
    expect(workspaceUrls.scaffold()).toBe('/api/workspace/scaffold');
    expect(workspaceUrls.settings()).toBe('/api/workspace/settings');
  });

  it('builds mutation headers with the workspace token only when present', () => {
    const headers = mutationHeaders('secret');
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers[WORKSPACE_TOKEN_HEADER]).toBe('secret');
    expect(mutationHeaders('')[WORKSPACE_TOKEN_HEADER]).toBeUndefined();
  });

  it('parses JSON and text errors and gives a human-friendly 403 message', () => {
    expect(extractApiError('{"error":"Document is frozen"}')).toBe('Document is frozen');
    expect(extractApiError('{"ok":false}')).toBe('{"ok":false}');
    expect(extractApiError(' plain failure ')).toBe('plain failure');
    const forbidden = humanizeApiError(403, '{"error":"Workspace token required"}', 'fail');
    expect(forbidden).toMatch(/Not saved \(403\)/);
    expect(forbidden).toMatch(/reload the page/);
    expect(humanizeApiError(500, '{"error":"Boom"}')).toBe('Boom');
    expect(humanizeApiError(500, '', 'Could not save')).toBe('Could not save (HTTP 500)');
  });

  it('sends the token header and parses JSON on a mutation', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const response = (status: number, body: string): Response =>
      ({
        ok: status >= 200 && status < 300,
        status,
        text: async () => body,
      }) as unknown as Response;
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      if (String(input).includes('/comments')) {
        return response(200, JSON.stringify({ comment: { id: 'c1', doc: 'spec/goals.md', body: 'hi' } }));
      }
      if (String(input).includes('denied')) {
        return response(403, JSON.stringify({ error: 'Workspace token required' }));
      }
      return response(200, JSON.stringify({ doc: { path: 'spec/goals.md' } }));
    }) as typeof fetch;

    const api = createWorkspaceApi({ token: () => 'tok-123', fetcher });
    await api.saveSpec('demo-pedal', { path: 'spec/goals.md', content: 'hello' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('/api/workspace/projects/demo-pedal/spec?path=spec%2Fgoals.md');
    expect(calls[0]!.init?.method).toBe('PUT');
    expect((calls[0]!.init?.headers as Record<string, string>)[WORKSPACE_TOKEN_HEADER]).toBe('tok-123');
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
      path: 'spec/goals.md',
      content: 'hello',
    });

    await api.addComment('demo-pedal', { doc: 'spec/goals.md', body: 'hi' });
    expect(calls[1]!.url).toBe('/api/workspace/projects/demo-pedal/comments');
    expect(calls[1]!.init?.method).toBe('POST');

    await expect(api.fetchText('demo-pedal', 'denied')).rejects.toThrow(/Not saved \(403\)/);

    await api.deleteProject('demo-pedal');
    expect(calls[3]!.url).toBe('/api/workspace/projects/demo-pedal');
    expect(calls[3]!.init?.method).toBe('DELETE');
    expect((calls[3]!.init?.headers as Record<string, string>)[WORKSPACE_TOKEN_HEADER]).toBe('tok-123');
  });

  it('loads and saves workspace settings through the API client', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const settings = {
      ...defaultWorkspaceSettings(),
      adapters: { schematic: 'kicad' as const, pcb: 'skidl' as const },
      edaGitPolicy: 'manifest_only' as const,
      projectRoots: ['~/my-hardware'],
    };
    const response = (status: number, body: unknown): Response =>
      ({
        ok: status >= 200 && status < 300,
        status,
        text: async () => JSON.stringify(body),
      }) as unknown as Response;
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      if (init?.method === 'PUT') return response(200, { settings: JSON.parse(String(init.body)) });
      return response(200, { settings, defaults: defaultWorkspaceSettings(), toolsStatus: [] });
    }) as typeof fetch;
    const api = createWorkspaceApi({ token: () => 'tok-settings', fetcher });
    const loaded = await api.getSettings();
    expect(loaded.settings).toEqual(settings);
    expect(loaded.defaults.edaGitPolicy).toBe('ignore');
    expect(calls[0]!.url).toBe('/api/workspace/settings');
    expect(calls[0]!.init?.method).toBeUndefined();

    const saved = await api.saveSettings(settings);
    expect(saved.settings).toEqual(settings);
    expect(calls[1]!.url).toBe('/api/workspace/settings');
    expect(calls[1]!.init?.method).toBe('PUT');
    expect((calls[1]!.init?.headers as Record<string, string>)[WORKSPACE_TOKEN_HEADER]).toBe('tok-settings');
    expect(JSON.parse(String(calls[1]!.init?.body))).toEqual(settings);
  });

  it('lists folders for the project-root picker with the token header', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const response = (status: number, body: unknown): Response =>
      ({
        ok: status >= 200 && status < 300,
        status,
        text: async () => JSON.stringify(body),
      }) as unknown as Response;
    const listing = {
      path: '/tmp/home',
      name: 'home',
      parent: '/tmp',
      home: '/tmp/home',
      dirs: [{ name: 'code', path: '/tmp/home/code' }],
    };
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return response(200, listing);
    }) as typeof fetch;
    const api = createWorkspaceApi({ token: () => 'tok-fs', fetcher });
    const result = await api.listDirs('/tmp/home');
    expect(result).toEqual(listing);
    expect(calls[0]!.url).toBe('/api/workspace/fs?path=%2Ftmp%2Fhome');
    expect((calls[0]!.init?.headers as Record<string, string>)[WORKSPACE_TOKEN_HEADER]).toBe('tok-fs');
    await api.listDirs();
    expect(calls[1]!.url).toBe('/api/workspace/fs');
  });

  it('loads/saves project notes and uploads assets through the API client', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const response = (status: number, body: unknown): Response =>
      ({
        ok: status >= 200 && status < 300,
        status,
        text: async () => JSON.stringify(body),
      }) as unknown as Response;
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      if (String(input).endsWith('/assets')) {
        return response(200, {
          asset: {
            path: 'assets/notes/abc.png',
            url: '/api/workspace/projects/demo-pedal/content?path=assets%2Fnotes%2Fabc.png',
            sha256: 'abc',
            bytes: 12,
            contentType: 'image/png',
          },
        });
      }
      if (init?.method === 'PUT') {
        return response(200, {
          path: 'notes/notes.md',
          content: JSON.parse(String(init.body)).content,
          exists: true,
          updatedAt: null,
        });
      }
      return response(200, { path: 'notes/notes.md', content: '# Notes\n', exists: true, updatedAt: null });
    }) as typeof fetch;
    const api = createWorkspaceApi({ token: () => 'tok-notes', fetcher });

    const loaded = await api.notes('demo-pedal');
    expect(loaded.content).toBe('# Notes\n');
    expect(calls[0]!.url).toBe('/api/workspace/projects/demo-pedal/notes');
    expect(calls[0]!.init?.method).toBeUndefined();

    const saved = await api.saveNotes('demo-pedal', { content: '# Notes\n\nhi\n', summary: 'Added note' });
    expect(saved.content).toContain('hi');
    expect(calls[1]!.url).toBe('/api/workspace/projects/demo-pedal/notes');
    expect(calls[1]!.init?.method).toBe('PUT');
    expect((calls[1]!.init?.headers as Record<string, string>)[WORKSPACE_TOKEN_HEADER]).toBe('tok-notes');

    const asset = await api.uploadAsset('demo-pedal', { dataUrl: 'data:image/png;base64,AAAA' });
    expect(asset.path).toBe('assets/notes/abc.png');
    expect(calls[2]!.url).toBe('/api/workspace/projects/demo-pedal/assets');
    expect(calls[2]!.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[2]!.init?.body))).toEqual({ dataUrl: 'data:image/png;base64,AAAA' });
  });

  it('surfaces a friendly 403 error from a mutation', async () => {
    const fetcher = (async () =>
      ({
        ok: false,
        status: 403,
        text: async () => JSON.stringify({ error: 'Workspace token required' }),
      }) as unknown as Response) as typeof fetch;
    const api = createWorkspaceApi({ token: () => '', fetcher });
    await expect(api.addDecision('demo-pedal', { topic: 't', decision: 'd' })).rejects.toThrow(
      /Not saved \(403\).*reload the page/i,
    );
  });

  it('returns contentUrl compatible with /api/projects content links', () => {
    const fetcher = (async () =>
      ({ ok: true, status: 200, text: async () => '' }) as unknown as Response) as typeof fetch;
    const api = createWorkspaceApi({ token: () => '', fetcher });
    expect(api.contentUrl('demo-pedal', 'spec/goals.md')).toBe('/api/projects/demo-pedal/content?path=spec%2Fgoals.md');
  });

  it('opens EDA files through the token-protected workspace open endpoint', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            ok: true,
            path: 'eda/demo/demo.eprj3',
            opened: 'eda/demo/demo.eprj3',
            app: 'EasyEDA Pro',
          }),
      } as unknown as Response;
    }) as typeof fetch;
    const api = createWorkspaceApi({ token: () => 'tok-open', fetcher });
    const result = await api.openInApp('demo-pedal', 'eda/demo/demo.eprj3');
    expect(result.app).toBe('EasyEDA Pro');
    expect(calls[0]!.url).toBe('/api/workspace/projects/demo-pedal/open');
    expect(calls[0]!.init?.method).toBe('POST');
    expect((calls[0]!.init?.headers as Record<string, string>)[WORKSPACE_TOKEN_HEADER]).toBe('tok-open');
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ path: 'eda/demo/demo.eprj3' });
  });
});

describe('formatting and prompts', () => {
  it('formats timestamps in local time', () => {
    // No offset means local time, so these hold in every timezone.
    expect(formatTimestamp('2026-12-18T13:27:03')).toBe('2026-12-18 13:27:03');
    const instant = new Date(2026, 11, 18, 13, 27, 3, 512);
    expect(formatTimestamp(instant.toISOString())).toBe('2026-12-18 13:27:03');
    expect(formatTimestamp('2026-12-18')).toBe('2026-12-18');
    expect(formatTimestamp(null)).toBe('—');
    expect(formatTimestamp('')).toBe('—');
    expect(formatTimestamp('not-a-date')).toBe('not-a-date');
  });

  it('formats bytes, file types and new-tab decisions', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(2 * 1024 * 1024)).toBe('2.0 MB');
    expect(fileTypeLabel('spec/goals.md')).toBe('MD');
    expect(fileTypeLabel('datasheets/PT2399.PDF')).toBe('PDF');
    expect(fileTypeLabel('datasheets/PT2399.pdf')).toBe('PDF');
    expect(fileTypeLabel('README', 'markdown')).toBe('MARKDO');
    expect(fileTypeLabel('hwb.yaml')).toBe('YAML');
    const pdf: Pick<ArtifactEntry, 'path' | 'kind' | 'url'> = {
      path: 'datasheets/PT2399.pdf',
      kind: 'pdf',
      url: '/api/projects/demo-pedal/content?path=datasheets%2FPT2399.pdf',
    };
    expect(opensInNewTab(pdf)).toBe(true);
    expect(
      opensInNewTab({ path: 'spec/goals.md', kind: 'markdown', url: '/api/projects/p/content?path=spec%2Fgoals.md' }),
    ).toBe(false);
    expect(isExternalUrl('https://easyeda.com')).toBe(true);
    expect(isExternalUrl('/app/?page=spec')).toBe(false);
  });

  it('summarizes locks and open questions defensively', () => {
    expect(summarizeLocks([])).toBe('No locks');
    expect(
      summarizeLocks([{ effectiveStatus: 'locked' }, { effectiveStatus: 'draft' }, { effectiveStatus: 'stale' }]),
    ).toBe('1 locked · 1 draft · 1 stale');
    const question = openQuestionInfo({ kind: 'open_question', body: 'Pick an enclosure' });
    expect(question.title).toBe('Pick an enclosure');
    expect(question.needsYou).toBe(true);
    expect(openQuestionInfo({ title: 'Q', resolved: true }).needsYou).toBe(false);
  });

  it('builds useful, folder-aware agent prompts', () => {
    const resume = buildResumePrompt({
      projectId: 'demo-pedal',
      name: 'demo-pedal',
      dir: '/home/me/hardware-projects/demo-pedal',
      variantId: 'prototype-v1',
      docs: [{ path: 'spec/goals.md' }, { path: 'decisions/log.jsonl' }],
      needsYou: [{ title: 'Lock U2 pinout' }],
    });
    expect(resume).toContain('/home/me/hardware-projects/demo-pedal');
    expect(resume).toContain('spec/goals.md');
    expect(resume).toContain('/app/?page=home&project=demo-pedal&variant=prototype-v1');
    expect(resume).toContain('/api/workspace/projects/demo-pedal/overview');
    expect(resume).toContain('Lock U2 pinout');

    const kickoff = buildKickoffPrompt('/home/me/hardware-projects/new-pedal', 'new-pedal');
    expect(kickoff).toContain('/home/me/hardware-projects/new-pedal');
    expect(kickoff).toContain('new-pedal');
    expect(kickoff).toContain('spec/*.md');

    const handoff = buildSpecHandoffPrompt({
      projectId: 'demo-pedal',
      dir: '/home/me/hardware-projects/demo-pedal',
      docs: [{ path: 'spec/goals.md' }],
      openQuestions: [{ question: 'Enclosure size?' }],
      decisions: [{ topic: 'architecture.delay' }],
    });
    expect(handoff).toContain('spec/goals.md');
    expect(handoff).toContain('Enclosure size?');
    expect(handoff).toMatch(/locked documents/i);
  });
});

describe('artifacts filter/sort', () => {
  const artifacts: ArtifactEntry[] = [
    {
      path: 'spec/goals.md',
      label: 'goals.md',
      group: 'spec',
      kind: 'markdown',
      bytes: 1200,
      updatedAt: '2026-12-18T12:45:14Z',
      stage: 'spec',
      url: '/api/projects/p/content?path=spec%2Fgoals.md',
    },
    {
      path: 'bom/versions/2026-12-18-d.yaml',
      label: 'bom rev d',
      group: 'bom',
      kind: 'yaml',
      bytes: 800,
      updatedAt: '2026-12-18T13:00:00Z',
      stage: 'bom',
      url: '/api/projects/p/content?path=bom%2Fversions%2F2026-12-18-d.yaml',
    },
    {
      path: 'datasheets/PT2399.pdf',
      label: 'PT2399',
      group: 'datasheets',
      kind: 'pdf',
      bytes: 5000,
      updatedAt: null,
      stage: 'spec',
      url: '/api/projects/p/content?path=datasheets%2FPT2399.pdf',
    },
    {
      path: 'reports/validation-summary.md',
      label: 'validation',
      group: 'reports',
      kind: 'markdown',
      bytes: 300,
      updatedAt: '2026-12-18T13:10:00Z',
      stage: 'release',
      url: '/api/projects/p/content?path=reports%2Fvalidation-summary.md',
    },
  ];

  it('filters by stage and search terms across path/label/group/kind', () => {
    expect(filterAndSortArtifacts(artifacts, { stage: 'spec' }).map((a) => a.path)).toEqual([
      'spec/goals.md',
      'datasheets/PT2399.pdf',
    ]);
    expect(filterAndSortArtifacts(artifacts, { query: 'bom rev', sort: 'name' }).map((a) => a.path)).toEqual([
      'bom/versions/2026-12-18-d.yaml',
    ]);
    expect(filterAndSortArtifacts(artifacts, { query: 'pdf datasheet' }).map((a) => a.path)).toEqual([
      'datasheets/PT2399.pdf',
    ]);
    expect(filterAndSortArtifacts(artifacts, { query: 'nothing-matches' })).toEqual([]);
  });

  it('sorts by updated desc (nulls last), name and type without mutating input', () => {
    const originalOrder = artifacts.map((a) => a.path);
    const byUpdated = filterAndSortArtifacts(artifacts, { sort: 'updated' });
    expect(byUpdated.map((a) => a.path)).toEqual([
      'reports/validation-summary.md',
      'bom/versions/2026-12-18-d.yaml',
      'spec/goals.md',
      'datasheets/PT2399.pdf',
    ]);
    const byName = filterAndSortArtifacts(artifacts, { sort: 'name' });
    expect(byName[0]!.path).toBe('bom/versions/2026-12-18-d.yaml');
    const byType = filterAndSortArtifacts(artifacts, { sort: 'type' });
    expect(byType.map((a) => fileTypeLabel(a.path, a.kind))).toEqual(['MD', 'MD', 'PDF', 'YAML']);
    expect(artifacts.map((a) => a.path)).toEqual(originalOrder);
  });
});

describe('history filters', () => {
  const events: HistoryEvent[] = [
    {
      id: '1',
      ts: '2026-12-18T13:00:00Z',
      stage: 'spec',
      title: 'Decision — architecture',
      detail: 'PT2399',
      actor: 'human',
      kind: 'decision',
      source: 'decisions',
    },
    {
      id: '2',
      ts: '2026-12-18T13:01:00Z',
      stage: 'eda',
      title: 'Tool — hwb schematic emit',
      detail: 'exit 0',
      actor: 'agent',
      kind: 'tool.run',
      source: 'events',
    },
    {
      id: '3',
      ts: '2026-12-18T13:02:00Z',
      stage: 'bredbord',
      title: 'Bench step 2 — fail',
      detail: 'OL',
      actor: 'human',
      kind: 'bench.step',
      source: 'bench',
    },
    {
      id: '4',
      ts: '2026-12-18T13:03:00Z',
      stage: 'bredbord',
      title: 'Lock U2 PT2399 — locked',
      detail: 'locks/u2.yaml',
      actor: 'human',
      kind: 'lock',
      source: 'locks',
    },
    {
      id: '5',
      ts: '2026-12-18T13:04:00Z',
      stage: 'kickoff',
      title: 'scene complete',
      detail: 'Kickoff defaults accepted',
      actor: 'agent',
      kind: 'scene_complete',
      source: 'events',
    },
  ];

  it('returns all events newest-first', () => {
    expect(historyEventsForTab(events, 'all').map((e) => e.id)).toEqual(['5', '4', '3', '2', '1']);
  });

  it('filters decisions, tools & locks, and bench & session', () => {
    expect(historyEventsForTab(events, 'decisions').map((e) => e.id)).toEqual(['1']);
    expect(historyEventsForTab(events, 'tools').map((e) => e.id)).toEqual(['4', '2']);
    expect(historyEventsForTab(events, 'bench').map((e) => e.id)).toEqual(['5', '3']);
    // The words in the text do not move an event to another tab.
    const wordy = events.map((event) => ({ ...event, detail: 'tool selected, bench step, lock revision' }));
    expect(historyEventsForTab(wordy, 'decisions').map((e) => e.id)).toEqual(['1']);
    expect(historyEventsForTab(wordy, 'bench').map((e) => e.id)).toEqual(['5', '3']);
  });

  it('filters observability artifacts to events/decisions/locks/reports and sorts newest first', () => {
    const obs: ArtifactEntry[] = [
      {
        path: 'events/bench.jsonl',
        label: 'bench',
        group: 'events',
        kind: 'jsonl',
        bytes: 10,
        updatedAt: '2026-12-18T12:00:00Z',
        stage: 'bredbord',
        url: '/c',
      },
      {
        path: 'spec/goals.md',
        label: 'goals',
        group: 'spec',
        kind: 'markdown',
        bytes: 10,
        updatedAt: '2026-12-18T14:00:00Z',
        stage: 'spec',
        url: '/c',
      },
      {
        path: 'locks/u2.yaml',
        label: 'u2',
        group: 'locks',
        kind: 'yaml',
        bytes: 10,
        updatedAt: '2026-12-18T13:00:00Z',
        stage: 'bredbord',
        url: '/c',
      },
      {
        path: 'doc-locks.json',
        label: 'doc locks',
        group: 'locks',
        kind: 'json',
        bytes: 10,
        updatedAt: null,
        stage: 'spec',
        url: '/c',
      },
      {
        path: 'decisions/log.jsonl',
        label: 'log',
        group: 'decisions',
        kind: 'jsonl',
        bytes: 10,
        updatedAt: '2026-12-18T11:00:00Z',
        stage: 'spec',
        url: '/c',
      },
      {
        path: 'reports/audit.json',
        label: 'audit',
        group: 'reports',
        kind: 'json',
        bytes: 10,
        updatedAt: '2026-12-18T10:00:00Z',
        stage: 'release',
        url: '/c',
      },
    ];
    expect(isObservabilityArtifact(obs[0]!)).toBe(true);
    expect(isObservabilityArtifact(obs[1]!)).toBe(false);
    const filtered = filterObservabilityArtifacts(obs);
    expect(filtered.map((a) => a.path)).toEqual([
      'locks/u2.yaml',
      'events/bench.jsonl',
      'decisions/log.jsonl',
      'reports/audit.json',
      'doc-locks.json',
    ]);
  });
});

describe('render gallery view model', () => {
  const entry = (over: Partial<RenderEntry> & Pick<RenderEntry, 'path' | 'kind'>): RenderEntry => ({
    url: '/api/workspace/projects/demo/content?path=' + encodeURIComponent(over.path),
    label: over.kind,
    media: 'image',
    variant: null,
    revision: null,
    ts: null,
    sha256: 'a'.repeat(64),
    bytes: 100,
    updatedAt: '2026-12-20T10:00:00.000Z',
    status: 'synced',
    unsynced: false,
    ...over,
  });
  const entries: RenderEntry[] = [
    entry({
      path: 'visualization/versions/prototype-v1/viz-2/hero.png',
      kind: 'hero',
      variant: 'prototype-v1',
      revision: 'viz-2',
      ts: '2026-12-21T15:15:00.000Z',
      updatedAt: '2026-12-21T15:15:00.000Z',
    }),
    entry({
      path: 'visualization/versions/pcb-v1/viz-1/exploded.png',
      kind: 'exploded-sandwich',
      variant: 'pcb-v1',
      revision: 'viz-1',
      ts: '2026-12-20T10:00:00.000Z',
      updatedAt: '2026-12-20T10:00:00.000Z',
    }),
    entry({
      path: 'visualization/renders/hero.png',
      kind: 'hero',
      revision: null,
      ts: null,
      sha256: null,
      status: 'draft',
      unsynced: true,
      updatedAt: '2026-12-22T09:00:00.000Z',
    }),
    entry({
      path: 'visualization/versions/prototype-v1/viz-1/top.png',
      kind: 'top',
      variant: 'prototype-v1',
      revision: 'viz-1',
      ts: '2026-12-19T09:00:00.000Z',
      status: 'missing',
      url: null,
      bytes: null,
      updatedAt: null,
    }),
    entry({
      path: 'visualization/versions/prototype-v1/viz-1/detail.png',
      kind: 'detail',
      variant: 'prototype-v1',
      revision: 'viz-1',
      ts: '2026-12-19T08:00:00.000Z',
      status: 'hash-mismatch',
    }),
  ];

  it('humanizes kinds and lists stable kind options', () => {
    expect(humanizeRenderKind('hero')).toBe('Hero');
    expect(humanizeRenderKind('exploded_sandwich')).toBe('Exploded sandwich');
    expect(humanizeRenderKind('  ')).toBe('Render');
    expect(renderKindOptions(entries)).toEqual(['detail', 'exploded-sandwich', 'hero', 'top']);
  });

  it('defaults variant scope to the active variant only when it has variant-associated renders', () => {
    expect(defaultRenderScope(entries, 'prototype-v1')).toBe('variant');
    expect(defaultRenderScope(entries, 'other-variant')).toBe('all');
    expect(defaultRenderScope([entries[1]!], 'prototype-v1')).toBe('all');
    expect(defaultRenderScope(entries, null)).toBe('all');
  });

  it('filters strictly by variant scope (project-wide entries only under all), kind, source and search', () => {
    expect(filterRenderEntries(entries, { variant: 'prototype-v1', scope: 'variant' }).map((e) => e.path)).toEqual([
      'visualization/versions/prototype-v1/viz-2/hero.png',
      'visualization/versions/prototype-v1/viz-1/top.png',
      'visualization/versions/prototype-v1/viz-1/detail.png',
    ]);
    expect(filterRenderEntries(entries, { variant: 'prototype-v1', scope: 'variant', source: 'drafts' })).toEqual([]);
    expect(
      filterRenderEntries(entries, { variant: 'prototype-v1', scope: 'all', source: 'drafts' }).map((e) => e.path),
    ).toEqual(['visualization/renders/hero.png']);
    expect(filterRenderEntries(entries, { scope: 'all' })).toHaveLength(entries.length);
    expect(filterRenderEntries(entries, { kind: 'hero', scope: 'all' }).map((e) => e.status)).toEqual([
      'draft',
      'synced',
    ]);
    expect(filterRenderEntries(entries, { source: 'drafts' }).map((e) => e.path)).toEqual([
      'visualization/renders/hero.png',
    ]);
    expect(filterRenderEntries(entries, { source: 'manifest' })).toHaveLength(4);
    expect(filterRenderEntries(entries, { query: 'viz-2 hero', scope: 'all' }).map((e) => e.kind)).toEqual(['hero']);
    expect(filterRenderEntries(entries, { variant: 'prototype-v1', scope: 'variant', kind: 'top' })[0]?.status).toBe(
      'missing',
    );
  });

  it('sorts newest first and counts statuses', () => {
    expect(sortRenderEntries(entries).map((e) => e.path)).toEqual([
      'visualization/renders/hero.png',
      'visualization/versions/prototype-v1/viz-2/hero.png',
      'visualization/versions/pcb-v1/viz-1/exploded.png',
      'visualization/versions/prototype-v1/viz-1/top.png',
      'visualization/versions/prototype-v1/viz-1/detail.png',
    ]);
    expect(renderEntryCounts(entries)).toEqual({
      total: 5,
      synced: 2,
      unverified: 0,
      drafts: 1,
      missing: 1,
      mismatched: 1,
    });
  });
});

describe('workspace entry HTML', () => {
  const html = readFileSync(join(ROOT, 'app/index.html'), 'utf8');

  it('loads the workspace module entry and provides accessible containers', () => {
    expect(html).toContain('<script type="module" src="/src/workspace/main.ts"></script>');
    expect(html).toContain('id="workspace-root"');
    expect(html).toContain('id="ws-toast-region"');
    expect(html).toContain('role="status"');
    expect(html).toContain('href="#page-root"');
    expect(html).toMatch(/<html lang="en">/);
  });

  it('contains no retired mock/desk-experiment terminology', () => {
    expect(html).not.toMatch(
      /circuit[- ]library|desk experiments?|guided interview|experiments?\.html|circuit-library/i,
    );
  });
});

describe('EDA project target resolver', () => {
  const ctx = {
    api: {
      contentUrl: (projectId: string, path: string) => `/content/${projectId}/${path}`,
    },
  } as unknown as WorkspacePageContext;

  const overview = (
    docs: Array<{ path: string; group: string }>,
    schematic: Partial<SchematicSummary> = {},
  ): WorkspaceOverview =>
    ({
      projectId: 'demo',
      artifacts: [],
      project: { docs },
      schematic: {
        adapter: 'easyeda-mcp',
        projectPath: null,
        manifest: null,
        artifacts: [],
        status: null,
        easyedaUrl: null,
        ...schematic,
      },
    }) as unknown as WorkspaceOverview;

  it('opens the local EasyEDA project file + folder instead of the generic website', () => {
    const target = resolveEdaProjectTarget(
      overview(
        [
          { path: 'eda/manifest.yaml', group: 'eda' },
          { path: 'eda/demo/demo.eprj3', group: 'eda' },
          { path: 'eda/demo/sch/P1.esch2', group: 'eda' },
        ],
        { projectPath: 'eda/demo', easyedaUrl: 'https://easyeda.com' },
      ),
      {
        adapter: 'easyeda-mcp',
        projectPath: 'eda/demo',
        manifest: null,
        artifacts: [],
        status: null,
        easyedaUrl: 'https://easyeda.com',
      },
      'demo',
      ctx,
    );
    expect(target).toEqual({
      folder: 'eda/demo',
      primaryPath: 'eda/demo/demo.eprj3',
      primaryLabel: 'Open EasyEDA project',
      primaryUrl: '/content/demo/eda/demo/demo.eprj3',
      kind: 'easyeda',
    });
  });

  it('opens a local KiCad schematic when there is no EasyEDA project', () => {
    const target = resolveEdaProjectTarget(
      overview(
        [
          { path: 'eda/clocker/clocker.kicad_sch', group: 'eda' },
          { path: 'eda/manifest.yaml', group: 'eda' },
        ],
        { projectPath: 'eda/clocker' },
      ),
      {
        adapter: 'skidl',
        projectPath: 'eda/clocker',
        manifest: null,
        artifacts: [],
        status: null,
        easyedaUrl: null,
      },
      'clocker',
      ctx,
    );
    expect(target.primaryPath).toBe('eda/clocker/clocker.kicad_sch');
    expect(target.primaryLabel).toBe('Open KiCad schematic');
    expect(target.kind).toBe('kicad');
  });

  it('never falls back to easyeda.com and keeps an explicit non-generic project URL', () => {
    const generic = resolveEdaProjectTarget(
      overview([], { projectPath: 'eda/demo', easyedaUrl: 'https://easyeda.com' }),
      {
        adapter: 'easyeda-mcp',
        projectPath: 'eda/demo',
        manifest: null,
        artifacts: [],
        status: null,
        easyedaUrl: 'https://easyeda.com',
      },
      'demo',
      ctx,
    );
    expect(generic.primaryUrl).toBeNull();
    expect(generic.kind).toBe('none');
    expect(generic.folder).toBe('eda/demo');

    const explicit = resolveEdaProjectTarget(
      overview([], { projectPath: 'eda/demo', easyedaUrl: 'https://example.com/project/demo' }),
      {
        adapter: 'easyeda-mcp',
        projectPath: 'eda/demo',
        manifest: null,
        artifacts: [],
        status: null,
        easyedaUrl: 'https://example.com/project/demo',
      },
      'demo',
      ctx,
    );
    expect(explicit.primaryUrl).toBe('https://example.com/project/demo');
    expect(explicit.kind).toBe('url');
  });
});

describe('PCB EDA/PCB target resolver', () => {
  const ctx = {
    api: {
      contentUrl: (projectId: string, path: string) => `/content/${projectId}/${path}`,
    },
  } as unknown as WorkspacePageContext;

  const pcbOverview = (
    docs: Array<{ path: string; group: string }>,
    options: {
      adapter?: string;
      projectDir?: string | null;
      pcb?: Record<string, unknown>;
      readiness?: Record<string, unknown>;
    } = {},
  ): WorkspaceOverview =>
    ({
      projectId: 'demo',
      artifacts: [],
      project: {
        docs,
        adapters: { schematic: options.adapter ?? 'kicad', pcb: options.adapter ?? 'kicad' },
      },
      effectiveEda: {
        adapters: { schematic: options.adapter ?? 'kicad', pcb: options.adapter ?? 'kicad' },
        projectDir: options.projectDir ?? null,
      },
      pcb: {
        revision: null,
        status: null,
        artifacts: [],
        exports: {},
        manifest: null,
        ...(options.pcb ?? {}),
      },
      pcbReadiness: {
        adapter: options.adapter ?? 'kicad',
        pcbPath: null,
        pcbExists: false,
        projectDir: options.projectDir ?? null,
        ...(options.readiness ?? {}),
      },
    }) as unknown as WorkspaceOverview;

  it('resolves the real KiCad project and PCB files for a variant', () => {
    const target = resolvePcbEdaTarget(
      pcbOverview(
        [
          { path: 'eda/manifest.yaml', group: 'eda' },
          { path: 'eda/kicad/clocker.kicad_pro', group: 'eda' },
          { path: 'eda/kicad/board.kicad_pcb', group: 'eda' },
        ],
        {
          adapter: 'kicad',
          projectDir: 'eda/kicad',
          pcb: { source: 'eda/kicad/board.kicad_pcb' },
          readiness: { pcbPath: 'eda/kicad/board.kicad_pcb', pcbExists: true },
        },
      ),
      'demo',
      ctx,
    );
    expect(target).toMatchObject({
      kind: 'kicad',
      folder: 'eda/kicad',
      primaryPath: 'eda/kicad/clocker.kicad_pro',
      primaryLabel: 'Open KiCad project',
      primaryUrl: '/content/demo/eda/kicad/clocker.kicad_pro',
      pcbPath: 'eda/kicad/board.kicad_pcb',
      pcbLabel: 'Open KiCad PCB',
      pcbUrl: '/content/demo/eda/kicad/board.kicad_pcb',
      manifestPath: 'eda/manifest.yaml',
      manifestUrl: '/content/demo/eda/manifest.yaml',
      missingSource: null,
    });
  });

  it('uses the PCB source folder even when the schematic project_dir differs', () => {
    const target = resolvePcbEdaTarget(
      pcbOverview(
        [
          { path: 'eda/dub-multi-fx/dub-multi-fx.kicad_pcb', group: 'eda' },
          { path: 'eda/dub-multi-fx-v4-single-kicad/dub-multi-fx-v4-single.kicad_pro', group: 'eda' },
          { path: 'eda/dub-multi-fx-v4-single-kicad/dub-multi-fx-v4-single.kicad_pcb', group: 'eda' },
        ],
        {
          adapter: 'kicad',
          projectDir: 'eda/dub-multi-fx',
          pcb: { source: 'eda/dub-multi-fx-v4-single-kicad/dub-multi-fx-v4-single.kicad_pcb' },
          readiness: {
            pcbPath: 'eda/dub-multi-fx-v4-single-kicad/dub-multi-fx-v4-single.kicad_pcb',
            pcbExists: true,
          },
        },
      ),
      'demo',
      ctx,
    );
    expect(target.folder).toBe('eda/dub-multi-fx-v4-single-kicad');
    expect(target.primaryPath).toBe('eda/dub-multi-fx-v4-single-kicad/dub-multi-fx-v4-single.kicad_pro');
    expect(target.pcbPath).toBe('eda/dub-multi-fx-v4-single-kicad/dub-multi-fx-v4-single.kicad_pcb');
  });

  it('resolves both the EasyEDA project and its .epcb2 PCB document', () => {
    const target = resolvePcbEdaTarget(
      pcbOverview(
        [
          { path: 'eda/easy/demo.eprj3', group: 'eda' },
          { path: 'eda/easy/pcb/PCB1.epcb2', group: 'eda' },
        ],
        {
          adapter: 'easyeda-mcp',
          projectDir: 'eda/easy',
          pcb: { source: 'eda/easy/pcb/PCB1.epcb2' },
          readiness: { pcbPath: 'eda/easy/pcb/PCB1.epcb2', pcbExists: true },
        },
      ),
      'demo',
      ctx,
    );
    expect(target).toMatchObject({
      kind: 'easyeda',
      folder: 'eda/easy/pcb',
      primaryPath: 'eda/easy/demo.eprj3',
      primaryLabel: 'Open EasyEDA project',
      pcbPath: 'eda/easy/pcb/PCB1.epcb2',
      pcbLabel: 'Open EasyEDA PCB',
      pcbUrl: '/content/demo/eda/easy/pcb/PCB1.epcb2',
    });
  });

  it('reports a declared but missing PCB source without linking it', () => {
    const target = resolvePcbEdaTarget(
      pcbOverview([{ path: 'eda/manifest.yaml', group: 'eda' }], {
        adapter: 'kicad',
        projectDir: 'eda/kicad',
        pcb: { source: 'eda/kicad/missing.kicad_pcb' },
        readiness: { pcbPath: 'eda/kicad/missing.kicad_pcb', pcbExists: false },
      }),
      'demo',
      ctx,
    );
    expect(target.pcbPath).toBeNull();
    expect(target.pcbUrl).toBeNull();
    expect(target.missingSource).toBe('eda/kicad/missing.kicad_pcb');
  });
});

describe('workspace settings + kickoff options', () => {
  const src = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');
  const defaults = defaultWorkspaceSettings();

  it('normalizes settings into kickoff values and builds scaffold payloads', () => {
    const settings = {
      ...defaultWorkspaceSettings(),
      adapters: { schematic: 'kicad', pcb: 'skidl' },
      edaGitPolicy: 'manifest_only' as const,
      projectRoots: ['~/my-hardware'],
      verificationMode: 'desk-analysis' as const,
    };
    expect(kickoffOptionsFromSettings(settings)).toEqual({
      schematic: 'kicad',
      pcb: 'skidl',
      edaGitPolicy: 'manifest_only',
      verificationMode: 'desk-analysis',
      buildMedium: null,
      deskMode: null,
    });
    expect(kickoffOptionsFromSettings(null)).toEqual({
      schematic: 'easyeda-mcp',
      pcb: 'easyeda-mcp',
      edaGitPolicy: 'ignore',
      verificationMode: 'full-bench',
      buildMedium: null,
      deskMode: null,
    });
    expect(
      buildScaffoldRequestPayload({
        dir: ' /tmp/seq ',
        name: ' seq ',
        options: { schematic: 'kicad', pcb: 'skidl', edaGitPolicy: 'track' },
      }),
    ).toEqual({
      dir: '/tmp/seq',
      name: 'seq',
      adapters: { schematic: 'kicad', pcb: 'skidl' },
      edaGitPolicy: 'track',
    });
    expect(
      buildScaffoldRequestPayload({
        dir: '/tmp/seq',
        name: '   ',
        options: {
          schematic: 'easyeda-mcp',
          pcb: 'easyeda-mcp',
          edaGitPolicy: 'ignore',
          verificationMode: 'desk-analysis',
        },
      }),
    ).toEqual({
      dir: '/tmp/seq',
      adapters: { schematic: 'easyeda-mcp', pcb: 'easyeda-mcp' },
      edaGitPolicy: 'ignore',
      verificationMode: 'desk-analysis',
    });
    expect(
      buildScaffoldRequestPayload({
        dir: '/tmp/seq',
        options: { schematic: 'easyeda-mcp', pcb: 'easyeda-mcp', edaGitPolicy: 'ignore' },
      }),
    ).toEqual({
      dir: '/tmp/seq',
      adapters: { schematic: 'easyeda-mcp', pcb: 'easyeda-mcp' },
      edaGitPolicy: 'ignore',
    });
    expect(settingsPayloadFromValues({ schematic: 'kicad', pcb: 'skidl', edaGitPolicy: 'track' })).toEqual({
      ...defaults,
      adapters: { schematic: 'kicad', pcb: 'skidl' },
      edaGitPolicy: 'track',
    });
    expect(
      buildScaffoldRequestPayload({
        dir: '/tmp/pcb',
        options: {
          schematic: 'easyeda-mcp',
          pcb: 'easyeda-mcp',
          edaGitPolicy: 'ignore',
          buildMedium: 'pcb',
          deskMode: 'skip',
        },
      }),
    ).toMatchObject({ buildMedium: 'pcb', deskMode: 'skip' });
    expect(
      settingsPayloadFromValues({
        schematic: 'easyeda-mcp',
        pcb: 'easyeda-mcp',
        edaGitPolicy: 'ignore',
        buildMedium: 'pcb',
        deskMode: 'skip',
        assembly: { smd: 'direct' },
      }),
    ).toMatchObject({ buildMedium: 'pcb', deskMode: 'skip', assembly: { smd: 'direct' } });
    expect(
      settingsPayloadFromValues({
        schematic: 'kicad',
        pcb: 'skidl',
        edaGitPolicy: 'track',
        verificationMode: 'desk-analysis',
        defaultVariantName: 'rev-2',
        authorName: ' Maxence ',
        gateStrictness: 'strict',
        tools: { pdftotext: ' /opt/bin/pdftotext ' },
        retentionMaxVersions: '25',
        retentionMaxAgeDays: '7',
      }),
    ).toMatchObject({
      verificationMode: 'desk-analysis',
      defaultVariantName: 'rev-2',
      authorName: 'Maxence',
      gateStrictness: 'strict',
      tools: { pdftotext: '/opt/bin/pdftotext' },
      retention: { deskHistoryMaxVersions: 25, deskHistoryMaxAgeDays: 7 },
    });
    expect(
      settingsPayloadFromValues({
        schematic: 'kicad',
        pcb: 'skidl',
        edaGitPolicy: 'track',
        projectRoots: '  ~/one \n\n /tmp/two \n~/one\n',
      }).projectRoots,
    ).toEqual(['~/one', '/tmp/two']);
    expect(
      settingsPayloadFromValues({
        schematic: 'kicad',
        pcb: 'skidl',
        edaGitPolicy: 'track',
        projectRoots: ['~/one', ' /tmp/two ', '~/one'],
      }).projectRoots,
    ).toEqual(['~/one', '/tmp/two']);
    expect(settingsPayloadFromValues({ schematic: 'bogus', edaGitPolicy: 'nope' })).toEqual(defaults);
    expect(
      buildKickoffPrompt('/tmp/seq', 'seq', {
        schematic: 'kicad',
        pcb: 'skidl',
        edaGitPolicy: 'track',
      }),
    ).toContain('schematic adapter=kicad');
  });

  it('wires settings controls into kickoff, the settings page and the shell nav', () => {
    const kickoff = src('src/workspace/pages/kickoff.ts');
    expect(kickoff).toContain('getSettings');
    expect(kickoff).toContain('kickoff-schematic-adapter');
    expect(kickoff).toContain('kickoff-pcb-adapter');
    expect(kickoff).toContain('kickoff-eda-git-policy');
    expect(kickoff).toContain('kickoff-verification-mode');
    expect(kickoff).toContain('kickoff-preview-options');
    expect(kickoff).toContain('kickoff-settings-link');
    expect(kickoff).toContain('kickoff-settings-warning');
    expect(kickoff).toContain('kickoff-dir-browse');
    expect(kickoff).toContain('buildScaffoldRequestPayload');

    const settings = src('src/workspace/pages/settings.ts');
    expect(settings).toContain('settings-schematic-adapter');
    expect(settings).toContain('settings-pcb-adapter');
    expect(settings).toContain('settings-eda-git-policy');
    expect(settings).toContain('settings-project-roots');
    expect(settings).toContain('settings-project-roots-env-warning');
    expect(settings).toContain('settings-verification-mode');
    expect(settings).toContain('settings-default-variant-name');
    expect(settings).toContain('settings-author-name');
    expect(settings).toContain('settings-gate-strictness');
    expect(settings).toContain('settings-tool-');
    expect(settings).toContain('settings-retention-max-versions');
    expect(settings).toContain('settings-retention-max-age-days');
    expect(settings).toContain('settings-root-add');
    expect(settings).toContain('settings-root-remove');
    expect(settings).toContain('settings-tool-status-');
    const controls = src('src/workspace/settings-controls.ts');
    expect(controls).toContain('folder-picker');
    expect(controls).toContain('choice-card');
    expect(controls).toContain('ctx.api.listDirs');
    expect(settings).toContain('Changes save automatically');
    expect(settings).toContain('queueSave');
    expect(settings).toContain('reset-workspace-settings');
    expect(settings).toContain('Click again to reset every default');
    expect(settings).not.toContain('save-workspace-settings');
    expect(settings).not.toContain('settings-preview');
    expect(settings).toContain('ctx.api.getSettings');
    expect(settings).toContain('ctx.api.saveSettings');

    const shell = src('src/workspace/shell.ts');
    expect(shell).toContain("import('./pages/settings')");
    expect(shell).toContain("page: 'settings'");
    expect(shell).toContain('function workspaceNav()');
    expect(shell).toContain('sidebar.appendChild(workspaceNav());');
    expect(src('src/workspace/workspace.css')).toContain('.snav--workspace');
    expect(src('src/shared/urls.ts')).toContain("'settings'");
    expect(src('src/shared/urls.ts')).toContain('WORKSPACE_PAGES');
  });
});
