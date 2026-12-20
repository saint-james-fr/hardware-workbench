#!/usr/bin/env node
/**
 * Standalone production server for Hardware Workbench (container / local serve).
 *
 * Serves the built `dist/` surfaces plus the same `/api/workspace`, `/api/projects`,
 * `/api/desk`, `/api/workspaces`, `/api/circuits` middleware and per-server human-channel tokens
 * that the Vite dev server uses. No Vite dev server or HMR is involved.
 */
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { agentOutApi } from './vite-agent-out-api.ts';
import { circuitsLibraryApi } from './vite-circuits-api.ts';
import { deskApi } from './vite-desk-api.ts';
import { projectApi } from './vite-project-api.ts';
import { surfaceRouting } from './vite-surface-routing.ts';
import { workspaceApi } from './vite-workspace-api.ts';

type Middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => unknown;
type HtmlTransform = (html: string, ctx: { path: string; filename: string }) => string;

export type HwbServerOptions = {
  /** Repository/app root (defaults to this checkout / image /app). */
  root?: string;
  /** Built Vite output directory (defaults to HWB_DIST_DIR or `<root>/dist`). */
  distDir?: string;
  workspaceOptions?: Parameters<typeof workspaceApi>[1];
  projectOptions?: Parameters<typeof projectApi>[1];
  deskOptions?: Parameters<typeof deskApi>[1];
};

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.yaml': 'text/yaml; charset=utf-8',
  '.yml': 'text/yaml; charset=utf-8',
  '.uf2': 'application/octet-stream',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
};

const json = (res: ServerResponse, status: number, body: unknown): void => {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
};

const handleError = (error: unknown, res: ServerResponse): void => {
  if (res.headersSent) {
    res.end();
    return;
  }
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[hwb serve] request failed: ${message}`);
  json(res, 500, { error: message });
};

const collectPluginRuntime = (
  root: string,
  options: HwbServerOptions,
): { middlewares: Middleware[]; htmlTransforms: HtmlTransform[] } => {
  const plugins: Plugin[] = [
    surfaceRouting(),
    agentOutApi(root),
    circuitsLibraryApi(root),
    projectApi(root, options.projectOptions ?? {}),
    workspaceApi(root, options.workspaceOptions ?? {}),
    deskApi(root, options.deskOptions ?? {}),
  ];
  const middlewares: Middleware[] = [];
  const htmlTransforms: HtmlTransform[] = [];
  for (const plugin of plugins) {
    const transform = plugin.transformIndexHtml as unknown;
    if (typeof transform === 'function') {
      htmlTransforms.push(transform as HtmlTransform);
    } else if (
      transform !== null &&
      typeof transform === 'object' &&
      'handler' in transform &&
      typeof (transform as { handler?: unknown }).handler === 'function'
    ) {
      htmlTransforms.push((transform as { handler: HtmlTransform }).handler);
    }
    const configure = plugin.configureServer as unknown;
    const handler =
      typeof configure === 'function'
        ? configure
        : configure !== null &&
            typeof configure === 'object' &&
            'handler' in configure &&
            typeof (configure as { handler?: unknown }).handler === 'function'
          ? (configure as { handler: (...args: unknown[]) => unknown }).handler
          : null;
    if (handler !== null) {
      handler.call(plugin, {
        middlewares: {
          use(fn: unknown) {
            if (typeof fn === 'function') middlewares.push(fn as Middleware);
          },
        },
      });
    }
  }
  return { middlewares, htmlTransforms };
};

const staticHandler = (distDir: string, htmlTransforms: HtmlTransform[]): Middleware => {
  const distRoot = path.resolve(distDir);
  const distPrefix = distRoot.endsWith(path.sep) ? distRoot : `${distRoot}${path.sep}`;
  return (req, res, next) => {
    const method = (req.method ?? 'GET').toUpperCase();
    const url = new URL(req.url ?? '/', 'http://local');
    let pathname: string;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      json(res, 400, { error: 'Invalid URL encoding' });
      return;
    }
    if (method !== 'GET' && method !== 'HEAD') {
      if (pathname.startsWith('/api/')) {
        json(res, 405, { error: 'Method not allowed' });
      } else {
        next();
      }
      return;
    }
    if (pathname.includes('\0') || pathname.split('/').includes('..')) {
      json(res, 400, { error: 'Invalid path' });
      return;
    }
    if (!existsSync(distRoot)) {
      res.statusCode = 503;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('Hardware Workbench production build not found. Run `npm run build` (expected dist/).');
      return;
    }

    const rel = pathname.replace(/^\/+/, '');
    let target = path.resolve(distRoot, rel.endsWith('/') || rel === '' ? `${rel}index.html` : rel);
    if (target !== distRoot && !target.startsWith(distPrefix)) {
      json(res, 400, { error: 'Invalid path' });
      return;
    }
    if (existsSync(target) && statSync(target).isDirectory()) {
      if (!pathname.endsWith('/')) {
        res.statusCode = 308;
        res.setHeader('Location', `${pathname}/${url.search}`);
        res.end();
        return;
      }
      target = path.join(target, 'index.html');
    }
    if (!existsSync(target) || !statSync(target).isFile()) {
      if (pathname.startsWith('/api/')) json(res, 404, { error: 'Not found' });
      else {
        res.statusCode = 404;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end('Not found');
      }
      return;
    }

    const stat = statSync(target);
    const ext = path.extname(target).toLowerCase();
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (ext === '.html') {
      let html = readFileSync(target, 'utf8');
      for (const transform of htmlTransforms) html = transform(html, { path: pathname, filename: target });
      const body = Buffer.from(html, 'utf8');
      res.statusCode = 200;
      res.setHeader('Content-Type', CONTENT_TYPES['.html']!);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Length', String(body.byteLength));
      if (method === 'HEAD') res.end();
      else res.end(body);
      return;
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', CONTENT_TYPES[ext] ?? 'application/octet-stream');
    res.setHeader('Content-Length', String(stat.size));
    if (pathname.startsWith('/assets/')) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else if (pathname.startsWith('/pico/') || pathname.startsWith('/circuits/')) {
      res.setHeader('Cache-Control', 'public, max-age=3600');
    } else {
      res.setHeader('Cache-Control', 'no-cache');
    }
    if (method === 'HEAD') {
      res.end();
      return;
    }
    createReadStream(target)
      .on('error', (error) => handleError(error, res))
      .pipe(res);
  };
};

/** Create the production HTTP server (does not listen until the caller calls `server.listen`). */
export const createHwbServer = (options: HwbServerOptions = {}): Server => {
  const root = options.root ? path.resolve(options.root) : ROOT;
  const distDir = options.distDir
    ? path.resolve(options.distDir)
    : path.resolve(process.env.HWB_DIST_DIR?.trim() || path.join(root, 'dist'));
  const { middlewares, htmlTransforms } = collectPluginRuntime(root, options);
  const stack: Middleware[] = [
    (req, res, next) => {
      const pathname = (req.url ?? '').split('?')[0];
      if (pathname !== '/healthz') return next();
      const method = (req.method ?? 'GET').toUpperCase();
      if (method !== 'GET' && method !== 'HEAD') {
        json(res, 405, { error: 'Method not allowed' });
        return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(method === 'HEAD' ? undefined : JSON.stringify({ ok: true, name: 'hardware-workbench' }));
    },
    ...middlewares,
    staticHandler(distDir, htmlTransforms),
  ];

  return createServer((req, res) => {
    let index = 0;
    const run = (): void => {
      if (res.writableEnded || res.destroyed) return;
      const middleware = stack[index++];
      if (middleware === undefined) {
        json(res, 404, { error: 'Not found' });
        return;
      }
      try {
        const result = middleware(req, res, run);
        if (result !== null && typeof result === 'object' && 'then' in result) {
          Promise.resolve(result).catch((error) => handleError(error, res));
        }
      } catch (error) {
        handleError(error, res);
      }
    };
    run();
  });
};

const parsePort = (raw: string | undefined): number => {
  if (raw === undefined || raw.trim() === '') return 5173;
  const port = Number(raw);
  return Number.isInteger(port) && port >= 0 && port <= 65535 ? port : 5173;
};

const isMain =
  process.argv[1] !== undefined &&
  (() => {
    try {
      return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
    } catch {
      return false;
    }
  })();

if (isMain) {
  const host = process.env.HOST?.trim() || '127.0.0.1';
  const port = parsePort(process.env.PORT ?? process.env.HWB_PORT);
  const root = ROOT;
  const distDir = path.resolve(process.env.HWB_DIST_DIR?.trim() || path.join(root, 'dist'));
  if (!existsSync(distDir)) {
    console.warn(`[hwb serve] warning: ${distDir} not found — run \`npm run build\` first`);
  }
  const server = createHwbServer({ root, distDir });
  server.on('error', (error) => {
    console.error(`[hwb serve] ${error.message}`);
    process.exit(1);
  });
  server.listen(port, host, () => {
    const address = server.address();
    const actualPort = typeof address === 'object' && address !== null ? address.port : port;
    const displayHost = host === '0.0.0.0' || host === '::' ? 'localhost' : host;
    console.log(`Hardware Workbench serving ${distDir} on http://${displayHost}:${actualPort}`);
    if (process.env.HWB_CONFIG_DIR) console.log(`Settings directory: ${process.env.HWB_CONFIG_DIR}`);
    if (process.env.HWB_PROJECT_ROOTS) console.log(`Project roots: ${process.env.HWB_PROJECT_ROOTS}`);
  });
  const shutdown = (signal: string): void => {
    console.log(`[hwb serve] ${signal} — shutting down`);
    server.close(() => process.exit(0));
    setTimeout(() => {
      server.closeAllConnections();
      process.exit(0);
    }, 5000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}
