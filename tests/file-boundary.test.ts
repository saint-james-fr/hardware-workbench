// What may be read and written through a project, from the browser and from an agent.

import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createHwbServer } from '../scripts/serve';
import { runBredbordAudit } from '../src/harness/audit';
import { runOperation } from '../src/harness/operations/index';
import { createProject, validateProject } from '../src/harness/project';
import { findProject } from '../src/harness/project-registry';
import { appendSessionEvent } from '../src/harness/tool-log';
import { syncVisualizationExports, visualizationStatus } from '../src/harness/visualization';
import {
  editSpecDoc,
  scaffoldWorkspaceProject,
  updateWorkspaceProjectConfig,
  writeWorkspaceSettings,
} from '../src/harness/workspace-data';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const clean of cleanups.splice(0)) clean();
});

const tempRoot = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'hwb-boundary-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const CIRCUIT = 'name: V1\nparts: {}\nnets: {}\n';
const project = (root = tempRoot(), folder = 'pedal', name = 'pedal'): string => {
  const dir = join(root, folder);
  createProject(dir, { name });
  writeFileSync(join(dir, 'circuits/v1.yaml'), CIRCUIT);
  return dir;
};

const agent = (name: string, input: Record<string, unknown>) =>
  (async () => runOperation(name, input, { repoRoot: join(import.meta.dirname, '..'), caller: 'mcp' }))();

describe('where an agent can write', () => {
  const withRenderFolder = (dir: string, folder: string): string => {
    writeFileSync(
      join(dir, 'circuits/v1.yaml'),
      `${CIRCUIT}meta:\n  visualization: { adapter: blender, project_dir: ${folder} }\n`,
    );
    const render = join(dir, 'hero.png');
    writeFileSync(render, 'png');
    return render;
  };

  it.each(['locks', '../victim', '/tmp/hwb-never', './locks'])('refuses to sync renders into %s', (folder) => {
    const dir = project();
    const src = withRenderFolder(dir, folder);
    expect(() =>
      syncVisualizationExports(dir, {
        variant: 'v1',
        revision: 'r1',
        files: [{ src, kind: 'hero', destName: 'u9.yaml' }],
      }),
    ).toThrow(/project_dir/);
    expect(existsSync(join(dir, 'locks/manifest.yaml'))).toBe(false);
    expect(existsSync(join(dir, '../victim'))).toBe(false);
  });

  it('reports a render folder of hwb.yaml that is not allowed', () => {
    const dir = project();
    writeFileSync(
      join(dir, 'hwb.yaml'),
      `${readFileSync(join(dir, 'hwb.yaml'), 'utf8')}\nvisualization: { adapter: blender, project_dir: ../x }\n`,
    );
    expect(validateProject(dir).findings.map((f) => f.ref)).toContain('hwb.yaml#visualization.project_dir');
  });

  it('keeps a desk layout whatever way the path is spelled', async () => {
    const dir = project();
    const pinned = `${CIRCUIT}placement:\n  R1: { from: 1a, to: 5a }\nmeta: { layout: desk }\n`;
    writeFileSync(join(dir, 'circuits/v1.yaml'), pinned);
    const outcome = await agent('hwb_project_file_write', {
      projectDir: dir,
      path: '././circuits/v1.yaml',
      content: CIRCUIT,
    });
    expect(outcome.ok).toBe(false);
    expect(readFileSync(join(dir, 'circuits/v1.yaml'), 'utf8')).toBe(pinned);
  });

  it('does not write through a link, also when its target is missing', async () => {
    const dir = project();
    const outside = tempRoot();
    writeFileSync(join(dir, 'locks/u7.yaml'), 'ref: U7\nstatus: draft\n');
    symlinkSync('../locks/u7.yaml', join(dir, 'circuits/link.yaml'));
    symlinkSync(join(outside, 'new.yaml'), join(dir, 'circuits/dangling.yaml'));
    for (const path of ['circuits/link.yaml', 'circuits/dangling.yaml']) {
      const outcome = await agent('hwb_project_file_write', { projectDir: dir, path, content: CIRCUIT });
      expect(outcome.ok).toBe(false);
    }
    expect(readFileSync(join(dir, 'locks/u7.yaml'), 'utf8')).toContain('U7');
    expect(existsSync(join(outside, 'new.yaml'))).toBe(false);

    rmSync(join(dir, 'events/session.jsonl'), { force: true });
    symlinkSync(join(outside, 'session.jsonl'), join(dir, 'events/session.jsonl'));
    expect(() => appendSessionEvent(dir, { kind: 'note', body: 'x' })).toThrow(/symlink/);
    expect(existsSync(join(outside, 'session.jsonl'))).toBe(false);
  });

  it('does not report a render sync as done after the manifest could not be written', () => {
    const dir = project();
    const src = withRenderFolder(dir, 'visualization');
    const sync = (revision: string) =>
      syncVisualizationExports(dir, { variant: 'v1', revision, files: [{ src, kind: 'hero' }] });
    sync('r1');
    const manifest = join(dir, 'visualization/manifest.yaml');
    const before = readFileSync(manifest, 'utf8');
    chmodSync(manifest, 0o444);
    expect(() => sync('r2')).toThrow(/EACCES/);
    expect(() => sync('r2')).toThrow();
    expect(readFileSync(manifest, 'utf8')).toBe(before);
  });

  it('reports a render row that points outside the project', () => {
    const dir = project();
    const src = withRenderFolder(dir, 'visualization');
    writeFileSync(
      join(dir, 'hwb.yaml'),
      `${readFileSync(join(dir, 'hwb.yaml'), 'utf8')}\nvisualization: { adapter: blender }\n`,
    );
    syncVisualizationExports(dir, { variant: 'v1', revision: 'r1', files: [{ src, kind: 'hero' }] });
    const manifest = join(dir, 'visualization/manifest.yaml');
    writeFileSync(join(dir, '../secret.png'), 'png');
    writeFileSync(
      manifest,
      readFileSync(manifest, 'utf8').replaceAll('visualization/versions/v1/r1/hero.png', '../secret.png'),
    );
    const code = 'VISUALIZATION_EXPORT_OUTSIDE_PROJECT';
    expect(validateProject(dir).findings.map((f) => f.code)).toContain(code);
    expect(visualizationStatus(dir, { variant: 'v1' }).findings.map((f) => f.code)).toContain(code);
  });
});

describe('project folders', () => {
  it('refuses an id that two folders share, and names both', () => {
    const root = tempRoot();
    const first = project(root, 'pedal');
    const copy = project(root, 'pedal-old');
    expect(() => findProject([root], 'pedal')).toThrow(new RegExp(`${first}.*${copy}`));
    expect(() => scaffoldWorkspaceProject({ dir: 'zz-new', name: 'pedal' }, { roots: [root] })).toThrow(
      /already exists/,
    );
    expect(existsSync(join(root, 'zz-new'))).toBe(false);
  });

  it.each(['group/deep', '.hidden'])('refuses a new project in %s, where it would never be listed', (dir) => {
    const root = tempRoot();
    expect(() => scaffoldWorkspaceProject({ dir, name: 'deep' }, { roots: [root] })).toThrow(
      /directly in a project root/,
    );
    expect(existsSync(join(root, dir))).toBe(false);
  });

  it('checks a .yml circuit like a .yaml one', () => {
    const dir = project();
    writeFileSync(join(dir, 'circuits/v2.yml'), 'parts: [\n');
    expect(validateProject(dir).findings.map((f) => `${f.code} ${f.ref}`)).toContain(
      'CIRCUIT_YAML_PARSE circuits/v2.yml',
    );
  });

  it('says once, as information, that a variant has no desk', () => {
    const dir = project();
    writeFileSync(join(dir, 'circuits/v1.yaml'), `${CIRCUIT}meta: { layout: netlist }\n`);
    const { findings } = runBredbordAudit(dir, { variant: 'v1', write: false }).report;
    expect(findings.filter((f) => f.code === 'DESK_BREDBORD_SKIPPED').map((f) => f.severity)).toEqual(['info']);
  });
});

describe('saves that must not lose anything', () => {
  it('refuses to save settings over a file it cannot read', () => {
    const settingsPath = join(tempRoot(), 'workspace-settings.json');
    const broken = '{ "projectRoots": ["/a"], }';
    writeFileSync(settingsPath, broken);
    expect(() => writeWorkspaceSettings('/', { authorName: 'A' }, { settingsPath })).toThrow(/nothing was saved/);
    expect(readFileSync(settingsPath, 'utf8')).toBe(broken);
  });

  it('changes neither file when half of a configuration is wrong', () => {
    const dir = project();
    const before = readFileSync(join(dir, 'hwb.yaml'), 'utf8');
    expect(() =>
      updateWorkspaceProjectConfig(dir, { project: { buildMedium: 'pcb' }, variant: { id: 'v1', deskMode: 'nope' } }),
    ).toThrow(/deskMode/);
    expect(readFileSync(join(dir, 'hwb.yaml'), 'utf8')).toBe(before);
  });

  it('does not edit a document while the list of frozen ones cannot be read', () => {
    const dir = project();
    writeFileSync(join(dir, 'spec/goals.md'), 'frozen');
    writeFileSync(join(dir, 'doc-locks.json'), '<<<<<<< HEAD\n{}');
    expect(() => editSpecDoc(dir, { path: 'spec/goals.md', content: 'new' })).toThrow();
    expect(readFileSync(join(dir, 'spec/goals.md'), 'utf8')).toBe('frozen');
  });
});

describe('over HTTP', () => {
  const serve = async (root: string): Promise<string> => {
    const saved = process.env.HWB_PROJECT_ROOTS;
    process.env.HWB_PROJECT_ROOTS = root;
    const server = createHwbServer({ root, distDir: join(root, 'dist') });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    cleanups.push(() => {
      server.closeAllConnections();
      server.close();
      if (saved === undefined) delete process.env.HWB_PROJECT_ROOTS;
      else process.env.HWB_PROJECT_ROOTS = saved;
    });
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };

  it('serves project files by both URLs under the same rules, and an SVG without its scripts', async () => {
    const dir = project();
    mkdirSync(join(dir, 'reports'), { recursive: true });
    writeFileSync(join(dir, 'reports/a b.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>');
    const outside = tempRoot();
    writeFileSync(join(outside, 'secret.md'), 'secret');
    symlinkSync(join(outside, 'secret.md'), join(dir, 'spec/link.md'));
    const base = await serve(join(dir, '..'));
    for (const prefix of ['/api/projects/pedal/content', '/api/workspace/projects/pedal/content']) {
      const svg = await fetch(`${base}${prefix}?path=${encodeURIComponent('reports/a b.svg')}`);
      expect(svg.status).toBe(200);
      expect(svg.headers.get('content-security-policy')).toMatch(/default-src 'none'.*sandbox/);
      expect((await fetch(`${base}${prefix}?path=spec/link.md`)).status).toBe(400);
    }
  });

  it('refuses a lock without the token before it reads the body', async () => {
    const dir = project();
    writeFileSync(join(dir, 'locks/u1.yaml'), 'ref: U1\nmpn: X\nstatus: draft\n');
    const base = await serve(join(dir, '..'));
    const endless = new ReadableStream({
      start: (controller) => controller.enqueue(new TextEncoder().encode('{')),
    });
    const res = await fetch(`${base}/api/projects/pedal/lock?path=locks/u1.yaml`, {
      method: 'PUT',
      body: endless,
      duplex: 'half',
      signal: AbortSignal.timeout(3000),
    } as RequestInit);
    expect(res.status).toBe(403);
  });
});
