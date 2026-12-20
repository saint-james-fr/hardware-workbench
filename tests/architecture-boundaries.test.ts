import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..');
const SRC = join(ROOT, 'src');

type ImportEdge = {
  from: string;
  to: string;
  typeOnly: boolean;
};

const listTsFiles = (dir: string): string[] => {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const abs = join(dir, entry);
    if (statSync(abs).isDirectory()) out.push(...listTsFiles(abs));
    else if (entry.endsWith('.ts')) out.push(abs);
  }
  return out;
};

const resolveImport = (fromFile: string, spec: string, files: Set<string>): string | null => {
  if (!spec.startsWith('.')) return null;
  const base = resolve(dirname(fromFile), spec);
  const candidates = [base, `${base}.ts`, join(base, 'index.ts')];
  return candidates.find((candidate) => files.has(candidate)) ?? null;
};

const collectEdges = (files: string[], mode: 'all' | 'runtime'): ImportEdge[] => {
  const fileSet = new Set(files);
  const edges: ImportEdge[] = [];
  const pattern = /^(?:import|export)\s+(type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/gm;
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(pattern)) {
      const typeOnly = match[1] !== undefined;
      if (mode === 'runtime' && typeOnly) continue;
      const resolved = resolveImport(file, match[2]!, fileSet);
      if (resolved) edges.push({ from: relative(SRC, file), to: relative(SRC, resolved), typeOnly });
    }
  }
  return edges;
};

const importsFrom = (edges: ImportEdge[], prefix: string, forbidden: string[]): string[] =>
  edges
    .filter((edge) => edge.from.startsWith(prefix))
    .filter((edge) => forbidden.some((dep) => edge.to.startsWith(dep)))
    .map((edge) => `${edge.from} -> ${edge.to}`);

const runtimeCycles = (edges: ImportEdge[]): string[] => {
  const graph = new Map<string, string[]>();
  for (const edge of edges) {
    if (edge.typeOnly) continue;
    const list = graph.get(edge.from) ?? [];
    list.push(edge.to);
    graph.set(edge.from, list);
  }
  const cycles = new Set<string>();
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const walk = (node: string, path: string[]): void => {
    if (visiting.has(node)) {
      const index = path.indexOf(node);
      cycles.add([...path.slice(index), node].join(' -> '));
      return;
    }
    if (visited.has(node)) return;
    visiting.add(node);
    for (const next of graph.get(node) ?? []) walk(next, [...path, node]);
    visiting.delete(node);
    visited.add(node);
  };
  for (const node of graph.keys()) walk(node, []);
  return [...cycles];
};

describe('architecture dependency rules', () => {
  const files = listTsFiles(SRC);
  const allEdges = collectEdges(files, 'all');
  const runtimeEdges = collectEdges(files, 'runtime');

  it('keeps compile isolated from Three.js, UI, app, harness and workspace layers', () => {
    expect(importsFrom(allEdges, 'engine/compile/', ['view/', 'ui/', 'app/', 'harness/', 'workspace/'])).toEqual([]);
    const threeImports = allEdges.filter(
      (edge) => edge.from.startsWith('engine/') && (edge.to.startsWith('view/') || edge.to.startsWith('ui/')),
    );
    expect(threeImports).toEqual([]);
  });

  it('keeps harness Node-safe: no ui/view/app/workspace imports', () => {
    expect(importsFrom(allEdges, 'harness/', ['ui/', 'view/', 'app/', 'workspace/'])).toEqual([]);
  });

  it('keeps shared helpers pure: no ui/view/app/harness/workspace imports', () => {
    expect(importsFrom(allEdges, 'shared/', ['ui/', 'view/', 'app/', 'harness/', 'workspace/'])).toEqual([]);
  });

  it('has no runtime circular imports', () => {
    expect(runtimeCycles(runtimeEdges)).toEqual([]);
  });
});
