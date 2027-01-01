import { existsSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Every circuit of a project as a sorted `circuits/…` path: `.yaml` and `.yml`, subfolders included,
 * without `library.yaml` and hidden files. `circuitsDir` is for a project that names another folder.
 */
export const listCircuitFiles = (projectDir: string, circuitsDir = 'circuits'): string[] => {
  const dir = join(projectDir, circuitsDir);
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(
      (entry) => !entry.isDirectory() && /\.ya?ml$/i.test(entry.name) && !/^(\..*|library\.ya?ml)$/i.test(entry.name),
    )
    .map((entry) => `${circuitsDir}/${relative(dir, join(entry.parentPath, entry.name)).replaceAll('\\', '/')}`)
    .sort();
};

/** `circuits/sub/foo.yaml` → `sub/foo`. */
export const circuitFileId = (rel: string): string => rel.replace(/^circuits\//, '').replace(/\.ya?ml$/i, '');

/** Ids of the circuits directly under `circuits/`: the ones a BOM, a render or a report can belong to. */
export const listCircuitVariants = (projectDir: string): string[] => [
  ...new Set(
    listCircuitFiles(projectDir)
      .map(circuitFileId)
      .filter((id) => !id.includes('/')),
  ),
];
