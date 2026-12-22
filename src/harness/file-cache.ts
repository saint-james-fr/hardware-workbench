// Tiny stat-keyed file read/parse caches for the workspace read models.
// Files stay the source of truth: every hit validates size + mtimeNs + ctimeNs first.

import { readFileSync, statSync } from 'node:fs';
import { parse as parseYaml } from 'yaml';

const CACHE_LIMIT = 1024;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const fileStamp = (file: string): string | null => {
  try {
    const stat = statSync(file, { bigint: true });
    return `${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
  } catch {
    return null;
  }
};

type Cached<T> = { stamp: string; value: T };

const remember = <T>(cache: Map<string, Cached<T>>, key: string, entry: Cached<T>): T => {
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
  cache.set(key, entry);
  return entry.value;
};

const textCache = new Map<string, Cached<string>>();
const yamlCache = new Map<string, Cached<Record<string, unknown> | null>>();
const jsonlCache = new Map<string, Cached<Record<string, unknown>[]>>();

/** Read a UTF-8 file, reusing the parsed result while its stat stamp is unchanged. */
export const readCachedText = (file: string): string | null => {
  const stamp = fileStamp(file);
  if (stamp === null) return null;
  const cached = textCache.get(file);
  if (cached !== undefined && cached.stamp === stamp) return cached.value;
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  return remember(textCache, file, { stamp, value: text });
};

/** Parse a YAML mapping file (object root only), cached by stat stamp. */
export const readCachedYamlObject = (file: string): Record<string, unknown> | null => {
  const stamp = fileStamp(file);
  if (stamp === null) return null;
  const cached = yamlCache.get(file);
  if (cached !== undefined && cached.stamp === stamp) return cached.value;
  let value: Record<string, unknown> | null = null;
  const text = readCachedText(file);
  if (text !== null) {
    try {
      const parsed: unknown = parseYaml(text);
      if (isRecord(parsed)) value = parsed;
    } catch {
      value = null;
    }
  }
  return remember(yamlCache, file, { stamp, value });
};

/** Parse a JSONL stream, skipping malformed lines, cached by stat stamp. */
export const readCachedJsonl = (file: string): Record<string, unknown>[] => {
  const stamp = fileStamp(file);
  if (stamp === null) return [];
  const cached = jsonlCache.get(file);
  if (cached !== undefined && cached.stamp === stamp) return cached.value;
  const text = readCachedText(file);
  const records: Record<string, unknown>[] = [];
  if (text !== null) {
    for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (isRecord(parsed)) records.push(parsed);
      } catch {
        /* tolerate malformed lines; validation reports them separately */
      }
    }
  }
  return remember(jsonlCache, file, { stamp, value: records });
};
