// Dev-only desk persistence API (`/api/desk/:project/:variant…`): the desk autosaves the variant's
// YAML layout + sidecar here, reads its version history, restores and names versions, and listens
// for changes made by anyone else (an agent editing the file, another open desk) over SSE.

import { randomBytes } from 'node:crypto';
import { watch, type FSWatcher } from 'node:fs';
import path from 'node:path';
import type { ServerResponse } from 'node:http';
import type { IndexHtmlTransformContext, Plugin } from 'vite';
import { findProject } from '../src/harness/project-registry.js';
import {
  DeskStateError,
  labelVersion,
  listVersions,
  listVersionsFor,
  readDeskState,
  readVersion,
  restoreVersion,
  saveDeskState,
  syncExternal,
  variantFiles,
} from '../src/harness/desk-state.js';
import { readWorkspaceSettings, workspaceProjectRoots } from '../src/harness/workspace-data.js';
import { isDeskSurfacePath, isWorkspaceSurfacePath } from '../src/shared/urls.js';
import { DESK_TOKEN_META, type DeskEvent } from '../src/shared/desk-types.js';
import type { CircuitDoc } from '../src/engine/circuit.js';
import { errorStatus, injectTokenMeta, readBody, sendJson as json, tokenMatches } from './http-util.ts';

/** Header carrying the per-dev-server desk token (lower-case: Node header names). */
export const DESK_TOKEN_HEADER = 'x-hwb-desk-token';

export type DeskApiOptions = { token?: string; roots?: () => string[] };

type Channel = { clients: Set<ServerResponse>; watcher: FSWatcher | null; timer: NodeJS.Timeout | null };

export const deskApi = (root: string, options: DeskApiOptions = {}): Plugin => {
  const token = options.token ?? randomBytes(32).toString('hex');
  const roots = options.roots ?? (() => workspaceProjectRoots(root));
  const channels = new Map<string, Channel>();
  const retention = () => {
    const settings = readWorkspaceSettings(root);
    return {
      maxVersions: settings.retention.deskHistoryMaxVersions,
      maxAgeDays: settings.retention.deskHistoryMaxAgeDays,
    };
  };

  const broadcast = (key: string, event: DeskEvent): void => {
    const channel = channels.get(key);
    if (!channel) return;
    const line = `data: ${JSON.stringify(event)}\n\n`;
    for (const client of channel.clients) client.write(line);
  };

  return {
    name: 'hardware-desk-api',
    // Tokens belong to a running server; a build must not bake one into dist/.
    apply: 'serve',
    transformIndexHtml(html: string, ctx: IndexHtmlTransformContext): string {
      const pathname = (ctx.path ?? '').split('?')[0] ?? '';
      const filename = (ctx.filename ?? '').replaceAll('\\', '/');
      const surface =
        isDeskSurfacePath(pathname) ||
        isWorkspaceSurfacePath(pathname) ||
        filename.endsWith('/desk/index.html') ||
        filename.endsWith('/app/index.html');
      if (!surface) return html;
      return injectTokenMeta(html, DESK_TOKEN_META, token);
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? '', 'http://local');
        if (!url.pathname.startsWith('/api/desk/')) return next();
        const m =
          /^\/api\/desk\/([\w.-]+)\/([\w.-]+)(?:\/(events|versions)(?:\/([\w-]+)(?:\/(restore|label))?)?)?$/.exec(
            url.pathname,
          );
        if (!m) return json(res, 404, { error: 'Not found' });
        const [, projectId, variantId, section, versionId, versionAction] = m as unknown as [
          string,
          string,
          string,
          string | undefined,
          string | undefined,
          string | undefined,
        ];
        const method = req.method ?? 'GET';
        try {
          const project = findProject(roots(), projectId, root);
          if (!project) return json(res, 404, { error: `No project \`${projectId}\`` });
          const variant = project.variants.find((v) => v.id === variantId);
          if (!variant) return json(res, 404, { error: `No variant \`${variantId}\` in ${projectId}` });
          const key = `${project.dir}\0${variant.id}`;
          const files = variantFiles(project.dir, variant.id, variant.path);
          const requireToken = (): boolean => {
            if (tokenMatches(token, req.headers[DESK_TOKEN_HEADER])) return true;
            json(res, 403, {
              error: 'Desk token required — reload the desk page to get a fresh one',
              code: 'DESK_TOKEN_REQUIRED',
            });
            return false;
          };
          const body = async (): Promise<Record<string, unknown>> => {
            const text = await readBody(req);
            try {
              const parsed: unknown = JSON.parse(text || '{}');
              return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
            } catch {
              throw new DeskStateError(400, 'INVALID_JSON', 'Invalid JSON body');
            }
          };

          if (section === undefined) {
            if (method === 'GET')
              return json(res, 200, readDeskState(project.dir, variant.id, variant.path, { retention: retention() }));
            if (method === 'PUT') {
              if (!requireToken()) return;
              const b = await body();
              if (
                typeof b.yaml !== 'string' ||
                typeof b.baseHash !== 'string' ||
                typeof b.doc !== 'object' ||
                b.doc === null
              )
                return json(res, 400, { error: 'yaml, doc and baseHash are required' });
              const result = saveDeskState(project.dir, variant.id, variant.path, {
                yaml: b.yaml,
                doc: b.doc as CircuitDoc,
                baseHash: b.baseHash,
                allowIntent: b.allowIntent === true,
                ...(typeof b.clientId === 'string' ? { clientId: b.clientId } : {}),
                retention: retention(),
              });
              broadcast(key, {
                type: 'changed',
                yamlHash: result.yamlHash,
                version: result.version,
                ...(typeof b.clientId === 'string' ? { clientId: b.clientId } : {}),
              });
              return json(res, 200, result);
            }
            return json(res, 405, { error: 'Method not allowed' });
          }

          if (section === 'events') {
            res.statusCode = 200;
            res.setHeader('Content-Type', 'text/event-stream');
            res.setHeader('Cache-Control', 'no-cache');
            res.setHeader('Connection', 'keep-alive');
            res.write(': hwb desk events\n\n');
            let channel = channels.get(key);
            if (!channel) {
              channel = { clients: new Set(), watcher: null, timer: null };
              channels.set(key, channel);
              const ch = channel;
              const name = path.basename(files.yamlAbs);
              try {
                ch.watcher = watch(path.dirname(files.yamlAbs), (_event, filename) => {
                  if (filename !== null && filename !== name) return;
                  if (ch.timer) clearTimeout(ch.timer);
                  ch.timer = setTimeout(() => {
                    try {
                      // Already in History (a commit or a restore from the CLI): still news to the open desks,
                      // and the desk that saved it itself knows it by its hashes.
                      const version =
                        syncExternal(files, { retention: retention() }) ?? listVersionsFor(files).at(-1) ?? null;
                      if (version) broadcast(key, { type: 'changed', yamlHash: version.yamlHash, version });
                    } catch {
                      /* a half-written file: the next event catches it */
                    }
                  }, 200);
                });
              } catch {
                ch.watcher = null;
              }
            }
            channel.clients.add(res);
            const beat = setInterval(() => res.write(': beat\n\n'), 25_000);
            req.on('close', () => {
              clearInterval(beat);
              const ch = channels.get(key);
              if (!ch) return;
              ch.clients.delete(res);
              if (ch.clients.size === 0) {
                ch.watcher?.close();
                if (ch.timer) clearTimeout(ch.timer);
                channels.delete(key);
              }
            });
            return;
          }

          // versions
          if (versionId === undefined) {
            if (method !== 'GET') return json(res, 405, { error: 'Method not allowed' });
            return json(res, 200, {
              versions: listVersions(project.dir, variant.id, variant.path, { retention: retention() }),
            });
          }
          if (versionAction === undefined) {
            if (method !== 'GET') return json(res, 405, { error: 'Method not allowed' });
            return json(res, 200, readVersion(project.dir, variant.id, variant.path, versionId));
          }
          if (versionAction === 'restore' && method === 'POST') {
            if (!requireToken()) return;
            const b = await body();
            const result = restoreVersion(project.dir, variant.id, variant.path, versionId, { retention: retention() });
            broadcast(key, {
              type: 'changed',
              yamlHash: result.yamlHash,
              version: result.version,
              ...(typeof b.clientId === 'string' ? { clientId: b.clientId } : {}),
            });
            return json(res, 200, result);
          }
          if (versionAction === 'label' && method === 'PUT') {
            if (!requireToken()) return;
            const b = await body();
            const version = labelVersion(project.dir, variant.id, variant.path, versionId, String(b.label ?? ''));
            return json(res, 200, { version });
          }
          return json(res, 405, { error: 'Method not allowed' });
        } catch (error) {
          if (error instanceof DeskStateError)
            return json(res, error.status, { error: error.message, code: error.code, ...error.details });
          return json(res, errorStatus(error, 400), { error: error instanceof Error ? error.message : String(error) });
        }
      });
    },
  };
};
