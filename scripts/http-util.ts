// Request/response helpers shared by the dev-server API plugins (`vite-*-api.ts`).

import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isRecord } from '../src/shared/guards.ts';

export const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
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
