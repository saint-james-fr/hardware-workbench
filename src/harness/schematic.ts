import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';

export type SchematicCitation = {
  datasheet?: string;
  mpn?: string;
  page?: number | string;
  section?: string;
  sha256_file?: string;
  sha256?: string;
};

export type SchematicNetPin = {
  pin: string;
  ref: string;
  pinId: string;
  part: string | null;
  value: string | null;
  function: string | null;
  lockStatus: string | null;
};

export type SchematicExplainResult = {
  answer: string;
  markdown: string;
  circuits: string[];
  net: string | null;
  ref: string | null;
  block: string | null;
  netPins: SchematicNetPin[];
  refs: string[];
  citations: SchematicCitation[];
  lockSummary: { path: string; ref: string; mpn: string; status: string; locked_by: string | null; locked_at: string | null }[];
};

export type SchematicExplainOptions = {
  net?: string;
  ref?: string;
  block?: string;
  datasheet?: string;
  page?: number;
  section?: string;
};

export type SchematicPlanResult = {
  path: string;
  exists: boolean;
  markdown: string | null;
};

export type SchematicEmitReport = {
  adapter: string | null;
  projectDir: string | null;
  indexPath: string | null;
  indexExists: boolean;
  schematicPage: string | null;
  revision: string | null;
  bomRevision: string | null;
  exports: number;
  status: 'ready' | 'missing-project' | 'missing-index' | 'unconfigured';
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

const readYamlObject = (path: string): Record<string, unknown> | null => {
  if (!existsSync(path)) return null;
  try {
    const parsed: unknown = parseYaml(readFileSync(path, 'utf8'));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

const ensureProjectRoot = (projectDir: string): string => {
  const root = resolve(projectDir);
  if (!existsSync(join(root, 'hwb.yaml'))) {
    throw new Error(`Not a hardware project (missing hwb.yaml): ${root}`);
  }
  return root;
};

type CircuitDoc = {
  path: string;
  parts: Record<string, Record<string, unknown>>;
  nets: Record<string, string[]>;
};

const readCircuitDocs = (root: string): CircuitDoc[] => {
  const dir = join(root, 'circuits');
  if (!existsSync(dir)) return [];
  const docs: CircuitDoc[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const abs = join(current, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
        continue;
      }
      if (!entry.name.endsWith('.yaml') || entry.name === 'library.yaml') continue;
      const parsed = readYamlObject(abs);
      if (parsed === null || !isRecord(parsed.parts)) continue;
      const parts: Record<string, Record<string, unknown>> = {};
      for (const [ref, spec] of Object.entries(parsed.parts)) {
        if (isRecord(spec)) parts[ref] = spec;
      }
      const nets: Record<string, string[]> = {};
      if (isRecord(parsed.nets)) {
        for (const [name, pins] of Object.entries(parsed.nets)) {
          if (Array.isArray(pins)) {
            nets[name] = pins.filter((pin): pin is string => typeof pin === 'string');
          }
        }
      }
      docs.push({ path: relative(root, abs).split('\\').join('/'), parts, nets });
    }
  };
  walk(dir);
  return docs.sort((a, b) => a.path.localeCompare(b.path));
};

const readLocks = (root: string): { file: string; data: Record<string, unknown> }[] => {
  const dir = join(root, 'locks');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith('.yaml') && !name.startsWith('_'))
    .sort()
    .flatMap((file) => {
      const data = readYamlObject(join(dir, file));
      return data === null ? [] : [{ file: `locks/${file}`, data }];
    });
};

const partLabel = (spec: Record<string, unknown> | undefined): { part: string | null; value: string | null } => {
  if (spec === undefined) return { part: null, value: null };
  const part = isNonEmptyString(spec.part) ? spec.part : isNonEmptyString(spec.type) ? spec.type : null;
  const value =
    spec.value !== undefined && spec.value !== null && String(spec.value).trim() !== '' ? String(spec.value) : null;
  return { part, value };
};

/** File-based schematic explain: net/ref membership, lock pin functions, and datasheet citations. */
export const explainSchematic = (projectDir: string, options: SchematicExplainOptions): SchematicExplainResult => {
  const root = ensureProjectRoot(projectDir);
  const circuits = readCircuitDocs(root);
  if (circuits.length === 0) throw new Error('No circuits/**/*.yaml netlist files found');
  const locks = readLocks(root);
  const net = isNonEmptyString(options.net) ? options.net.trim() : null;
  const ref = isNonEmptyString(options.ref) ? options.ref.trim() : null;
  const block = isNonEmptyString(options.block) ? options.block.trim() : null;
  if (net === null && ref === null && block === null) {
    throw new Error('schematic explain requires --net, --ref, or --block');
  }
  const matchedCircuits: CircuitDoc[] = [];
  let foundNet = false;
  const foundRef = ref !== null && circuits.some((doc) => doc.parts[ref] !== undefined);
  const pins: SchematicNetPin[] = [];
  const citations: SchematicCitation[] = [];
  const citationKeys = new Set<string>();
  const addCitation = (citation: SchematicCitation): void => {
    const key = JSON.stringify(citation);
    if (citationKeys.has(key)) return;
    citationKeys.add(key);
    citations.push(citation);
  };
  const addPin = (doc: CircuitDoc, pinString: string): void => {
    const dot = pinString.indexOf('.');
    if (dot < 0) return;
    const refName = pinString.slice(0, dot);
    const pinId = pinString.slice(dot + 1);
    const spec = doc.parts[refName];
    const lock = locks.find((entry) => entry.data.ref === refName);
    const pinout = isRecord(lock?.data.pinout) ? lock.data.pinout : null;
    const fn = pinout !== null && typeof pinout[pinId] === 'string' ? String(pinout[pinId]) : null;
    const label = partLabel(spec);
    pins.push({
      pin: pinString,
      ref: refName,
      pinId,
      part: label.part,
      value: label.value,
      function: fn,
      lockStatus: typeof lock?.data.status === 'string' ? lock.data.status : null,
    });
  };
  for (const doc of circuits) {
    let matched = false;
    if (net !== null) {
      const netPins = doc.nets[net];
      if (netPins !== undefined) {
        foundNet = true;
        matched = true;
        for (const pinString of netPins) {
          if (ref !== null && !pinString.startsWith(`${ref}.`)) continue;
          addPin(doc, pinString);
        }
      }
    } else if (ref !== null) {
      if (doc.parts[ref] !== undefined) {
        matched = true;
        for (const netPins of Object.values(doc.nets)) {
          for (const pinString of netPins) {
            if (pinString.startsWith(`${ref}.`)) addPin(doc, pinString);
          }
        }
      }
    } else if (block !== null) {
      matched = true;
    }
    if (matched) matchedCircuits.push(doc);
  }
  if (net !== null && !foundNet) throw new Error(`Net not found in circuits: ${net}`);
  if (ref !== null && !foundRef) throw new Error(`Ref not found in circuits: ${ref}`);
  if (net !== null && ref !== null && pins.length === 0) {
    throw new Error(`Ref ${ref} has no pins on net ${net}`);
  }
  if (ref !== null) {
    for (const lock of locks) {
      if (lock.data.ref !== ref) continue;
      if (Array.isArray(lock.data.evidence)) {
        for (const entry of lock.data.evidence) {
          if (!isRecord(entry)) continue;
          const shaFile = isNonEmptyString(entry.sha256_file) ? entry.sha256_file : undefined;
          let sha: string | undefined;
          if (shaFile !== undefined) {
            const sidecar = readYamlObject(join(root, shaFile));
            if (sidecar !== null && typeof sidecar.sha256 === 'string') sha = sidecar.sha256;
          }
          addCitation({
            ...(isNonEmptyString(entry.mpn) ? { mpn: entry.mpn } : {}),
            ...(entry.page !== undefined ? { page: entry.page as number | string } : {}),
            ...(isNonEmptyString(entry.section) ? { section: entry.section } : {}),
            ...(shaFile !== undefined ? { sha256_file: shaFile } : {}),
            ...(sha !== undefined ? { sha256: sha } : {}),
          });
        }
      }
    }
  }
  const refs = [...new Set([...(ref !== null ? [ref] : []), ...pins.map((pin) => pin.ref)])];
  const lockSummary = locks
    .filter((lock) => refs.includes(String(lock.data.ref ?? '')) || ref === String(lock.data.ref ?? ''))
    .map((lock) => ({
      path: lock.file,
      ref: String(lock.data.ref ?? ''),
      mpn: String(lock.data.mpn ?? ''),
      status: String(lock.data.status ?? ''),
      locked_by: typeof lock.data.locked_by === 'string' ? lock.data.locked_by : null,
      locked_at: typeof lock.data.locked_at === 'string' ? lock.data.locked_at : null,
    }));
  if (options.datasheet !== undefined) {
    let sha: string | undefined;
    const sidecarName = options.datasheet.replace(/\.pdf$/i, '.sha256.json');
    const sidecar = readYamlObject(join(root, 'datasheets', sidecarName));
    if (sidecar !== null && typeof sidecar.sha256 === 'string') sha = sidecar.sha256;
    addCitation({
      datasheet: options.datasheet,
      ...(options.page !== undefined ? { page: options.page } : {}),
      ...(options.section !== undefined ? { section: options.section } : {}),
      ...(sha !== undefined ? { sha256_file: `datasheets/${sidecarName}`, sha256: sha } : {}),
    });
  }
  const label = net !== null ? `net ${net}` : ref !== null ? `ref ${ref}` : `block ${block}`;
  const pinText =
    pins.length === 0
      ? '(no matching pins)'
      : pins
          .map((pin) => {
            const fn = pin.function !== null ? ` — pin ${pin.pinId} ${pin.function}` : '';
            const part = pin.part !== null ? ` (${pin.part}${pin.value !== null ? ` ${pin.value}` : ''})` : '';
            const lock = pin.lockStatus !== null ? ` [lock: ${pin.lockStatus}]` : '';
            return `\`${pin.pin}\`${part}${fn}${lock}`;
          })
          .join('; ');
  const answer =
    pins.length > 0
      ? `${label} connects ${pinText}.` +
        (lockSummary.length > 0 ? ` Lock(s): ${lockSummary.map((lock) => `${lock.ref} ${lock.mpn} ${lock.status}`).join(', ')}.` : '')
      : `${label} has no pins in the matched circuit netlist(s).`;
  const lines: string[] = [];
  lines.push(`# Schematic explain — ${label}`, '');
  lines.push(`**Answer:** ${answer}`, '');
  lines.push(`- **Circuit files:** ${matchedCircuits.map((doc) => `\`${doc.path}\``).join(', ') || '(none)'}`);
  if (pins.length > 0) lines.push(`- **Pins:** ${pinText}`);
  for (const lock of lockSummary) {
    lines.push(
      `- **Lock:** \`${lock.path}\` ${lock.ref} ${lock.mpn} — status \`${lock.status}\`${lock.locked_by !== null ? `, locked_by ${lock.locked_by}` : ''}${lock.locked_at !== null ? `, locked_at ${lock.locked_at}` : ''}`,
    );
  }
  if (citations.length > 0) {
    lines.push('- **Citations:**');
    for (const citation of citations) {
      const bits: string[] = [];
      if (citation.datasheet !== undefined) bits.push(citation.datasheet);
      if (citation.mpn !== undefined) bits.push(`MPN ${citation.mpn}`);
      if (citation.page !== undefined) bits.push(`p.${citation.page}`);
      if (citation.section !== undefined) bits.push(citation.section);
      if (citation.sha256_file !== undefined) bits.push(`sidecar ${citation.sha256_file}`);
      if (citation.sha256 !== undefined) bits.push(`sha256 ${citation.sha256}`);
      lines.push(`  - ${bits.join(' — ')}`);
    }
  } else {
    lines.push('- **Citations:** (none found in locks or --datasheet)');
  }
  lines.push('');
  return {
    answer,
    markdown: lines.join('\n'),
    circuits: matchedCircuits.map((doc) => doc.path),
    net,
    ref,
    block,
    netPins: pins,
    refs,
    citations,
    lockSummary,
  };
};

export const getSchematicPlan = (projectDir: string): SchematicPlanResult => {
  const root = ensureProjectRoot(projectDir);
  const path = join(root, 'spec/schematic-plan.md');
  if (!existsSync(path)) return { path: 'spec/schematic-plan.md', exists: false, markdown: null };
  return { path: 'spec/schematic-plan.md', exists: true, markdown: readFileSync(path, 'utf8') };
};

export const schematicEmitReport = (projectDir: string): SchematicEmitReport => {
  const root = ensureProjectRoot(projectDir);
  const hwb = readYamlObject(join(root, 'hwb.yaml'));
  const adapters = isRecord(hwb?.adapters) ? hwb.adapters : null;
  const adapter = isNonEmptyString(adapters?.schematic) ? adapters.schematic : null;
  const eda = isRecord(hwb?.eda) ? hwb.eda : null;
  const projectDirRel = isNonEmptyString(eda?.project_dir) ? eda.project_dir : null;
  const manifest = readYamlObject(join(root, 'eda/manifest.yaml'));
  const schematic = isRecord(manifest?.schematic) ? manifest.schematic : null;
  const exportsValue = manifest?.exports;
  const exportsCount = Array.isArray(exportsValue) ? exportsValue.length : 0;
  if (adapter === null) {
    return {
      adapter: null,
      projectDir: projectDirRel,
      indexPath: null,
      indexExists: false,
      schematicPage: null,
      revision: null,
      bomRevision: null,
      exports: exportsCount,
      status: 'unconfigured',
    };
  }
  if (adapter !== 'easyeda-mcp') {
    const indexExists = projectDirRel === null ? true : existsSync(join(root, projectDirRel));
    return {
      adapter,
      projectDir: projectDirRel,
      indexPath: projectDirRel,
      indexExists,
      schematicPage: typeof schematic?.page === 'string' ? schematic.page : null,
      revision: typeof schematic?.revision === 'string' ? schematic.revision : null,
      bomRevision: typeof schematic?.bom_revision === 'string' ? schematic.bom_revision : null,
      exports: exportsCount,
      status: indexExists ? 'ready' : 'missing-project',
    };
  }
  if (projectDirRel === null) {
    return {
      adapter,
      projectDir: null,
      indexPath: null,
      indexExists: false,
      schematicPage: typeof schematic?.page === 'string' ? schematic.page : null,
      revision: typeof schematic?.revision === 'string' ? schematic.revision : null,
      bomRevision: typeof schematic?.bom_revision === 'string' ? schematic.bom_revision : null,
      exports: exportsCount,
      status: 'missing-project',
    };
  }
  const name = isNonEmptyString(hwb?.name) ? hwb.name : root.split('/').filter(Boolean).at(-1) ?? 'project';
  const indexPath = `${projectDirRel}/${name}.eprj3`;
  const indexExists = existsSync(join(root, indexPath));
  return {
    adapter,
    projectDir: projectDirRel,
    indexPath,
    indexExists,
    schematicPage: typeof schematic?.page === 'string' ? schematic.page : null,
    revision: typeof schematic?.revision === 'string' ? schematic.revision : null,
    bomRevision: typeof schematic?.bom_revision === 'string' ? schematic.bom_revision : null,
    exports: exportsCount,
    status: indexExists ? 'ready' : 'missing-index',
  };
};
