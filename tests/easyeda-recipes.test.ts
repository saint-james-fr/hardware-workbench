import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

const RECIPES_DIR = join(import.meta.dirname, '../docs/workbench/easyeda-invoke');
const README_PATH = join(RECIPES_DIR, 'README.md');
const SKILLS_DIR = join(import.meta.dirname, '../.agents/skills');

const NEW_RECIPES = [
  'sync-schematic-to-pcb.mjs',
  'create-board-outline.mjs',
  'place-align-components.mjs',
  'auto-route-pcb.mjs',
  'pcb-3d-preview.mjs',
  'jlc-library-footprints.mjs',
];

async function loadRecipe(name: string): Promise<Record<string, any>> {
  const url = pathToFileURL(join(RECIPES_DIR, name)).href;
  return (await import(url)) as Record<string, any>;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('EasyEDA invoke recipe files', () => {
  it('lists every recipe in the README and ships it on disk', () => {
    const readme = readFileSync(README_PATH, 'utf8');
    const linked = [...readme.matchAll(/\]\((\.\/[^)]+\.mjs)\)/g)].map((match) => match[1].slice(2));
    expect(linked).toEqual(expect.arrayContaining([...NEW_RECIPES, 'run-pcb-drc.mjs']));
    for (const file of linked) {
      expect(existsSync(join(RECIPES_DIR, file)), `${file} exists`).toBe(true);
    }
    for (const file of NEW_RECIPES) expect(readme).toContain(file);
  });

  it('imports every new recipe without EasyEDA globals, with safe standalone sources', async () => {
    for (const file of NEW_RECIPES) {
      const source = readFileSync(join(RECIPES_DIR, file), 'utf8');
      expect(source).not.toMatch(/\b(child_process|spawnSync|execSync|writeFileSync)\b/);
      const mod = await loadRecipe(file);
      expect(typeof mod.default, `${file} default export`).toBe('function');
      expect(mod.default.name).toBe('run');
    }
  });

  it('fails safely when no EasyEDA API is connected', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    for (const file of NEW_RECIPES) {
      const mod = await loadRecipe(file);
      const result = await mod.default({ eda: {} });
      expect(result, file).toMatchObject({ ok: false, error: 'missing_eda_api' });
    }
    expect(log).toHaveBeenCalled();
  });
});

describe('jlc-library-footprints', () => {
  const pad = (num: string, x: number, y: number) =>
    `{"type":"PAD"}||{"num":"${num}","centerX":${x / 0.0254},"centerY":${y / 0.0254}}|`;
  // SMD-6 optocoupler as drawn by JLC (pins 1-3 along the bottom) and by KiCad (pins 1-3 down the left).
  const library = [pad('1', -2.54, -4.4), pad('3', 2.54, -4.4), pad('4', 2.54, 4.4), pad('6', -2.54, 4.4)].join('\n');
  const board = { '1': [-4.6, 2.54], '3': [-4.6, -2.54], '4': [4.6, -2.54], '6': [4.6, 2.54] };

  it('calculates the CPL offset from pad positions, and rejects a pad-1 origin', async () => {
    const { parsePads, rotationOffset } = await loadRecipe('jlc-library-footprints.mjs');
    const pads = parsePads(library);
    expect(rotationOffset(pads, board)).toMatchObject({ ok: true, offset_deg: 270, ambiguous: false });
    const padOneOrigin = Object.fromEntries(Object.entries(board).map(([num, [x, y]]) => [num, [x + 4.6, y - 2.54]]));
    expect(rotationOffset(pads, padOneOrigin)).toMatchObject({ ok: false, board_origin_mm: [4.6, -2.54] });
    expect(rotationOffset(pads, { ...board, '7': [0, 0] })).toMatchObject({ ok: false, missing: ['7'] });
  });
});

describe('recipe default run() fake-API wiring', () => {
  it('syncs schematic → PCB with forced importChanges, waits, then verifies parity', async () => {
    const sync = await loadRecipe('sync-schematic-to-pcb.mjs');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const events: string[] = [];
    const timeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const importChanges = vi.fn(async (...args: unknown[]) => {
      events.push('importChanges');
      expect(args).toEqual(['sch-uuid', true]);
      return true;
    });
    const fakeEda = {
      dmt_Schematic: {
        getAllPages: vi.fn(async () => [{ uuid: 'page-1' }, { uuid: 'page-2' }]),
        getNetlist: vi.fn(async (pageId: string) => {
          events.push(`schNetlist:${pageId}`);
          return pageId === 'page-1' ? [{ name: 'VCC' }] : [{ name: 'GND' }];
        }),
      },
      sch_PrimitiveComponent: {
        getAll: vi.fn(async (pageId: string) => {
          events.push(`schGetAll:${pageId}`);
          return pageId === 'page-1' ? [{ designator: 'R1' }, { component: { designator: 'C1' } }] : ['U1'];
        }),
      },
      pcb_Document: {
        importChanges,
        getNetlist: vi.fn(async () => [{ name: 'VCC' }, { name: 'GND' }]),
      },
      pcb_PrimitiveComponent: {
        getAll: vi.fn(async () => {
          events.push('pcbGetAll');
          return [{ designator: 'R1' }, { designator: 'C1' }, { designator: 'U1' }];
        }),
      },
    };
    vi.stubGlobal('HWB_EASYEDA_ARGS', { schematicUuid: 'sch-uuid', waitMs: 0 });

    const result = await sync.default({ eda: fakeEda });

    expect(result.ok).toBe(true);
    expect(result.importArgs).toEqual(['sch-uuid', true]);
    expect(result.importChanges).toMatchObject({ started: true, verifiedApplied: false });
    expect(result.parity.refs).toMatchObject({ ok: true, schematicCount: 3, pcbCount: 3 });
    expect(result.parity.nets).toMatchObject({ ok: true, schematicCount: 2, pcbCount: 2 });
    expect(importChanges).toHaveBeenCalledTimes(1);
    expect(fakeEda.sch_PrimitiveComponent.getAll).toHaveBeenCalledWith('page-1');
    expect(fakeEda.sch_PrimitiveComponent.getAll).toHaveBeenCalledWith('page-2');
    expect(events[0]).toBe('importChanges');
    expect(events).toEqual([
      'importChanges',
      'schGetAll:page-1',
      'schNetlist:page-1',
      'schGetAll:page-2',
      'schNetlist:page-2',
      'pcbGetAll',
    ]);
    expect(timeoutSpy.mock.calls.some((call) => call[1] === 0)).toBe(true);
    expect(JSON.parse(String(log.mock.calls.at(-1)?.[0])).ok).toBe(true);
  });

  it('creates the board outline through polygon + layer-11 polyline calls', async () => {
    const outline = await loadRecipe('create-board-outline.mjs');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const polygon = { id: 'poly-1' };
    const createPolygon = vi.fn(async () => polygon);
    const create = vi.fn(async () => ({ id: 'line-1' }));
    const fakeEda = {
      pcb_MathPolygon: { createPolygon },
      pcb_PrimitivePolyline: { create },
    };

    const result = await outline.default({
      eda: fakeEda,
      args: {
        outline: { x: 10, y: 20, width: 50, height: 30, units: 'mm', ySign: -1, lineWidthMil: 12 },
      },
    });

    expect(result.ok).toBe(true);
    expect(result.plan.layer).toBe(11);
    expect(result.plan.ySign).toBe(-1);
    expect(result.plan.rect.width).toBeCloseTo(50 * 39.37, 1);
    expect(result.plan.rect.height).toBeCloseTo(30 * 39.37, 1);
    expect(result.plan.rect.y).toBeCloseTo(-(20 + 30) * 39.37, 1);
    expect(createPolygon).toHaveBeenCalledTimes(1);
    expect(createPolygon).toHaveBeenCalledWith(result.plan.polygonSource);
    expect(result.plan.polygonSource[0]).toBe('R');
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith('', 11, polygon, 12, false);
    expect(result.created).toEqual({ id: 'line-1' });
    expect(JSON.parse(String(log.mock.calls.at(-1)?.[0])).ok).toBe(true);
  });

  it('places components via modify with Y-sign handling and verifies actual canvas containment', async () => {
    const placement = await loadRecipe('place-align-components.mjs');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const components = new Map<string, Record<string, unknown>>([
      ['R1', { designator: 'R1', x: 0, y: 0 }],
      ['C1', { designator: 'C1', x: 0, y: 0 }],
    ]);
    const modify = vi.fn(async (ref: string, patch: { x: number; y: number; rotation: number }) => {
      const current = components.get(ref);
      if (!current) throw new Error(`unknown ref ${ref}`);
      components.set(ref, { ...current, x: patch.x, y: patch.y, rotation: patch.rotation });
    });
    const getAll = vi.fn(async () => [...components.values()]);
    const fakeEda = { pcb_PrimitiveComponent: { modify, getAll } };
    vi.stubGlobal('HWB_EASYEDA_ARGS', {
      placements: [
        { ref: 'R1', x: 2.54, y: 2.54, rotation: 90, ySign: -1 },
        { ref: 'C1', x: 25.4, y: 25.4, rotation: 0 },
      ],
      boardBounds: { minX: 0, minY: -500, maxX: 4000, maxY: 2500 },
      bridgeReport: { placed: 0, unplaced: 2 },
      capture3d: false,
    });

    const result = await placement.default({ eda: fakeEda });

    expect(result.ok).toBe(true);
    expect(result.applied).toEqual([
      { ref: 'R1', patch: { x: 100, y: -100, rotation: 90 }, ySign: -1 },
      { ref: 'C1', patch: { x: 1000, y: 1000, rotation: 0 }, ySign: 1 },
    ]);
    expect(modify.mock.calls).toEqual([
      ['R1', { x: 100, y: -100, rotation: 90 }],
      ['C1', { x: 1000, y: 1000, rotation: 0 }],
    ]);
    expect(getAll).toHaveBeenCalledTimes(1);
    expect(result.canvas).toMatchObject({ ok: true, total: 2, insideCount: 2, outside: [], unpositioned: [] });
    expect(result.bridgeComparison).toMatchObject({
      ok: true,
      canvasOk: true,
      verifiedBy: 'canvas',
      bridgeDisagrees: true,
    });
    expect(result.visual3d).toMatchObject({ rendered: false, reason: '3d_capture_unavailable' });
    expect(JSON.parse(String(log.mock.calls.at(-1)?.[0])).ok).toBe(true);
  });

  it('runs the auto-route job, polls to completion, reads the log and runs strict DRC', async () => {
    const route = await loadRecipe('auto-route-pcb.mjs');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const pcb = { uuid: 'pcb-1' };
    const statuses = [{ status: 'running' }, { status: 'success' }];
    let statusIndex = 0;
    const startAutoRouting = vi.fn(async () => ({ jobId: 'job-1' }));
    const getAutoJobStatus = vi.fn(async (jobId: string) => {
      expect(jobId).toBe('job-1');
      return statuses[Math.min(statusIndex++, statuses.length - 1)];
    });
    const getAutoJobLog = vi.fn(async (jobId: string) => {
      expect(jobId).toBe('job-1');
      return { result: { traces: 221, vias: 37, routability: 1, warnings: [] } };
    });
    const getActive = vi.fn(() => pcb);
    const runDrc = vi.fn(async (target: unknown) => {
      expect(target).toBe(pcb);
      return { errors: 0, warnings: 0 };
    });
    const tracks = Array.from({ length: 221 }, (_, id) => ({ id }));
    const vias = Array.from({ length: 37 }, (_, id) => ({ id }));
    const fakeEda = {
      pcb_Document: { startAutoRouting, getAutoJobStatus, getAutoJobLog },
      dmt_Pcb: { getActive, runDrc },
      pcb_PrimitiveTrack: { getAll: vi.fn(async () => tracks) },
      pcb_PrimitiveVia: { getAll: vi.fn(async () => vias) },
    };
    vi.stubGlobal('HWB_EASYEDA_ARGS', { timeoutMs: 1000, pollIntervalMs: 0 });

    const result = await route.default({ eda: fakeEda });

    expect(result.ok).toBe(true);
    expect(result.jobId).toBe('job-1');
    expect(result.options).toEqual({ optimization: 1, cornerStyle: 0, existingPrimitiveMode: 'remove' });
    expect(result.traces).toBe(221);
    expect(result.vias).toBe(37);
    expect(result.routability).toBe(1);
    expect(result.warningCodes).toEqual([]);
    expect(result.drc).toEqual({ provided: true, errors: 0, warnings: 0, clean: true });
    expect(result.readback).toEqual({ tracks: 221, vias: 37 });
    expect(startAutoRouting).toHaveBeenCalledTimes(1);
    expect(startAutoRouting).toHaveBeenCalledWith({
      optimization: 1,
      cornerStyle: 0,
      existingPrimitiveMode: 'remove',
    });
    expect(getAutoJobStatus).toHaveBeenCalledTimes(2);
    expect(getAutoJobStatus).toHaveBeenCalledWith('job-1');
    expect(getAutoJobLog).toHaveBeenCalledTimes(1);
    expect(getAutoJobLog).toHaveBeenCalledWith('job-1');
    expect(getActive).toHaveBeenCalledTimes(1);
    expect(runDrc).toHaveBeenCalledTimes(1);
    expect(runDrc).toHaveBeenCalledWith(pcb);
    expect(JSON.parse(String(log.mock.calls.at(-1)?.[0])).ok).toBe(true);
  });

  it('opens 3D preview, sets framed camera, captures image and converts Blob to dataURL', async () => {
    const preview = await loadRecipe('pcb-3d-preview.mjs');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    class FakeFileReader {
      result: string | null = null;
      onload: (() => void) | null = null;
      onerror: ((error?: unknown) => void) | null = null;
      readAsDataURL(blob: { content?: string }) {
        this.result = `data:image/png;base64,${Buffer.from(blob.content ?? '').toString('base64')}`;
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('FileReader', FakeFileReader);

    let cameraState: unknown = null;
    const openPcb3DPreview = vi.fn(async () => ({ tabId: 'tab-3d' }));
    const getEngineInfo = vi.fn(async () => ({ engine: 'fake-3d' }));
    const setCamera = vi.fn(async (camera: unknown) => {
      cameraState = camera;
    });
    const getCamera = vi.fn(async () => cameraState);
    const getCurrentRenderedAreaImage = vi.fn(async (tabId: unknown) => {
      expect(tabId).toBe('tab-3d');
      return { content: 'fake-png' };
    });
    const fakeEda = {
      dmt_EditorControl: { openPcb3DPreview },
      pcb_3DPreview: {
        getEngineInfo,
        setCamera,
        getCamera,
        getCurrentRenderedAreaImage,
      },
    };
    vi.stubGlobal('HWB_EASYEDA_ARGS', {
      boardBounds: { minX: 0, minY: 0, maxX: 4000, maxY: 2500 },
      fovDeg: 45,
      aspect: 16 / 9,
      margin: 1.2,
      waitMs: 0,
    });

    const result = await preview.default({ eda: fakeEda });

    expect(result.ok).toBe(true);
    expect(result.framing.target).toEqual({ x: 2000, y: 1250, z: 0 });
    expect(result.cameraRequest).toEqual({
      position: result.framing.position,
      target: { x: 2000, y: 1250, z: 0 },
    });
    expect(result.cameraRequest.position.x).toBe(2000);
    expect(result.cameraRequest.position.y).toBe(1250);
    expect(result.cameraRequest.position.z).toBeGreaterThan(0);
    expect(result.cameraSet).toBe(true);
    expect(result.engineInfo).toEqual({ engine: 'fake-3d' });
    expect(result.camera).toEqual(result.cameraRequest);
    expect(result.image).toMatchObject({
      valid: true,
      dataUrl: `data:image/png;base64,${Buffer.from('fake-png').toString('base64')}`,
      byteLength: 8,
    });
    expect(openPcb3DPreview).toHaveBeenCalledTimes(1);
    expect(getEngineInfo).toHaveBeenCalledTimes(1);
    expect(setCamera).toHaveBeenCalledTimes(1);
    expect(setCamera).toHaveBeenCalledWith(result.cameraRequest);
    expect(getCamera).toHaveBeenCalledTimes(1);
    expect(getCurrentRenderedAreaImage).toHaveBeenCalledTimes(1);
    expect(getCurrentRenderedAreaImage).toHaveBeenCalledWith('tab-3d');
    expect(JSON.parse(String(log.mock.calls.at(-1)?.[0])).ok).toBe(true);
  });
});

describe('schematic → PCB sync recipe helpers', () => {
  it('always builds forced importChanges args and requires a schematic uuid', async () => {
    const sync = await loadRecipe('sync-schematic-to-pcb.mjs');
    expect(sync.buildImportChangesArgs(' sch-uuid ')).toEqual(['sch-uuid', true]);
    expect(() => sync.buildImportChangesArgs('')).toThrow();
    expect(() => sync.buildImportChangesArgs(undefined)).toThrow();
    const interpreted = sync.interpretImportChangesResult(true);
    expect(interpreted.started).toBe(true);
    expect(interpreted.verifiedApplied).toBe(false);
  });

  it('summarizes whole-schematic component/net parity', async () => {
    const sync = await loadRecipe('sync-schematic-to-pcb.mjs');
    const parity = sync.summarizeSyncParity({
      schematicRefs: ['R1', 'c2', 'U1'],
      pcbRefs: ['r1', 'C2'],
      schematicNets: ['VCC', 'GND'],
      pcbNets: ['VCC', 'GND', 'EXTRA'],
    });
    expect(parity.ok).toBe(false);
    expect(parity.refs.ok).toBe(false);
    expect(parity.refs.missing).toEqual(['U1']);
    expect(parity.refs.extra).toEqual([]);
    expect(parity.nets.ok).toBe(false);
    expect(parity.nets.missing).toEqual([]);
    expect(parity.nets.extra).toEqual(['EXTRA']);

    const clean = sync.summarizeSyncParity({
      schematicRefs: ['R1', 'C2'],
      pcbRefs: ['r1', 'c2'],
      schematicNets: ['VCC', 'GND'],
      pcbNets: ['VCC', 'GND'],
    });
    expect(clean.ok).toBe(true);
    expect(clean.refs.schematicCount).toBe(2);
    expect(clean.nets.pcbCount).toBe(2);
  });

  it('merges multipage schematic snapshots instead of trusting one active page', async () => {
    const sync = await loadRecipe('sync-schematic-to-pcb.mjs');
    const merged = sync.mergePageSnapshots([
      { components: [{ designator: 'R1' }, { component: { designator: 'C1' } }], nets: [{ name: 'VCC' }] },
      { components: ['U1'], nets: ['GND'] },
    ]);
    expect(merged.refs).toEqual(['C1', 'R1', 'U1']);
    expect(merged.nets).toEqual(['GND', 'VCC']);
  });
});

describe('board outline recipe helpers', () => {
  it('converts mm ↔ mil with the native 39.37 factor', async () => {
    const outline = await loadRecipe('create-board-outline.mjs');
    expect(outline.MIL_PER_MM).toBe(39.37);
    expect(outline.mmToMil(2.54)).toBe(100);
    expect(outline.milToMm(100)).toBeCloseTo(2.54, 2);
    expect(outline.milToMm(outline.mmToMil(50))).toBeCloseTo(50, 2);
    expect(() => outline.mmToMil('nope')).toThrow();
    expect(() => outline.milToMm(Number.NaN)).toThrow();
  });

  it('builds polygon + layer-11 polyline commands in native mil', async () => {
    const outline = await loadRecipe('create-board-outline.mjs');
    const plan = outline.buildOutlinePlan({ x: 0, y: 0, width: 100, height: 60, units: 'mm' });
    expect(plan.layer).toBe(11);
    expect(plan.rect.width).toBeCloseTo(3937, 1);
    expect(plan.rect.height).toBeCloseTo(2362.2, 1);
    expect(plan.polygonSource).toEqual(['R', plan.rect.x, plan.rect.y, plan.rect.width, plan.rect.height, 0, 0]);
    expect(plan.createPolygonArgs).toEqual([plan.polygonSource]);
    expect(outline.buildPolylineCreateArgs(plan, '<poly>')).toEqual(['', 11, '<poly>', 10, false]);
    expect(outline.buildOutlinePlan({ width: 100, height: 60, units: 'mil' }).rect.width).toBe(100);
    expect(() => outline.buildOutlinePlan({ layer: 12, width: 10, height: 10 })).toThrow();
    expect(() => outline.buildOutlinePlan({ width: 0, height: 10 })).toThrow();
  });

  it('handles the Y-axis sign trap when flipping the outline', async () => {
    const outline = await loadRecipe('create-board-outline.mjs');
    const positive = outline.buildOutlinePlan({ x: 10, y: 20, width: 50, height: 30, units: 'mm' });
    const flipped = outline.buildOutlinePlan({
      x: 10,
      y: 20,
      width: 50,
      height: 30,
      units: 'mm',
      ySign: -1,
    });
    expect(flipped.rect.width).toBe(positive.rect.width);
    expect(flipped.rect.height).toBe(positive.rect.height);
    expect(flipped.rect.y).toBeCloseTo(-(positive.rect.y + positive.rect.height), 3);
    expect(flipped.centerMil.y).toBeCloseTo(-positive.centerMil.y, 3);
    expect(outline.flipRectY({ x: 0, y: 10, width: 5, height: 5 })).toMatchObject({ y: -15, height: 5 });
    expect(() => outline.normalizeYSign(2)).toThrow();
  });
});

describe('placement / alignment recipe helpers', () => {
  it('builds native-mil modify patches and applies the Y-sign trap', async () => {
    const placement = await loadRecipe('place-align-components.mjs');
    const normal = placement.buildComponentModifyArgs({ ref: 'R1', x: 2.54, y: 2.54, rotation: 90 });
    expect(normal.patch).toEqual({ x: 100, y: 100, rotation: 90 });
    const flipped = placement.buildComponentModifyArgs({
      ref: 'R1',
      x: 2.54,
      y: 2.54,
      units: 'mm',
      ySign: -1,
    });
    expect(flipped.patch).toEqual({ x: 100, y: -100, rotation: 0 });
    expect(placement.applyYSign(250, -1)).toBe(-250);
    expect(placement.applyYSign(250, 1)).toBe(250);
    expect(() => placement.buildComponentModifyArgs({ ref: '', x: 1, y: 1 })).toThrow();
  });

  it('verifies actual canvas containment against board bounds', async () => {
    const placement = await loadRecipe('place-align-components.mjs');
    const inside = { minX: 0, minY: 0, maxX: 4000, maxY: 2500 };
    const ok = placement.verifyBoardPlacement({
      boardBounds: inside,
      components: [{ designator: 'R1', x: 100, y: 100 }, { component: { designator: 'C1', x: 3900, y: 2400 } }],
    });
    expect(ok.ok).toBe(true);
    expect(ok.insideCount).toBe(2);
    expect(ok.outside).toEqual([]);

    const bad = placement.verifyBoardPlacement({
      boardBounds: inside,
      components: [{ designator: 'R1', x: 100, y: 100 }, { component: { designator: 'C1', x: 5000, y: 100 } }],
    });
    expect(bad.ok).toBe(false);
    expect(bad.outside.map((item: { ref: string }) => item.ref)).toEqual(['C1']);

    const missing = placement.verifyBoardPlacement({
      boardBounds: { x: 0, y: 0, width: 1000, height: 1000 },
      components: [{ designator: 'U1' }],
    });
    expect(missing.ok).toBe(false);
    expect(missing.unpositioned).toEqual(['U1']);
  });

  it('treats the canvas as truth when the bridge placement report disagrees', async () => {
    const placement = await loadRecipe('place-align-components.mjs');
    const canvasOk = { ok: true };
    const bridgeClaimsNone = placement.comparePlacementSources({
      canvas: canvasOk,
      bridge: { placed: 0, unplaced: 60 },
    });
    expect(bridgeClaimsNone.ok).toBe(true);
    expect(bridgeClaimsNone.verifiedBy).toBe('canvas');
    expect(bridgeClaimsNone.bridgeDisagrees).toBe(true);

    const canvasBad = { ok: false };
    const bridgeClaimsAll = placement.comparePlacementSources({
      canvas: canvasBad,
      bridge: { placed: 60, unplaced: 0 },
    });
    expect(bridgeClaimsAll.ok).toBe(false);
    expect(bridgeClaimsAll.bridgeDisagrees).toBe(true);
  });
});

describe('auto-route recipe helpers', () => {
  it('builds the known E2 auto-routing options', async () => {
    const route = await loadRecipe('auto-route-pcb.mjs');
    expect(route.buildAutoRoutingOptions()).toEqual({
      optimization: 1,
      cornerStyle: 0,
      existingPrimitiveMode: 'remove',
    });
    expect(route.buildAutoRoutingOptions({ optimization: 2 })).toMatchObject({
      optimization: 2,
      cornerStyle: 0,
      existingPrimitiveMode: 'remove',
    });
  });

  it('classifies a clean routed result as ok', async () => {
    const route = await loadRecipe('auto-route-pcb.mjs');
    const result = route.classifyAutoRouteResult({
      status: { status: 'success' },
      log: {
        result: {
          traces: 221,
          vias: 37,
          routability: 1,
          warnings: [],
        },
      },
      drc: { errors: 0, warnings: 0 },
    });
    expect(result.ok).toBe(true);
    expect(result.traces).toBe(221);
    expect(result.vias).toBe(37);
    expect(result.routability).toBe(1);
    expect(result.warningCodes).toEqual([]);
    expect(result.job.done).toBe(true);
  });

  it('warns on 0 traces, pin outside outline, unclean/missing DRC and timeouts', async () => {
    const route = await loadRecipe('auto-route-pcb.mjs');

    const zeroTraces = route.classifyAutoRouteResult({
      status: 'completed',
      log: { result: { traces: 0, vias: 0, routability: 1 } },
      drc: { errors: 0, warnings: 0 },
    });
    expect(zeroTraces.ok).toBe(false);
    expect(zeroTraces.zeroTraces).toBe(true);
    expect(zeroTraces.warningCodes).toContain('ZERO_TRACES');

    const pinOutside = route.classifyAutoRouteResult({
      status: 'completed',
      log: {
        result: {
          traces: 10,
          warnings: ['J1 pin 1 is outside the board outline'],
        },
      },
      drc: { errors: 0, warnings: 0 },
    });
    expect(pinOutside.ok).toBe(false);
    expect(pinOutside.pinOutsideBoardOutline).toBe(true);
    expect(pinOutside.warningCodes).toContain('PIN_OUTSIDE_BOARD_OUTLINE');

    const drcDirty = route.classifyAutoRouteResult({
      status: 'success',
      log: { result: { traces: [{}, {}] } },
      drc: { errors: 2, warnings: 0 },
    });
    expect(drcDirty.ok).toBe(false);
    expect(drcDirty.warningCodes).toContain('DRC_NOT_CLEAN');

    const noDrc = route.classifyAutoRouteResult({
      status: 'success',
      log: { result: { traces: 5 } },
    });
    expect(noDrc.ok).toBe(false);
    expect(noDrc.warningCodes).toContain('DRC_NOT_RUN');

    const timedOut = route.classifyAutoRouteResult({
      status: 'running',
      log: { result: {} },
      drc: { errors: 0, warnings: 0 },
      timedOut: true,
    });
    expect(timedOut.ok).toBe(false);
    expect(timedOut.warningCodes).toContain('JOB_TIMEOUT');
    expect(timedOut.warningCodes).toContain('JOB_NOT_DONE');

    const failed = route.classifyAutoRouteResult({
      status: { status: 'failed' },
      log: { result: { traces: 0 } },
      drc: { errors: 0, warnings: 0 },
    });
    expect(failed.ok).toBe(false);
    expect(failed.warningCodes).toContain('JOB_FAILED');
  });
});

describe('3D preview recipe helpers', () => {
  it('frames the camera around the board center and fits the board', async () => {
    const preview = await loadRecipe('pcb-3d-preview.mjs');
    const bounds = { minX: 0, minY: 0, maxX: 4000, maxY: 2500 };
    const framing = preview.computeCameraFraming({ bounds });
    expect(framing.target).toEqual({ x: 2000, y: 1250, z: 0 });
    expect(framing.position.x).toBe(2000);
    expect(framing.position.y).toBe(1250);
    expect(framing.position.z).toBe(framing.distance);
    expect(framing.distance).toBeGreaterThan(0);
    expect(framing.boardCenterMm.x).toBeCloseTo(50.8, 2);
    expect(framing.boardCenterMm.y).toBeCloseTo(31.75, 2);
    expect(framing.boardSizeMil).toEqual({ width: 4000, height: 2500 });

    const offCenter = preview.computeCameraFraming({
      bounds: { minX: 1000, minY: -500, maxX: 5000, maxY: 1500 },
    });
    expect(offCenter.target).toEqual({ x: 3000, y: 500, z: 0 });
    expect(offCenter.position.x).toBe(3000);
    expect(offCenter.position.y).toBe(500);

    const larger = preview.computeCameraFraming({
      bounds: { minX: 0, minY: 0, maxX: 8000, maxY: 5000 },
    });
    expect(larger.distance).toBeCloseTo(framing.distance * 2, 1);

    const wideBounds = { minX: 0, minY: 0, maxX: 8000, maxY: 1000 };
    const narrow = preview.computeCameraFraming({ bounds: wideBounds, aspect: 1 });
    const wide = preview.computeCameraFraming({ bounds: wideBounds, aspect: 2 });
    expect(narrow.distance).toBeGreaterThan(wide.distance);

    const request = preview.buildCameraRequest(framing);
    expect(request).toEqual({ position: framing.position, target: framing.target });
    expect(() => preview.computeCameraFraming({ bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 } })).toThrow();
  });

  it('validates rendered image data URLs', async () => {
    const preview = await loadRecipe('pcb-3d-preview.mjs');
    const dataUrl = 'data:image/png;base64,AAAA';
    expect(preview.isRenderedImageDataUrl(dataUrl)).toBe(true);
    expect(preview.isRenderedImageDataUrl('blob:https://example/1')).toBe(false);
    expect(preview.dataUrlByteLength(dataUrl)).toBe(3);
    expect(preview.dataUrlByteLength('not-an-image')).toBe(0);
  });

  it('converts outline rectangles to bounds with optional Y flip', async () => {
    const preview = await loadRecipe('pcb-3d-preview.mjs');
    const normal = preview.boundsFromOutline({ x: 0, y: 0, width: 100, height: 60, units: 'mm' });
    expect(normal.maxX).toBeCloseTo(3937, 1);
    expect(normal.maxY).toBeCloseTo(2362.2, 1);
    const flipped = preview.boundsFromOutline({
      x: 0,
      y: 0,
      width: 100,
      height: 60,
      units: 'mm',
      ySign: -1,
    });
    expect(flipped.minY).toBeCloseTo(-2362.2, 1);
    expect(flipped.maxY).toBeCloseTo(0, 1);
  });
});

describe('hardware skills point agents at the recipes', () => {
  const files = [join(SKILLS_DIR, 'hardware-eda-sync/SKILL.md'), join(SKILLS_DIR, 'hardware-pcb-layout/SKILL.md')];

  it('mentions the invoke recipes, safe wrapper, session close and real state verification', () => {
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      expect(source).toContain('docs/workbench/easyeda-invoke/');
      expect(source).toContain('easyeda-cli.mjs');
      expect(source).toMatch(/full filesystem access/i);
      expect(source).toMatch(/session close/i);
      expect(source).toMatch(/(canvas|2D)\/3D/i);
      for (const recipe of NEW_RECIPES) expect(source).toContain(recipe);
    }
  });
});
