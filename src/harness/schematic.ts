import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { adaptersCompatible, manifestScopeForVariant, resolveEffectiveEda } from './eda-config.ts';
import {
  customSectionNames,
  loadNormalizedDatasheet,
  type NormalizedDatasheetCounts,
  type NormalizedParameter,
  type NormalizedValue,
} from './datasheet-normalized.ts';
import { buildHeaStatus, summarizeHea, type HeaAuditSummary } from './hea.ts';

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
  lockSummary: {
    path: string;
    ref: string;
    mpn: string;
    status: string;
    locked_by: string | null;
    locked_at: string | null;
  }[];
  normalized: SchematicNormalizedSheet[];
};

export type SchematicNormalizedEntry = {
  section: string;
  parameter: string;
  symbol?: string;
  min: NormalizedValue;
  typ: NormalizedValue;
  max: NormalizedValue;
  unit: string;
  conditions?: string;
  note?: string;
  derived?: boolean;
  page: number;
};

export type SchematicNormalizedSheet = {
  mpn: string;
  path: string;
  identity: {
    manufacturer: string;
    title?: string;
    category: string;
    package: string;
    revision?: string;
  } | null;
  counts: NormalizedDatasheetCounts | null;
  gaps: { parameter?: string; section?: string; reason: string }[];
  customSections: string[];
  entries: SchematicNormalizedEntry[];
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

export type SchematicEmitStatus =
  | 'ready'
  | 'missing-project'
  | 'missing-index'
  | 'unconfigured'
  | 'missing-manifest'
  | 'adapter-mismatch'
  | 'missing-source';

export type SchematicEmitReport = {
  variant: string | null;
  adapter: string | null;
  projectDir: string | null;
  indexPath: string | null;
  indexExists: boolean;
  manifestPath: string;
  manifestExists: boolean;
  manifestAdapter: string | null;
  schematicPage: string | null;
  revision: string | null;
  bomRevision: string | null;
  hea: HeaAuditSummary;
  exports: number;
  status: SchematicEmitStatus;
  message: string;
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
  name: string | null;
  blocks: string[];
  parts: Record<string, Record<string, unknown>>;
  nets: Record<string, string[]>;
};

const stringList = (value: unknown): string[] => {
  if (isNonEmptyString(value)) return [value.trim()];
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => isNonEmptyString(entry)).map((entry) => entry.trim());
};

const partBlockLabels = (spec: Record<string, unknown>): string[] => [
  ...stringList(spec.block),
  ...stringList(spec.group),
];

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
      const meta = isRecord(parsed.meta) ? parsed.meta : null;
      const blocks = [
        ...stringList(parsed.block),
        ...stringList(parsed.blocks),
        ...stringList(meta?.block),
        ...stringList(meta?.blocks),
      ];
      const docName = isNonEmptyString(parsed.name) ? parsed.name.trim() : null;
      docs.push({
        path: relative(root, abs).split('\\').join('/'),
        name: docName,
        blocks: [...new Set(blocks)],
        parts,
        nets,
      });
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
  const seenPins = new Set<string>();
  const citations: SchematicCitation[] = [];
  const citationKeys = new Set<string>();
  const addCitation = (citation: SchematicCitation): void => {
    const key = JSON.stringify(citation);
    if (citationKeys.has(key)) return;
    citationKeys.add(key);
    citations.push(citation);
  };
  const addPin = (doc: CircuitDoc, pinString: string): void => {
    const pinKey = `${doc.path}\0${pinString}`;
    if (seenPins.has(pinKey)) return;
    seenPins.add(pinKey);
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
      const blockKey = block.toLowerCase();
      const matchesBlock = (label: string): boolean => label.trim().toLowerCase() === blockKey;
      const circuitLevel = doc.blocks.some(matchesBlock) || (doc.name !== null && matchesBlock(doc.name));
      const blockParts = new Set<string>();
      if (circuitLevel) {
        matched = true;
        for (const refName of Object.keys(doc.parts)) blockParts.add(refName);
      } else {
        for (const [refName, spec] of Object.entries(doc.parts)) {
          if (partBlockLabels(spec).some(matchesBlock)) blockParts.add(refName);
        }
        if (blockParts.size > 0) matched = true;
      }
      if (matched) {
        for (const netPins of Object.values(doc.nets)) {
          for (const pinString of netPins) {
            const dot = pinString.indexOf('.');
            if (dot < 0) continue;
            if (blockParts.has(pinString.slice(0, dot))) addPin(doc, pinString);
          }
        }
      }
    }
    if (matched) matchedCircuits.push(doc);
  }
  if (net !== null && !foundNet) throw new Error(`Net not found in circuits: ${net}`);
  if (ref !== null && !foundRef) throw new Error(`Ref not found in circuits: ${ref}`);
  if (block !== null && net === null && ref === null && matchedCircuits.length === 0) {
    const known = [
      ...new Set(
        circuits.flatMap((doc) => [
          ...doc.blocks,
          ...(doc.name !== null ? [doc.name] : []),
          ...Object.values(doc.parts).flatMap(partBlockLabels),
        ]),
      ),
    ].sort((a, b) => a.localeCompare(b));
    throw new Error(
      known.length > 0
        ? `Block not found in circuits: ${block} (known blocks: ${known.join(', ')})`
        : `Block not found in circuits: ${block} (no circuit declares block/meta.block, name, or part block)`,
    );
  }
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
  const normalizedMpns = new Set<string>();
  for (const lock of lockSummary) {
    if (lock.mpn.trim().length > 0) normalizedMpns.add(lock.mpn.trim());
  }
  if (options.datasheet !== undefined) {
    const base = options.datasheet.split('/').pop() ?? options.datasheet;
    const mpn = base.replace(/\.pdf$/i, '');
    if (mpn.length > 0) normalizedMpns.add(mpn);
  }
  const normalized: SchematicNormalizedSheet[] = [...normalizedMpns].sort().flatMap((mpn) => {
    const loaded = loadNormalizedDatasheet(root, mpn);
    if (!loaded.exists || loaded.document === null) return [];
    const document = loaded.document;
    const sectionNames = [
      'absolute_maximum',
      'recommended_operating',
      'electrical',
      'mechanical',
      ...customSectionNames(document),
    ];
    const entries: SchematicNormalizedEntry[] = sectionNames.flatMap((section) => {
      const list = (document[section] as NormalizedParameter[] | undefined) ?? [];
      return list.map((entry) => ({
        section,
        parameter: entry.parameter,
        ...(entry.symbol !== undefined ? { symbol: entry.symbol } : {}),
        min: entry.min,
        typ: entry.typ,
        max: entry.max,
        unit: entry.unit,
        ...(entry.conditions !== undefined ? { conditions: entry.conditions } : {}),
        ...(entry.note !== undefined ? { note: entry.note } : {}),
        ...(entry.derived === true ? { derived: true } : {}),
        page: entry.source.page,
      }));
    });
    return [
      {
        mpn: loaded.mpn,
        path: loaded.path,
        identity: document.identity,
        counts: loaded.counts,
        gaps: document.gaps ?? [],
        customSections: customSectionNames(document),
        entries,
      },
    ];
  });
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
        (lockSummary.length > 0
          ? ` Lock(s): ${lockSummary.map((lock) => `${lock.ref} ${lock.mpn} ${lock.status}`).join(', ')}.`
          : '')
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
  if (normalized.length > 0) {
    const formatBounds = (entry: SchematicNormalizedEntry): string => {
      const bits: string[] = [];
      if (entry.min !== null) bits.push(`min ${entry.min}`);
      if (entry.typ !== null) bits.push(`typ ${entry.typ}`);
      if (entry.max !== null) bits.push(`max ${entry.max}`);
      return `${bits.join(' / ')} ${entry.unit}`;
    };
    lines.push('- **Normalized datasheets (advisory; read the JSON files for quotes):**');
    for (const sheet of normalized) {
      lines.push(
        `  - \`${sheet.mpn}\` — \`${sheet.path}\`${sheet.identity !== null ? ` — ${sheet.identity.manufacturer}, ${sheet.identity.category}, ${sheet.identity.package}` : ''}`,
      );
      for (const entry of sheet.entries) {
        lines.push(
          `    - ${entry.section} · ${entry.parameter}${entry.symbol !== undefined ? ` (${entry.symbol})` : ''}: ${formatBounds(entry)}${entry.conditions !== undefined ? ` — ${entry.conditions}` : ''} [p.${entry.page}]${entry.derived === true ? ' (derived)' : ''}`,
        );
      }
      if (sheet.gaps.length > 0) {
        lines.push(
          `    - gaps: ${sheet.gaps.map((gap) => `${gap.parameter ?? gap.section ?? '?'} — ${gap.reason}`).join('; ')}`,
        );
      }
    }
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
    normalized,
  };
};

export const getSchematicPlan = (projectDir: string): SchematicPlanResult => {
  const root = ensureProjectRoot(projectDir);
  const path = join(root, 'spec/schematic-plan.md');
  if (!existsSync(path)) return { path: 'spec/schematic-plan.md', exists: false, markdown: null };
  return { path: 'spec/schematic-plan.md', exists: true, markdown: readFileSync(path, 'utf8') };
};

const isExistingFile = (path: string): boolean => {
  if (!existsSync(path)) return false;
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

export const schematicEmitReport = (projectDir: string, variant?: string | null): SchematicEmitReport => {
  const root = ensureProjectRoot(projectDir);
  const hwb = readYamlObject(join(root, 'hwb.yaml'));
  const variantId = isNonEmptyString(variant) ? variant.trim() : null;
  const effective = resolveEffectiveEda(root, { hwb, variant: variantId });
  const adapter = effective.adapters.schematic;
  const projectDirRel = effective.project_dir;
  const manifestRel = 'eda/manifest.yaml';
  const manifest = readYamlObject(join(root, manifestRel));
  const manifestExists = existsSync(join(root, manifestRel));
  const scope = manifestScopeForVariant(manifest, variantId);
  const manifestAdapter = scope && isNonEmptyString(scope.adapter) ? scope.adapter : null;
  const schematic = scope && isRecord(scope.schematic) ? scope.schematic : null;
  const exportsValue = scope?.exports;
  const exportsCount = Array.isArray(exportsValue) ? exportsValue.length : 0;
  const schematicPage = typeof schematic?.page === 'string' ? schematic.page : null;
  const revision = typeof schematic?.revision === 'string' ? schematic.revision : null;
  const bomRevision = typeof schematic?.bom_revision === 'string' ? schematic.bom_revision : null;
  const hea = summarizeHea(buildHeaStatus(root, variantId));
  const projectName = effective.project_name ?? root.split('/').filter(Boolean).at(-1) ?? 'project';
  const easyIndexPath =
    adapter === 'easyeda-mcp' && projectDirRel !== null ? `${projectDirRel}/${projectName}.eprj3` : null;
  const easyIndexExists = easyIndexPath !== null && existsSync(join(root, easyIndexPath));
  const base = {
    variant: variantId,
    adapter,
    projectDir: projectDirRel,
    manifestPath: manifestRel,
    manifestExists,
    manifestAdapter,
    schematicPage,
    revision,
    bomRevision,
    hea,
    exports: exportsCount,
  };
  if (adapter === null) {
    return {
      ...base,
      indexPath: easyIndexPath,
      indexExists: easyIndexExists,
      status: 'unconfigured',
      message: variantId
        ? `hwb.yaml / ${variantId} meta.eda adapters.schematic is not configured`
        : 'hwb.yaml adapters.schematic is not configured',
    };
  }
  if (manifest === null) {
    return {
      ...base,
      indexPath: easyIndexPath,
      indexExists: easyIndexExists,
      status: 'missing-manifest',
      message: manifestExists ? `${manifestRel} is unreadable` : `${manifestRel} is missing`,
    };
  }
  if (manifestAdapter === null || !adaptersCompatible(manifestAdapter, adapter)) {
    return {
      ...base,
      indexPath: easyIndexPath,
      indexExists: easyIndexExists,
      status: 'adapter-mismatch',
      message:
        manifestAdapter === null
          ? `${manifestRel} does not declare an adapter (expected ${adapter})`
          : `${manifestRel} declares adapter ${manifestAdapter} but ${variantId ? `variant ${variantId}` : 'hwb.yaml'} selects ${adapter}`,
    };
  }
  if (adapter === 'easyeda-mcp') {
    if (projectDirRel === null) {
      return {
        ...base,
        indexPath: null,
        indexExists: false,
        status: 'missing-project',
        message: variantId
          ? `hwb.yaml / ${variantId} meta.eda project_dir is required for easyeda-mcp`
          : 'hwb.yaml eda.project_dir is required for easyeda-mcp',
      };
    }
    const indexPath = easyIndexPath!;
    const indexExists = easyIndexExists;
    return {
      ...base,
      indexPath,
      indexExists,
      status: indexExists ? 'ready' : 'missing-index',
      message: indexExists
        ? `${indexPath} is present and ${manifestRel} matches easyeda-mcp`
        : `EasyEDA project index not found: ${indexPath}`,
    };
  }
  // KiCad / SKiDL / import-only: there is no EasyEDA index; honesty starts at eda/manifest.yaml
  // with a matching adapter, plus an existing declared schematic page/source when present.
  const declaredSource = isNonEmptyString(schematic?.page)
    ? schematic.page.trim()
    : isNonEmptyString(schematic?.source)
      ? schematic.source.trim()
      : null;
  if (declaredSource !== null) {
    const candidates = [resolve(root, declaredSource)];
    if (projectDirRel !== null) candidates.push(resolve(root, projectDirRel, declaredSource));
    candidates.push(resolve(root, 'eda', declaredSource));
    if (!candidates.some((candidate) => isExistingFile(candidate))) {
      return {
        ...base,
        indexPath: null,
        indexExists: false,
        status: 'missing-source',
        message: `Declared schematic source not found: ${declaredSource}`,
      };
    }
  }
  return {
    ...base,
    indexPath: null,
    indexExists: false,
    status: 'ready',
    message:
      declaredSource !== null
        ? `${manifestRel} matches ${adapter} and ${declaredSource} exists`
        : `${manifestRel} matches ${adapter} (no schematic page declared)`,
  };
};
