import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { validateBomRevisions } from './bom.js';
import { validateDatasheets } from './datasheet.js';

const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const PROJECT_TEMPLATE_DIR = join(REPO_ROOT, 'docs/conventions/templates/project');

export type Severity = 'error' | 'warning';

export type Finding = {
  code: string;
  severity: Severity;
  ref: string;
  message: string;
  expected?: string;
  actual?: string;
  next_action?: string;
};

export type GitPolicy = 'track' | 'ignore' | 'manifest_only';
export type ProjectMode = 'full' | 'desk';

export type HwbManifest = {
  name: string;
  mode: ProjectMode;
  adapters: { schematic: string; pcb: string };
  visualizer: { repo: string; circuits_dir: string };
  eda?: { project_dir: string; git_policy: GitPolicy };
};

export type HwbContext = {
  projectDir: string;
  manifest: HwbManifest | null;
  specFiles: string[];
  decisions: Record<string, unknown>[];
  openQuestions: Record<string, unknown>[];
  toolRuns: Record<string, unknown>[];
  bench: Record<string, unknown>[];
  locks: { ref: string; mpn: string; status: string }[];
  bom: { revision: string | null; reason: string | null; versions: string[] };
  edaManifest: Record<string, unknown> | null;
  findings: Finding[];
};

const ADAPTERS = new Set(['easyeda-mcp', 'kicad', 'skidl', 'import-only']);
const GIT_POLICIES = new Set<GitPolicy>(['track', 'ignore', 'manifest_only']);
const LOCK_STATUSES = new Set(['draft', 'locked', 'stale']);
const BENCH_RESULTS = new Set(['pass', 'fail', 'skip']);

const FULL_PROJECT_DIRS = [
  'spec',
  'bom/versions',
  'bom/exports',
  'circuits',
  'datasheets',
  'decisions',
  'events',
  'eda',
  'locks',
  'orders',
  'pcb/versions',
  'reports',
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

const readText = (path: string): string | null => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
};

const parseYamlObject = (
  path: string,
  ref: string,
  codePrefix: string,
  findings: Finding[],
): Record<string, unknown> | null => {
  const text = readText(path);
  if (text === null) return null;
  try {
    const parsed: unknown = parseYaml(text);
    if (!isRecord(parsed)) {
      findings.push({
        code: `${codePrefix}_INVALID`,
        severity: 'error',
        ref,
        message: 'YAML root must be a mapping/object',
      });
      return null;
    }
    return parsed;
  } catch (error) {
    findings.push({
      code: `${codePrefix}_PARSE`,
      severity: 'error',
      ref,
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
};

export const validateManifest = (projectDir: string, findings: Finding[]): HwbManifest | null => {
  const path = join(projectDir, 'hwb.yaml');
  const raw = parseYamlObject(path, 'hwb.yaml', 'HWB_MANIFEST', findings);
  if (raw === null) {
    if (!existsSync(path)) {
      findings.push({
        code: 'HWB_MANIFEST_MISSING',
        severity: 'error',
        ref: 'hwb.yaml',
        message: 'hwb.yaml is required at the project root',
        next_action: 'Copy docs/conventions/templates/project/hwb.yaml or run `hwb project new <dir>`',
      });
    }
    return null;
  }

  const requireString = (value: unknown, ref: string): string | null => {
    if (isNonEmptyString(value)) return value;
    findings.push({
      code: 'HWB_MANIFEST_FIELD',
      severity: 'error',
      ref: 'hwb.yaml',
      message: `${ref} must be a non-empty string`,
      next_action: `Set ${ref} in hwb.yaml`,
    });
    return null;
  };

  const name = requireString(raw.name, 'name');
  const modeValue = raw.mode;
  let mode: ProjectMode | null = null;
  if (modeValue === 'full' || modeValue === 'desk') mode = modeValue;
  else {
    findings.push({
      code: 'HWB_MANIFEST_FIELD',
      severity: 'error',
      ref: 'hwb.yaml',
      message: 'mode must be `full` or `desk`',
      actual: String(modeValue),
      next_action: 'Set mode: full (default) or mode: desk',
    });
  }

  const adaptersRaw = isRecord(raw.adapters) ? raw.adapters : null;
  if (adaptersRaw === null) {
    findings.push({
      code: 'HWB_MANIFEST_FIELD',
      severity: 'error',
      ref: 'hwb.yaml',
      message: 'adapters.schematic and adapters.pcb are required',
    });
  }
  const checkAdapter = (key: 'schematic' | 'pcb'): string | null => {
    const value = adaptersRaw?.[key];
    if (typeof value === 'string' && ADAPTERS.has(value)) return value;
    findings.push({
      code: 'HWB_ADAPTER_INVALID',
      severity: 'error',
      ref: 'hwb.yaml',
      message: `adapters.${key} must be one of: ${[...ADAPTERS].join(', ')}`,
      actual: String(value),
      next_action: `Set adapters.${key} in hwb.yaml`,
    });
    return null;
  };
  const schematic = checkAdapter('schematic');
  const pcb = checkAdapter('pcb');

  const visualizerRaw = isRecord(raw.visualizer) ? raw.visualizer : null;
  const visualizerRepo = requireString(visualizerRaw?.repo, 'visualizer.repo');
  const circuitsDir = requireString(visualizerRaw?.circuits_dir, 'visualizer.circuits_dir');

  let eda: HwbManifest['eda'];
  if (isRecord(raw.eda)) {
    const projectDirValue = requireString(raw.eda.project_dir, 'eda.project_dir');
    const policyValue = raw.eda.git_policy;
    if (typeof policyValue !== 'string' || !GIT_POLICIES.has(policyValue as GitPolicy)) {
      findings.push({
        code: 'HWB_EDA_POLICY_INVALID',
        severity: 'error',
        ref: 'hwb.yaml',
        message: `eda.git_policy must be one of: ${[...GIT_POLICIES].join(', ')}`,
        actual: String(policyValue),
        next_action: 'Set eda.git_policy in hwb.yaml (default: ignore)',
      });
    }
    if (projectDirValue !== null && typeof policyValue === 'string' && GIT_POLICIES.has(policyValue as GitPolicy)) {
      eda = { project_dir: projectDirValue, git_policy: policyValue as GitPolicy };
    }
  }

  if (
    name === null ||
    mode === null ||
    schematic === null ||
    pcb === null ||
    visualizerRepo === null ||
    circuitsDir === null
  ) {
    return null;
  }

  return {
    name,
    mode,
    adapters: { schematic, pcb },
    visualizer: { repo: visualizerRepo, circuits_dir: circuitsDir },
    ...(eda !== undefined ? { eda } : {}),
  };
};

type JsonlStream = {
  path: string;
  required: string[];
  validate: (record: Record<string, unknown>, ref: string, findings: Finding[]) => void;
};

const checkResultEnum = (record: Record<string, unknown>, ref: string, findings: Finding[]): void => {
  if (typeof record.result === 'string' && !BENCH_RESULTS.has(record.result)) {
    findings.push({
      code: 'JSONL_FIELD_VALUE',
      severity: 'error',
      ref,
      message: `result must be one of: ${[...BENCH_RESULTS].join(', ')}`,
      actual: record.result,
      next_action: 'Use pass | fail | skip',
    });
  }
};

const JSONL_STREAMS: JsonlStream[] = [
  {
    path: 'decisions/log.jsonl',
    required: ['ts', 'kind', 'topic', 'decision'],
    validate: () => {},
  },
  {
    path: 'events/tool.jsonl',
    required: ['ts', 'kind', 'tool'],
    validate: () => {},
  },
  {
    path: 'events/session.jsonl',
    required: ['ts', 'kind', 'body'],
    validate: () => {},
  },
  {
    path: 'events/bench.jsonl',
    required: ['ts', 'kind', 'step', 'result'],
    validate: checkResultEnum,
  },
];

const validateJsonl = (projectDir: string, stream: JsonlStream, findings: Finding[]): void => {
  const text = readText(join(projectDir, stream.path));
  if (text === null) return;
  const lines = text.split(/\r?\n/);
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed.length === 0) return;
    const ref = `${stream.path}:${index + 1}`;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (error) {
      findings.push({
        code: 'JSONL_PARSE',
        severity: 'error',
        ref,
        message: error instanceof Error ? error.message : String(error),
        next_action: 'One JSON object per line, valid JSON, no trailing commas',
      });
      return;
    }
    if (!isRecord(parsed)) {
      findings.push({
        code: 'JSONL_NOT_OBJECT',
        severity: 'error',
        ref,
        message: 'Each JSONL line must be a JSON object',
      });
      return;
    }
    for (const key of stream.required) {
      if (!(key in parsed) || parsed[key] === null || parsed[key] === '') {
        findings.push({
          code: 'JSONL_FIELD_MISSING',
          severity: 'error',
          ref,
          message: `Missing required field \`${key}\` for ${stream.path}`,
          expected: stream.required.join(', '),
          actual: Object.keys(parsed).join(', ') || '(empty)',
          next_action: `Add \`${key}\` (see docs/conventions/jsonl-events.md)`,
        });
      }
    }
    if (typeof parsed.ts === 'string' && !/^\d{4}-\d{2}-\d{2}T/.test(parsed.ts)) {
      findings.push({
        code: 'JSONL_TS_FORMAT',
        severity: 'warning',
        ref,
        message: 'ts should be an ISO-8601 UTC timestamp (YYYY-MM-DDTHH:MM:SSZ)',
        actual: parsed.ts,
      });
    }
    stream.validate(parsed, ref, findings);
  });
};

type CircuitPartUse = {
  circuit: string;
  spec: Record<string, unknown>;
  usedPins: Set<string>;
  allPinsUnconnected: boolean;
};

const sortPins = (pins: Iterable<string>): string[] =>
  [...pins].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

const normalizeMpn = (value: string): string => value.trim().toUpperCase();

const normalizePackage = (value: string): string => value.trim().toUpperCase().replace(/[\s_-]+/g, '');

const deriveCircuitPackage = (spec: Record<string, unknown>): string | null => {
  if (isNonEmptyString(spec.package)) return spec.package.trim();
  if (typeof spec.type === 'string') {
    if (spec.type === 'dip' && typeof spec.pins === 'number' && Number.isFinite(spec.pins)) {
      return `DIP-${spec.pins}`;
    }
    const dipMatch = /^dip-(\d+)$/i.exec(spec.type);
    if (dipMatch !== null) return `DIP-${dipMatch[1]}`;
  }
  return null;
};

const isTimestampAfter = (left: string, right: string): boolean => {
  const a = Date.parse(left);
  const b = Date.parse(right);
  return Number.isFinite(a) && Number.isFinite(b) ? a > b : left > right;
};

const collectCircuitParts = (projectDir: string): Map<string, CircuitPartUse[]> | null => {
  const circuitsDir = join(projectDir, 'circuits');
  if (!existsSync(circuitsDir)) return null;
  const uses = new Map<string, CircuitPartUse[]>();
  let sawParts = false;
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
        continue;
      }
      if (!entry.name.endsWith('.yaml') || entry.name === 'library.yaml') continue;
      try {
        const parsed: unknown = parseYaml(readFileSync(abs, 'utf8'));
        if (!isRecord(parsed) || !isRecord(parsed.parts)) continue;
        sawParts = true;
        const circuit = relative(projectDir, abs).split('\\').join('/');
        const nets = isRecord(parsed.nets) ? parsed.nets : {};
        const unconnected = Array.isArray(parsed.unconnected) ? parsed.unconnected : [];
        for (const [partRef, rawSpec] of Object.entries(parsed.parts)) {
          const spec = isRecord(rawSpec) ? rawSpec : {};
          const usedPins = new Set<string>();
          let allPinsUnconnected = false;
          const prefix = `${partRef}.`;
          for (const pins of Object.values(nets)) {
            if (!Array.isArray(pins)) continue;
            for (const pin of pins) {
              if (typeof pin === 'string' && pin.startsWith(prefix)) {
                usedPins.add(pin.slice(prefix.length));
              }
            }
          }
          for (const entry of unconnected) {
            if (typeof entry !== 'string') continue;
            if (entry === `${partRef}.*`) {
              allPinsUnconnected = true;
            } else if (entry.startsWith(prefix)) {
              usedPins.add(entry.slice(prefix.length));
            }
          }
          const list = uses.get(partRef) ?? [];
          list.push({ circuit, spec, usedPins, allPinsUnconnected });
          uses.set(partRef, list);
        }
      } catch {
        /* circuit YAML validity is checked by the visualizer, not this pass */
      }
    }
  };
  walk(circuitsDir);
  return sawParts ? uses : null;
};

const validateLocks = (projectDir: string, findings: Finding[]): void => {
  const dir = join(projectDir, 'locks');
  if (!existsSync(dir)) return;
  const circuitParts = collectCircuitParts(projectDir);
  const files = readdirSync(dir).filter((name) => name.endsWith('.yaml') && !name.startsWith('_'));
  for (const file of files) {
    const ref = `locks/${file}`;
    const lock = parseYamlObject(join(dir, file), ref, 'LOCK', findings);
    if (lock === null) continue;
    for (const key of ['ref', 'mpn', 'status']) {
      if (!isNonEmptyString(lock[key])) {
        findings.push({
          code: 'LOCK_FIELD_MISSING',
          severity: 'error',
          ref,
          message: `Lock requires \`${key}\``,
          next_action: 'See docs/conventions/locks.md',
        });
      }
    }
    if (typeof lock.status === 'string' && !LOCK_STATUSES.has(lock.status)) {
      findings.push({
        code: 'LOCK_STATUS_INVALID',
        severity: 'error',
        ref,
        message: `status must be one of: ${[...LOCK_STATUSES].join(', ')}`,
        actual: lock.status,
      });
    }
    if (!isRecord(lock.pinout)) {
      findings.push({
        code: 'LOCK_FIELD_MISSING',
        severity: 'error',
        ref,
        message: 'Lock requires a `pinout` mapping',
      });
    } else if (lock.status === 'locked' && Object.keys(lock.pinout).length === 0) {
      findings.push({
        code: 'LOCK_PINOUT_EMPTY',
        severity: 'error',
        ref,
        message: 'A locked component needs at least one pinout entry',
      });
    }
    if (!Array.isArray(lock.evidence)) {
      findings.push({
        code: 'LOCK_FIELD_MISSING',
        severity: 'error',
        ref,
        message: 'Lock requires an `evidence` list',
      });
    } else {
      if (lock.status === 'locked' && lock.evidence.length === 0) {
        findings.push({
          code: 'LOCK_EVIDENCE_EMPTY',
          severity: 'error',
          ref,
          message: 'A locked component needs at least one evidence entry',
        });
      }
      lock.evidence.forEach((entry, index) => {
        const entryRef = `${ref}#evidence[${index}]`;
        if (!isRecord(entry)) {
          findings.push({
            code: 'LOCK_EVIDENCE_INVALID',
            severity: 'error',
            ref: entryRef,
            message: 'Lock evidence entry must be a mapping/object',
          });
          return;
        }
        if (!isNonEmptyString(entry.type)) {
          findings.push({
            code: 'LOCK_EVIDENCE_FIELD',
            severity: 'error',
            ref: entryRef,
            message: 'Lock evidence entry requires non-empty `type`',
          });
        }
        if (entry.sha256_file !== undefined) {
          if (!isNonEmptyString(entry.sha256_file)) {
            findings.push({
              code: 'LOCK_EVIDENCE_FIELD',
              severity: 'error',
              ref: entryRef,
              message: '`sha256_file` must be a non-empty relative path',
            });
          } else {
            const abs = resolve(projectDir, entry.sha256_file);
            const rel = relative(projectDir, abs);
            if (rel.startsWith('..') || rel.includes('..')) {
              findings.push({
                code: 'LOCK_EVIDENCE_PATH',
                severity: 'error',
                ref: entryRef,
                message: '`sha256_file` must stay inside the project',
                actual: entry.sha256_file,
              });
            } else if (!existsSync(abs)) {
              findings.push({
                code: 'LOCK_EVIDENCE_MISSING',
                severity: 'error',
                ref: entryRef,
                message: `Evidence datasheet sidecar is missing: ${entry.sha256_file}`,
                expected: entry.sha256_file,
                next_action: 'Run `hwb datasheet fetch` or fix the sidecar path',
              });
            } else if (lock.status === 'locked') {
              let sidecar: Record<string, unknown> | null = null;
              try {
                const parsed: unknown = parseYaml(readFileSync(abs, 'utf8'));
                if (isRecord(parsed)) sidecar = parsed;
              } catch {
                sidecar = null;
              }
              if (sidecar !== null) {
                if (
                  typeof sidecar.fetched_at === 'string' &&
                  isNonEmptyString(lock.locked_at) &&
                  isTimestampAfter(sidecar.fetched_at, lock.locked_at)
                ) {
                  findings.push({
                    code: 'LOCK_STALE_DATASHEET',
                    severity: 'warning',
                    ref: entryRef,
                    message: 'Datasheet sidecar was fetched after the lock timestamp — mark the lock stale for human re-lock',
                    expected: `fetched_at <= ${lock.locked_at}`,
                    actual: sidecar.fetched_at,
                    next_action: 'Human reviews the refreshed datasheet, then sets status: stale and re-locks',
                  });
                }
                if (
                  isNonEmptyString(entry.sha256) &&
                  typeof sidecar.sha256 === 'string' &&
                  entry.sha256.toLowerCase() !== sidecar.sha256.toLowerCase()
                ) {
                  findings.push({
                    code: 'LOCK_STALE_EVIDENCE',
                    severity: 'warning',
                    ref: entryRef,
                    message: 'Lock evidence digest differs from the datasheet sidecar — mark the lock stale for human re-lock',
                    expected: sidecar.sha256,
                    actual: entry.sha256,
                    next_action: 'Human reviews the datasheet evidence, then sets status: stale and re-locks',
                  });
                }
              }
            }
          }
        } else if (lock.status === 'locked') {
          findings.push({
            code: 'LOCK_EVIDENCE_UNHASHED',
            severity: 'warning',
            ref: entryRef,
            message: 'Locked evidence has no `sha256_file` datasheet sidecar',
            next_action: 'Reference `datasheets/<MPN>.sha256.json` from the evidence entry',
          });
        }
      });
    }
    if (isRecord(lock.pinout) && lock.status === 'locked') {
      for (const [pin, fn] of Object.entries(lock.pinout)) {
        if (!isNonEmptyString(fn)) {
          findings.push({
            code: 'LOCK_PINOUT_FIELD',
            severity: 'error',
            ref: `${ref}#pinout.${pin}`,
            message: 'Pinout entries must be non-empty strings',
          });
        }
      }
    }
    const uses =
      circuitParts !== null && isNonEmptyString(lock.ref) ? (circuitParts.get(lock.ref) ?? []) : [];
    if (circuitParts !== null && isNonEmptyString(lock.ref) && uses.length === 0) {
      findings.push({
        code: 'LOCK_REF_NOT_IN_CIRCUIT',
        severity: 'error',
        ref,
        message: `Lock ref ${lock.ref} does not appear in any circuits/**/*.yaml parts`,
        expected: lock.ref,
        actual: [...circuitParts.keys()].sort().join(', ') || '(no circuit parts)',
        next_action: 'Fix the lock ref or add the part to the circuit netlist',
      });
    }
    if (uses.length > 0) {
      if (isRecord(lock.pinout)) {
        const usedPins = new Set<string>();
        let allPinsUnconnected = false;
        for (const use of uses) {
          for (const pin of use.usedPins) usedPins.add(pin);
          if (use.allPinsUnconnected) allPinsUnconnected = true;
        }
        const lockPins = new Set(Object.keys(lock.pinout));
        const missing = sortPins([...usedPins].filter((pin) => !lockPins.has(pin)));
        if (missing.length > 0) {
          findings.push({
            code: 'LOCK_PINOUT_MISSING',
            severity: 'error',
            ref,
            message: `Lock pinout does not cover ${lock.ref} pin(s) used in circuit nets/unconnected`,
            expected: missing.join(', '),
            actual: `pinout keys: ${sortPins(lockPins).join(', ') || '(none)'}`,
            next_action: 'Add the missing pin(s) to the lock from the datasheet pinout, or fix the circuit pin reference',
          });
        }
        if (!allPinsUnconnected) {
          const extra = sortPins([...lockPins].filter((pin) => !usedPins.has(pin)));
          if (extra.length > 0) {
            findings.push({
              code: 'LOCK_PINOUT_EXTRA',
              severity: 'error',
              ref,
              message: `Lock pinout has ${lock.ref} pin(s) not used in circuit nets or unconnected`,
              expected: sortPins(usedPins).join(', ') || '(no pins used)',
              actual: extra.join(', '),
              next_action: `Declare unused pins in \`unconnected\` (or \`${lock.ref}.*\`) or correct the lock pinout`,
            });
          }
        }
      }
      for (const use of uses) {
        const circuitMpn = isNonEmptyString(use.spec.mpn)
          ? use.spec.mpn.trim()
          : isNonEmptyString(use.spec.part)
            ? use.spec.part.trim()
            : null;
        if (circuitMpn !== null && isNonEmptyString(lock.mpn) && normalizeMpn(circuitMpn) !== normalizeMpn(lock.mpn)) {
          findings.push({
            code: 'LOCK_MPN_MISMATCH',
            severity: 'error',
            ref,
            message: `Lock mpn ${lock.mpn} does not match ${lock.ref} part in ${use.circuit}`,
            expected: lock.mpn,
            actual: circuitMpn,
            next_action: 'Align the lock mpn or the circuit part, or move the lock to the correct ref',
          });
        }
        const circuitPackage = deriveCircuitPackage(use.spec);
        if (
          circuitPackage !== null &&
          isNonEmptyString(lock.package) &&
          normalizePackage(circuitPackage) !== normalizePackage(lock.package)
        ) {
          findings.push({
            code: 'LOCK_PACKAGE_MISMATCH',
            severity: 'error',
            ref,
            message: `Lock package ${lock.package} does not match ${lock.ref} package in ${use.circuit}`,
            expected: lock.package,
            actual: circuitPackage,
            next_action: 'Align the lock package or the circuit part package',
          });
        }
      }
    }
    if (lock.status === 'locked') {
      if (!isNonEmptyString(lock.locked_at)) {
        findings.push({
          code: 'LOCK_FIELD_MISSING',
          severity: 'error',
          ref,
          message: 'A locked component requires `locked_at`',
        });
      } else if (!/^\d{4}-\d{2}-\d{2}T/.test(lock.locked_at)) {
        findings.push({
          code: 'LOCK_AT_FORMAT',
          severity: 'warning',
          ref,
          message: '`locked_at` should be an ISO-8601 timestamp (YYYY-MM-DDTHH:MM:SSZ)',
          actual: lock.locked_at,
        });
      }
      if (lock.locked_by !== 'human') {
        findings.push({
          code: 'LOCK_LOCKED_BY',
          severity: 'error',
          ref,
          message: 'Only a human can lock physical facts (`locked_by: human`)',
          actual: String(lock.locked_by),
        });
      }
    }
  }
};

const validateCircuitNetlists = (projectDir: string, findings: Finding[]): void => {
  const circuitsDir = join(projectDir, 'circuits');
  if (!existsSync(circuitsDir)) return;
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
        continue;
      }
      if (!entry.name.endsWith('.yaml') || entry.name === 'library.yaml') continue;
      const circuit = relative(projectDir, abs).split('\\').join('/');
      let parsed: unknown;
      try {
        parsed = parseYaml(readFileSync(abs, 'utf8'));
      } catch {
        continue; // circuit YAML parse errors are reported by the visualizer compile path
      }
      if (!isRecord(parsed) || !isRecord(parsed.parts)) continue;
      const partRefs = new Set(Object.keys(parsed.parts));
      const pinToNets = new Map<string, string[]>();
      if (isRecord(parsed.nets)) {
        for (const [netName, pins] of Object.entries(parsed.nets)) {
          if (!Array.isArray(pins)) continue;
          for (const pin of pins) {
            if (typeof pin !== 'string' || pin.trim() === '') continue;
            const dot = pin.indexOf('.');
            const partRef = dot > 0 ? pin.slice(0, dot) : pin;
            if (dot <= 0 || !partRefs.has(partRef)) {
              findings.push({
                code: 'CIRCUIT_PIN_UNKNOWN_PART',
                severity: 'error',
                ref: `${circuit}#nets.${netName}`,
                message: `Net ${netName} references a pin whose part is not declared in parts: ${pin}`,
                expected: `pin of one of: ${[...partRefs].sort().join(', ') || '(no parts)'}`,
                actual: pin,
                next_action: 'Add the part to circuits/**/*.yaml parts or fix the pin reference',
              });
              continue;
            }
            const list = pinToNets.get(pin) ?? [];
            list.push(netName);
            pinToNets.set(pin, list);
          }
        }
      }
      for (const [pin, netNames] of pinToNets) {
        if (netNames.length > 1) {
          findings.push({
            code: 'CIRCUIT_PIN_MULTI_NET',
            severity: 'error',
            ref: `${circuit}`,
            message: `Pin ${pin} appears in multiple nets: ${netNames.join(', ')}`,
            expected: 'Each pin belongs to at most one net (or unconnected)',
            actual: netNames.join(', '),
            next_action: 'Move the pin to a single net or remove the duplicate entry',
          });
        }
      }
      if (Array.isArray(parsed.unconnected)) {
        for (const entry of parsed.unconnected) {
          if (typeof entry !== 'string' || entry.trim() === '') continue;
          const wildcard = entry.endsWith('.*');
          const base = wildcard ? entry.slice(0, -2) : entry;
          const dot = base.indexOf('.');
          const partRef = dot > 0 ? base.slice(0, dot) : base;
          if (!partRefs.has(partRef)) {
            findings.push({
              code: 'CIRCUIT_UNCONNECTED_UNKNOWN_PART',
              severity: 'error',
              ref: `${circuit}#unconnected`,
              message: `Unconnected declaration references an undeclared part: ${entry}`,
              expected: `part ref from: ${[...partRefs].sort().join(', ') || '(no parts)'}`,
              actual: entry,
              next_action: 'Add the part to parts or fix the unconnected reference',
            });
            continue;
          }
          if (!wildcard && pinToNets.has(entry)) {
            findings.push({
              code: 'CIRCUIT_PIN_CONNECTED_AND_UNCONNECTED',
              severity: 'error',
              ref: `${circuit}#unconnected`,
              message: `Pin ${entry} is declared connected in net(s) ${pinToNets.get(entry)!.join(', ')} and also in unconnected`,
              expected: 'Connected pins are not listed in unconnected',
              actual: entry,
              next_action: 'Remove the pin from unconnected or from the net',
            });
          }
        }
      }
    }
  };
  walk(circuitsDir);
};

const validateBom = (projectDir: string, findings: Finding[]): void => {
  const currentPath = join(projectDir, 'bom/current.yaml');
  if (!existsSync(currentPath)) {
    findings.push({
      code: 'BOM_CURRENT_MISSING',
      severity: 'error',
      ref: 'bom/current.yaml',
      message: 'Full projects need a bom/current.yaml pointer',
      next_action: 'Copy the template or create bom/current.yaml',
    });
    return;
  }
  const current = parseYamlObject(currentPath, 'bom/current.yaml', 'BOM_CURRENT', findings);
  if (current === null) return;
  if (current.revision === null || current.revision === undefined) {
    findings.push({
      code: 'BOM_NOT_INITIALIZED',
      severity: 'warning',
      ref: 'bom/current.yaml',
      message: 'No BOM revision selected yet (`revision: null`)',
      next_action: 'Create bom/versions/<id>.yaml and point revision at it',
    });
    return;
  }
  if (!isNonEmptyString(current.revision)) {
    findings.push({
      code: 'BOM_CURRENT_FIELD',
      severity: 'error',
      ref: 'bom/current.yaml',
      message: 'revision must be a string revision id or null',
    });
    return;
  }
  const versionRef = `bom/versions/${current.revision}.yaml`;
  if (!existsSync(join(projectDir, versionRef))) {
    findings.push({
      code: 'BOM_VERSION_MISSING',
      severity: 'error',
      ref: 'bom/current.yaml',
      message: `Current BOM revision file does not exist: ${versionRef}`,
      actual: current.revision,
      next_action: 'Create the revision file or fix bom/current.yaml',
    });
  }
  findings.push(...validateBomRevisions(projectDir));
};

const validateEda = (projectDir: string, manifest: HwbManifest | null, findings: Finding[]): void => {
  const path = join(projectDir, 'eda/manifest.yaml');
  if (!existsSync(path)) {
    if (manifest?.mode === 'full') {
      findings.push({
        code: 'EDA_MANIFEST_MISSING',
        severity: 'error',
        ref: 'eda/manifest.yaml',
        message: 'eda/manifest.yaml must always be in git, even when the EDA project folder is ignored',
        next_action: 'Copy docs/conventions/templates/project/eda/manifest.yaml',
      });
    }
    return;
  }
  const eda = parseYamlObject(path, 'eda/manifest.yaml', 'EDA_MANIFEST', findings);
  if (eda === null || manifest === undefined) return;
  if (manifest?.eda !== undefined) {
    if (typeof eda.project_dir === 'string' && eda.project_dir !== manifest.eda.project_dir) {
      findings.push({
        code: 'EDA_PROJECT_DIR_MISMATCH',
        severity: 'error',
        ref: 'eda/manifest.yaml',
        message: 'project_dir differs from hwb.yaml eda.project_dir',
        expected: manifest.eda.project_dir,
        actual: eda.project_dir,
        next_action: 'Align hwb.yaml and eda/manifest.yaml',
      });
    }
    if (typeof eda.git_policy === 'string' && eda.git_policy !== manifest.eda.git_policy) {
      findings.push({
        code: 'EDA_GIT_POLICY_MISMATCH',
        severity: 'warning',
        ref: 'eda/manifest.yaml',
        message: 'git_policy differs from hwb.yaml eda.git_policy',
        expected: manifest.eda.git_policy,
        actual: eda.git_policy,
        next_action: 'Align hwb.yaml and eda/manifest.yaml',
      });
    }
  }
  if (eda.exports !== undefined) {
    if (!Array.isArray(eda.exports)) {
      findings.push({
        code: 'EDA_EXPORTS_INVALID',
        severity: 'error',
        ref: 'eda/manifest.yaml',
        message: '`exports` must be a list',
      });
    } else {
      eda.exports.forEach((entry, index) => {
        const ref = `eda/manifest.yaml#exports[${index}]`;
        if (!isRecord(entry)) {
          findings.push({
            code: 'EDA_EXPORT_INVALID',
            severity: 'error',
            ref,
            message: 'EDA export entry must be a mapping/object',
          });
          return;
        }
        for (const key of ['ts', 'kind', 'path'] as const) {
          if (!isNonEmptyString(entry[key])) {
            findings.push({
              code: 'EDA_EXPORT_FIELD',
              severity: 'error',
              ref,
              message: `EDA export requires non-empty \`${key}\``,
            });
          }
        }
        if (!isNonEmptyString(entry.sha256) || !/^[0-9a-f]{64}$/i.test(entry.sha256)) {
          findings.push({
            code: 'EDA_EXPORT_FIELD',
            severity: 'error',
            ref,
            message: 'EDA export requires a 64-character hex `sha256`',
            actual: String(entry.sha256),
          });
        }
        if (isNonEmptyString(entry.path)) {
          const abs = resolve(projectDir, entry.path);
          const rel = relative(projectDir, abs);
          if (rel.startsWith('..') || rel.includes('..')) {
            findings.push({
              code: 'EDA_EXPORT_PATH',
              severity: 'error',
              ref,
              message: 'EDA export path must stay inside the project',
              actual: entry.path,
            });
          } else if (!existsSync(abs)) {
            findings.push({
              code: 'EDA_EXPORT_MISSING',
              severity: 'warning',
              ref,
              message: `EDA export file is missing on disk: ${entry.path}`,
              next_action: 'Re-export the artifact or fix the manifest path',
            });
          } else if (isNonEmptyString(entry.sha256) && /^[0-9a-f]{64}$/i.test(entry.sha256)) {
            const actual = createHash('sha256').update(readFileSync(abs)).digest('hex');
            if (actual.toLowerCase() !== entry.sha256.toLowerCase()) {
              findings.push({
                code: 'EDA_EXPORT_HASH_MISMATCH',
                severity: 'error',
                ref,
                message: `EDA export hash does not match ${entry.path}`,
                expected: entry.sha256,
                actual,
                next_action: 'Re-export or update the manifest hash deliberately',
              });
            }
          }
        }
      });
    }
  }
};

const validateSpec = (projectDir: string, findings: Finding[]): void => {
  const dir = join(projectDir, 'spec');
  if (!existsSync(dir)) return;
  const files = readdirSync(dir).filter((name) => name.endsWith('.md'));
  if (files.length === 0) {
    findings.push({
      code: 'SPEC_EMPTY',
      severity: 'warning',
      ref: 'spec/',
      message: 'No spec markdown files yet (scene 1)',
      next_action: 'Draft spec/goals.md and spec/open-questions.md',
    });
  }
  const hasBenchmark = files.some((name) => /benchmark/i.test(name));
  if (!hasBenchmark) {
    findings.push({
      code: 'BENCHMARK_MISSING',
      severity: 'warning',
      ref: 'spec/',
      message: 'No circuit/parts benchmark found — reference pass is required before BOM/parts selection',
      next_action: 'Draft spec/circuit-benchmark.md (see docs/conventions/benchmark.md)',
    });
  }
};

export const validateProject = (projectDir: string): { findings: Finding[]; manifest: HwbManifest | null } => {
  const findings: Finding[] = [];
  const root = resolve(projectDir);
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    findings.push({
      code: 'PROJECT_DIR_MISSING',
      severity: 'error',
      ref: root,
      message: 'Project directory does not exist',
    });
    return { findings, manifest: null };
  }

  const manifest = validateManifest(root, findings);

  if (manifest?.mode === 'full') {
    for (const dir of FULL_PROJECT_DIRS) {
      if (!existsSync(join(root, dir)) || !statSync(join(root, dir)).isDirectory()) {
        findings.push({
          code: 'DIR_MISSING',
          severity: 'error',
          ref: `${dir}/`,
          message: 'Required project directory is missing',
          expected: `${dir}/`,
          next_action: `mkdir -p ${dir}`,
        });
      }
    }
  }

  for (const stream of JSONL_STREAMS) validateJsonl(root, stream, findings);
  if (manifest?.mode === 'full') {
    validateBom(root, findings);
    validateSpec(root, findings);
  }
  validateCircuitNetlists(root, findings);
  validateLocks(root, findings);
  validateEda(root, manifest, findings);
  findings.push(...validateDatasheets(root));

  return { findings, manifest };
};

const readJsonl = (path: string): Record<string, unknown>[] => {
  const text = readText(path);
  if (text === null) return [];
  const records: Record<string, unknown>[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (isRecord(parsed)) records.push(parsed);
    } catch {
      // validateProject reports parse errors; context stays best-effort
    }
  }
  return records;
};

const readYamlObject = (path: string): Record<string, unknown> | null => {
  const text = readText(path);
  if (text === null) return null;
  try {
    const parsed: unknown = parseYaml(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

export const buildContext = (projectDir: string): HwbContext => {
  const root = resolve(projectDir);
  const { findings, manifest } = validateProject(root);

  const specDir = join(root, 'spec');
  const specFiles = existsSync(specDir)
    ? readdirSync(specDir)
        .filter((name) => name.endsWith('.md'))
        .sort()
        .map((name) => `spec/${name}`)
    : [];

  const session = readJsonl(join(root, 'events/session.jsonl'));
  const openQuestions = session.filter(
    (event) => (event.kind === 'open_question' || event.needs_you === true) && event.resolved !== true,
  );

  const bomCurrent = readYamlObject(join(root, 'bom/current.yaml'));
  const versionsDir = join(root, 'bom/versions');
  const versions = existsSync(versionsDir)
    ? readdirSync(versionsDir)
        .filter((name) => name.endsWith('.yaml'))
        .sort()
    : [];

  const locksDir = join(root, 'locks');
  const locks = existsSync(locksDir)
    ? readdirSync(locksDir)
        .filter((name) => name.endsWith('.yaml') && !name.startsWith('_'))
        .sort()
        .flatMap((file) => {
          const lock = readYamlObject(join(locksDir, file));
          if (lock === null) return [];
          return [
            {
              ref: String(lock.ref ?? ''),
              mpn: String(lock.mpn ?? ''),
              status: String(lock.status ?? ''),
            },
          ];
        })
    : [];

  return {
    projectDir: root,
    manifest,
    specFiles,
    decisions: readJsonl(join(root, 'decisions/log.jsonl')),
    openQuestions,
    toolRuns: readJsonl(join(root, 'events/tool.jsonl')),
    bench: readJsonl(join(root, 'events/bench.jsonl')),
    locks,
    bom: {
      revision: typeof bomCurrent?.revision === 'string' ? bomCurrent.revision : null,
      reason: typeof bomCurrent?.reason === 'string' ? bomCurrent.reason : null,
      versions,
    },
    edaManifest: readYamlObject(join(root, 'eda/manifest.yaml')),
    findings,
  };
};

const stringifyValue = (value: unknown): string => {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
};

export const formatContextMarkdown = (context: HwbContext): string => {
  const lines: string[] = [];
  const name = context.manifest?.name ?? '(unknown project)';
  lines.push(`# HWB context — ${name}`, '');
  if (context.manifest !== null) {
    lines.push(
      `- **Mode:** ${context.manifest.mode}`,
      `- **Adapters:** schematic=\`${context.manifest.adapters.schematic}\`, pcb=\`${context.manifest.adapters.pcb}\``,
      `- **Visualizer:** \`${context.manifest.visualizer.repo}\` (\`${context.manifest.visualizer.circuits_dir}\`)`,
    );
    if (context.manifest.eda !== undefined) {
      lines.push(
        `- **EDA storage:** \`${context.manifest.eda.project_dir}\` (git_policy=\`${context.manifest.eda.git_policy}\`)`,
      );
    }
  }
  lines.push('');

  lines.push('## Spec', '');
  lines.push(
    context.specFiles.length === 0
      ? '- (no spec markdown yet)'
      : context.specFiles.map((file) => `- \`${file}\``).join('\n'),
  );
  lines.push('');

  lines.push('## Current BOM', '');
  lines.push(`- **Revision:** ${context.bom.revision ?? '(not initialized)'}`);
  lines.push(`- **Reason:** ${context.bom.reason ?? '—'}`);
  lines.push(
    `- **Versions on disk:** ${context.bom.versions.length === 0 ? '(none)' : context.bom.versions.map((v) => `\`${v}\``).join(', ')}`,
  );
  lines.push('');

  lines.push('## Locks', '');
  lines.push(
    context.locks.length === 0
      ? '- (no locks yet — human gate G2 open)'
      : context.locks.map((lock) => `- \`${lock.ref}\` ${lock.mpn} — ${lock.status.toUpperCase()}`).join('\n'),
  );
  lines.push('');

  lines.push('## Recent decisions', '');
  const recentDecisions = context.decisions.slice(-8);
  lines.push(
    recentDecisions.length === 0
      ? '- (none logged)'
      : recentDecisions
          .map((event) => {
            const topic = stringifyValue(event.topic);
            const decision = stringifyValue(event.decision);
            const scene = event.scene !== undefined ? ` (scene ${stringifyValue(event.scene)})` : '';
            return `- ${topic}: ${decision}${scene}`;
          })
          .join('\n'),
  );
  lines.push('');

  lines.push('## Open questions / NEEDS YOU', '');
  lines.push(
    context.openQuestions.length === 0
      ? '- (none)'
      : context.openQuestions
          .map((event) => {
            const flag = event.needs_you === true ? ' **[NEEDS YOU]**' : '';
            return `- ${stringifyValue(event.body)}${flag}`;
          })
          .join('\n'),
  );
  lines.push('');

  lines.push('## Recent tool runs', '');
  const recentTools = context.toolRuns.slice(-8);
  lines.push(
    recentTools.length === 0
      ? '- (none logged)'
      : recentTools
          .map((event) => {
            const exit = event.exit !== undefined ? ` (exit ${stringifyValue(event.exit)})` : '';
            return `- ${stringifyValue(event.tool)}${exit} — ${stringifyValue(event.ts)}`;
          })
          .join('\n'),
  );
  lines.push('');

  lines.push('## Bench (last entries)', '');
  const recentBench = context.bench.slice(-5);
  lines.push(
    recentBench.length === 0
      ? '- (none logged)'
      : recentBench
          .map(
            (event) =>
              `- step ${stringifyValue(event.step)}: ${stringifyValue(event.result)}${event.note !== undefined ? ` — ${stringifyValue(event.note)}` : ''}`,
          )
          .join('\n'),
  );
  lines.push('');

  lines.push('## EDA manifest', '');
  if (context.edaManifest === null) {
    lines.push('- (missing)');
  } else {
    const exportsValue = context.edaManifest.exports;
    const exportCount = Array.isArray(exportsValue) ? exportsValue.length : 0;
    lines.push(
      `- **Project dir:** \`${stringifyValue(context.edaManifest.project_dir)}\``,
      `- **Git policy:** \`${stringifyValue(context.edaManifest.git_policy)}\``,
      `- **Last opened session:** ${stringifyValue(context.edaManifest.last_opened_session)}`,
      `- **Exports in manifest:** ${exportCount}`,
    );
  }
  lines.push('');

  const errors = context.findings.filter((finding) => finding.severity === 'error');
  const warnings = context.findings.filter((finding) => finding.severity === 'warning');
  lines.push('## Convention check', '');
  lines.push(`- Errors: **${errors.length}**, warnings: **${warnings.length}**`);
  for (const finding of errors.slice(0, 10)) {
    lines.push(`- ERROR \`${finding.code}\` ${finding.ref}: ${finding.message}`);
  }
  for (const finding of warnings.slice(0, 10)) {
    lines.push(`- WARN \`${finding.code}\` ${finding.ref}: ${finding.message}`);
  }
  lines.push('');
  return lines.join('\n');
};

export type CreateProjectOptions = {
  name?: string;
  visualizerRepo?: string;
};

export const createProject = (targetDir: string, options: CreateProjectOptions = {}): string => {
  const target = resolve(targetDir);
  if (existsSync(target) && statSync(target).isDirectory() && readdirSync(target).length > 0) {
    throw new Error(`Target directory is not empty: ${target}`);
  }
  const slug = options.name ?? target.split('/').filter(Boolean).at(-1) ?? 'project';
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) {
    throw new Error(`Project name must be kebab-case (got: ${slug})`);
  }
  mkdirSync(dirname(target), { recursive: true });
  cpSync(PROJECT_TEMPLATE_DIR, target, { recursive: true });

  const exampleLog = join(target, 'decisions/log.example.jsonl');
  if (existsSync(exampleLog)) renameSync(exampleLog, join(target, 'decisions/log.jsonl'));

  for (const dir of FULL_PROJECT_DIRS) {
    const abs = join(target, dir);
    mkdirSync(abs, { recursive: true });
    if (readdirSync(abs).length === 0) writeFileSync(join(abs, '.gitkeep'), '', 'utf8');
  }

  const visualizerRepo = options.visualizerRepo ?? REPO_ROOT;
  const replacements: [string, string][] = [
    ['{{project}}', slug],
    ['my-project', slug],
    ['/absolute/path/to/hardware-workbench', visualizerRepo],
    ['eda/PROJECT', `eda/${slug}`],
  ];
  for (const rel of ['hwb.yaml', 'AGENTS.md', 'eda/manifest.yaml', 'bom/current.yaml']) {
    const path = join(target, rel);
    let text = readFileSync(path, 'utf8');
    for (const [from, to] of replacements) text = text.replaceAll(from, to);
    writeFileSync(path, text, 'utf8');
  }
  return target;
};

export const conventionsTemplateDir = (): string => PROJECT_TEMPLATE_DIR;

/** Temp helper kept out of tests so tests do not need to know absolute repo paths. */
export const makeTempProject = (options: CreateProjectOptions = {}): string => {
  const base = mkdtempSync(join(tmpdir(), 'hwb-project-'));
  return createProject(join(base, options.name ?? 'test-project'), options);
};
