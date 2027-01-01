import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Circuit } from '../../src/engine/compile/layout/types';
import { NetlistError } from '../../src/engine/compile/intent/errors';
import { loadNetlist } from '../../src/engine/compile/intent/load';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');

export type LibraryEntry = {
  slug: string;
  path: string;
  circuit: Circuit | null;
  error: string | null;
};

const circuitsDir = join(ROOT, 'circuits');

/** Manifest for File → Circuit library; not a netlist. */
const SKIP_NETLIST = new Set(['library.yaml']);

export const loadLibraryFromDisk = (): LibraryEntry[] => {
  const files = readdirSync(circuitsDir).filter((f) => f.endsWith('.yaml') && !SKIP_NETLIST.has(f));
  return files
    .map((file): LibraryEntry => {
      const path = join(circuitsDir, file);
      const slug = file.replace(/\.yaml$/, '');
      try {
        return { slug, path, circuit: loadNetlist(readFileSync(path, 'utf8')), error: null };
      } catch (error) {
        return {
          slug,
          path,
          circuit: null,
          error: error instanceof NetlistError ? error.message : String(error),
        };
      }
    })
    .sort((a, b) => a.slug.localeCompare(b.slug));
};

export const entryBySlug = (slug: string, library: LibraryEntry[]): LibraryEntry => {
  const found = library.find((e) => e.slug === slug);
  if (found === undefined) throw new Error(`Circuit inconnu : ${slug}`);
  return found;
};
