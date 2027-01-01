import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { appendProjectJsonl } from './jsonl';
import { isNonEmptyString } from '../shared/guards';

/**
 * Append-only JSONL event writers for `events/tool.jsonl`, `decisions/log.jsonl`,
 * and `events/session.jsonl`.
 *
 * Each writer checks its fields by hand, with the same rules as `hwb validate` and
 * docs/conventions/schemas/jsonl-events.schema.json, before a single line is appended.
 * Existing lines are never rewritten.
 */

export type EventBy = 'human' | 'agent' | 'tool';

export const TOOL_EVENT_PATH = 'events/tool.jsonl' as const;
export const DECISION_EVENT_PATH = 'decisions/log.jsonl' as const;
export const SESSION_EVENT_PATH = 'events/session.jsonl' as const;

export type ToolEventInput = {
  ts?: string;
  kind?: string;
  scene?: number;
  by?: EventBy;
  /** Human author name when `by: human` and a workspace author identity is configured. */
  actor?: string;
  tool: string;
  inputs?: Record<string, unknown>;
  outputs?: Record<string, unknown>;
  exit?: number;
  duration_ms?: number;
  note?: string;
  seeded?: boolean;
};

export type ToolEventRecord = {
  ts: string;
  kind: string;
  scene?: number;
  by?: EventBy;
  actor?: string;
  tool: string;
  inputs?: Record<string, unknown>;
  outputs?: Record<string, unknown>;
  exit?: number;
  duration_ms?: number;
  note?: string;
  seeded?: boolean;
};

export type DecisionEventInput = {
  ts?: string;
  kind?: string;
  scene?: number;
  by?: EventBy;
  actor?: string;
  topic: string;
  decision: string;
  /** An agent recorded this for a person (`by: human` through MCP). */
  via?: 'agent';
  rejected?: string[];
  refs?: string[];
  seeded?: boolean;
};

export type DecisionEventRecord = {
  ts: string;
  kind: string;
  scene?: number;
  by?: EventBy;
  actor?: string;
  topic: string;
  decision: string;
  /** An agent recorded this for a person (`by: human` through MCP). */
  via?: 'agent';
  rejected?: string[];
  refs?: string[];
  seeded?: boolean;
};

export type SessionEventInput = {
  ts?: string;
  kind: string;
  body: string;
  scene?: number;
  by?: EventBy;
  actor?: string;
  needs_you?: boolean;
  resolved?: boolean;
  /** `ts` of the open question this line closes. */
  ref?: string;
  via?: 'agent';
  seeded?: boolean;
};

export type SessionEventRecord = {
  ts: string;
  kind: string;
  scene?: number;
  by?: EventBy;
  body: string;
  needs_you?: boolean;
  resolved?: boolean;
  /** `ts` of the open question this line closes. */
  ref?: string;
  via?: 'agent';
  seeded?: boolean;
};

const ISO_TS_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

const isStrictIsoTimestamp = (value: unknown): value is string => {
  if (typeof value !== 'string') return false;
  const match = ISO_TS_PATTERN.exec(value);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (month < 1 || month > 12 || day < 1) return false;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > daysInMonth || hour > 23 || minute > 59 || second > 59) return false;
  return Number.isFinite(Date.parse(value));
};

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const BY_VALUES = new Set<EventBy>(['human', 'agent', 'tool']);

const ensureNonEmptyString = (value: unknown, field: string, label: string): string => {
  if (!isNonEmptyString(value)) throw new Error(`${label}: \`${field}\` must be a non-empty string`);
  return value;
};

const ensureTimestamp = (value: unknown, label: string): string => {
  if (!isStrictIsoTimestamp(value)) {
    throw new Error(`${label}: \`ts\` must be a strict ISO-8601 timestamp (UTC or explicit offset)`);
  }
  return value;
};

const ensureOptionalCommon = (
  record: { scene?: unknown; by?: unknown; actor?: unknown; seeded?: unknown },
  label: string,
): void => {
  if (record.scene !== undefined) {
    if (typeof record.scene !== 'number' || !Number.isInteger(record.scene)) {
      throw new Error(`${label}: \`scene\` must be an integer 1..7`);
    }
    if (record.scene < 1 || record.scene > 7) {
      throw new Error(`${label}: \`scene\` must be an integer between 1 and 7`);
    }
  }
  if (record.by !== undefined && (typeof record.by !== 'string' || !BY_VALUES.has(record.by as EventBy))) {
    throw new Error(`${label}: \`by\` must be one of: human, agent, tool`);
  }
  if (record.actor !== undefined) {
    if (!isNonEmptyString(record.actor) || record.actor.trim().length > 80) {
      throw new Error(`${label}: \`actor\` must be a single-line string of at most 80 characters`);
    }
  }
  if (record.seeded !== undefined && typeof record.seeded !== 'boolean') {
    throw new Error(`${label}: \`seeded\` must be a boolean`);
  }
};

const ensureOptionalStringArray = (value: unknown, field: string, label: string): void => {
  if (value === undefined) return;
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new Error(`${label}: \`${field}\` must be an array of strings`);
  }
};

const ensureOptionalBoolean = (value: unknown, field: string, label: string): void => {
  if (value !== undefined && typeof value !== 'boolean') {
    throw new Error(`${label}: \`${field}\` must be a boolean`);
  }
};

const ensureOptionalObject = (value: unknown, field: string, label: string): void => {
  if (value === undefined) return;
  if (!isPlainRecord(value)) throw new Error(`${label}: \`${field}\` must be a JSON object`);
};

/** SHA-256 hex digest of an artifact file (used for tool-event output hashes). */
export const sha256Artifact = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');

/** Append one schema-valid `tool.run` event to `<projectDir>/events/tool.jsonl`. */
export const appendToolEvent = (projectDir: string, event: ToolEventInput): ToolEventRecord => {
  const label = 'tool event';
  const ts = event.ts === undefined ? new Date().toISOString() : ensureTimestamp(event.ts, label);
  const kind = event.kind === undefined ? 'tool.run' : ensureNonEmptyString(event.kind, 'kind', label);
  const tool = ensureNonEmptyString(event.tool, 'tool', label);
  ensureOptionalCommon({ scene: event.scene, by: event.by, actor: event.actor, seeded: event.seeded }, label);
  ensureOptionalObject(event.inputs, 'inputs', label);
  ensureOptionalObject(event.outputs, 'outputs', label);
  if (event.exit !== undefined && (typeof event.exit !== 'number' || !Number.isInteger(event.exit))) {
    throw new Error(`${label}: \`exit\` must be an integer`);
  }
  if (
    event.duration_ms !== undefined &&
    (typeof event.duration_ms !== 'number' || !Number.isFinite(event.duration_ms))
  ) {
    throw new Error(`${label}: \`duration_ms\` must be a finite number`);
  }
  if (event.note !== undefined) ensureNonEmptyString(event.note, 'note', label);

  const record: ToolEventRecord = {
    ts,
    kind,
    ...(event.scene !== undefined ? { scene: event.scene } : {}),
    by: event.by ?? 'tool',
    ...(typeof event.actor === 'string' && event.actor.trim() ? { actor: event.actor.trim() } : {}),
    tool,
    ...(event.inputs !== undefined ? { inputs: event.inputs } : {}),
    ...(event.outputs !== undefined ? { outputs: event.outputs } : {}),
    ...(event.exit !== undefined ? { exit: event.exit } : {}),
    ...(event.duration_ms !== undefined ? { duration_ms: event.duration_ms } : {}),
    ...(event.note !== undefined ? { note: event.note } : {}),
    ...(event.seeded !== undefined ? { seeded: event.seeded } : {}),
  };
  appendProjectJsonl(projectDir, TOOL_EVENT_PATH, record);
  return record;
};

/** Append one schema-valid decision event to `<projectDir>/decisions/log.jsonl`. */
export const appendDecisionEvent = (projectDir: string, event: DecisionEventInput): DecisionEventRecord => {
  const label = 'decision event';
  const ts = event.ts === undefined ? new Date().toISOString() : ensureTimestamp(event.ts, label);
  const kind = event.kind === undefined ? 'decision' : ensureNonEmptyString(event.kind, 'kind', label);
  const topic = ensureNonEmptyString(event.topic, 'topic', label);
  const decision = ensureNonEmptyString(event.decision, 'decision', label);
  ensureOptionalCommon(
    { scene: event.scene, by: event.by ?? 'agent', actor: event.actor, seeded: event.seeded },
    label,
  );
  ensureOptionalStringArray(event.rejected, 'rejected', label);
  ensureOptionalStringArray(event.refs, 'refs', label);

  const record: DecisionEventRecord = {
    ts,
    kind,
    ...(event.scene !== undefined ? { scene: event.scene } : {}),
    by: event.by ?? 'agent',
    ...(typeof event.actor === 'string' && event.actor.trim() ? { actor: event.actor.trim() } : {}),
    ...(event.via !== undefined ? { via: event.via } : {}),
    topic,
    decision,
    ...(event.rejected !== undefined ? { rejected: event.rejected } : {}),
    ...(event.refs !== undefined ? { refs: event.refs } : {}),
    ...(event.seeded !== undefined ? { seeded: event.seeded } : {}),
  };
  appendProjectJsonl(projectDir, DECISION_EVENT_PATH, record);
  return record;
};

/** Append one schema-valid session event to `<projectDir>/events/session.jsonl`. */
export const appendSessionEvent = (projectDir: string, event: SessionEventInput): SessionEventRecord => {
  const label = 'session event';
  const ts = event.ts === undefined ? new Date().toISOString() : ensureTimestamp(event.ts, label);
  const kind = ensureNonEmptyString(event.kind, 'kind', label);
  const body = ensureNonEmptyString(event.body, 'body', label);
  ensureOptionalCommon(
    { scene: event.scene, by: event.by ?? 'agent', actor: event.actor, seeded: event.seeded },
    label,
  );
  ensureOptionalBoolean(event.needs_you, 'needs_you', label);
  ensureOptionalBoolean(event.resolved, 'resolved', label);

  const record: SessionEventRecord = {
    ts,
    kind,
    ...(event.scene !== undefined ? { scene: event.scene } : {}),
    by: event.by ?? 'agent',
    ...(typeof event.actor === 'string' && event.actor.trim() ? { actor: event.actor.trim() } : {}),
    ...(event.via !== undefined ? { via: event.via } : {}),
    body,
    ...(event.needs_you !== undefined ? { needs_you: event.needs_you } : {}),
    ...(event.resolved !== undefined ? { resolved: event.resolved } : {}),
    ...(event.ref !== undefined ? { ref: ensureTimestamp(event.ref, label) } : {}),
    ...(event.seeded !== undefined ? { seeded: event.seeded } : {}),
  };
  appendProjectJsonl(projectDir, SESSION_EVENT_PATH, record);
  return record;
};

/**
 * The questions of `events/session.jsonl` that nobody answered yet, in file order. A `resolved: true` line closes the
 * question whose `ts` is its `ref` (its `body` tells two questions of the same second apart), or without a `ref`
 * the one with the same `body`.
 */
export const listOpenQuestions = <T extends Record<string, unknown>>(session: readonly T[]): T[] => {
  let open: T[] = [];
  for (const event of session) {
    if (event.resolved === true) {
      const sameBody = open.filter((question) => question.body === event.body);
      const byRef = open.filter((question) => question.ts === event.ref);
      const closed =
        event.ref === undefined ? sameBody : byRef.length > 1 ? byRef.filter((q) => sameBody.includes(q)) : byRef;
      open = open.filter((question) => !closed.includes(question));
    } else if (event.kind === 'open_question' || event.needs_you === true) open.push(event);
  }
  return open;
};
