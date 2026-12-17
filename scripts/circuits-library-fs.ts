import fs from 'node:fs';
import path from 'node:path';

export type CircuitLibraryItem = {
  /** Repo-relative, e.g. `circuits/clocker/foo.yaml` */
  path: string;
  name: string;
  kind: 'netlist' | 'desk';
};

const YAML_EXT = /\.ya?ml$/i;
const READ_PREFIXES = ['circuits/', 'public/circuits/'] as const;

const normalizeRel = (rel: string): string => rel.replaceAll('\\', '/').replace(/^\//, '');

/** Read a netlist or desk file under `circuits/` or `public/circuits/`. */
export const resolveCircuitLibraryPath = (root: string, rel: string): string => {
  const normalized = normalizeRel(rel);
  const ok = READ_PREFIXES.some(
    (p) => normalized === p.slice(0, -1) || normalized.startsWith(p),
  );
  if (!ok) throw new Error('Path must be under circuits/ or public/circuits/');
  if (!/\.(ya?ml|breadboard\.json)$/i.test(normalized)) {
    throw new Error('Only .yaml and .breadboard.json are allowed');
  }
  const abs = path.resolve(root, normalized);
  const fromRoot = path.relative(root, abs);
  if (fromRoot.startsWith('..') || fromRoot.includes('..')) {
    throw new Error('Path escapes repository root');
  }
  return abs;
};

const readNameHint = (file: string, kind: CircuitLibraryItem['kind']): string => {
  try {
    const head = fs.readFileSync(file, 'utf8').slice(0, 8192);
    if (kind === 'netlist') {
      const m = /^name:\s*(.+)$/m.exec(head);
      if (m) return m[1].replace(/^['"]|['"]$/g, '').trim();
    } else {
      const m = /"name"\s*:\s*"((?:\\.|[^"\\])*)"/.exec(head);
      if (m) return JSON.parse(`"${m[1]}"`) as string;
    }
  } catch {
    /* fallback below */
  }
  return path.basename(file).replace(/\.(ya?ml|breadboard\.json)$/i, '');
};

const walkDir = (root: string, dir: string, relPrefix: string, out: CircuitLibraryItem[]): void => {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const abs = path.join(dir, ent.name);
    const rel = `${relPrefix}${ent.name}`;
    if (ent.isDirectory()) {
      walkDir(root, abs, `${rel}/`, out);
      continue;
    }
    if (YAML_EXT.test(ent.name)) {
      out.push({ path: rel, name: readNameHint(abs, 'netlist'), kind: 'netlist' });
    } else if (ent.name.endsWith('.breadboard.json')) {
      out.push({ path: rel, name: readNameHint(abs, 'desk'), kind: 'desk' });
    }
  }
};

const loadLibraryManifest = (root: string): string[] | null => {
  const file = path.join(root, 'circuits', 'library.yaml');
  if (!fs.existsSync(file)) return null;
  const text = fs.readFileSync(file, 'utf8');
  const paths: string[] = [];
  for (const line of text.split('\n')) {
    const m = /^\s*-\s+(\S+)/.exec(line);
    if (m) paths.push(normalizeRel(m[1]));
  }
  return paths.length ? paths : null;
};

const itemAt = (root: string, rel: string): CircuitLibraryItem | null => {
  let abs: string;
  try {
    abs = resolveCircuitLibraryPath(root, rel);
  } catch {
    return null;
  }
  if (!fs.existsSync(abs)) return null;
  const kind = /\.breadboard\.json$/i.test(rel) ? 'desk' : 'netlist';
  return { path: rel, name: readNameHint(abs, kind), kind };
};

/** Circuits shown in the browser library (manifest, or full tree if no manifest). */
export const listCircuitLibrary = (root: string): CircuitLibraryItem[] => {
  const manifest = loadLibraryManifest(root);
  if (manifest) {
    return manifest
      .map((rel) => itemAt(root, rel))
      .filter((i): i is CircuitLibraryItem => i !== null);
  }
  const items: CircuitLibraryItem[] = [];
  walkDir(root, path.join(root, 'circuits'), 'circuits/', items);
  walkDir(root, path.join(root, 'public', 'circuits'), 'public/circuits/', items);
  return items.sort((a, b) => a.path.localeCompare(b.path));
};

/** Turn `?circuit=` values into a repo-relative library path. */
export const normalizeCircuitQueryPath = (raw: string): string => {
  let p = normalizeRel(decodeURIComponent(raw.trim()));
  if (!p) throw new Error('Empty circuit path');
  if (!p.startsWith('circuits/') && !p.startsWith('public/circuits/')) {
    p = `circuits/${p}`;
  }
  if (!/\.(ya?ml|breadboard\.json)$/i.test(p)) p = `${p}.yaml`;
  return p;
};