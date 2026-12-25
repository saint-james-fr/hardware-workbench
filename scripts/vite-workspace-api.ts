import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { IndexHtmlTransformContext, Plugin } from 'vite';
import { discoverProjects, findProject } from '../src/harness/project-registry.js';
import type { ProjectSummary } from '../src/shared/project-types.js';
import { normalizeRelativePath, resolveInsideRoot } from '../src/harness/safe-path.js';
import {
  WorkspaceDataError,
  addDocComment,
  appendDecision,
  appendWorkspaceBenchEvent,
  editSpecDoc,
  readBenchWorkspace,
  readSpecWorkspace,
  statWorkspaceContent,
  readWorkspaceContent,
  readWorkspaceOverview,
  attachWorkspaceOrder,
  emitWorkspaceSchematic,
  deleteWorkspaceProject,
  createWorkspaceBomRevision,
  createWorkspaceVariant,
  updateWorkspaceProjectConfig,
  exportWorkspaceBom,
  importWorkspaceBom,
  readBomWorkspace,
  readWorkspaceNotes,
  readWorkspaceSettings,
  saveWorkspaceAsset,
  scaffoldWorkspaceProject,
  setDocLock,
  workspaceProjectRoots,
  writeWorkspaceNotes,
  writeWorkspaceSettings,
} from '../src/harness/workspace-data.js';
import { countPdfPages } from '../src/harness/pdf-pages.js';
import { detectWorkspaceTools } from '../src/harness/workspace-tools.js';
import { classifyEdaFile, launchEdaOpen, planEdaOpen, type EdaOpenPlan } from '../src/harness/workspace-open.js';
import { DirectoryListingError, listDirectories } from '../src/harness/workspace-fs.js';
import { isWorkspaceSurfacePath } from '../src/shared/urls.js';
import { defaultWorkspaceSettings } from '../src/shared/workspace-settings.js';
import type {
  CommentRequest,
  DecisionRequest,
  DocEditRequest,
  DocLockRequest,
  ScaffoldRequest,
  WorkspaceBenchEventInput,
} from '../src/shared/workspace-types.js';
import { etagMatches, injectTokenMeta, readJsonObject, sendJson as json, tokenMatches } from './http-util.ts';

/** Header carrying the per-dev-server workspace human-channel token (injected into /app/ HTML). */
export const WORKSPACE_TOKEN_HEADER = 'x-hwb-workspace-token';

export type WorkspaceApiOptions = {
  /** Override token for tests; production generates a fresh random token per dev server process. */
  humanToken?: string;
  /** Override how a local project folder is revealed (tests inject a spy). */
  reveal?: (absPath: string) => void;
  /** Override how an EDA/PCB file is launched in its desktop app (tests inject a spy). */
  launch?: (plan: EdaOpenPlan) => void | Promise<void>;
  /** Override the local workspace settings file (tests). */
  settingsPath?: string;
};

const revealInFinder = (absPath: string): void => {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
  const child = spawn(cmd, [absPath], { detached: true, stdio: 'ignore' });
  child.on('error', () => {
    /* the API still reports the path; the user can open it manually */
  });
  child.unref();
};

/** `POST /projects/:id/<action>` endpoints that hand the body to one harness command. */
const PROJECT_COMMANDS: Record<
  string,
  (project: ProjectSummary, body: Record<string, unknown>, options: { actor?: string }) => unknown
> = {
  'bom-revision': (project, body, options) => createWorkspaceBomRevision(project.dir, body, options),
  variants: (project, body, options) => createWorkspaceVariant(project.dir, body, options),
  config: (project, body, options) => updateWorkspaceProjectConfig(project.dir, body, options),
  'bom-export': (project, body, options) => exportWorkspaceBom(project.dir, body, options),
  'schematic-emit': (project, body, options) => emitWorkspaceSchematic(project, body, options),
  'bom-import': (project, body, options) => importWorkspaceBom(project.dir, body, options),
  'order-attach': (project, body, options) => attachWorkspaceOrder(project.dir, body, options),
};

/** Dev-only workspace API (`/api/workspace/*`): reads + token-protected human-channel writes. */
export const workspaceApi = (root: string, options: WorkspaceApiOptions = {}): Plugin => {
  const humanToken = options.humanToken ?? randomBytes(32).toString('hex');
  const reveal = options.reveal ?? revealInFinder;
  const launch = options.launch ?? ((plan: EdaOpenPlan) => launchEdaOpen(plan));
  const settingsOptions = options.settingsPath ? { settingsPath: options.settingsPath } : {};
  /** Human author name + options for workspace writes (configured in workspace settings). */
  const writeOptions = (): { actor?: string } => {
    const actor = readWorkspaceSettings(root, settingsOptions).authorName;
    return actor ? { actor } : {};
  };

  const requireWorkspaceToken = (req: IncomingMessage, res: ServerResponse): boolean => {
    if (tokenMatches(humanToken, req.headers[WORKSPACE_TOKEN_HEADER])) return true;
    json(res, 403, {
      error: 'Workspace token required for mutations — reload the /app/ page to get a fresh one',
      code: 'WORKSPACE_TOKEN_REQUIRED',
    });
    return false;
  };

  /** Token, then JSON body; answers the request itself and returns null when either is missing. */
  const authorizedBody = async (req: IncomingMessage, res: ServerResponse): Promise<Record<string, unknown> | null> => {
    if (!requireWorkspaceToken(req, res)) return null;
    const body = await readJsonObject(req);
    if (body === null) json(res, 400, { error: 'Invalid JSON body', code: 'INVALID_JSON' });
    return body;
  };

  return {
    name: 'hardware-workspace-api',
    // Tokens belong to a running server; a build must not bake one into dist/.
    apply: 'serve',
    transformIndexHtml(html: string, ctx: IndexHtmlTransformContext): string {
      const pathname = (ctx.path ?? '').split('?')[0] ?? '';
      const filename = (ctx.filename ?? '').replaceAll('\\', '/');
      if (!isWorkspaceSurfacePath(pathname) && !filename.endsWith('/app/index.html')) return html;
      return injectTokenMeta(html, 'hwb-workspace-token', humanToken);
    },
    configureServer(server) {
      // Warm local toolchain detection off the request path so the first Settings/New project
      // visit does not wait for process probes/spawns.
      if (!process.env.VITEST) {
        const warm = setTimeout(() => {
          try {
            const settings = readWorkspaceSettings(root, settingsOptions);
            const effectiveRoots = workspaceProjectRoots(root, settingsOptions);
            detectWorkspaceTools(settings.tools, { searchRoots: effectiveRoots });
            // Warm project discovery + caches off the request path as well.
            discoverProjects(effectiveRoots, root);
          } catch {
            /* detection stays best-effort */
          }
        }, 0);
        warm.unref?.();
      }
      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url ?? '';
        const url = new URL(rawUrl, 'http://local');
        if (!url.pathname.startsWith('/api/workspace')) return next();

        try {
          const method = req.method ?? 'GET';

          if (url.pathname === '/api/workspace/fs') {
            if (method !== 'GET') {
              json(res, 405, { error: 'Method not allowed' });
              return;
            }
            if (!requireWorkspaceToken(req, res)) return;
            try {
              json(res, 200, listDirectories(url.searchParams.get('path')));
            } catch (error) {
              if (error instanceof DirectoryListingError) {
                json(res, 400, { error: error.message, code: error.code });
                return;
              }
              throw error;
            }
            return;
          }

          if (url.pathname === '/api/workspace/settings') {
            if (method === 'GET') {
              const envRaw = process.env.HWB_PROJECT_ROOTS ?? process.env.HWB_PROJECTS;
              const settings = readWorkspaceSettings(root, settingsOptions);
              const effectiveRoots = workspaceProjectRoots(root, settingsOptions);
              json(res, 200, {
                settings,
                defaults: defaultWorkspaceSettings(),
                envOverride: Boolean(envRaw && envRaw.trim()),
                effectiveRoots,
                toolsStatus: detectWorkspaceTools(settings.tools, { searchRoots: effectiveRoots }),
              });
              return;
            }
            if (method === 'PUT') {
              const body = await authorizedBody(req, res);
              if (!body) return;
              const settings = writeWorkspaceSettings(root, body, settingsOptions);
              const envRaw = process.env.HWB_PROJECT_ROOTS ?? process.env.HWB_PROJECTS;
              const effectiveRoots = workspaceProjectRoots(root, settingsOptions);
              json(res, 200, {
                settings,
                toolsStatus: detectWorkspaceTools(settings.tools, { searchRoots: effectiveRoots }),
                envOverride: Boolean(envRaw && envRaw.trim()),
                effectiveRoots,
              });
              return;
            }
            json(res, 405, { error: 'Method not allowed' });
            return;
          }

          if (url.pathname === '/api/workspace/scaffold') {
            if (method !== 'POST') {
              json(res, 405, { error: 'Method not allowed' });
              return;
            }
            const body = await authorizedBody(req, res);
            if (!body) return;
            const result = scaffoldWorkspaceProject(body as unknown as ScaffoldRequest, {
              roots: workspaceProjectRoots(root, settingsOptions),
              repoRoot: root,
              settings: readWorkspaceSettings(root, settingsOptions),
            });
            json(res, 200, result);
            return;
          }

          const projectMatch =
            /^\/api\/workspace\/projects\/([\w.-]+)(?:\/(overview|spec|bench|bom|bom-revision|bom-export|bom-import|variants|schematic-emit|order-attach|comments|doc-lock|decisions|config|content|pdf-info|reveal|open|notes|assets))?$/.exec(
              url.pathname,
            );
          if (!projectMatch) {
            json(res, 404, { error: 'Not found' });
            return;
          }
          const projectId = projectMatch[1]!;
          const action = projectMatch[2] ?? null;

          const loadProject = () => {
            const roots = workspaceProjectRoots(root, settingsOptions);
            const project = findProject(roots, projectId, root);
            if (!project) {
              json(res, 404, { error: `No project \`${projectId}\` in ${roots.join(', ')}` });
              return null;
            }
            return project;
          };
          const mutation = async () => {
            const body = await authorizedBody(req, res);
            const project = body && loadProject();
            return body && project ? { body, project } : null;
          };
          /** Validated `eda/`/`pcb/` path from the body; answers the request and returns null when refused. */
          const edaPath = (project: ProjectSummary, body: Record<string, unknown>) => {
            const rel = normalizeRelativePath(typeof body.path === 'string' ? body.path.trim() : '');
            if (!/^(eda|pcb)(\/|$)/.test(rel)) {
              json(res, 400, { error: 'Only EDA/PCB project paths can be revealed or opened' });
              return null;
            }
            const abs = resolveInsideRoot(project.dir, rel);
            if (!existsSync(abs)) {
              json(res, 404, { error: `Not found: ${rel}` });
              return null;
            }
            return { rel, real: realpathSync(abs) };
          };

          if (action === 'reveal' && method === 'POST') {
            const request = await mutation();
            if (!request) return;
            const { project, body } = request;
            const found = edaPath(project, body);
            if (!found) return;
            const { rel, real } = found;
            const target = statSync(real).isDirectory() ? real : path.dirname(real);
            try {
              reveal(target);
            } catch (error) {
              json(res, 500, {
                error: error instanceof Error ? error.message : 'Could not reveal folder',
              });
              return;
            }
            json(res, 200, { ok: true, path: rel });
            return;
          }

          if (action === 'open' && method === 'POST') {
            const request = await mutation();
            if (!request) return;
            const { project, body } = request;
            const found = edaPath(project, body);
            if (!found) return;
            const { rel, real } = found;
            if (classifyEdaFile(rel) === null) {
              json(res, 400, { error: `Unsupported EDA file type: ${rel}` });
              return;
            }
            if (!statSync(real).isFile()) {
              json(res, 400, { error: 'Path is not a file' });
              return;
            }
            try {
              const plan = planEdaOpen({
                relPath: rel,
                absPath: real,
                projectDir: realpathSync(project.dir),
                settings: readWorkspaceSettings(root, settingsOptions),
              });
              await launch(plan);
              json(res, 200, { ok: true, path: rel, opened: plan.targetRelPath, app: plan.appName });
            } catch (error) {
              json(res, 500, {
                error: error instanceof Error ? error.message : 'Could not open file in EDA app',
              });
            }
            return;
          }

          if (action === 'content' && method === 'GET') {
            const project = loadProject();
            if (!project) return;
            const rel = url.searchParams.get('path');
            if (!rel) {
              json(res, 400, { error: 'Missing path query' });
              return;
            }
            const meta = statWorkspaceContent(project.dir, rel);
            res.setHeader('Cache-Control', 'private, no-cache');
            res.setHeader('ETag', meta.etag);
            res.setHeader('Last-Modified', meta.lastModified);
            if (etagMatches(req.headers['if-none-match'], meta.etag)) {
              res.statusCode = 304;
              res.end();
              return;
            }
            const data = readFileSync(meta.realPath);
            res.statusCode = 200;
            res.setHeader('Content-Type', meta.contentType);
            res.setHeader('Content-Length', String(data.byteLength));
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.end(data);
            return;
          }

          if (action === 'pdf-info' && method === 'GET') {
            const project = loadProject();
            if (!project) return;
            const rel = url.searchParams.get('path');
            if (!rel) {
              json(res, 400, { error: 'Missing path query' });
              return;
            }
            const file = readWorkspaceContent(project.dir, rel);
            if (file.contentType !== 'application/pdf') {
              json(res, 400, { error: 'Path is not a PDF' });
              return;
            }
            json(res, 200, { path: rel, pages: countPdfPages(file.data) });
            return;
          }

          if (action === 'notes' && method === 'GET') {
            const project = loadProject();
            if (!project) return;
            json(res, 200, readWorkspaceNotes(project.dir));
            return;
          }

          if (action === 'assets' && method === 'POST') {
            const request = await mutation();
            if (!request) return;
            const { project, body } = request;
            const asset = saveWorkspaceAsset(project.dir, projectId, { dataUrl: body.dataUrl });
            json(res, 200, { asset });
            return;
          }

          // --- read endpoints (public) ---
          if (
            method === 'GET' &&
            (action === 'overview' || action === 'spec' || action === 'bench' || action === 'bom')
          ) {
            const project = loadProject();
            if (!project) return;
            if (action === 'overview') {
              json(
                res,
                200,
                readWorkspaceOverview(project, root, {
                  variantId: url.searchParams.get('variant'),
                }),
              );
            } else if (action === 'spec') {
              json(res, 200, readSpecWorkspace(project));
            } else if (action === 'bom') {
              json(
                res,
                200,
                readBomWorkspace(project, {
                  revision: url.searchParams.get('revision'),
                  variant: url.searchParams.get('variant'),
                }),
              );
            } else {
              json(res, 200, readBenchWorkspace(project, { variant: url.searchParams.get('variant') }));
            }
            return;
          }

          // --- mutation endpoints (human token) ---
          if (method === 'POST' && action !== null && Object.hasOwn(PROJECT_COMMANDS, action)) {
            const request = await mutation();
            if (!request) return;
            json(res, 200, PROJECT_COMMANDS[action]!(request.project, request.body, writeOptions()));
            return;
          }

          if (action === 'spec' && method === 'PUT') {
            const request = await mutation();
            if (!request) return;
            const { project, body } = request;
            const pathQuery = url.searchParams.get('path') ?? (typeof body.path === 'string' ? body.path : null);
            if (!pathQuery) {
              json(res, 400, { error: 'Missing path query' });
              return;
            }
            const input: DocEditRequest = {
              path: pathQuery,
              content: body.content as string,
              ...(typeof body.summary === 'string' ? { summary: body.summary } : {}),
            };
            const doc = editSpecDoc(project.dir, input, writeOptions());
            json(res, 200, { doc });
            return;
          }

          if (action === 'comments' && method === 'POST') {
            const request = await mutation();
            if (!request) return;
            const { project, body } = request;
            const input: CommentRequest = {
              doc: body.doc as string,
              body: body.body as string,
              ...(typeof body.quote === 'string' ? { quote: body.quote } : {}),
              ...(typeof body.parent === 'string' ? { parent: body.parent } : {}),
              ...(Array.isArray(body.images) ? { images: body.images as string[] } : {}),
            };
            const comment = addDocComment(project.dir, input, writeOptions());
            json(res, 200, { comment });
            return;
          }

          if (action === 'doc-lock' && method === 'PUT') {
            const request = await mutation();
            if (!request) return;
            const { project, body } = request;
            const pathQuery = url.searchParams.get('path') ?? (typeof body.path === 'string' ? body.path : null);
            if (!pathQuery) {
              json(res, 400, { error: 'Missing path query' });
              return;
            }
            const input: DocLockRequest = {
              locked: body.locked as boolean,
              ...(typeof body.note === 'string' ? { note: body.note } : {}),
            };
            const result = setDocLock(project.dir, pathQuery, input, writeOptions());
            json(res, 200, result);
            return;
          }

          if (action === 'decisions' && method === 'POST') {
            const request = await mutation();
            if (!request) return;
            const { project, body } = request;
            if (body.scene !== undefined && typeof body.scene !== 'number') {
              json(res, 400, { error: '`scene` must be an integer 1..7' });
              return;
            }
            const input: DecisionRequest = {
              topic: body.topic as string,
              decision: body.decision as string,
              ...(body.rejected !== undefined ? { rejected: body.rejected as string[] } : {}),
              ...(body.refs !== undefined ? { refs: body.refs as string[] } : {}),
              ...(typeof body.scene === 'number' ? { scene: body.scene } : {}),
              ...(typeof body.supersedes === 'string' ? { supersedes: body.supersedes } : {}),
              ...(typeof body.note === 'string' ? { note: body.note } : {}),
            };
            const decision = appendDecision(project.dir, input, writeOptions());
            json(res, 200, { decision });
            return;
          }

          if (action === 'bench' && method === 'POST') {
            const request = await mutation();
            if (!request) return;
            const { project, body } = request;
            const event = appendWorkspaceBenchEvent(
              project.dir,
              body as unknown as WorkspaceBenchEventInput,
              writeOptions(),
            );
            json(res, 200, { event });
            return;
          }

          if (action === 'notes' && method === 'PUT') {
            const request = await mutation();
            if (!request) return;
            const { project, body } = request;
            const notes = writeWorkspaceNotes(
              project.dir,
              {
                content: body.content as string,
                ...(typeof body.summary === 'string' ? { summary: body.summary } : {}),
              },
              writeOptions(),
            );
            json(res, 200, notes);
            return;
          }

          if (action === null) {
            if (method === 'DELETE') {
              if (!requireWorkspaceToken(req, res)) return;
              const project = loadProject();
              if (!project) return;
              const result = deleteWorkspaceProject(project, { roots: workspaceProjectRoots(root, settingsOptions) });
              json(res, 200, result);
              return;
            }
            json(res, 404, { error: 'Not found' });
            return;
          }
          json(res, 405, { error: 'Method not allowed' });
        } catch (error) {
          if (error instanceof WorkspaceDataError) {
            json(res, error.status, { error: error.message, code: error.code });
            return;
          }
          json(res, 400, { error: error instanceof Error ? error.message : String(error) });
        }
      });
    },
  };
};
