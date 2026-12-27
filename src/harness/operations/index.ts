import { bomOperations } from './bom-ops.ts';
import { circuitOperations } from './circuit-ops.ts';
import { errorOutcome, type OperationContext, type OperationOutcome } from './common.ts';
import { edaOperations } from './eda-ops.ts';
import { enclosureOperations } from './enclosure-ops.ts';
import { heaOperations } from './hea-ops.ts';
import { projectOperations } from './project-ops.ts';
import { visualizationOperations } from './visualization-ops.ts';
import type { Operation, OperationCaller } from './types.ts';

export const OPERATIONS: readonly Operation[] = [
  ...circuitOperations,
  ...projectOperations,
  ...bomOperations,
  ...edaOperations,
  ...heaOperations,
  ...visualizationOperations,
  ...enclosureOperations,
];

export const OPERATION_MAP: ReadonlyMap<string, Operation> = new Map(
  OPERATIONS.map((operation) => [operation.name, operation]),
);

export const TOOL_NAMES: readonly string[] = OPERATIONS.map((operation) => operation.name);

export type OperationInventoryItem = {
  name: string;
  description: string;
  readOnly: boolean;
  destructive: boolean;
  openWorld: boolean;
  cliToolName: string | null;
};

/** Generated tool inventory used by docs/tests and the MCP instructions text. */
export const operationInventory = (): OperationInventoryItem[] =>
  OPERATIONS.map((operation) => ({
    name: operation.name,
    description: operation.description,
    readOnly: operation.annotations.readOnlyHint,
    destructive: operation.annotations.destructiveHint,
    openWorld: operation.annotations.openWorldHint === true,
    cliToolName: operation.cliToolName ?? null,
  }));

export const formatOperationMarkdown = (): string => {
  const readOnly = OPERATIONS.filter((operation) => operation.annotations.readOnlyHint);
  const writes = OPERATIONS.filter((operation) => !operation.annotations.readOnlyHint);
  const lines: string[] = [
    '# Hardware Workbench MCP tool inventory',
    '',
    `Generated from \`src/harness/operations\` — **${OPERATIONS.length} operations** (${readOnly.length} read-only, ${writes.length} write/workflow).`,
    '',
    'Every tool returns `structuredContent` (`{ ok, ...payload }`) plus text; pass `json: true` where supported for pretty JSON text. Mutating project writes auto-log one `tool.run` event with artifact paths + sha256 (dry-runs and read-only calls do not); repo-level circuit tools have no linked project event stream.',
    '',
    '| Tool | Mode | CLI | Description |',
    '| --- | --- | --- | --- |',
  ];
  for (const operation of OPERATIONS) {
    const mode = operation.annotations.readOnlyHint
      ? 'read'
      : operation.annotations.destructiveHint
        ? 'write'
        : 'write (non-destructive)';
    const cli = operation.cliToolName ? `\`${operation.cliToolName}\`` : '—';
    lines.push(`| \`${operation.name}\` | ${mode} | ${cli} | ${operation.description} |`);
  }
  lines.push('');
  return lines.join('\n');
};

export const runOperation = async (
  name: string,
  rawInput: unknown,
  options: { repoRoot: string; caller: OperationCaller },
): Promise<OperationOutcome> => {
  const operation = OPERATION_MAP.get(name);
  if (!operation) {
    return errorOutcome(new Error(`Unknown operation: ${name}`));
  }
  const ctx: OperationContext = {
    repoRoot: options.repoRoot,
    caller: options.caller,
    toolLogName: options.caller === 'cli' ? (operation.cliToolName ?? operation.name) : operation.name,
  };
  try {
    return await operation.run(rawInput ?? {}, ctx);
  } catch (error) {
    return errorOutcome(error);
  }
};

export type { OperationContext, OperationOutcome } from './common.ts';
