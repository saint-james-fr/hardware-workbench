import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { assertValidBomRevisionId, bomVersionPath, isValidBomRevisionId } from './bom';
import { buildContext } from './project';
import { resolveInsideRoot, resolveProjectOutput } from './safe-path';

export type AuditFinding = {
  severity: 'error' | 'warning' | 'info';
  code: string;
  ref: string;
  expected: string;
  actual: string;
  next_action: string;
};

export type BredbordAuditReport = {
  ts: string;
  scene: 4;
  report_kind: 'cli-audit';
  seeded: false;
  bom_revision: string | null;
  circuit: string | null;
  findings: AuditFinding[];
  summary: { error: number; warning: number; info: number };
};

export type BredbordAuditOptions = {
  bomRevision?: string;
  netlist?: string;
  out?: string;
  write?: boolean;
  /** Explicit overwrite permission for an existing report artifact (default: refuse). */
  force?: boolean;
  now?: string;
};

export type BredbordAuditResult = {
  report: BredbordAuditReport;
  artifact: string | null;
  sha256: string | null;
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

const findNetlistFile = (root: string, explicit?: string): string | null => {
  if (explicit !== undefined) {
    const abs = resolveInsideRoot(root, explicit, { label: 'Netlist path' });
    if (!existsSync(abs)) throw new Error(`Netlist file not found: ${explicit}`);
    return abs;
  }
  const dir = join(root, 'circuits');
  if (!existsSync(dir)) return null;
  const files: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const abs = join(current, entry.name);
      if (entry.isDirectory()) walk(abs);
      else if (entry.name.endsWith('.yaml') && entry.name !== 'library.yaml') files.push(abs);
    }
  };
  walk(dir);
  files.sort();
  for (const file of files) {
    const parsed = readYamlObject(file);
    if (parsed !== null && isRecord(parsed.parts)) return file;
  }
  return null;
};

const normalizeToken = (value: string): string => value.trim().toUpperCase().replace(/[\s_-]+/g, '');

/** Build and (by default) archive a structured bredbord audit report for a project. */
export const runBredbordAudit = (projectDir: string, options: BredbordAuditOptions = {}): BredbordAuditResult => {
  const root = resolve(projectDir);
  if (!existsSync(join(root, 'hwb.yaml'))) throw new Error(`Not a hardware project (missing hwb.yaml): ${root}`);
  const context = buildContext(root);
  const ts = (options.now ?? new Date().toISOString()).replace(/\.\d+Z$/, 'Z');
  const explicitBomRevision =
    options.bomRevision === undefined ? null : assertValidBomRevisionId(options.bomRevision);
  const netlistAbs = findNetlistFile(root, options.netlist);
  const circuit = netlistAbs === null ? null : relative(root, netlistAbs).split('\\').join('/');
  const circuitDoc = netlistAbs === null ? null : readYamlObject(netlistAbs);
  const circuitParts = circuitDoc !== null && isRecord(circuitDoc.parts) ? circuitDoc.parts : {};
  const circuitRefs = new Set(Object.keys(circuitParts));
  const bomRevision = explicitBomRevision ?? context.bom.revision;
  const bomRevisionValid = bomRevision === null || isValidBomRevisionId(bomRevision);
  const bomDoc =
    bomRevision === null || !bomRevisionValid ? null : readYamlObject(bomVersionPath(root, bomRevision));
  const bomItems =
    bomDoc !== null && Array.isArray(bomDoc.items)
      ? bomDoc.items.filter((item): item is Record<string, unknown> => isRecord(item))
      : null;
  const findings: AuditFinding[] = [];
  const add = (finding: AuditFinding): void => {
    findings.push(finding);
  };

  if (netlistAbs === null) {
    add({
      severity: 'error',
      code: 'NETLIST_MISSING',
      ref: 'circuits/',
      expected: 'At least one circuit netlist YAML with parts under circuits/',
      actual: 'No netlist with parts found',
      next_action: 'Add circuits/<name>.yaml or pass --netlist <project-relative path>',
    });
  }
  if (bomRevision === null) {
    add({
      severity: 'error',
      code: 'BOM_REVISION_MISSING',
      ref: 'bom/current.yaml',
      expected: 'Current BOM revision recorded in bom/current.yaml',
      actual: 'No current BOM revision',
      next_action: 'Record a BOM revision in bom/current.yaml (`hwb bom new-revision`)',
    });
  } else if (!bomRevisionValid) {
    add({
      severity: 'error',
      code: 'BOM_REVISION_MISSING',
      ref: 'bom/current.yaml',
      expected: 'BOM revision id shaped like YYYY-MM-DD-<suffix>',
      actual: `Invalid BOM revision id: ${bomRevision}`,
      next_action: 'Fix bom/current.yaml revision or pass a valid --bom-revision',
    });
  } else if (bomDoc === null) {
    add({
      severity: 'error',
      code: 'BOM_REVISION_MISSING',
      ref: `bom/versions/${bomRevision}.yaml`,
      expected: `BOM revision file bom/versions/${bomRevision}.yaml`,
      actual: 'BOM revision file missing or unreadable',
      next_action: 'Create the BOM revision file or fix bom/current.yaml / --bom-revision',
    });
  }

  if (bomDoc !== null && String(bomDoc.status ?? '') === 'draft') {
    add({
      severity: 'warning',
      code: 'BOM_PROCUREMENT_UNVERIFIED',
      ref: `bom/versions/${bomRevision}.yaml`,
      expected: 'Vendor-verified orderable MPNs/SKUs with pricing when ordering physically',
      actual: `BOM ${bomRevision} is status draft (${bomItems?.length ?? 0} item(s)); MPNs may be generic/unverified`,
      next_action: 'Replace generic MPNs with vendor-verified orderable parts before any physical order',
    });
  }

  for (const finding of context.findings) {
    add({
      severity: finding.severity === 'error' ? 'error' : 'warning',
      code: finding.code,
      ref: finding.ref,
      expected: finding.expected ?? 'Convention-compliant project files',
      actual: finding.actual ?? finding.message,
      next_action: finding.next_action ?? 'Run `hwb validate` and fix the reported finding',
    });
  }

  const lockDir = join(root, 'locks');
  const lockFiles = existsSync(lockDir)
    ? readdirSync(lockDir).filter((name) => name.endsWith('.yaml') && !name.startsWith('_')).sort()
    : [];
  for (const file of lockFiles) {
    const lock = readYamlObject(join(lockDir, file));
    if (lock === null) continue;
    const ref = String(lock.ref ?? '');
    const mpn = String(lock.mpn ?? '');
    const status = String(lock.status ?? 'draft');
    if (status === 'locked') {
      add({
        severity: 'info',
        code: 'PINOUT_HUMAN_LOCKED',
        ref,
        expected: `Human-locked ${mpn} pinout with datasheet evidence`,
        actual: `locks/${file}: status locked, locked_by ${String(lock.locked_by ?? '?')}, locked_at ${String(lock.locked_at ?? '?')}`,
        next_action: 'None — human lock recorded',
      });
    } else {
      add({
        severity: 'warning',
        code: status === 'stale' ? 'PINOUT_STALE' : 'PINOUT_DRAFT_ONLY',
        ref,
        expected: `Human-locked ${mpn} pinout with datasheet evidence (G2)`,
        actual: `locks/${file}: status ${status}`,
        next_action: 'PO/human reviews the datasheet and locks the pinout (agents must not set locked_by: human)',
      });
    }
  }

  if (bomItems !== null) {
    const bomByRef = new Map(bomItems.map((item) => [String(item.ref ?? ''), item]));
    const bomOnly = [...bomByRef.keys()].filter((ref) => ref !== '' && circuitRefs.size > 0 && !circuitRefs.has(ref));
    if (bomOnly.length > 0) {
      add({
        severity: 'info',
        code: 'BOM_REF_NOT_IN_NETLIST',
        ref: bomOnly.join(','),
        expected: 'BOM refs correspond to circuit netlist parts',
        actual: `${bomOnly.length} BOM item(s) absent from ${circuit ?? 'circuit'} (draft/optional/mechanical)`,
        next_action: 'Keep draft BOM-only items labeled until placed in an approved topology',
      });
    }
    const missingFromBom = [...circuitRefs].filter((ref) => !bomByRef.has(ref)).sort();
    if (missingFromBom.length > 0) {
      add({
        severity: 'warning',
        code: 'NETLIST_REF_MISSING_FROM_BOM',
        ref: missingFromBom.join(','),
        expected: 'Every circuit part appears in the current BOM revision',
        actual: `Missing from BOM ${bomRevision ?? ''}: ${missingFromBom.join(', ')}`,
        next_action: 'Add missing refs via a new BOM revision (`hwb bom new-revision`)',
      });
    }
    for (const ref of [...circuitRefs].sort()) {
      const spec = circuitParts[ref];
      if (!isRecord(spec)) continue;
      const specMpn = isNonEmptyString(spec.part) ? spec.part : isNonEmptyString(spec.mpn) ? spec.mpn : null;
      if (specMpn === null) continue;
      const bomItem = bomByRef.get(ref);
      const bomMpn = bomItem !== undefined && isNonEmptyString(bomItem.mpn) ? bomItem.mpn : null;
      if (bomMpn !== null && normalizeToken(bomMpn) !== normalizeToken(specMpn)) {
        add({
          severity: 'warning',
          code: 'MPN_MISMATCH',
          ref,
          expected: `BOM ${bomRevision ?? ''} MPN ${bomMpn}`,
          actual: `${circuit ?? 'circuit'} part ${specMpn}`,
          next_action: 'Reconcile netlist and BOM MPN (or document an accepted equivalent in a new BOM revision)',
        });
      }
    }
  }

  if (context.edaManifest === null) {
    add({
      severity: 'warning',
      code: 'EDA_MANIFEST_MISSING',
      ref: 'eda/manifest.yaml',
      expected: 'Tracked EDA manifest with adapter/project/exports',
      actual: 'No eda/manifest.yaml found',
      next_action: 'Run the configured EDA adapter and record manifest/exports',
    });
  } else {
    const exportsValue = context.edaManifest.exports;
    const exportCount = Array.isArray(exportsValue) ? exportsValue.length : 0;
    add({
      severity: 'info',
      code: 'EDA_MANIFEST',
      ref: 'eda/manifest.yaml',
      expected: 'EDA manifest links schematic/PCB revisions and hashed exports',
      actual: `git_policy=${String(context.edaManifest.git_policy ?? '?')}, ${exportCount} hashed export(s)`,
      next_action: 'None for audit; keep export hashes updated when regenerating artifacts',
    });
  }

  const seededBench = context.bench.filter((event) => event.seeded === true).length;
  if (context.bench.length === 0) {
    add({
      severity: 'info',
      code: 'BENCH_MISSING',
      ref: 'events/bench.jsonl',
      expected: 'Bench checklist/measurements logged (or PO waiver)',
      actual: 'No bench events recorded',
      next_action: 'Run a bench session or record a PO waiver',
    });
  } else if (seededBench === context.bench.length) {
    add({
      severity: 'info',
      code: 'BENCH_SEEDED_ONLY',
      ref: 'events/bench.jsonl',
      expected: 'Live bench measurements or explicit PO waiver',
      actual: `${context.bench.length} bench step(s), all seeded`,
      next_action: 'Keep seeds labeled; live physical bench only if PO exercises it',
    });
  }

  const ordersDir = join(root, 'orders');
  if (existsSync(ordersDir)) {
    for (const entry of readdirSync(ordersDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const rel = `orders/${entry.name}/index.yaml`;
      const order = readYamlObject(join(ordersDir, entry.name, 'index.yaml'));
      if (order === null) continue;
      const mapping = isRecord(order.mapping) ? order.mapping : null;
      const status = typeof mapping?.status === 'string' ? mapping.status : null;
      if (status !== null && status !== 'ok' && status !== 'matched') {
        add({
          severity: 'warning',
          code: 'ORDER_MAPPING_NEEDS_CHECK',
          ref: rel,
          expected: 'Order line ↔ BOM rev ↔ ref mapping resolved',
          actual: `mapping.status: ${status}`,
          next_action: 'Resolve the mapping in the order index manifest',
        });
      } else if (status === 'ok' || status === 'matched') {
        add({
          severity: 'info',
          code: 'ORDER_MAPPING_MATCHED',
          ref: rel,
          expected: 'Order mapping resolved',
          actual: `mapping.status: ${status} (bom_revision ${String(order.bom_revision ?? '?')})`,
          next_action: 'None',
        });
      }
    }
  }

  for (const event of context.openQuestions) {
    add({
      severity: 'warning',
      code: 'OPEN_QUESTION',
      ref: 'events/session.jsonl',
      expected: 'All open questions resolved or explicitly waived',
      actual: typeof event.body === 'string' ? event.body : 'Unresolved open question',
      next_action: 'Resolve the question in decisions/log.jsonl and mark it resolved in session.jsonl',
    });
  }

  const summary = {
    error: findings.filter((finding) => finding.severity === 'error').length,
    warning: findings.filter((finding) => finding.severity === 'warning').length,
    info: findings.filter((finding) => finding.severity === 'info').length,
  };
  const report: BredbordAuditReport = {
    ts,
    scene: 4,
    report_kind: 'cli-audit',
    seeded: false,
    bom_revision: bomRevision,
    circuit,
    findings,
    summary,
  };
  if (options.write === false) return { report, artifact: null, sha256: null };
  const relOut = options.out ?? `reports/bredbord-audit-${ts.slice(0, 10)}.json`;
  const absOut = resolveProjectOutput(root, relOut, { allowedDirs: ['reports'], label: 'Audit output path' });
  const artifact = relative(root, absOut).split('\\').join('/');
  if (existsSync(absOut) && options.force !== true) {
    throw new Error(
      `Audit report already exists (immutable): ${artifact}. Pass --out reports/<new-file>.json or --force to overwrite.`,
    );
  }
  mkdirSync(dirname(absOut), { recursive: true });
  const text = `${JSON.stringify(report, null, 2)}\n`;
  writeFileSync(absOut, text, 'utf8');
  return {
    report,
    artifact,
    sha256: createHash('sha256').update(text).digest('hex'),
  };
};
