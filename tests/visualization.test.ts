import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { makeTempProject, validateManifest, validateProject, type Finding } from '../src/harness/project.ts';
import {
  detectBlender,
  formatVisualizationAdaptersMarkdown,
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
    expect(res.files[0]?.path).toBe('visualization/versions/prototype-v4-single/viz-v1/hero.png');
    const manifest = parseYaml(readFileSync(join(project, 'visualization/manifest.yaml'), 'utf8')) as {
      variants: Record<string, { exports: Array<{ sha256: string; path: string }>; renders: Record<string, string> }>;
    };
    expect(manifest.variants['prototype-v4-single']?.renders.hero).toBe(res.files[0]?.path);
    expect(manifest.variants['prototype-v4-single']?.exports[0]?.sha256).toMatch(/^[0-9a-f]{64}$/);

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
