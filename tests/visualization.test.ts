import { createHash } from 'node:crypto';
import { existsSync, chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { runOperation } from '../src/harness/operations/index.ts';
import type { Finding } from '../src/harness/finding.ts';
import { makeTempProject, validateManifest, validateProject } from '../src/harness/project.ts';
import {
  detectBlender,
  formatVisualizationAdaptersMarkdown,
  readRenderGallery,
  resolveEffectiveVisualization,
  syncVisualizationExports,
  validateVisualizationBlock,
  visualizationStatus,
} from '../src/harness/visualization.ts';

const temps: string[] = [];
const track = (dir: string): string => {
  temps.push(join(dir, '..'));
  return dir;
};
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const fakeBlender = (dir: string): string => {
  const path = join(dir, 'fake-blender');
  writeFileSync(
    path,
    '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "Blender 5.3.1"; exit 0; fi\nif echo "$*" | grep -q "HWB_BLENDER_OK"; then echo "HWB_BLENDER_OK"; exit 0; fi\nexit 0\n',
    'utf8',
  );
  chmodSync(path, 0o755);
  return path;
};

const addCircuitVariant = (project: string, id: string, meta?: Record<string, unknown>): void => {
  mkdirSync(join(project, 'circuits'), { recursive: true });
  writeFileSync(
    join(project, `circuits/${id}.yaml`),
    stringifyYaml({
      name: id,
      ...(meta ? { meta } : {}),
      parts: {},
      nets: {},
    }),
  );
};

describe('Blender/Cycles visualization adapter', () => {
  it('publishes the independent visualization adapter matrix', () => {
    const md = formatVisualizationAdaptersMarkdown();
    expect(md).toContain('`none`');
    expect(md).toContain('`blender`');
    expect(md).toContain('headless');
  });

  it('validates the optional hwb.yaml visualization block and variant overrides', () => {
    expect(validateVisualizationBlock(undefined).issues).toEqual([]);
    const ok = validateVisualizationBlock({ adapter: 'blender', project_dir: 'visualization' });
    expect(ok.issues).toEqual([]);
    expect(ok.config.adapter).toBe('blender');
    const bad = validateVisualizationBlock({ adapter: 'octane', device: 'quantum', renderer: 'ray' });
    expect(bad.issues.map((i) => i.code)).toContain('HWB_VISUALIZATION_ADAPTER_INVALID');
    expect(bad.issues.map((i) => i.code)).toContain('HWB_VISUALIZATION_DEVICE_INVALID');
    expect(bad.issues.map((i) => i.code)).toContain('HWB_VISUALIZATION_RENDERER_INVALID');

    const project = track(makeTempProject({ name: 'viz-config', visualizationAdapter: 'blender' }));
    mkdirSync(join(project, 'circuits'), { recursive: true });
    writeFileSync(
      join(project, 'circuits/proto.yaml'),
      stringifyYaml({
        name: 'proto',
        meta: { visualization: { device: 'auto', renderer: 'eevee' } },
        parts: {},
        nets: {},
      }),
    );
    const resolved = resolveEffectiveVisualization(project, { variant: 'proto' });
    expect(resolved.adapter).toBe('blender');
    expect(resolved.project_dir).toBe('visualization');
    expect(resolved.device).toBe('auto');
    expect(resolved.renderer).toBe('eevee');
  });

  it('detects a headless Blender executable and runs the optional smoke probe', () => {
    const project = track(makeTempProject({ name: 'viz-detect' }));
    const exe = fakeBlender(project);
    const detection = detectBlender({ blenderPath: exe, smoke: true });
    expect(detection.found).toBe(true);
    expect(detection.version).toBe('5.3.1');
    expect(detection.source).toBe('configured');
    expect(detection.headlessSmoke?.ok).toBe(true);
    expect(typeof detectBlender({ blenderPath: '/definitely/not/blender' }).found).toBe('boolean');
  });

  it('syncs hashed renders, writes the visualization manifest, and validates/match-check hashes', () => {
    const project = track(makeTempProject({ name: 'viz-sync', visualizationAdapter: 'blender' }));
    addCircuitVariant(project, 'prototype-v4-single');
    const exe = fakeBlender(project);
    const hwbPath = join(project, 'hwb.yaml');
    const hwb = parseYaml(readFileSync(hwbPath, 'utf8')) as Record<string, unknown>;
    hwb.visualization = { ...(hwb.visualization as Record<string, unknown>), blender_path: exe };
    writeFileSync(hwbPath, stringifyYaml(hwb));

    const render = join(project, 'visualization/renders/hero.png');
    mkdirSync(join(render, '..'), { recursive: true });
    writeFileSync(render, 'fake-png-bytes');
    const res = syncVisualizationExports(project, {
      variant: 'prototype-v4-single',
      revision: 'viz-v1',
      files: [{ src: render, kind: 'hero' }],
    });
    expect(res.variant).toBe('prototype-v4-single');
    expect(res.unchanged).toBe(false);
    expect(res.files[0]?.path).toBe('visualization/versions/prototype-v4-single/viz-v1/hero.png');
    const manifest = parseYaml(readFileSync(join(project, 'visualization/manifest.yaml'), 'utf8')) as {
      variants: Record<string, { exports: Array<{ sha256: string; path: string }>; renders: Record<string, string> }>;
    };
    expect(manifest.variants['prototype-v4-single']?.renders.hero).toBe(res.files[0]?.path);
    expect(manifest.variants['prototype-v4-single']?.exports[0]?.sha256).toMatch(/^[0-9a-f]{64}$/);

    // Re-syncing identical content is idempotent and never appends duplicate manifest rows.
    const again = syncVisualizationExports(project, {
      variant: 'prototype-v4-single',
      revision: 'viz-v1',
      files: [{ src: render, kind: 'hero' }],
    });
    expect(again.unchanged).toBe(true);
    const manifestAfter = parseYaml(readFileSync(join(project, 'visualization/manifest.yaml'), 'utf8')) as {
      variants: Record<string, { exports: unknown[] }>;
    };
    expect(manifestAfter.variants['prototype-v4-single']?.exports).toHaveLength(1);

    // Reusing an existing revision with different content is rejected (immutable revisions).
    writeFileSync(render, 'different-png-bytes');
    expect(() =>
      syncVisualizationExports(project, {
        variant: 'prototype-v4-single',
        revision: 'viz-v1',
        files: [{ src: render, kind: 'hero' }],
      }),
    ).toThrow(/immutable/);

    const status = visualizationStatus(project, { variant: 'prototype-v4-single', smoke: true });
    expect(status.status).toBe('ready');
    expect(status.blender.version).toBe('5.3.1');
    expect(status.renders).toBe(1);

    // Corrupt the synced render: validate reports a hash mismatch error, status reports invalid.
    writeFileSync(join(project, res.files[0]!.path), 'tampered');
    const validation = validateProject(project);
    expect(
      validation.findings.some((f) => f.code === 'VISUALIZATION_EXPORT_HASH_MISMATCH' && f.severity === 'error'),
    ).toBe(true);
    expect(visualizationStatus(project, { variant: 'prototype-v4-single' }).status).toBe('invalid');
  });

  it('logs a sync, and not its dry run', async () => {
    const project = track(makeTempProject({ name: 'viz-log', visualizationAdapter: 'blender' }));
    addCircuitVariant(project, 'v1');
    const render = join(project, 'visualization/renders/hero.png');
    mkdirSync(join(render, '..'), { recursive: true });
    writeFileSync(render, 'fake-png-bytes');
    const sync = (dryRun: boolean) =>
      runOperation(
        'hwb_visualization_sync',
        { projectDir: project, variant: 'v1', revision: 'r1', files: [{ src: render, kind: 'hero' }], dryRun },
        { repoRoot: project, caller: 'mcp' },
      );
    const log = join(project, 'events/tool.jsonl');
    expect([(await sync(true)).ok, existsSync(log)]).toEqual([true, false]);
    expect((await sync(false)).ok).toBe(true);
    expect(readFileSync(log, 'utf8').trim().split('\n')).toHaveLength(1);
  });

  it('enforces variant association, duplicate guards and manifest integrity when syncing', () => {
    const project = track(makeTempProject({ name: 'viz-rules', visualizationAdapter: 'blender' }));
    const render = join(project, 'visualization/renders/hero.png');
    mkdirSync(join(render, '..'), { recursive: true });
    writeFileSync(render, 'fake-png-bytes');

    expect(() =>
      syncVisualizationExports(project, {
        variant: 'ghost',
        revision: 'viz-1',
        files: [{ src: render, kind: 'hero' }],
      }),
    ).toThrow(/Unknown visualization variant "ghost"/);
    expect(() =>
      syncVisualizationExports(project, {
        variant: '../escape',
        revision: 'viz-1',
        files: [{ src: render, kind: 'hero' }],
      }),
    ).toThrow(/simple slug/);

    addCircuitVariant(project, 'proto');
    expect(() =>
      syncVisualizationExports(project, {
        variant: 'proto',
        revision: 'viz-1',
        files: [
          { src: render, kind: 'hero' },
          { src: render, kind: 'hero', destName: 'copy.png' },
        ],
      }),
    ).toThrow(/Duplicate visualization kind/);
    expect(() =>
      syncVisualizationExports(project, {
        variant: 'proto',
        revision: 'viz-1',
        files: [
          { src: render, kind: 'hero', destName: 'same.png' },
          { src: render, kind: 'top', destName: 'same.png' },
        ],
      }),
    ).toThrow(/Duplicate visualization destName/);

    // Omitting --variant keeps renders explicitly project-wide (root scope, no variant folder).
    const rootScope = syncVisualizationExports(project, {
      revision: 'viz-root',
      files: [{ src: render, kind: 'hero' }],
    });
    expect(rootScope.variant).toBeNull();
    expect(rootScope.versionDir).toBe('visualization/versions/viz-root');

    // Unreadable manifests fail closed instead of being overwritten.
    const manifestPath = join(project, 'visualization/manifest.yaml');
    writeFileSync(manifestPath, 'variants: [broken\n');
    expect(() =>
      syncVisualizationExports(project, {
        variant: 'proto',
        revision: 'viz-2',
        files: [{ src: render, kind: 'hero' }],
      }),
    ).toThrow(/unreadable YAML/);
  });

  it('associates renders/drafts with variants and flags variant mismatches in validation', () => {
    const project = track(makeTempProject({ name: 'viz-assoc', visualizationAdapter: 'blender' }));
    addCircuitVariant(project, 'proto-a');
    addCircuitVariant(project, 'proto-b', { visualization: { output_dir: 'visualization/renders/proto-b-work' } });
    const sha = (text: string) => createHash('sha256').update(text).digest('hex');
    mkdirSync(join(project, 'visualization/versions/proto-a/viz-1'), { recursive: true });
    mkdirSync(join(project, 'visualization/renders/proto-b'), { recursive: true });
    mkdirSync(join(project, 'visualization/renders/proto-b-work'), { recursive: true });
    writeFileSync(join(project, 'visualization/versions/proto-a/viz-1/hero.png'), 'hero');
    writeFileSync(join(project, 'visualization/versions/proto-a/viz-1/legacy.png'), 'legacy');
    writeFileSync(join(project, 'visualization/versions/proto-a/viz-1/ghost.png'), 'ghost');
    writeFileSync(join(project, 'visualization/renders/proto-b/thumb.png'), 'thumb');
    writeFileSync(join(project, 'visualization/renders/proto-b-work/wip.png'), 'wip');
    writeFileSync(join(project, 'visualization/renders/shared.png'), 'shared');
    writeFileSync(
      join(project, 'visualization/manifest.yaml'),
      [
        'adapter: blender',
        'exports:',
        `  - { ts: 2026-12-21T15:00:00.000Z, kind: legacy, path: visualization/versions/proto-a/viz-1/legacy.png, sha256: "${sha('legacy')}", revision: viz-1 }`,
        'variants:',
        '  proto-a:',
        '    revision: viz-1',
        '    exports:',
        `      - { ts: 2026-12-21T15:01:00.000Z, kind: hero, path: visualization/versions/proto-a/viz-1/hero.png, sha256: "${sha('hero')}", revision: viz-1 }`,
        '  ghost:',
        '    revision: viz-1',
        '    exports:',
        `      - { ts: 2026-12-21T15:02:00.000Z, kind: ghost, path: visualization/versions/proto-a/viz-1/ghost.png, sha256: "${sha('ghost')}", revision: viz-1 }`,
        '',
      ].join('\n'),
    );

    const gallery = readRenderGallery(project, { variant: 'proto-a' });
    const variantByPath = Object.fromEntries(gallery.entries.map((entry) => [entry.path, entry.variant]));
    expect(variantByPath['visualization/versions/proto-a/viz-1/legacy.png']).toBe('proto-a');
    expect(variantByPath['visualization/versions/proto-a/viz-1/hero.png']).toBe('proto-a');
    expect(variantByPath['visualization/renders/proto-b/thumb.png']).toBe('proto-b');
    expect(variantByPath['visualization/renders/proto-b-work/wip.png']).toBe('proto-b');
    expect(variantByPath['visualization/renders/shared.png']).toBeNull();
    expect(gallery.warnings.some((warning) => warning.includes('root scope lives under versions/proto-a'))).toBe(true);
    expect(gallery.warnings.some((warning) => warning.includes('variants.ghost lives under versions/proto-a'))).toBe(
      true,
    );
    expect(gallery.warnings.some((warning) => warning.includes('no matching circuit variant'))).toBe(true);

    const codes = validateProject(project).findings.map((finding) => finding.code);
    expect(codes).toContain('VISUALIZATION_MANIFEST_UNKNOWN_VARIANT');
    expect(codes).toContain('VISUALIZATION_RENDER_VARIANT_MISMATCH');
  });

  it('rejects an invalid visualization adapter in hwb.yaml', () => {
    const project = track(makeTempProject({ name: 'viz-invalid' }));
    const hwbPath = join(project, 'hwb.yaml');
    const hwb = parseYaml(readFileSync(hwbPath, 'utf8')) as Record<string, unknown>;
    hwb.visualization = { adapter: 'maya' };
    writeFileSync(hwbPath, stringifyYaml(hwb));
    const findings: Finding[] = [];
    const manifest = validateManifest(project, findings);
    expect(manifest).not.toBeNull();
    expect(findings.some((f) => f.code === 'HWB_VISUALIZATION_ADAPTER_INVALID' && f.severity === 'error')).toBe(true);
  });
});
