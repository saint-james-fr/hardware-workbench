// Request/response helpers shared by the dev-server API plugins (`vite-*-api.ts`).

import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { statWorkspaceContent } from '../src/harness/workspace-data.js';
import { isRecord } from '../src/shared/guards.ts';

/** One order upload holds several files of up to 25 MB, each a third larger as base64. */
const MAX_BODY_BYTES = 256 * 1024 * 1024;

export class BodyTooLargeError extends Error {
  readonly status = 413;
}

export const readBody = (req: IncomingMessage, maxBytes: number = MAX_BODY_BYTES): Promise<string> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    req.on('data', (chunk: Buffer) => {
      bytes += chunk.byteLength;
      if (bytes <= maxBytes) chunks.push(chunk);
      else {
        // Read on without keeping anything: the answer only arrives once the request is over.
        chunks.length = 0;
        reject(new BodyTooLargeError(`The request is larger than ${Math.round(maxBytes / 1024 / 1024)} MB`));
      }
    });
    req.on('end', () => {
      if (bytes <= maxBytes) resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });

/** The request body as a JSON object; `null` when it is malformed or not an object. */
export const readJsonObject = async (req: IncomingMessage): Promise<Record<string, unknown> | null> => {
  const text = await readBody(req);
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

export const sendJson = (res: ServerResponse, status: number, body: unknown): void => {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
};

/** Constant-time comparison of a per-server token with the header the page sent back. */
export const tokenMatches = (expected: string, actual: string | string[] | undefined): boolean => {
  const candidate = Array.isArray(actual) ? actual[0] : actual;
  if (typeof candidate !== 'string' || candidate.length === 0) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(candidate, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
};

/**
 * Expose a per-server token to the served page as `<meta name="…">`. The page reads the first match,
 * so a token left in the HTML by an older build is replaced, not joined.
 */
export const injectTokenMeta = (source: string, name: string, token: string): string => {
  const html = source.replace(new RegExp(`\\s*<meta name="${name}"[^>]*>`, 'g'), '');
  const meta = `<meta name="${name}" content="${token}" />`;
  return html.includes('</head>') ? html.replace('</head>', `    ${meta}\n  </head>`) : `${meta}\n${html}`;
};

export const etagMatches = (header: string | string[] | undefined, etag: string): boolean => {
  const raw = Array.isArray(header) ? header.join(',') : header;
  if (typeof raw !== 'string' || raw.trim().length === 0) return false;
  return raw.split(',').some((part) => {
    const value = part.trim();
    return value === '*' || value === etag || value === `W/${etag}`;
  });
};

/** Status of an error that knows its own (a refused request, a body that is too large), else `fallback`. */
export const errorStatus = (error: unknown, fallback: number): number =>
  error instanceof Error && 'status' in error && typeof error.status === 'number' ? error.status : fallback;

/** An SVG opened as a page could run scripts with the rights of the app: allow its drawing and nothing else. */
const SVG_POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; sandbox";

/** Answer with a file of a project, or 304 when the browser has it. */
export const sendProjectFile = (req: IncomingMessage, res: ServerResponse, projectDir: string, rel: string): void => {
  const meta = statWorkspaceContent(projectDir, rel);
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
  if (meta.contentType.startsWith('image/svg')) res.setHeader('Content-Security-Policy', SVG_POLICY);
  res.end(data);
};
