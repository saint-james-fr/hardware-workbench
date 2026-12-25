import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createHwbServer } from '../scripts/serve';
import { createProject } from '../src/harness/project';

const ROOT = join(import.meta.dirname, '..');
const WORKSPACE_TOKEN = 'workspace-test-token';
const HUMAN_TOKEN = 'human-test-token';
const DESK_TOKEN = 'desk-test-token';

/** What a build used to leave in the HTML; the live server must replace it or every write gets a 403. */
const STALE_META = '<meta name="hwb-workspace-token" content="stale" /><meta name="hwb-desk-token" content="stale" />';

const temps: string[] = [];
const originalEnv = {
  HWB_PROJECT_ROOTS: process.env.HWB_PROJECT_ROOTS,
  HWB_PROJECTS: process.env.HWB_PROJECTS,
  HWB_CONFIG_DIR: process.env.HWB_CONFIG_DIR,
};

const restoreEnv = (): void => {
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
};

afterEach(() => {
  restoreEnv();
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const makeDist = (): { dir: string } => {
  const dir = mkdtempSync(join(tmpdir(), 'hwb-dist-'));
  temps.push(dir);
  for (const surface of ['app', 'desk']) {
    mkdirSync(join(dir, surface), { recursive: true });
    writeFileSync(
      join(dir, surface, 'index.html'),
      `<!doctype html><html><head><title>${surface}</title>${surface === 'app' ? STALE_META : ''}</head><body>${surface}</body></html>`,
    );
  }
  mkdirSync(join(dir, 'assets'), { recursive: true });
  writeFileSync(join(dir, 'assets/app.js'), 'console.log("hwb");\n');
  return { dir };
};

describe('standalone production server', () => {
  it('serves built surfaces with tokens, static assets, APIs and HWB_CONFIG_DIR', async () => {
    const base = mkdtempSync(join(tmpdir(), 'hwb-serve-'));
    temps.push(base);
    const projectsRoot = join(base, 'projects');
    const configDir = join(base, 'config');
    mkdirSync(projectsRoot, { recursive: true });
    createProject(join(projectsRoot, 'demo-project'), { name: 'demo-project' });
    process.env.HWB_PROJECT_ROOTS = projectsRoot;
    delete process.env.HWB_PROJECTS;
    process.env.HWB_CONFIG_DIR = configDir;

    const dist = makeDist();
    const server = createHwbServer({
      root: ROOT,
      distDir: dist.dir,
      workspaceOptions: { humanToken: WORKSPACE_TOKEN },
      projectOptions: { humanToken: HUMAN_TOKEN },
      deskOptions: { token: DESK_TOKEN },
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    const close = (): Promise<void> =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });

    try {
      const health = await fetch(`${baseUrl}/healthz`);
      expect(health.status).toBe(200);
      await expect(health.json()).resolves.toMatchObject({ ok: true });

      const rootRedirect = await fetch(`${baseUrl}/`, { redirect: 'manual' });
      expect(rootRedirect.status).toBe(302);
      expect(rootRedirect.headers.get('location')).toBe('/app/');

      const workspace = await fetch(`${baseUrl}/app/`);
      expect(workspace.status).toBe(200);
      expect(workspace.headers.get('content-type')).toContain('text/html');
      const workspaceHtml = await workspace.text();
      expect(workspaceHtml).toContain(`<meta name="hwb-workspace-token" content="${WORKSPACE_TOKEN}" />`);
      expect(workspaceHtml).toContain(`<meta name="hwb-desk-token" content="${DESK_TOKEN}" />`);
      expect(workspaceHtml).not.toContain('hwb-human-token');
      expect(workspaceHtml).not.toContain('stale');

      const desk = await fetch(`${baseUrl}/desk/`);
      const deskHtml = await desk.text();
      expect(deskHtml).toContain(`<meta name="hwb-human-token" content="${HUMAN_TOKEN}" />`);
      expect(deskHtml).toContain(`<meta name="hwb-desk-token" content="${DESK_TOKEN}" />`);
      expect(deskHtml).not.toContain('hwb-workspace-token');

      const asset = await fetch(`${baseUrl}/assets/app.js`);
      expect(asset.status).toBe(200);
      expect(asset.headers.get('content-type')).toContain('javascript');
      expect(asset.headers.get('cache-control')).toContain('immutable');
      expect(await asset.text()).toContain('console.log');

      const settings = await fetch(`${baseUrl}/api/workspace/settings`);
      expect(settings.status).toBe(200);
      const settingsBody = (await settings.json()) as { effectiveRoots?: string[]; envOverride?: boolean };
      expect(settingsBody.effectiveRoots).toEqual([projectsRoot]);
      expect(settingsBody.envOverride).toBe(true);

      const projects = await fetch(`${baseUrl}/api/projects`);
      expect(projects.status).toBe(200);
      const projectsBody = (await projects.json()) as { items?: Array<{ id: string }> };
      expect(projectsBody.items?.map((item) => item.id)).toContain('demo-project');

      const circuits = await fetch(`${baseUrl}/api/circuits`);
      expect(circuits.status).toBe(200);
      const circuitsBody = (await circuits.json()) as { items?: unknown[] };
      expect(Array.isArray(circuitsBody.items)).toBe(true);

      const denied = await fetch(`${baseUrl}/api/workspace/settings`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ authorName: 'Docker Test' }),
      });
      expect(denied.status).toBe(403);

      const saved = await fetch(`${baseUrl}/api/workspace/settings`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'x-hwb-workspace-token': WORKSPACE_TOKEN },
        body: JSON.stringify({ authorName: 'Docker Test' }),
      });
      expect(saved.status, await saved.clone().text()).toBe(200);
      const settingsFile = join(configDir, 'workspace-settings.json');
      expect(existsSync(settingsFile)).toBe(true);
      expect(JSON.parse(readFileSync(settingsFile, 'utf8'))).toMatchObject({ authorName: 'Docker Test' });

      const missing = await fetch(`${baseUrl}/does-not-exist`);
      expect(missing.status).toBe(404);
      const missingApi = await fetch(`${baseUrl}/api/nope`);
      expect(missingApi.status).toBe(404);
      await expect(missingApi.json()).resolves.toMatchObject({ error: 'Not found' });
    } finally {
      await close();
    }
  }, 30_000);
});
