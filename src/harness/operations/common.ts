import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { assertValidBomRevisionId } from '../bom.ts';
import { resolveProjectInputPath, resolveProjectOutput, resolveRepoFilePath } from '../safe-path.ts';
import type { Operation, OperationContext, OperationDefinition, OperationOutcome } from './types.ts';
import { isRecord } from '../../shared/guards.ts';

export type { OperationContext, OperationOutcome };

/** Build a uniform operation outcome: text for humans, json for --json, structuredContent for MCP. */
export const makeOutcome = (input: {
  ok?: boolean;
  data?: unknown;
  text?: string;
  jsonValue?: unknown;
  structured?: Record<string, unknown>;
  isError?: boolean;
  exitCode?: number;
  error?: string;
}): OperationOutcome => {
  const ok = input.ok ?? true;
  const data = input.data ?? {};
  const baseStructured = isRecord(data) ? data : { data };
  const structured: Record<string, unknown> = { ok, ...baseStructured, ...(input.structured ?? {}) };
  const jsonValue = input.jsonValue ?? data;
  const text = input.text ?? (typeof jsonValue === 'string' ? jsonValue : JSON.stringify(jsonValue, null, 2));
  return {
    ok,
    data,
    text,
    json: JSON.stringify(jsonValue, null, 2),
    structured,
    ...(input.isError === true ? { isError: true } : {}),
    ...(input.exitCode !== undefined ? { exitCode: input.exitCode } : {}),
    ...(input.error !== undefined ? { error: input.error } : {}),
  };
};

export const errorOutcome = (error: unknown): OperationOutcome => {
  const message = error instanceof Error ? error.message : String(error);
  return makeOutcome({
    ok: false,
    isError: true,
    exitCode: 1,
    error: message,
    data: { error: message },
    text: message,
  });
};

export const defineOperation = <TSchema extends z.ZodObject<z.ZodRawShape>>(
  definition: OperationDefinition<TSchema>,
): Operation => ({
  ...definition,
  run: (input, ctx) => definition.run(definition.inputSchema.parse(input) as z.infer<TSchema>, ctx),
});

export const expandHome = (value: string, home = homedir()): string => {
  if (value === '~') return home;
  if (value.startsWith('~/') || value.startsWith(`~\\`)) return join(home, value.slice(2));
  return value;
};

export const resolveProjectDir = (ctx: OperationContext, dir: string): string => {
  const expanded = expandHome(dir);
  return isAbsolute(expanded) ? resolve(expanded) : resolve(ctx.repoRoot, expanded);
};

export const resolveRepoPath = (ctx: OperationContext, relPath: string, options: { write?: boolean } = {}): string =>
  resolveRepoFilePath(ctx.repoRoot, relPath, options);

export const resolveProjectPath = (projectDir: string, file: string): string =>
  resolveProjectInputPath(projectDir, file);

export const resolveProjectOutputPath = (projectDir: string, rel: string, allowedDirs: readonly string[]): string =>
  resolveProjectOutput(projectDir, rel, { allowedDirs, label: 'Output path' });

export const displayProjectPath = (projectDir: string, absPath: string): string => {
  const root = resolve(projectDir);
  const abs = resolve(absPath);
  const rel = relative(root, abs).split('\\').join('/');
  if (rel === '' || rel === '..' || rel.startsWith('../') || isAbsolute(rel)) return abs;
  return rel;
};

export const fileUriToPath = (source: string): string =>
  source.startsWith('file://') ? source.slice('file://'.length) : source;

export const assertRevision = (revision: string, label = 'BOM revision'): string => {
  try {
    return assertValidBomRevisionId(revision);
  } catch (error) {
    throw new Error(`${label}: ${error instanceof Error ? error.message : String(error)}`);
  }
};

export const slugify = (value: string): string =>
  value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);

export const formatValidateFinding = (finding: {
  severity: string;
  code: string;
  ref: string;
  message: string;
  expected?: unknown;
  actual?: unknown;
  next_action?: string;
}): string => {
  const level = finding.severity === 'error' ? 'ERROR' : 'WARN';
  const hints: string[] = [];
  if (finding.expected !== undefined) hints.push(`expected=${String(finding.expected)}`);
  if (finding.actual !== undefined) hints.push(`actual=${String(finding.actual)}`);
  if (finding.next_action !== undefined) hints.push(`next=${finding.next_action}`);
  const base = `${level} [${finding.code}] ${finding.ref}: ${finding.message}`;
  return hints.length > 0 ? `${base}\n  (${hints.join('; ')})` : base;
};

export const formatLvs = (
  findings: readonly { severity: string; code: string; ref: string; message: string }[],
): string =>
  findings.length === 0
    ? 'LVS: OK'
    : findings.map((finding) => `${finding.severity} [${finding.code}] ${finding.ref}: ${finding.message}`).join('\n');

export const readNetlistInput = (ctx: OperationContext, input: { yaml?: string; path?: string }): string => {
  if (input.yaml !== undefined && input.path !== undefined) {
    throw new Error('Provide either yaml or path, not both');
  }
  if (input.path !== undefined) {
    return readRepoText(ctx, input.path, false);
  }
  if (input.yaml !== undefined) return input.yaml;
  throw new Error('Provide yaml or path');
};

export const readRepoText = (ctx: OperationContext, relPath: string, write: boolean): string => {
  const abs = resolveRepoPath(ctx, relPath, { write });
  return readFileSync(abs, 'utf8');
};

const isFilled = (section: unknown): boolean =>
  Array.isArray(section) ? section.length > 0 : isRecord(section) && Object.keys(section).length > 0;

/**
 * A refusal when new netlist text would throw away the layout a human arranged on the desk, null when it is safe
 * to write. A section that was already empty may stay empty.
 */
export const refuseLayoutLoss = (abs: string, nextYaml: string, displayPath: string): OperationOutcome | null => {
  if (!existsSync(abs)) return null;
  const before: unknown = parseYaml(readFileSync(abs, 'utf8'));
  if (!isRecord(before) || !isRecord(before.meta) || before.meta.layout !== 'desk') return null;
  const after: unknown = parseYaml(nextYaml);
  const kept = (section: string): boolean =>
    !isFilled(before[section]) || (isRecord(after) && isFilled(after[section]));
  if (kept('placement') && kept('wires')) return null;
  return makeOutcome({
    ok: false,
    isError: true,
    exitCode: 1,
    data: { code: 'DESK_LAYOUT_KEPT' },
    text: `Refused: ${displayPath} holds a layout a human arranged on the desk (meta.layout: desk). Keep its placement/wires sections (edit parts/nets only; new parts are placed around them), or pass layoutReset: true to discard it.`,
  });
};
