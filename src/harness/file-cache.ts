// Tiny stat-keyed file read/parse caches for the workspace read models.
// Files stay the source of truth: every hit validates size + mtimeNs + ctimeNs first.
// Parsed values are shared between callers: `structuredClone` one before editing it.

import { readFileSync, statSync } from 'node:fs';
import { parse as parseYaml } from 'yaml';
import { isRecord } from '../shared/guards';

const CACHE_LIMIT = 1024;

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

/** A reader that runs `read` again only when the file's stat stamp changed; `missing` is for a file that isn't there. */
const cachedReader = <T>(missing: () => T, read: (file: string) => T): ((file: string) => T) => {
  const cache = new Map<string, Cached<T>>();
  return (file) => {
    const stamp = fileStamp(file);
    if (stamp === null) return missing();
    const cached = cache.get(file);
    if (cached !== undefined && cached.stamp === stamp) return cached.value;
    return remember(cache, file, { stamp, value: read(file) });
  };
};

/** Read a UTF-8 file, reusing the text while its stat stamp is unchanged. */
export const readCachedText = cachedReader<string | null>(
  () => null,
  (file) => {
    try {
      return readFileSync(file, 'utf8');
    } catch {
      return null;
    }
  },
);

/** Parse a YAML mapping file (object root only), cached by stat stamp. */
export const readCachedYamlObject = cachedReader<Record<string, unknown> | null>(
  () => null,
  (file) => {
    try {
      const parsed: unknown = parseYaml(readFileSync(file, 'utf8'));
      return isRecord(parsed) ? parsed : null;
    } catch {
      return null;
    }
  },
);

/** Parse a JSONL stream, skipping malformed lines (validation reports them), cached by stat stamp. */
export const readCachedJsonl = cachedReader<Record<string, unknown>[]>(
  () => [],
  (file) => {
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      return [];
    }
    const records: Record<string, unknown>[] = [];
    for (const line of text.split(/\r\n?|\n/)) {
      if (!line.trim()) continue;
      try {
        const parsed: unknown = JSON.parse(line);
        if (isRecord(parsed)) records.push(parsed);
      } catch {
        /* skipped */
      }
    }
    return records;
  },
);
