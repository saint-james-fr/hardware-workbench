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
  const candidates = [base, `${base}.ts`, base.replace(/\.js$/, '.ts'), join(base, 'index.ts')];
  return candidates.find((candidate) => files.has(candidate)) ?? null;
};

const collectEdges = (files: string[], mode: 'all' | 'runtime'): ImportEdge[] => {
  const fileSet = new Set(files);
  const edges: ImportEdge[] = [];
  const pattern = /^(?:import|export)\s+(type\s+)?(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm;
  const dynamicPattern = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(pattern)) {
      const typeOnly = match[1] !== undefined;
      if (mode === 'runtime' && typeOnly) continue;
      const resolved = resolveImport(file, match[2]!, fileSet);
      if (resolved) edges.push({ from: relative(ROOT, file), to: relative(ROOT, resolved), typeOnly });
    }
    for (const match of text.matchAll(dynamicPattern)) {
      const resolved = resolveImport(file, match[1]!, fileSet);
      if (resolved) edges.push({ from: relative(ROOT, file), to: relative(ROOT, resolved), typeOnly: false });
    }
  }
  return edges;
};

const importsFrom = (edges: ImportEdge[], prefix: string, forbidden: string[]): string[] =>
  edges
    .filter((edge) => edge.from.startsWith(prefix))
    .filter((edge) => forbidden.some((dep) => edge.to.startsWith(dep)))
    .map((edge) => `${edge.from} -> ${edge.to}`);

const findCycles = (edges: ImportEdge[]): string[] => {
  const graph = new Map<string, string[]>();
  for (const edge of edges) {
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
  const files = [...listTsFiles(SRC), ...listTsFiles(join(ROOT, 'scripts'))];
  const allEdges = collectEdges(files, 'all');

  it('keeps compile isolated from Three.js, UI, app, harness and workspace layers', () => {
    expect(
      importsFrom(allEdges, 'src/engine/compile/', [
        'src/view/',
        'src/ui/',
        'src/app/',
        'src/harness/',
        'src/workspace/',
      ]),
    ).toEqual([]);
  });

  it('keeps all engine code free of presentation/app/harness layers', () => {
    expect(
      importsFrom(allEdges, 'src/engine/', ['src/view/', 'src/ui/', 'src/app/', 'src/harness/', 'src/workspace/']),
    ).toEqual([]);
  });

  it('keeps Three.js out of engine, harness and shared', () => {
    const nodeSafe = files.filter((file) => /^src\/(engine|harness|shared)\//.test(relative(ROOT, file)));
    expect(nodeSafe.length).toBeGreaterThan(50);
    expect(
      nodeSafe
        .filter((file) => /['"]three(\/[^'"]*)?['"]/.test(readFileSync(file, 'utf8')))
        .map((file) => relative(ROOT, file)),
    ).toEqual([]);
  });

  it('follows imports written with and without an extension', () => {
    const fromPipeline = allEdges.filter((edge) => edge.from === 'src/engine/compile/pipeline.ts');
    expect(fromPipeline.map((edge) => edge.to)).toContain('src/engine/compile/lvs/placement.ts');
  });

  it('keeps harness Node-safe: no ui/view/app/workspace imports', () => {
    expect(importsFrom(allEdges, 'src/harness/', ['src/ui/', 'src/view/', 'src/app/', 'src/workspace/'])).toEqual([]);
  });

  it('keeps shared helpers pure: no ui/view/app/harness/workspace imports', () => {
    expect(
      importsFrom(allEdges, 'src/shared/', ['src/ui/', 'src/view/', 'src/app/', 'src/harness/', 'src/workspace/']),
    ).toEqual([]);
  });

  it('keeps workspace pages out of view/app/harness and ui out of harness/workspace', () => {
    expect(importsFrom(allEdges, 'src/workspace/', ['src/view/', 'src/app/', 'src/harness/'])).toEqual([]);
    expect(importsFrom(allEdges, 'src/ui/', ['src/harness/', 'src/workspace/'])).toEqual([]);
  });

  it('keeps app and scripts within their adapter layers', () => {
    expect(importsFrom(allEdges, 'src/app/', ['src/harness/', 'src/workspace/'])).toEqual([]);
    expect(importsFrom(allEdges, 'scripts/', ['src/ui/', 'src/view/', 'src/workspace/'])).toEqual([]);
  });

  it('has no circular imports (including type-only edges)', () => {
    expect(findCycles(allEdges)).toEqual([]);
  });
});
