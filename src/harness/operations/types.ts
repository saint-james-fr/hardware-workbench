import type { z } from 'zod';

export type OperationCaller = 'cli' | 'mcp';

export type OperationContext = {
  /** Repo root used for relative paths and repo circuit tools (CLI cwd or MCP repo root). */
  repoRoot: string;
  caller: OperationCaller;
  /** Tool name written to events/tool.jsonl (CLI and MCP keep their historical names). */
  toolLogName: string;
};

export type OperationOutcome = {
  ok: boolean;
  data: unknown;
  text: string;
  json: string;
  structured: Record<string, unknown>;
  isError?: boolean;
  exitCode?: number;
  /** Set only when an operation threw (CLI prints this to stderr). */
  error?: string;
};

export type OperationAnnotations = {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  openWorldHint?: boolean;
};

export type Operation = {
  name: string;
  cliToolName?: string;
  description: string;
  inputSchema: z.ZodObject<z.ZodRawShape>;
  annotations: OperationAnnotations;
  /** MCP returns JSON text by default when the previous server did so (e.g. BOM writes). */
  mcpDefaultJson?: boolean;
  run: (input: unknown, ctx: OperationContext) => OperationOutcome | Promise<OperationOutcome>;
};

export type OperationDefinition<TSchema extends z.ZodObject<z.ZodRawShape>> = {
  name: string;
  cliToolName?: string;
  description: string;
  inputSchema: TSchema;
  annotations: OperationAnnotations;
  mcpDefaultJson?: boolean;
  run: (input: z.infer<TSchema>, ctx: OperationContext) => OperationOutcome | Promise<OperationOutcome>;
};

export const READ_ONLY: OperationAnnotations = { readOnlyHint: true, destructiveHint: false };
export const WRITE: OperationAnnotations = { readOnlyHint: false, destructiveHint: true };
export const WRITE_OPEN_WORLD: OperationAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  openWorldHint: true,
};
export const WRITE_NON_DESTRUCTIVE: OperationAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
};
