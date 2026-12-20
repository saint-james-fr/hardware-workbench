import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { Finding } from './project';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const isPositiveNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const readYamlObject = (path: string): Record<string, unknown> | null => {
  if (!existsSync(path)) return null;
  try {
    const parsed: unknown = parseYaml(readFileSync(path, 'utf8'));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

const isContained = (root: string, abs: string): boolean => {
  const rel = relative(resolve(root), abs);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
};

/** Collect BOM refs from both variant-scoped (`bom/variants/*`) and legacy (`bom/versions`) stores. */
const collectBomRefs = (root: string): Set<string> | null => {
  const refs = new Set<string>();
  let sawBom = false;
  const scanVersion = (abs: string): void => {
    const raw = readYamlObject(abs);
    if (raw === null || !Array.isArray(raw.items)) return;
    sawBom = true;
    for (const item of raw.items) {
      if (isRecord(item) && isNonEmptyString(item.ref)) refs.add(item.ref.trim());
    }
  };
  const legacyDir = join(root, 'bom/versions');
  if (existsSync(legacyDir)) {
    for (const name of readdirSync(legacyDir)
      .filter((f) => /\.ya?ml$/i.test(f) && !f.startsWith('_'))
      .sort()) {
      scanVersion(join(legacyDir, name));
    }
  }
  const variantsDir = join(root, 'bom/variants');
  if (existsSync(variantsDir)) {
    for (const entry of readdirSync(variantsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const versionsDir = join(variantsDir, entry.name, 'versions');
      if (!existsSync(versionsDir)) continue;
      for (const name of readdirSync(versionsDir)
        .filter((f) => /\.ya?ml$/i.test(f) && !f.startsWith('_'))
        .sort()) {
        scanVersion(join(versionsDir, name));
      }
    }
  }
  return sawBom ? refs : null;
};

/**
 * Validate optional `modules/<id>.yaml` breakout/module records (pad → leg maps, footprint
 * dimensions, source evidence). Records stay separate from chip pinouts (`locks/`) and the
 * netlist — three-layer grounding is never collapsed.
 */
export const validateModules = (projectDir: string, findings: Finding[] = []): Finding[] => {
  const root = resolve(projectDir);
  const modulesDir = join(root, 'modules');
  if (!existsSync(modulesDir)) return findings;
  const bomRefs = collectBomRefs(root);
  const files = readdirSync(modulesDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.ya?ml$/i.test(entry.name) && !entry.name.startsWith('_'))
    .map((entry) => entry.name)
    .sort();

  for (const file of files) {
    const rel = `modules/${file}`;
    const stem = file.replace(/\.ya?ml$/i, '');
    let parsed: unknown;
    try {
      parsed = parseYaml(readFileSync(join(modulesDir, file), 'utf8'));
    } catch (error) {
      findings.push({
        code: 'MODULE_PARSE',
        severity: 'error',
        ref: rel,
        message: error instanceof Error ? error.message : String(error),
      });
      continue;
    }
    if (!isRecord(parsed)) {
      findings.push({
        code: 'MODULE_INVALID',
        severity: 'error',
        ref: rel,
        message: 'Module record YAML root must be a mapping/object',
      });
      continue;
    }
    const add = (finding: Omit<Finding, 'severity'> & { severity?: Finding['severity'] }): void => {
      findings.push({ severity: 'error', ...finding });
    };

    for (const key of ['id', 'name', 'package'] as const) {
      if (!isNonEmptyString(parsed[key])) {
        add({
          ref: rel,
          code: 'MODULE_FIELD',
          message: `Module record requires non-empty string \`${key}\``,
          next_action: `Set ${key} in ${rel}`,
        });
      }
    }
    if (isNonEmptyString(parsed.id) && parsed.id.trim() !== stem) {
      add({
        severity: 'warning',
        ref: rel,
        code: 'MODULE_ID_MISMATCH',
        message: 'Module id must match the filename stem',
        expected: stem,
        actual: parsed.id,
        next_action: `Rename the file to modules/${parsed.id.trim()}.yaml or fix id`,
      });
    }
    for (const key of ['mpn', 'footprint', 'notes'] as const) {
      if (parsed[key] !== undefined && typeof parsed[key] !== 'string') {
        add({
          ref: rel,
          code: 'MODULE_FIELD',
          message: `Module record \`${key}\` must be a string when present`,
          actual: String(parsed[key]),
        });
      }
    }

    if (!isRecord(parsed.pads)) {
      add({
        ref: rel,
        code: parsed.pads === undefined ? 'MODULE_PADS_MISSING' : 'MODULE_PADS_INVALID',
        message: 'Module record requires a `pads` mapping (breakout pad → leg map)',
        next_action: 'List each pad and its leg (or `{ nc: true }` when deliberately unconnected)',
      });
    } else {
      const entries = Object.entries(parsed.pads);
      if (entries.length === 0) {
        add({
          severity: 'warning',
          ref: rel,
          code: 'MODULE_PADS_EMPTY',
          message: 'Module `pads` mapping is empty',
          next_action: 'Record the breakout pad → leg map (do not assume breakouts are unused)',
        });
      }
      const seenLegs = new Map<string, string>();
      for (const [padId, value] of entries) {
        let leg: string | null = null;
        let nc = false;
        if (isPositiveNumber(value) || isNonEmptyString(value)) leg = String(value).trim();
        else if (isRecord(value)) {
          if (value.nc === true) nc = true;
          else if (isPositiveNumber(value.leg) || isNonEmptyString(value.leg)) leg = String(value.leg).trim();
        }
        if (!nc && leg === null) {
          add({
            ref: `${rel}#pads.${padId}`,
            code: 'MODULE_PAD_INVALID',
            message: 'Each pad entry must be a leg number/string or `{ leg: <n> }` / `{ nc: true }`',
            actual: JSON.stringify(value),
          });
          continue;
        }
        if (leg !== null) {
          const previous = seenLegs.get(leg);
          if (previous !== undefined) {
            add({
              severity: 'warning',
              ref: `${rel}#pads.${padId}`,
              code: 'MODULE_PAD_DUPLICATE_LEG',
              message: `Multiple pads map to the same leg ${leg} (${previous} and ${padId})`,
              actual: `leg ${leg}`,
              next_action: 'Confirm the adapter really ties these pads to one leg; otherwise fix the map',
            });
          } else {
            seenLegs.set(leg, padId);
          }
        }
      }
    }

    const source = parsed.source;
    if (source === undefined || source === null) {
      add({
        severity: 'warning',
        ref: rel,
        code: 'MODULE_SOURCE_MISSING',
        message: 'Module record has no source evidence for its breakout map',
        next_action: 'Add `source` entries (vendor schematic URL/PDF or project evidence path)',
      });
    } else {
      const checkSourceEntry = (entry: unknown, entryRef: string): void => {
        if (isNonEmptyString(entry)) return;
        if (!isRecord(entry)) {
          add({
            ref: entryRef,
            code: 'MODULE_SOURCE_INVALID',
            message: 'Source entry must be a non-empty string or an object with `type`',
            actual: JSON.stringify(entry),
          });
          return;
        }
        if (!isNonEmptyString(entry.type)) {
          add({
            ref: entryRef,
            code: 'MODULE_SOURCE_INVALID',
            message: 'Source entry requires non-empty string `type`',
          });
        }
        if (entry.url !== undefined && !isNonEmptyString(entry.url)) {
          add({
            ref: entryRef,
            code: 'MODULE_SOURCE_INVALID',
            message: 'Source entry `url` must be a non-empty string when present',
          });
        }
        for (const key of ['path', 'file'] as const) {
          if (entry[key] === undefined) continue;
          if (!isNonEmptyString(entry[key])) {
            add({
              ref: entryRef,
              code: 'MODULE_SOURCE_INVALID',
              message: `Source entry \`${key}\` must be a non-empty relative path when present`,
            });
            continue;
          }
          const target = resolve(root, entry[key].trim());
          if (!isContained(root, target)) {
            add({
              ref: entryRef,
              code: 'MODULE_SOURCE_INVALID',
              message: `Source path escapes the project: ${entry[key].trim()}`,
            });
          } else if (!existsSync(target)) {
            add({
              severity: 'warning',
              ref: entryRef,
              code: 'MODULE_SOURCE_FILE_MISSING',
              message: `Source file is missing on disk: ${entry[key].trim()}`,
              actual: entry[key].trim(),
            });
          }
        }
      };
      if (isNonEmptyString(source)) {
        // Bare URL/reference string is acceptable evidence.
      } else if (Array.isArray(source) && source.length > 0) {
        source.forEach((entry, index) => checkSourceEntry(entry, `${rel}#source[${index}]`));
      } else {
        add({
          ref: `${rel}#source`,
          code: 'MODULE_SOURCE_INVALID',
          message: 'Module `source` must be a non-empty string or a non-empty list of source entries',
        });
      }
    }

    if (parsed.dimensions_mm !== undefined) {
      const dims = parsed.dimensions_mm;
      if (!isRecord(dims)) {
        add({
          ref: `${rel}#dimensions_mm`,
          code: 'MODULE_DIMENSIONS_INVALID',
          message: '`dimensions_mm` must be a mapping with positive numeric length and width',
        });
      } else {
        for (const key of ['length', 'width'] as const) {
          if (!isPositiveNumber(dims[key])) {
            add({
              ref: `${rel}#dimensions_mm.${key}`,
              code: 'MODULE_DIMENSIONS_INVALID',
              message: `dimensions_mm.${key} must be a positive number`,
              actual: String(dims[key]),
            });
          }
        }
        for (const key of ['height', 'pcb_thickness'] as const) {
          if (dims[key] !== undefined && !isPositiveNumber(dims[key])) {
            add({
              ref: `${rel}#dimensions_mm.${key}`,
              code: 'MODULE_DIMENSIONS_INVALID',
              message: `dimensions_mm.${key} must be a positive number when present`,
              actual: String(dims[key]),
            });
          }
        }
      }
    }

    if (parsed.bom_ref !== undefined) {
      if (!isNonEmptyString(parsed.bom_ref)) {
        add({
          ref: `${rel}#bom_ref`,
          code: 'MODULE_FIELD',
          message: '`bom_ref` must be a non-empty string when present',
          actual: String(parsed.bom_ref),
        });
      } else if (bomRefs !== null && !bomRefs.has(parsed.bom_ref.trim())) {
        add({
          severity: 'warning',
          ref: `${rel}#bom_ref`,
          code: 'MODULE_BOM_REF_MISSING',
          message: `Module bom_ref ${parsed.bom_ref.trim()} is not present in any BOM revision`,
          expected: 'BOM item ref for the adapter/module',
          actual: parsed.bom_ref.trim(),
          next_action: 'Add the adapter/module line to the BOM or fix bom_ref',
        });
      }
    }

    if (parsed.lock !== undefined) {
      if (!isNonEmptyString(parsed.lock)) {
        add({
          ref: `${rel}#lock`,
          code: 'MODULE_FIELD',
          message: '`lock` must be a non-empty path when present',
          actual: String(parsed.lock),
        });
      } else {
        const target = resolve(root, parsed.lock.trim());
        if (!isContained(root, target) || !existsSync(target)) {
          add({
            severity: 'warning',
            ref: `${rel}#lock`,
            code: 'MODULE_LOCK_MISSING',
            message: `Module lock file not found: ${parsed.lock.trim()}`,
          });
        }
      }
    }
  }
  return findings;
};
