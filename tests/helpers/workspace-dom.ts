import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { Window } from 'happy-dom';
import { findProject, projectDetail } from '../../src/harness/project-registry';
import { makeTempProject } from '../../src/harness/project';
import {
  addDocComment,
  appendDecision,
  appendWorkspaceBenchEvent,
  createWorkspaceBomRevision,
  editSpecDoc,
  readBenchWorkspace,
  readBomWorkspace,
  readSpecWorkspace,
  readWorkspaceOverview,
  readWorkspaceSettings,
  saveWorkspaceAsset,
  setDocLock,
  updateWorkspaceProjectConfig,
  writeWorkspaceNotes,
  writeWorkspaceSettings,
} from '../../src/harness/workspace-data';
import { defaultWorkspaceSettings } from '../../src/shared/workspace-settings';
import type {
  BomExportRequest,
  BomExportResultView,
  BomImportUploadResult,
  VariantCreateResult,
  WorkspaceSettingsApiResponse,
} from '../../src/shared/workspace-types';
import type { ProjectDetail } from '../../src/shared/project-types';
import type { PageId } from '../../src/shared/urls';
import type { ToastTone, WorkspaceApi, WorkspacePageContext } from '../../src/workspace/types';

export type WorkspaceDomFixture = {
  id: string;
  dir: string;
  root: string;
  detail: ProjectDetail;
  rootEl: HTMLElement;
  ctx: WorkspacePageContext;
  calls: {
    exportBom: BomExportRequest[];
    newBomRevision: unknown[];
    saveSpec: unknown[];
    setDocLock: { path: string; locked: boolean }[];
    addComment: unknown[];
    addDecision: unknown[];
    logBench: unknown[];
    saveSettings: unknown[];
    openInApp: string[];
  };
  toasts: { message: string; tone?: ToastTone }[];
  cleanup(): void;
};

export type DomTeardown = () => void;

/** Install happy-dom globals manually so Node harness modules keep real file:// import.meta.url. */
export const installWorkspaceDom = (): DomTeardown => {
  const win = new Window({ url: 'http://localhost:5173/app/' });
  const skipped = new Set([
    'URL',
    'URLSearchParams',
    'TextEncoder',
    'TextDecoder',
    'Buffer',
    'process',
    'console',
    'setTimeout',
    'clearTimeout',
    'setInterval',
    'clearInterval',
    'queueMicrotask',
  ]);
  const previous = new Map<string, PropertyDescriptor | undefined>();
  const assign = (key: string, value: unknown): void => {
    if (skipped.has(key)) return;
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    });
  };
  assign('window', win);
  assign('document', win.document);
  assign('navigator', win.navigator);
  const candidates = new Set<string>([
    'Node',
    'Element',
    'HTMLElement',
    'HTMLButtonElement',
    'HTMLInputElement',
    'HTMLTextAreaElement',
    'HTMLSelectElement',
    'HTMLFormElement',
    'HTMLIFrameElement',
    'SVGElement',
    'Event',
    'CustomEvent',
    'MouseEvent',
    'KeyboardEvent',
    'PointerEvent',
    'File',
    'FileReader',
    'Blob',
    'FormData',
    'DOMRect',
    'DOMParser',
    'XMLSerializer',
    'MutationObserver',
    'NodeFilter',
    'Range',
    'Selection',
    'Text',
    'Comment',
    'DocumentFragment',
    'localStorage',
    'sessionStorage',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'matchMedia',
    'scrollTo',
  ]);
  for (const key of candidates) {
    const value = (win as unknown as Record<string, unknown>)[key];
    if (value !== undefined) assign(key, value);
  }
  return () => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete (globalThis as unknown as Record<string, unknown>)[key];
    }
    void win.close?.();
  };
};

const active: WorkspaceDomFixture[] = [];

const seedFixtureProject = (
  name: string,
  options: { buildMedium?: 'breadboard' | 'perfboard' | 'pcb' } = {},
): { dir: string; root: string } => {
  const dir = makeTempProject({ name, ...(options.buildMedium ? { buildMedium: options.buildMedium } : {}) });
  const root = dirname(dir);
  mkdirSync(join(dir, 'circuits'), { recursive: true });
  writeFileSync(
    join(dir, 'circuits/prototype-v1.yaml'),
    'name: DOM Bench\nparts:\n  R1: { type: resistor, value: 10k }\n  U1: { type: dip, part: TL072CP }\nnets: {}\n',
    'utf8',
  );
  writeFileSync(join(dir, 'spec/goals.md'), '# Goals\n\nBuild a verifiable DOM fixture pedal.\n', 'utf8');
  writeFileSync(join(dir, 'spec/open-questions.md'), '# Open questions\n\n- Enclosure?\n', 'utf8');
  mkdirSync(join(dir, 'bom/variants/prototype-v1/versions'), { recursive: true });
  writeFileSync(
    join(dir, 'bom/variants/prototype-v1/versions/2026-12-19-a.yaml'),
    [
      'revision: 2026-12-19-a',
      'reason: "DOM fixture BOM"',
      'since: "2026-12-19T00:00:00Z"',
      'items:',
      '  - { ref: R1, mpn: "10k", qty: 1, description: "resistor", footprint: axial }',
      '  - { ref: U1, mpn: TL072CP, qty: 1, description: "dual op-amp", footprint: DIP-8 }',
      '',
    ].join('\n'),
    'utf8',
  );
  writeFileSync(
    join(dir, 'bom/variants/prototype-v1/current.yaml'),
    'revision: 2026-12-19-a\nreason: "DOM fixture BOM"\nsince: "2026-12-19T00:00:00Z"\n',
    'utf8',
  );
  mkdirSync(join(dir, 'reports/debug-scenarios'), { recursive: true });
  writeFileSync(
    join(dir, 'reports/debug-scenarios/power.yaml'),
    [
      'id: power',
      'title: Power rail smoke test',
      'created_by: agent',
      'goal: Verify the 5 V rail before applying power.',
      'steps:',
      '  - step: 1',
      '    title: Check 5 V rail',
      '    explain: Probe the 5 V rail against GND.',
      '    probes:',
      '      red: { net: PWR_5V }',
      '      black: { net: GND }',
      '    instrument: { kind: multimeter, mode: dcv }',
      '    expected: "~5 V"',
      '    expect: { min: 4.5, max: 5.5, unit: V }',
      '    answer: number',
      '  - step: 2',
      '    title: Inspect board for solder bridges',
      '    explain: Visually confirm no bridges before power-up.',
      '    expected: "No bridges"',
      '',
    ].join('\n'),
    'utf8',
  );
  writeFileSync(
    join(dir, 'events/session.jsonl'),
    `${JSON.stringify({
      ts: '2026-12-19T01:00:00Z',
      kind: 'open_question',
      body: 'Pick an enclosure?',
      needs_you: true,
    })}\n`,
    'utf8',
  );
  writeFileSync(
    join(dir, 'decisions/log.jsonl'),
    `${JSON.stringify({
      ts: '2026-12-19T01:05:00Z',
      kind: 'decision',
      scene: 1,
      by: 'agent',
      topic: 'architecture.delay',
      decision: 'PT2399 prototype',
    })}\n`,
    'utf8',
  );
  return { dir, root };
};

export const createWorkspaceDomFixture = (
  name = 'dom-project',
  options: { page?: PageId; variantId?: string | null; buildMedium?: 'breadboard' | 'perfboard' | 'pcb' } = {},
): WorkspaceDomFixture => {
  const { dir, root } = seedFixtureProject(name, {
    ...(options.buildMedium ? { buildMedium: options.buildMedium } : {}),
  });
  const id = basename(dir);
  const summary = findProject([root], id, null);
  if (!summary) throw new Error(`Fixture project not found: ${id}`);
  const detail = projectDetail(summary);

  const calls: WorkspaceDomFixture['calls'] = {
    exportBom: [],
    newBomRevision: [],
    saveSpec: [],
    setDocLock: [],
    addComment: [],
    addDecision: [],
    logBench: [],
    saveSettings: [],
    openInApp: [],
  };
  const toasts: WorkspaceDomFixture['toasts'] = [];

  const settingsResponse = (): WorkspaceSettingsApiResponse => ({
    settings: readWorkspaceSettings(root),
    defaults: defaultWorkspaceSettings(),
    effectiveRoots: [root],
    toolsStatus: [],
  });

  const api: WorkspaceApi = {
    listProjects: async () => ({ items: [summary], roots: [root] }),
    fetchProject: async () => projectDetail(summary),
    overview: async (_projectId, variant) =>
      readWorkspaceOverview(summary, null, { variantId: variant ?? options.variantId ?? null }),
    spec: async () => readSpecWorkspace(summary),
    bench: async () => readBenchWorkspace(summary),
    bom: async (_projectId, revision, variant) =>
      readBomWorkspace(summary, { revision: revision ?? null, variant: variant ?? null }),
    newBomRevision: async (_projectId, input) => {
      calls.newBomRevision.push(input);
      return createWorkspaceBomRevision(dir, input, { now: '2026-12-19T02:00:00Z' });
    },
    createVariant: async (_projectId, input) =>
      ({
        id: String(input.id ?? 'variant'),
        name: input.name ?? undefined,
        path: `circuits/${String(input.id ?? 'variant')}.yaml`,
        bomCurrentPath: `bom/variants/${String(input.id ?? 'variant')}/current.yaml`,
        bomVersionPath: `bom/variants/${String(input.id ?? 'variant')}/versions/2026-12-19-a.yaml`,
      }) as VariantCreateResult,
    updateProjectConfig: async (_projectId, input) => updateWorkspaceProjectConfig(dir, input),
    exportBom: async (_projectId, input): Promise<BomExportResultView> => {
      calls.exportBom.push(input);
      const artifact = `bom/variants/prototype-v1/exports/${input.vendor}-2026-12-19-a-20261219T020000Z.csv`;
      return {
        vendor: input.vendor,
        variant: input.variant ?? 'prototype-v1',
        revision: input.revision ?? '2026-12-19-a',
        artifact,
        sha256: 'a'.repeat(64),
        rows: 2,
        format: input.vendor === 'digikey' ? 'digikey' : 'jlcpcb',
      };
    },
    importBom: async (): Promise<BomImportUploadResult> => ({
      variant: 'prototype-v1',
      revision: '2026-12-19-b',
      versionPath: 'bom/variants/prototype-v1/versions/2026-12-19-b.yaml',
      currentPath: 'bom/variants/prototype-v1/current.yaml',
      items: 2,
      warnings: [],
      source: 'upload.csv',
      dryRun: false,
    }),
    emitSchematic: async (projectId) => ({
      variantId: 'prototype-v1',
      source: 'circuits/prototype-v1.yaml',
      artifact: 'reports/schematic/prototype-v1-schematic.pdf',
      url: api.contentUrl(projectId, 'reports/schematic/prototype-v1-schematic.pdf'),
      sha256: 'b'.repeat(64),
      bytes: 1234,
      emittedAt: '2026-12-19T02:00:00Z',
      title: 'DOM Bench',
      sheets: 1,
      symbols: 2,
      nets: 0,
    }),
    attachOrder: async (_projectId, input) => ({
      variant: 'prototype-v1',
      orderId: input.orderId ?? '2026-12-19-digikey',
      orderDir: 'orders/2026-12-19-digikey',
      indexPath: 'orders/2026-12-19-digikey/index.yaml',
      files: (input.files ?? []).map((_file, index) => ({
        path: `orders/2026-12-19-digikey/file-${index + 1}`,
        role: index === 0 ? 'invoice' : 'upload',
        in_git: true,
      })),
      mappingStatus: 'matched',
      lines: [],
      warnings: [],
    }),
    saveSpec: async (_projectId, input) => {
      calls.saveSpec.push(input);
      return { doc: editSpecDoc(dir, input, { now: '2026-12-19T02:00:00Z' }) };
    },
    addComment: async (_projectId, input) => {
      calls.addComment.push(input);
      return {
        comment: addDocComment(
          dir,
          { doc: input.doc, body: input.body },
          { now: '2026-12-19T02:00:00Z', id: 'comment-dom' },
        ),
      };
    },
    setDocLock: async (_projectId, path, input) => {
      calls.setDocLock.push({ path, locked: input.locked });
      return setDocLock(dir, path, input, { now: '2026-12-19T02:00:00Z' });
    },
    addDecision: async (_projectId, input) => {
      calls.addDecision.push(input);
      return {
        decision: appendDecision(dir, input, { now: '2026-12-19T02:00:00Z' }),
      };
    },
    logBench: async (_projectId, input) => {
      calls.logBench.push(input);
      return { event: appendWorkspaceBenchEvent(dir, input, { now: '2026-12-19T02:00:00Z' }) };
    },
    notes: async () => ({ path: 'notes/notes.md', content: '', exists: false, updatedAt: null }),
    saveNotes: async (_projectId, input) =>
      writeWorkspaceNotes(dir, { content: input.content }, { now: '2026-12-19T02:00:00Z' }),
    uploadAsset: async (projectId, input) => saveWorkspaceAsset(dir, projectId, input),
    scaffoldProject: async (input) => ({ id: input.dir, dir: join(root, input.dir), name: input.dir }),
    listDirs: async (path) => ({
      path: path ?? root,
      name: basename(path ?? root),
      parent: null,
      home: root,
      dirs: [],
    }),
    getSettings: async () => settingsResponse(),
    saveSettings: async (input) => {
      calls.saveSettings.push(input);
      const settings = writeWorkspaceSettings(root, input);
      return { settings, defaults: defaultWorkspaceSettings(), effectiveRoots: [root], toolsStatus: [] };
    },
    fetchText: async (_projectId, path) => readFileSync(join(dir, path), 'utf8'),
    contentUrl: (projectId, path) =>
      `/api/workspace/projects/${encodeURIComponent(projectId)}/content?path=${encodeURIComponent(path)}`,
    pdfInfo: async (_projectId, path) => ({ path, pages: 1 }),
    revealPath: async (_projectId, path) => ({ ok: true, path }),
    openInApp: async (_projectId, path) => {
      calls.openInApp.push(path);
      return {
        ok: true,
        path,
        opened: path,
        app: /\.(eprj3?|eproj3|epro|epcb2)$/i.test(path) ? 'EasyEDA Pro' : 'KiCad',
      };
    },
    deleteProject: async (projectId) => ({ ok: true, id: projectId, dir, trashedTo: join(root, '.trash') }),
  };

  const rootEl = document.createElement('div');
  rootEl.className = 'dom-test-root';
  document.body.appendChild(rootEl);

  const ctx: WorkspacePageContext = {
    page: options.page ?? 'home',
    projectId: id,
    variantId: options.variantId ?? 'prototype-v1',
    project: detail,
    projects: [summary],
    api,
    navigate: () => {},
    setVariant: () => {},
    refreshShell: async () => {},
    toast: (message, tone) => toasts.push({ message, tone }),
    copy: async () => {},
    hrefFor: (page, opts) => {
      const params = new URLSearchParams();
      params.set('page', page);
      if (opts?.project ?? id) params.set('project', String(opts?.project ?? id));
      if (opts?.variant ?? ctx.variantId) params.set('variant', String(opts?.variant ?? ctx.variantId));
      return `/app/?${params.toString()}`;
    },
  };

  const fixture: WorkspaceDomFixture = {
    id,
    dir,
    root,
    detail,
    rootEl,
    ctx,
    calls,
    toasts,
    cleanup() {
      rootEl.remove();
      rmSync(root, { recursive: true, force: true });
    },
  };
  active.push(fixture);
  return fixture;
};

export const cleanupWorkspaceDomFixtures = (): void => {
  for (const fixture of active.splice(0)) fixture.cleanup();
};

export const flushDom = async (rounds = 6): Promise<void> => {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};
