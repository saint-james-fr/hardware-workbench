// Desk persistence for a project variant, files first.
//
//   circuits/<variant>.yaml        electrical truth agents read (netlist + desk-pinned layout)
//   circuits/<variant>.desk.json   desk sidecar: the full desk document + the YAML hash it matches
//   .hwb/desk-history/<variant>/   every version, Google-Docs style (gitignored):
//       index.jsonl                one line per version, newest last
//       objects/<sha256>           YAML texts and sidecar JSONs, stored once each
//
// Every change becomes a version whoever made it: the desk's autosaves (`human`), an agent that
// says so (`agent`), an edit made straight to the file (`external`, noticed by the dev server's
// watcher or on the next read), and restores (`restore`, never destructive).

import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { CircuitDoc } from '../engine/circuit.js';
import { netlistIntent, netlistPartRefs } from '../engine/compile/intent/parse-doc.js';
import type {
  DeskAuthor,
  DeskSaveResult,
  DeskSidecar,
  DeskState,
  DeskVersion,
  DeskVersionContent,
} from '../shared/desk-types.js';
import { atomicWriteFile } from './atomic-write.js';
import { readProjectBuildDefaults } from './build-config.js';
import { withFileLock } from './jsonl.js';

export type { DeskAuthor, DeskSidecar, DeskState, DeskVersion };

export class DeskStateError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'DeskStateError';
  }
}

export const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

/** Human autosaves this close together (and unnamed) fold into one version, like a Docs session. */
export const COALESCE_MS = 30_000;

const safeVariantId = (variant: string): string => {
  if (!/^[\w.-]+$/.test(variant)) throw new DeskStateError(400, 'BAD_VARIANT', `Invalid variant id: ${variant}`);
  return variant;
};

export type VariantFiles = { yamlAbs: string; sidecarAbs: string; historyDir: string; yamlPath: string };

/** Where a variant's files live. `yamlPath` is project-relative (`circuits/<id>.yaml`). */
export const variantFiles = (projectDir: string, variant: string, yamlPath: string): VariantFiles => {
  safeVariantId(variant);
  const rel = yamlPath.replaceAll('\\', '/');
  if (rel.startsWith('/') || rel.split('/').includes('..') || !/\.ya?ml$/.test(rel))
    throw new DeskStateError(400, 'BAD_PATH', `Invalid variant path: ${yamlPath}`);
  const yamlAbs = path.join(projectDir, rel);
  return {
    yamlAbs,
    sidecarAbs: yamlAbs.replace(/\.ya?ml$/, '.desk.json'),
    historyDir: path.join(projectDir, '.hwb', 'desk-history', variant),
    yamlPath: rel,
  };
};

/** A variant's YAML from its id alone (what the CLI and agents give): `.yaml`, or `.yml` if that's the file. */
export const variantYamlPath = (projectDir: string, variant: string): string => {
  const yml = `circuits/${safeVariantId(variant)}.yml`;
  const yaml = `circuits/${variant}.yaml`;
  return !existsSync(path.join(projectDir, yaml)) && existsSync(path.join(projectDir, yml)) ? yml : yaml;
};

// ---- history store ----

const indexFile = (files: VariantFiles): string => path.join(files.historyDir, 'index.jsonl');
const objectFile = (files: VariantFiles, hash: string): string => path.join(files.historyDir, 'objects', hash);

const putObject = (files: VariantFiles, text: string): string => {
  const hash = sha256(text);
  const file = objectFile(files, hash);
  if (!existsSync(file)) atomicWriteFile(file, text);
  return hash;
};

const getObject = (files: VariantFiles, hash: string): string | null => {
  if (!/^[0-9a-f]{64}$/.test(hash)) return null;
  const file = objectFile(files, hash);
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
};

export const listVersionsFor = (files: VariantFiles): DeskVersion[] => {
  const file = indexFile(files);
  if (!existsSync(file)) return [];
  const out: DeskVersion[] = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as DeskVersion);
    } catch {
      /* a torn line: skip it, keep the rest */
    }
  }
  return out;
};

const writeIndex = (files: VariantFiles, versions: DeskVersion[]): void => {
  atomicWriteFile(indexFile(files), versions.map((v) => JSON.stringify(v)).join('\n') + (versions.length ? '\n' : ''));
};

/** Everything that reads the index to rewrite it: two writers at once would lose each other's line. */
const withIndex = <T>(files: VariantFiles, task: () => T): T => withFileLock(indexFile(files), task);

const newVersionId = (): string => `${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;

/** Prune limits for a variant's local history (0 disables a limit). */
export type DeskRetention = {
  maxVersions?: number;
  maxAgeDays?: number;
};

/** `now` is for tests; `retention` prunes the history as it grows. */
export type HistoryOptions = { now?: Date; retention?: DeskRetention };

export type RecordInput = HistoryOptions & {
  yaml: string;
  sidecarJson: string | null;
  author: DeskAuthor;
  summary?: string;
  message?: string;
  restoredFrom?: string;
  clientId?: string;
  /** A step the user has to be able to go back to: never folded into the version before it. */
  ownVersion?: boolean;
};

/**
 * Drop oldest unlabeled history versions beyond the retention limits, then delete
 * content-addressed objects no longer referenced. The newest version and named versions are
 * always kept. Returns the pruned version list (oldest first).
 */
export const pruneVersions = (
  files: VariantFiles,
  versions: DeskVersion[],
  retention: DeskRetention,
  now: Date = new Date(),
): DeskVersion[] => {
  const maxVersions = Math.max(0, Math.floor(retention.maxVersions ?? 0));
  const maxAgeDays = Math.max(0, Math.floor(retention.maxAgeDays ?? 0));
  if (versions.length === 0 || (maxVersions === 0 && maxAgeDays === 0)) return versions;
  const newestId = versions[versions.length - 1]!.id;
  const cutoff = maxAgeDays > 0 ? now.getTime() - maxAgeDays * 86_400_000 : Number.NEGATIVE_INFINITY;
  const prunable = (version: DeskVersion): boolean =>
    version.id !== newestId && version.label === undefined && version.author !== 'restore';
  let kept = versions.filter((version) => {
    if (!prunable(version)) return true;
    if (maxAgeDays > 0 && Date.parse(version.ts) < cutoff) return false;
    return true;
  });
  if (maxVersions > 0) {
    while (kept.length > maxVersions) {
      const index = kept.findIndex((version) => prunable(version));
      if (index < 0) break;
      kept = kept.filter((_version, i) => i !== index);
    }
  }
  if (kept.length === versions.length) return versions;
  const referenced = new Set<string>();
  for (const version of kept) {
    referenced.add(version.yamlHash);
    if (version.sidecarHash) referenced.add(version.sidecarHash);
  }
  const objectsDir = path.join(files.historyDir, 'objects');
  if (existsSync(objectsDir)) {
    for (const name of readdirSync(objectsDir)) {
      if (!referenced.has(name)) {
        try {
          unlinkSync(path.join(objectsDir, name));
        } catch {
          /* best effort garbage collection */
        }
      }
    }
  }
  return kept;
};

/**
 * Appends a version (or folds it into the last one: same content → nothing new; an autosave of the
 * same desk within {@link COALESCE_MS} of its own unnamed version → that version is updated).
 */
export const recordVersion = (files: VariantFiles, input: RecordInput): DeskVersion =>
  withIndex(files, () => appendVersion(files, input));

const appendVersion = (files: VariantFiles, input: RecordInput): DeskVersion => {
  const versions = listVersionsFor(files);
  const last = versions.at(-1);
  const yamlHash = putObject(files, input.yaml);
  const sidecarHash = input.sidecarJson === null ? null : putObject(files, input.sidecarJson);
  if (last && last.yamlHash === yamlHash && last.sidecarHash === sidecarHash && input.author !== 'restore') return last;
  const now = input.now ?? new Date();
  const fold =
    last !== undefined &&
    input.ownVersion !== true &&
    input.author === 'human' &&
    last.author === 'human' &&
    last.label === undefined &&
    last.clientId === input.clientId &&
    now.getTime() - Date.parse(last.ts) < COALESCE_MS;
  if (fold) versions.pop();
  const before = versions.at(-1);
  const summary =
    input.summary ??
    summarizeChange(before ? getObject(files, before.yamlHash) : null, input.yaml, before?.sidecarHash !== sidecarHash);
  const version: DeskVersion = {
    ...(fold ? last : { id: newVersionId(), author: input.author }),
    ts: now.toISOString(),
    yamlHash,
    sidecarHash,
    summary,
    ...(input.message ? { message: input.message } : {}),
    ...(input.restoredFrom ? { restoredFrom: input.restoredFrom } : {}),
    ...(input.clientId ? { clientId: input.clientId } : {}),
  };
  writeIndex(files, pruneVersions(files, [...versions, version], input.retention ?? {}, now));
  return version;
};

type Sections = {
  parts: Record<string, Record<string, unknown>>;
  nets: Record<string, string[]>;
  placement: Record<string, unknown>;
  wires: unknown[];
  unconnected: string[];
};

const sections = (text: string | null): Sections | null => {
  if (text === null) return null;
  try {
    const doc = (parseYaml(text) ?? {}) as Record<string, unknown>;
    return {
      parts: (doc.parts ?? {}) as Sections['parts'],
      nets: (doc.nets ?? {}) as Sections['nets'],
      placement: (doc.placement ?? {}) as Sections['placement'],
      wires: (doc.wires ?? []) as unknown[],
      unconnected: (doc.unconnected ?? []) as string[],
    };
  } catch {
    return null;
  }
};

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** One line for the history list: what moved, what was wired, what the netlist gained or lost. */
export const summarizeChange = (prev: string | null, next: string, deskChanged = false): string => {
  const a = sections(prev);
  const b = sections(next);
  if (b === null) return 'Unreadable YAML';
  if (a === null) return 'First version';
  const bits: string[] = [];
  const partsAdded = Object.keys(b.parts).filter((k) => !(k in a.parts));
  const partsRemoved = Object.keys(a.parts).filter((k) => !(k in b.parts));
  if (partsAdded.length) bits.push(`added ${partsAdded.slice(0, 4).join(', ')}${partsAdded.length > 4 ? '…' : ''}`);
  if (partsRemoved.length)
    bits.push(`removed ${partsRemoved.slice(0, 4).join(', ')}${partsRemoved.length > 4 ? '…' : ''}`);
  const strip = (p: Record<string, unknown>) => {
    const { offBoard: _o, ...rest } = p;
    return JSON.stringify(rest);
  };
  const changed = Object.keys(b.parts).filter((k) => k in a.parts && strip(a.parts[k]!) !== strip(b.parts[k]!));
  if (changed.length) bits.push(`changed ${changed.slice(0, 4).join(', ')}`);
  const netKeys = new Set([...Object.keys(a.nets), ...Object.keys(b.nets)]);
  const netsChanged = [...netKeys].filter(
    (k) => JSON.stringify(a.nets[k] ?? null) !== JSON.stringify(b.nets[k] ?? null),
  );
  if (netsChanged.length) bits.push(`${plural(netsChanged.length, 'net')} changed`);
  const moved = Object.keys(b.placement).filter(
    (k) => k in a.placement && JSON.stringify(a.placement[k]) !== JSON.stringify(b.placement[k]),
  );
  const offMoved = Object.keys(b.parts).filter(
    (k) => k in a.parts && JSON.stringify(a.parts[k]?.offBoard) !== JSON.stringify(b.parts[k]?.offBoard),
  );
  if (moved.length + offMoved.length)
    bits.push(
      `moved ${[...moved, ...offMoved].slice(0, 4).join(', ')}${moved.length + offMoved.length > 4 ? '…' : ''}`,
    );
  const wa = new Set(a.wires.map((w) => JSON.stringify(w)));
  const wb = new Set(b.wires.map((w) => JSON.stringify(w)));
  const wAdded = [...wb].filter((w) => !wa.has(w)).length;
  const wRemoved = [...wa].filter((w) => !wb.has(w)).length;
  if (wAdded && wRemoved && wAdded === wRemoved) bits.push(`${plural(wAdded, 'wire')} re-routed`);
  else {
    if (wAdded) bits.push(`${plural(wAdded, 'wire')} added`);
    if (wRemoved) bits.push(`${plural(wRemoved, 'wire')} removed`);
  }
  if (!bits.length) return deskChanged ? 'Desk details (colours, notes, knobs, instruments)' : 'No change';
  const text = bits.join(' · ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

// ---- state ----

/** The sidecar as the history stores it: no save time, so identical desks share one object. */
const historySidecar = (s: Pick<DeskSidecar, 'yamlHash' | 'doc'>): string =>
  JSON.stringify({ version: 1, yamlHash: s.yamlHash, doc: s.doc });

const readSidecar = (file: string): DeskSidecar | null => {
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as DeskSidecar;
    return parsed && parsed.version === 1 && typeof parsed.yamlHash === 'string' && parsed.doc ? parsed : null;
  } catch {
    return null;
  }
};

/** The sidecar on disk as history stores it, if it still goes with this YAML text. */
const freshSidecarJson = (files: VariantFiles, yaml: string): string | null => {
  const sidecar = readSidecar(files.sidecarAbs);
  return sidecar !== null && sidecar.yamlHash === sha256(yaml) ? historySidecar(sidecar) : null;
};

/** Writes the desk document that goes with a YAML text; returns it as history stores it. */
const writeSidecar = (files: VariantFiles, yaml: string, doc: CircuitDoc, now = new Date()): string => {
  const yamlHash = sha256(yaml);
  const sidecar: DeskSidecar = {
    version: 1,
    yamlHash,
    savedAt: now.toISOString(),
    yamlParts: netlistPartRefs(yaml),
    doc,
  };
  atomicWriteFile(files.sidecarAbs, `${JSON.stringify(sidecar)}\n`);
  return historySidecar({ yamlHash, doc });
};

/**
 * If the YAML on disk isn't the head version (someone edited the file directly), records it as an
 * `external` version. Returns the new version, or null when nothing changed.
 */
export const syncExternal = (files: VariantFiles, options: HistoryOptions = {}): DeskVersion | null => {
  if (!existsSync(files.yamlAbs)) return null;
  const yaml = readFileSync(files.yamlAbs, 'utf8');
  const head = listVersionsFor(files).at(-1);
  if (head && head.yamlHash === sha256(yaml)) return null;
  return recordVersion(files, {
    yaml,
    sidecarJson: freshSidecarJson(files, yaml),
    author: 'external',
    ...(head ? {} : { summary: 'First version' }),
    ...options,
  });
};

export const readDeskState = (
  projectDir: string,
  variant: string,
  yamlPath: string,
  options: { retention?: DeskRetention } = {},
): DeskState => {
  const files = variantFiles(projectDir, variant, yamlPath);
  if (!existsSync(files.yamlAbs)) throw new DeskStateError(404, 'NO_VARIANT', `Missing ${files.yamlPath}`);
  syncExternal(files, options);
  const yaml = readFileSync(files.yamlAbs, 'utf8');
  const yamlHash = sha256(yaml);
  const sidecar = readSidecar(files.sidecarAbs);
  const stale = sidecar !== null && sidecar.yamlHash !== yamlHash ? sidecar : null;
  return {
    variant,
    yamlPath: files.yamlPath,
    yaml,
    yamlHash,
    sidecar: sidecar && sidecar.yamlHash === yamlHash ? sidecar : null,
    staleSidecar: stale,
    staleYaml: stale && getObject(files, stale.yamlHash),
    build: readProjectBuildDefaults(projectDir),
    head: listVersionsFor(files).at(-1) ?? null,
  };
};

export type SaveInput = HistoryOptions & {
  yaml: string;
  doc: CircuitDoc;
  /** The YAML hash the desk last loaded or saved; a different hash on disk is a conflict (409). */
  baseHash: string;
  clientId?: string;
  /** Allow the netlist itself (`parts`/`nets`/`unconnected`) to change ("Update netlist from desk"). */
  allowIntent?: boolean;
};

/** Writes the desk's YAML layout + sidecar atomically and records the version. */
export const saveDeskState = (
  projectDir: string,
  variant: string,
  yamlPath: string,
  input: SaveInput,
): DeskSaveResult => {
  const files = variantFiles(projectDir, variant, yamlPath);
  if (!existsSync(files.yamlAbs)) throw new DeskStateError(404, 'NO_VARIANT', `Missing ${files.yamlPath}`);
  const current = readFileSync(files.yamlAbs, 'utf8');
  const currentHash = sha256(current);
  if (currentHash !== input.baseHash) {
    syncExternal(files, { retention: input.retention });
    throw new DeskStateError(409, 'DESK_CONFLICT', `${files.yamlPath} changed since the desk loaded it`, {
      yamlHash: currentHash,
    });
  }
  try {
    parseYaml(input.yaml);
  } catch (error) {
    throw new DeskStateError(400, 'BAD_YAML', error instanceof Error ? error.message : String(error));
  }
  if (!input.allowIntent && netlistIntent(current) !== netlistIntent(input.yaml)) {
    throw new DeskStateError(
      422,
      'INTENT_CHANGED',
      'A desk autosave may only change the layout (placement, wires, boards, off-board positions); use "Update netlist from desk" to change the netlist',
    );
  }
  if (input.yaml !== current) atomicWriteFile(files.yamlAbs, input.yaml);
  const version = recordVersion(files, {
    yaml: input.yaml,
    sidecarJson: writeSidecar(files, input.yaml, input.doc, input.now),
    author: 'human',
    clientId: input.clientId,
    ownVersion: input.allowIntent,
    now: input.now,
    retention: input.retention,
  });
  return { yamlHash: sha256(input.yaml), version };
};

export const readVersion = (projectDir: string, variant: string, yamlPath: string, id: string): DeskVersionContent => {
  const files = variantFiles(projectDir, variant, yamlPath);
  const version = listVersionsFor(files).find((v) => v.id === id);
  if (!version) throw new DeskStateError(404, 'NO_VERSION', `No version ${id}`);
  const yaml = getObject(files, version.yamlHash);
  if (yaml === null) throw new DeskStateError(410, 'VERSION_GONE', `Version ${id} content is missing`);
  let doc: CircuitDoc | null = null;
  const sidecar = version.sidecarHash ? getObject(files, version.sidecarHash) : null;
  if (sidecar) {
    try {
      doc = (JSON.parse(sidecar) as { doc: CircuitDoc }).doc ?? null;
    } catch {
      doc = null;
    }
  }
  return { version, yaml, doc };
};

export const listVersions = (
  projectDir: string,
  variant: string,
  yamlPath: string,
  options: { retention?: DeskRetention } = {},
): DeskVersion[] => {
  const files = variantFiles(projectDir, variant, yamlPath);
  syncExternal(files, options);
  return listVersionsFor(files).reverse();
};

/** Puts a version back as the current state: a new `restore` version, nothing is lost. */
export const restoreVersion = (
  projectDir: string,
  variant: string,
  yamlPath: string,
  id: string,
  options: HistoryOptions = {},
): DeskSaveResult => {
  const files = variantFiles(projectDir, variant, yamlPath);
  if (!existsSync(files.yamlAbs)) throw new DeskStateError(404, 'NO_VARIANT', `Missing ${files.yamlPath}`);
  syncExternal(files, { retention: options.retention });
  const { version, yaml, doc } = readVersion(projectDir, variant, yamlPath, id);
  atomicWriteFile(files.yamlAbs, yaml);
  const restored = recordVersion(files, {
    yaml,
    sidecarJson: doc ? writeSidecar(files, yaml, doc, options.now) : null,
    author: 'restore',
    summary: `Restored the version of ${new Date(version.ts).toLocaleString('en-GB')}${version.label ? ` (“${version.label}”)` : ''}`,
    restoredFrom: version.id,
    ...options,
  });
  return { yamlHash: sha256(yaml), version: restored };
};

/** Names (or un-names, with an empty label) a version. */
export const labelVersion = (
  projectDir: string,
  variant: string,
  yamlPath: string,
  id: string,
  label: string,
): DeskVersion => {
  const files = variantFiles(projectDir, variant, yamlPath);
  return withIndex(files, () => {
    const versions = listVersionsFor(files);
    const i = versions.findIndex((v) => v.id === id);
    if (i < 0) throw new DeskStateError(404, 'NO_VERSION', `No version ${id}`);
    const trimmed = label.trim().slice(0, 120);
    const { label: _old, ...rest } = versions[i]!;
    versions[i] = trimmed ? { ...rest, label: trimmed } : rest;
    writeIndex(files, versions);
    return versions[i]!;
  });
};

/**
 * An agent (or the CLI) declares the current file state as its own version, with what it did.
 * If the watcher already recorded the same content as `external`, that version is re-attributed.
 */
export const commitAgentVersion = (
  projectDir: string,
  variant: string,
  yamlPath: string,
  message: string,
  options: HistoryOptions = {},
): DeskVersion => {
  const files = variantFiles(projectDir, variant, yamlPath);
  if (!existsSync(files.yamlAbs)) throw new DeskStateError(404, 'NO_VARIANT', `Missing ${files.yamlPath}`);
  const yaml = readFileSync(files.yamlAbs, 'utf8');
  return withIndex(files, () => {
    const versions = listVersionsFor(files);
    const head = versions.at(-1);
    if (head && head.yamlHash === sha256(yaml) && head.author === 'external') {
      const claimed: DeskVersion = { ...head, author: 'agent', ...(message ? { message } : {}) };
      writeIndex(files, [...versions.slice(0, -1), claimed]);
      return claimed;
    }
    return appendVersion(files, {
      yaml,
      sidecarJson: freshSidecarJson(files, yaml),
      author: 'agent',
      message,
      ...options,
    });
  });
};

/** A sidecar older than its YAML: the desk will recompile and carry details over (validate warns). */
export const sidecarStale = (projectDir: string, yamlPath: string): boolean => {
  const yamlAbs = path.join(projectDir, yamlPath);
  const sidecarAbs = yamlAbs.replace(/\.ya?ml$/, '.desk.json');
  if (!existsSync(yamlAbs) || !existsSync(sidecarAbs)) return false;
  const sidecar = readSidecar(sidecarAbs);
  return sidecar !== null && sidecar.yamlHash !== sha256(readFileSync(yamlAbs, 'utf8'));
};
