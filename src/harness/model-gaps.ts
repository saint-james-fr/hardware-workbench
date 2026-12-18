import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { PARTS, type PartDef } from '../engine/parts';
import { CHIP_MODELS } from '../engine/sim/chips';

export type ModelGapKind = '3d' | 'simulation';
export type ModelGapPriority = 'high' | 'medium' | 'low';
export type ModelGapCode = '3D_GAP' | 'SIM_MODEL_GAP';
export type ModelQuality = 'project-asset' | 'catalog-detailed' | 'catalog-placeholder' | 'catalog-generic' | 'missing';

export type ModelGap = {
  ref: string;
  refs: string[];
  kind: ModelGapKind;
  priority: ModelGapPriority;
  code: ModelGapCode;
  expected: string;
  actual: string;
  next_action: string;
  /** Suggested project asset path for 3D gaps (`assets/parts/<ref>.glb` or `<type>.glb`). */
  asset_hint?: string;
};

export type PartModelStatus = {
  ref: string;
  type: string;
  def: string | null;
  kind: string;
  quality: ModelQuality;
  /** Project-relative path of the attached asset, when one covers this part. */
  asset: string | null;
  sim_modeled: boolean;
};

export type ProjectModelAsset = {
  id: string | null;
  path: string;
  ref: string | null;
  type: string | null;
  exists: boolean;
  in_manifest: boolean;
  sha256: string | null;
  sha256_ok: boolean | null;
  validated_by_human: boolean;
  dimensions_mm: number[] | null;
  source_url: string | null;
  license: string | null;
};

export type ModelGapFinding = {
  severity: 'warning' | 'info';
  code: string;
  ref: string;
  expected: string;
  actual: string;
  next_action: string;
};

export type ModelGapAnalysis = {
  projectDir: string;
  parts: PartModelStatus[];
  gaps: ModelGap[];
  assets: ProjectModelAsset[];
  findings: ModelGapFinding[];
  enclosure: { model: string; ref: string; source: string; asset: string | null } | null;
  summary: {
    circuit_parts: number;
    project_assets: number;
    catalog_detailed: number;
    catalog_placeholder: number;
    catalog_generic: number;
    missing_defs: number;
    gaps_3d: number;
    gaps_sim: number;
    findings: number;
  };
};

export type ModelGapOptions = {
  /** Explicit circuit netlist path (absolute or project-relative). Default: first parts netlist under circuits/. */
  netlist?: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

const MANIFEST_REL = 'assets/parts/manifest.yaml';
const PARTS_DIR_REL = 'assets/parts';

const PART_ALIASES: Readonly<Record<string, string>> = {
  SN74AHCT125N: '74AHCT125',
  SN74HC04N: '74HC04',
  SN74LS04N: '74LS04',
};

const LED_DEFS: Readonly<Record<string, string>> = {
  rouge: 'led-red',
  verte: 'led-green',
  jaune: 'led-yellow',
  bleue: 'led-blue',
  blanche: 'led-white',
  red: 'led-red',
  green: 'led-green',
  yellow: 'led-yellow',
  blue: 'led-blue',
  white: 'led-white',
};

const PARTS_BY_UPPER = new Map(Object.keys(PARTS).map((id) => [id.toUpperCase(), id]));

const findPartDef = (name: string | null): PartDef | null => {
  if (name === null) return null;
  const trimmed = name.trim();
  if (trimmed === '') return null;
  const direct = PARTS[trimmed];
  if (direct !== undefined) return direct;
  const alias = PART_ALIASES[trimmed.toUpperCase()];
  if (alias !== undefined) return PARTS[alias] ?? null;
  const caseInsensitive = PARTS_BY_UPPER.get(trimmed.toUpperCase());
  return caseInsensitive === undefined ? null : (PARTS[caseInsensitive] ?? null);
};

type ResolvedPart = {
  type: string;
  part: string | null;
  def: PartDef | null;
  defId: string | null;
  kind: string;
};

const resolvePart = (spec: Record<string, unknown>): ResolvedPart => {
  const type = isNonEmptyString(spec.type) ? spec.type.trim() : '';
  const part = isNonEmptyString(spec.part) ? spec.part.trim() : isNonEmptyString(spec.mpn) ? spec.mpn.trim() : null;
  let defId: string | null = null;

  switch (type.toLowerCase()) {
    case 'pico-h':
      defId = 'pico';
      break;
    case 'dip': {
      const resolved = findPartDef(part);
      defId = resolved !== null ? resolved.id : part !== null ? null : '74LS08';
      break;
    }
    case 'b0505s':
      defId = 'b0505s';
      break;
    case 'tlp-optocoupler':
      defId = 'tlp-optocoupler';
      break;
    case 'potentiometer':
      defId = 'pot';
      break;
    case 'nmos-2n7000':
      defId = '2N7000';
      break;
    case 'lm78l05':
      defId = 'LM78L05';
      break;
    case 'resistor':
      defId = 'resistor';
      break;
    case 'cap-ceramic':
      defId = 'cap-ceramic';
      break;
    case 'cap-electrolytic':
      defId = 'cap-electrolytic';
      break;
    case 'led-5mm': {
      const color = isNonEmptyString(spec.color) ? spec.color.trim().toLowerCase() : 'rouge';
      defId = LED_DEFS[color] ?? 'led-red';
      break;
    }
    case 'diode':
      defId = part !== null && part.toUpperCase() === '1N4007' ? '1N4007' : '1N4148';
      break;
    case 'jack-3.5mm':
      defId = 'jack-3.5mm';
      break;
    case 'jack-6.35mm':
      defId = 'jack-6.35mm';
      break;
    case 'din5':
      defId = 'din5-midi';
      break;
    default:
      break;
  }

  if (defId === null) {
    const byType = findPartDef(type);
    if (byType !== null) defId = byType.id;
  }
  if (defId === null && part !== null) {
    const byPart = findPartDef(part);
    if (byPart !== null) defId = byPart.id;
  }
  const def = findPartDef(defId);
  return {
    type,
    part,
    def,
    defId: def?.id ?? null,
    kind: def?.kind ?? 'unknown',
  };
};

const isPartModelled = (def: PartDef | null): boolean => {
  if (def === null) return false;
  switch (def.kind) {
    case 'resistor':
    case 'led':
    case 'diode':
    case 'pot':
    case 'slide':
    case 'pushswitch':
    case 'button':
    case 'dipswitch':
    case 'display':
    case 'bargraph':
    case 'network':
    case 'transistor':
    case 'capacitor':
    case 'power':
    case 'nano':
    case 'pico':
    case 'lcd':
    case 'jack':
      return true;
    case 'dip':
      return CHIP_MODELS[def.id] !== undefined;
    case 'sip':
      return def.id === 'b0505s';
    default:
      return false;
  }
};

/** Curated 3D model quality for catalog parts (never imports Three.js/view). */
const classifyCatalogPart = (def: PartDef | null): ModelQuality => {
  if (def === null) return 'missing';
  if (def.id === 'tlp-optocoupler' || def.id === 'b0505s') return 'catalog-detailed';
  switch (def.kind) {
    case 'dip':
      return 'catalog-generic';
    case 'led':
    case 'resistor':
    case 'capacitor':
    case 'diode':
    case 'transistor':
    case 'network':
      return 'catalog-generic';
    case 'sip':
      return 'catalog-generic';
    case 'pot':
    case 'slide':
    case 'pushswitch':
    case 'button':
    case 'dipswitch':
    case 'display':
    case 'bargraph':
    case 'power':
    case 'nano':
    case 'pico':
    case 'lcd':
      return 'catalog-detailed';
    case 'jack':
      return def.id === 'din5-midi' ? 'catalog-detailed' : 'catalog-placeholder';
    default:
      return 'missing';
  }
};

const isInsideDir = (child: string, parent: string): boolean => {
  const rel = relative(parent, child);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
};

const readJsonl = (path: string): Record<string, unknown>[] => {
  if (!existsSync(path)) return [];
  const records: Record<string, unknown>[] = [];
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === '') continue;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (isRecord(parsed)) records.push(parsed);
    } catch {
      // Best-effort scan; validateProject reports JSONL parse problems.
    }
  }
  return records;
};

const collectFiles = (root: string, dirRel: string, pattern: RegExp): string[] => {
  const absDir = join(root, dirRel);
  if (!existsSync(absDir) || !statSync(absDir).isDirectory()) return [];
  const files: string[] = [];
  const walk = (abs: string): void => {
    for (const entry of readdirSync(abs, { withFileTypes: true })) {
      const child = join(abs, entry.name);
      if (entry.isDirectory()) {
        walk(child);
        continue;
      }
      if (!entry.isFile() || !pattern.test(entry.name)) continue;
      files.push(relative(root, child).split('\\').join('/'));
    }
  };
  walk(absDir);
  return files.sort();
};

const ENCLOSURE_MODELS = [
  '1590BB',
  '1590BS',
  '1590DD',
  '1590LB',
  '1590N1',
  '1590NS',
  '1590A',
  '1590B',
  '125BB',
  '125A',
  '125B',
  '1550B',
  '1550G',
  '1032L',
] as const;
const ENCLOSURE_RE = new RegExp(`\\b(${ENCLOSURE_MODELS.join('|')})\\b`, 'gi');

const findFirstEnclosureModel = (text: string): string | null => {
  ENCLOSURE_RE.lastIndex = 0;
  const match = ENCLOSURE_RE.exec(text);
  return match === null ? null : match[1]!.toUpperCase();
};

const findAllEnclosureModels = (text: string): string[] => {
  const found: string[] = [];
  ENCLOSURE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ENCLOSURE_RE.exec(text)) !== null) found.push(match[1]!.toUpperCase());
  return found;
};

const detectEnclosure = (root: string): { model: string; source: string } | null => {
  const decisions = readJsonl(join(root, 'decisions/log.jsonl'));
  for (let i = decisions.length - 1; i >= 0; i--) {
    const decision = decisions[i]!;
    const topic = typeof decision.topic === 'string' ? decision.topic : '';
    const text = typeof decision.decision === 'string' ? decision.decision : '';
    if (!/enclos|form.?factor|mechanical|case|housing|chassis|shell/i.test(topic) || text === '') continue;
    const model = findFirstEnclosureModel(text);
    if (model !== null) {
      return { model, source: `decisions/log.jsonl#${topic || `line-${i + 1}`}` };
    }
  }

  const docFiles = [
    ...collectFiles(root, 'spec', /\.md$/i),
    ...collectFiles(root, 'docs', /\.md$/i),
    ...['README.md', 'AGENTS.md'].filter((name) => existsSync(join(root, name))),
  ];
  const uniqueFiles = [...new Set(docFiles)];

  // Prefer a line that explicitly selects an enclosure.
  for (const rel of uniqueFiles) {
    const text = readFileSync(join(root, rel), 'utf8');
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      if (!ENCLOSURE_RE.test(line)) continue;
      ENCLOSURE_RE.lastIndex = 0;
      if (!/enclos|form.?factor|case|housing|chassis|shell/i.test(line)) continue;
      if (!/select|chosen|choice|stay with|for v1|enclosure\s*[:=]|enclosure is/i.test(line)) continue;
      const model = findFirstEnclosureModel(line);
      if (model !== null) return { model, source: `${rel}:${i + 1}` };
    }
  }

  // Otherwise choose the most-mentioned enclosure model in project docs.
  const counts = new Map<string, { count: number; source: string }>();
  for (const rel of uniqueFiles) {
    const text = readFileSync(join(root, rel), 'utf8');
    for (const model of findAllEnclosureModels(text)) {
      const existing = counts.get(model);
      if (existing === undefined) counts.set(model, { count: 1, source: rel });
      else existing.count += 1;
    }
  }
  let best: { model: string; count: number; source: string } | null = null;
  for (const [model, value] of counts) {
    if (best === null || value.count > best.count) best = { model, count: value.count, source: value.source };
  }
  return best === null ? null : { model: best.model, source: best.source };
};

const resolveNetlistFile = (root: string, explicit?: string): string | null => {
  if (explicit !== undefined) {
    const abs = isAbsolute(explicit) ? resolve(explicit) : resolve(root, explicit);
    return existsSync(abs) ? abs : null;
  }
  const dir = join(root, 'circuits');
  if (!existsSync(dir)) return null;
  const candidates: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const abs = join(current, entry.name);
      if (entry.isDirectory()) walk(abs);
      else if (entry.name.endsWith('.yaml') && entry.name !== 'library.yaml') candidates.push(abs);
    }
  };
  walk(dir);
  candidates.sort();
  for (const file of candidates) {
    try {
      const parsed: unknown = parseYaml(readFileSync(file, 'utf8'));
      if (isRecord(parsed) && isRecord(parsed.parts)) return file;
    } catch {
      // Ignore malformed circuits here; audit/validate report them.
    }
  }
  return null;
};

type ManifestReadResult = {
  assets: ProjectModelAsset[];
  findings: ModelGapFinding[];
};

const numberArray = (value: unknown): number[] | null => {
  if (!Array.isArray(value) || value.length !== 3) return null;
  const nums = value.map((entry) => (typeof entry === 'number' && Number.isFinite(entry) ? entry : NaN));
  return nums.some((entry) => !Number.isFinite(entry) || entry <= 0) ? null : nums;
};

const readAssetManifest = (root: string): ManifestReadResult => {
  const partsDir = join(root, PARTS_DIR_REL);
  const manifestAbs = join(root, MANIFEST_REL);
  const assets: ProjectModelAsset[] = [];
  const findings: ModelGapFinding[] = [];

  let rawList: unknown[] = [];
  if (existsSync(manifestAbs)) {
    let parsed: unknown;
    let parseFailed = false;
    try {
      parsed = parseYaml(readFileSync(manifestAbs, 'utf8'));
    } catch (error) {
      parseFailed = true;
      findings.push({
        severity: 'warning',
        code: '3D_ASSET_MANIFEST_INVALID',
        ref: MANIFEST_REL,
        expected: 'Valid YAML manifest with an `assets` list',
        actual: `YAML parse error: ${error instanceof Error ? error.message : String(error)}`,
        next_action: 'Fix assets/parts/manifest.yaml syntax (see docs/conventions/3d-models.md)',
      });
    }
    if (!parseFailed) {
      let parsedList: unknown[] | null = null;
      if (Array.isArray(parsed)) parsedList = parsed;
      else if (isRecord(parsed)) {
        if (Array.isArray(parsed.assets)) parsedList = parsed.assets;
        else if (Array.isArray(parsed.models)) parsedList = parsed.models;
        else if (Array.isArray(parsed.parts)) parsedList = parsed.parts;
        else if (Object.keys(parsed).length === 0) parsedList = [];
      }
      if (parsedList === null) {
        findings.push({
          severity: 'warning',
          code: '3D_ASSET_MANIFEST_INVALID',
          ref: MANIFEST_REL,
          expected: 'Mapping with an `assets:` list (may be empty)',
          actual: parsed === null || parsed === undefined ? 'empty manifest' : 'missing assets list',
          next_action: 'Add `assets: [...]` to assets/parts/manifest.yaml (see docs/conventions/3d-models.md)',
        });
      } else {
        rawList = parsedList;
      }
    }
  }

  const seenPaths = new Set<string>();
  rawList.forEach((rawEntry, index) => {
    const entryRef = `${MANIFEST_REL}#assets[${index}]`;
    if (!isRecord(rawEntry)) {
      findings.push({
        severity: 'warning',
        code: '3D_ASSET_MANIFEST_ENTRY',
        ref: entryRef,
        expected: 'Asset entry mapping with id/path/ref/type/provenance fields',
        actual: `entry is ${Array.isArray(rawEntry) ? 'a list' : typeof rawEntry}`,
        next_action: 'Fix the manifest entry shape (see docs/conventions/3d-models.md)',
      });
      return;
    }
    const rawPath = isNonEmptyString(rawEntry.path)
      ? rawEntry.path.trim()
      : isNonEmptyString(rawEntry.file)
        ? rawEntry.file.trim()
        : null;
    if (rawPath === null) {
      findings.push({
        severity: 'warning',
        code: '3D_ASSET_MANIFEST_FIELD',
        ref: entryRef,
        expected: 'Non-empty `path` (e.g. assets/parts/enclosure-1590b.glb)',
        actual: 'missing path',
        next_action: 'Add the project-relative asset path to the manifest entry',
      });
      return;
    }
    const declared = rawPath.replace(/\\/g, '/');
    const projectCandidate = resolve(root, declared);
    const partsCandidate = resolve(partsDir, declared);
    let abs: string | null = null;
    if (isInsideDir(projectCandidate, partsDir)) abs = projectCandidate;
    else if (isInsideDir(partsCandidate, partsDir)) abs = partsCandidate;
    if (abs === null) {
      findings.push({
        severity: 'warning',
        code: '3D_ASSET_MANIFEST_PATH',
        ref: entryRef,
        expected: 'Asset path inside assets/parts/ (relative to project root or assets/parts/)',
        actual: rawPath,
        next_action: 'Move the asset under assets/parts/ and fix the manifest path',
      });
      return;
    }
    const relPath = relative(root, abs).split('\\').join('/');
    if (!/\.(?:glb|gltf)$/i.test(relPath)) {
      findings.push({
        severity: 'warning',
        code: '3D_ASSET_MANIFEST_PATH',
        ref: relPath,
        expected: '3D asset with .glb or .gltf extension under assets/parts/',
        actual: relPath,
        next_action: 'Convert/export the model as .glb (or .gltf) and update the manifest path',
      });
    }
    if (seenPaths.has(relPath.toLowerCase())) {
      findings.push({
        severity: 'warning',
        code: '3D_ASSET_MANIFEST_DUPLICATE',
        ref: relPath,
        expected: 'One manifest entry per asset path',
        actual: `duplicate entry in ${entryRef}`,
        next_action: 'Remove the duplicate manifest entry',
      });
      return;
    }
    seenPaths.add(relPath.toLowerCase());

    const exists = existsSync(abs) && statSync(abs).isFile();
    if (!exists) {
      findings.push({
        severity: 'warning',
        code: '3D_ASSET_MANIFEST_MISSING_ASSET',
        ref: relPath,
        expected: `Existing asset file listed by ${entryRef}`,
        actual: 'File is missing on disk',
        next_action: 'Attach the .glb under assets/parts/ or remove/fix the stale manifest entry',
      });
    }

    const fieldCheck = (key: string, check: (value: unknown) => string | null): void => {
      if (!(key in rawEntry) || rawEntry[key] === undefined || rawEntry[key] === null) return;
      const issue = check(rawEntry[key]);
      if (issue !== null) {
        findings.push({
          severity: 'warning',
          code: '3D_ASSET_MANIFEST_FIELD',
          ref: relPath,
          expected: `${key} has a valid value`,
          actual: issue,
          next_action: 'Fix the manifest field (see docs/conventions/3d-models.md)',
        });
      }
    };
    fieldCheck('source_url', (value) => (isNonEmptyString(value) ? null : 'must be a non-empty string'));
    fieldCheck('license', (value) => (isNonEmptyString(value) ? null : 'must be a non-empty string'));
    fieldCheck('dimensions_mm', (value) =>
      numberArray(value) === null ? 'must be three positive numbers [x, y, z] in mm' : null,
    );
    fieldCheck('units', (value) => (isNonEmptyString(value) ? null : 'must be a non-empty string'));
    fieldCheck('validated_by_human', (value) => (typeof value === 'boolean' ? null : 'must be boolean'));
    fieldCheck('modeler', (value) => (isNonEmptyString(value) ? null : 'must be a non-empty string'));
    fieldCheck('date', (value) => (isNonEmptyString(value) ? null : 'must be a non-empty string'));
    fieldCheck('id', (value) => (isNonEmptyString(value) ? null : 'must be a non-empty string'));
    fieldCheck('ref', (value) => (isNonEmptyString(value) ? null : 'must be a non-empty string'));
    fieldCheck('type', (value) => (isNonEmptyString(value) ? null : 'must be a non-empty string'));
    fieldCheck('notes', (value) => (typeof value === 'string' ? null : 'must be a string'));

    let declaredSha: string | null = isNonEmptyString(rawEntry.sha256) ? rawEntry.sha256.trim().toLowerCase() : null;
    let shaOk: boolean | null = null;
    if ('sha256' in rawEntry && rawEntry.sha256 !== undefined && rawEntry.sha256 !== null) {
      if (declaredSha === null || !/^[0-9a-f]{64}$/.test(declaredSha)) {
        findings.push({
          severity: 'warning',
          code: '3D_ASSET_MANIFEST_FIELD',
          ref: relPath,
          expected: 'sha256: 64-character hex digest',
          actual: String(rawEntry.sha256),
          next_action: 'Record the asset sha256 (e.g. `shasum -a 256 <asset>`)',
        });
        declaredSha = null;
      } else if (exists) {
        const actualSha = createHash('sha256').update(readFileSync(abs)).digest('hex');
        shaOk = actualSha === declaredSha;
        if (!shaOk) {
          findings.push({
            severity: 'warning',
            code: '3D_ASSET_HASH_MISMATCH',
            ref: relPath,
            expected: declaredSha,
            actual: actualSha,
            next_action: 'Re-check the asset file or update the manifest sha256 deliberately',
          });
        }
      }
    }
    const id = isNonEmptyString(rawEntry.id) ? rawEntry.id.trim() : null;
    const ref = isNonEmptyString(rawEntry.ref) ? rawEntry.ref.trim() : null;
    const type = isNonEmptyString(rawEntry.type) ? rawEntry.type.trim() : null;
    const dimensions = numberArray(rawEntry.dimensions_mm);
    assets.push({
      id: id ?? basename(relPath).replace(/\.(?:glb|gltf)$/i, ''),
      path: relPath,
      ref,
      type,
      exists,
      in_manifest: true,
      sha256: declaredSha,
      sha256_ok: shaOk,
      validated_by_human: rawEntry.validated_by_human === true,
      dimensions_mm: dimensions,
      source_url: isNonEmptyString(rawEntry.source_url) ? rawEntry.source_url.trim() : null,
      license: isNonEmptyString(rawEntry.license) ? rawEntry.license.trim() : null,
    });
  });

  // Discover .glb/.gltf files that are present but not registered in the manifest.
  const diskFiles = collectFiles(root, PARTS_DIR_REL, /\.(?:glb|gltf)$/i);
  for (const relPath of diskFiles) {
    if (seenPaths.has(relPath.toLowerCase())) continue;
    const fileName = basename(relPath);
    const abs = join(root, relPath);
    assets.push({
      id: fileName.replace(/\.(?:glb|gltf)$/i, ''),
      path: relPath,
      ref: null,
      type: null,
      exists: existsSync(abs) && statSync(abs).isFile(),
      in_manifest: false,
      sha256: null,
      sha256_ok: null,
      validated_by_human: false,
      dimensions_mm: null,
      source_url: null,
      license: null,
    });
  }

  for (const asset of assets) {
    if (!asset.exists) continue;
    findings.push({
      severity: 'info',
      code: '3D_ASSET_OK',
      ref: asset.path,
      expected: asset.in_manifest
        ? 'Project 3D asset with traceable manifest provenance'
        : 'Project 3D asset (recognized by filename; manifest recommended)',
      actual: `${asset.path} present${asset.sha256_ok === true ? ', sha256 ok' : ''}${
        asset.validated_by_human
          ? ', validated_by_human: true'
          : ', validated_by_human: false (awaiting human validation when fit/precision matters)'
      }${asset.in_manifest ? '' : ' (no assets/parts/manifest.yaml entry)'}`,
      next_action: asset.in_manifest
        ? asset.validated_by_human
          ? 'None — human validation recorded'
          : 'Human validates model/proportions and sets validated_by_human: true when fit matters'
        : 'Register provenance fields in assets/parts/manifest.yaml (source_url/license/dimensions_mm/sha256/validated_by_human)',
    });
  }

  return { assets, findings };
};

const assetNames = (asset: ProjectModelAsset): string[] => {
  const names = new Set<string>();
  if (asset.id !== null) names.add(asset.id.toLowerCase());
  if (asset.ref !== null) names.add(asset.ref.toLowerCase());
  if (asset.type !== null) names.add(asset.type.toLowerCase());
  names.add(
    basename(asset.path)
      .replace(/\.(?:glb|gltf)$/i, '')
      .toLowerCase(),
  );
  return [...names];
};

const findMatchingAsset = (
  assets: ProjectModelAsset[],
  candidates: Array<string | null | undefined>,
): ProjectModelAsset | null => {
  const tokens = new Set(
    candidates.filter((value): value is string => isNonEmptyString(value)).map((value) => value.trim().toLowerCase()),
  );
  if (tokens.size === 0) return null;
  for (const asset of assets) {
    if (!asset.exists) continue;
    if (assetNames(asset).some((name) => tokens.has(name))) return asset;
  }
  return null;
};

const uniqueSorted = (values: Iterable<string>): string[] =>
  [...new Set(values)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

/** Analyze 3D and simulation model gaps for a hardware project. Read-only. */
export const analyzeModelGaps = (projectDir: string, options: ModelGapOptions = {}): ModelGapAnalysis => {
  const root = resolve(projectDir);
  const manifest = readAssetManifest(root);
  const assets = manifest.assets;
  const findings: ModelGapFinding[] = [...manifest.findings];
  const gaps: ModelGap[] = [];

  const netlistAbs = resolveNetlistFile(root, options.netlist);
  let circuitParts: Record<string, unknown> = {};
  if (netlistAbs !== null) {
    try {
      const parsed: unknown = parseYaml(readFileSync(netlistAbs, 'utf8'));
      if (isRecord(parsed) && isRecord(parsed.parts)) circuitParts = parsed.parts;
    } catch {
      // audit/validate report circuit parse errors.
    }
  }

  const parts: PartModelStatus[] = [];
  const missingGaps: ModelGap[] = [];
  const placeholderGroups = new Map<string, { refs: string[]; type: string; def: string | null; kind: string }>();
  const simGroups = new Map<
    string,
    { refs: string[]; type: string; def: string | null; kind: string; unknown: boolean }
  >();

  for (const ref of uniqueSorted(Object.keys(circuitParts))) {
    const spec = isRecord(circuitParts[ref]) ? circuitParts[ref] : {};
    const resolved = resolvePart(spec);
    const asset = findMatchingAsset(assets, [ref, resolved.type, resolved.defId, resolved.part]);
    const catalogQuality = classifyCatalogPart(resolved.def);
    const quality: ModelQuality = asset !== null ? 'project-asset' : catalogQuality;
    const simModeled = isPartModelled(resolved.def);

    parts.push({
      ref,
      type: resolved.type,
      def: resolved.defId,
      kind: resolved.kind,
      quality,
      asset: asset?.path ?? null,
      sim_modeled: simModeled,
    });

    if (quality === 'missing') {
      missingGaps.push({
        ref,
        refs: [ref],
        kind: '3d',
        priority: 'high',
        code: '3D_GAP',
        expected: 'Catalog 3D definition or project asset for custom/unknown part',
        actual: `${ref}: unknown part type "${resolved.type || '(missing type)'}"${
          resolved.part !== null ? ` (part ${resolved.part})` : ''
        } has no catalog 3D definition and no attached asset under assets/parts/`,
        next_action:
          'Use the hardware-3d-model skill: identify package/mechanical details from datasheet/BOM, source or model a high-fidelity asset from traceable dimensions, attach assets/parts/<ref>.glb (or <type>.glb) and register it in assets/parts/manifest.yaml; human validates precision/fit; no in-app mesh pipeline',
        asset_hint: `assets/parts/${ref}.glb`,
      });
    } else if (quality === 'catalog-placeholder') {
      const key = `${resolved.type}:${resolved.defId ?? ''}`;
      const group = placeholderGroups.get(key) ?? {
        refs: [],
        type: resolved.type,
        def: resolved.defId,
        kind: resolved.kind,
      };
      group.refs.push(ref);
      placeholderGroups.set(key, group);
    }

    if (!simModeled) {
      const key = resolved.defId ?? (resolved.type || 'unknown');
      const group = simGroups.get(key) ?? {
        refs: [],
        type: resolved.defId ?? resolved.type,
        def: resolved.defId,
        kind: resolved.kind,
        unknown: resolved.def === null,
      };
      group.refs.push(ref);
      simGroups.set(key, group);
    }
  }

  // Enclosure gap from spec/project docs/decisions.
  const enclosureDetected = detectEnclosure(root);
  let enclosure: ModelGapAnalysis['enclosure'] = null;
  if (enclosureDetected !== null) {
    const model = enclosureDetected.model;
    const modelLower = model.toLowerCase();
    const ref = `ENCLOSURE.${model}`;
    const asset = findMatchingAsset(assets, [
      ref,
      model,
      'enclosure',
      `enclosure-${modelLower}`,
      `enclosure.${modelLower}`,
      `enclosure_${modelLower}`,
      `enclosure-${model}`,
    ]);
    enclosure = { model, ref, source: enclosureDetected.source, asset: asset?.path ?? null };
    if (asset === null) {
      gaps.push({
        ref,
        refs: [ref],
        kind: '3d',
        priority: 'high',
        code: '3D_GAP',
        expected: `Optional simplified ${model} enclosure shell mesh (mechanical fit reference; non-blocking)`,
        actual: `${enclosureDetected.source} selects ${model} enclosure; no project 3D asset under assets/parts/ (desk/catalog has no enclosure mesh)`,
        next_action: `Use the hardware-3d-model skill: source ${model} outer dimensions from the manufacturer drawing (e.g. Hammond), model a simplified shell in mm, attach assets/parts/enclosure-${modelLower}.glb and add a provenance entry to assets/parts/manifest.yaml (source_url, license, dimensions_mm, sha256, validated_by_human); human validates fit/drilling; no in-app mesh pipeline`,
        asset_hint: `assets/parts/enclosure-${modelLower}.glb`,
      });
    }
  }

  for (const gap of missingGaps) gaps.push(gap);

  for (const group of placeholderGroups.values()) {
    const refs = uniqueSorted(group.refs);
    const ref = refs.join(',');
    const type = group.type || group.def || 'connector';
    gaps.push({
      ref,
      refs,
      kind: '3d',
      priority: 'medium',
      code: '3D_GAP',
      expected: `Specific ${type} connector model (or type-shared asset) instead of catalog placeholder`,
      actual: `${ref}: catalog ${type} uses a generic placeholder box/barrel model (${group.kind}); no project asset under assets/parts/`,
      next_action: `Use the hardware-3d-model skill: source/model the specific ${type} from the manufacturer drawing or datasheet (mm dimensions, mounting datum), attach assets/parts/${
        refs.length === 1 ? refs[0] : type
      }.glb (type-shared assets/parts/${type}.glb is also recognized), update assets/parts/manifest.yaml; human validates panel fit/drilling`,
      asset_hint: `assets/parts/${type}.glb`,
    });
  }

  for (const [key, group] of [...simGroups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const refs = uniqueSorted(group.refs);
    const ref = refs.join(',');
    const label = group.type || key;
    gaps.push({
      ref,
      refs,
      kind: 'simulation',
      priority: group.unknown ? 'medium' : 'low',
      code: 'SIM_MODEL_GAP',
      expected: `Simulation model or documented deferral for ${label}${group.kind !== 'unknown' ? ` (${group.kind})` : ''}`,
      actual: `${ref}: ${label}${group.kind !== 'unknown' ? ` (${group.kind})` : ''} has no simulator model; readings may float/inert (unmodelled_part diagnostic)`,
      next_action: `Non-blocking: optionally research ${label} behavior from its datasheet and propose a dedicated simulator model in src/engine/sim with tests; see the hardware-3d-model skill gap workflow and assets/parts/manifest.yaml provenance convention`,
    });
  }

  const summary = {
    circuit_parts: parts.length,
    project_assets: assets.filter((asset) => asset.exists).length,
    catalog_detailed: parts.filter((part) => part.quality === 'catalog-detailed').length,
    catalog_placeholder: parts.filter((part) => part.quality === 'catalog-placeholder').length,
    catalog_generic: parts.filter((part) => part.quality === 'catalog-generic').length,
    missing_defs: parts.filter((part) => part.quality === 'missing').length,
    gaps_3d: gaps.filter((gap) => gap.code === '3D_GAP').length,
    gaps_sim: gaps.filter((gap) => gap.code === 'SIM_MODEL_GAP').length,
    findings: findings.length,
  };

  return { projectDir: root, parts, gaps, assets, findings, enclosure, summary };
};
