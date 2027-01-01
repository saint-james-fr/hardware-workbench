// Pure workspace view helpers (formatting, artifact lookup, open-question info and prompts).
// Kept free of DOM globals so page view-model modules and Node tests can import them safely.

import type { ArtifactEntry } from '../shared/workspace-types';

/** Local `YYYY-MM-DD HH:mm:ss` time from an ISO string; a date without a time stays as it is. */
export function formatTimestamp(value: string | null | undefined): string {
  if (typeof value !== 'string' || !value.trim()) return '—';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function findArtifactByPath(
  artifacts: ArtifactEntry[] | null | undefined,
  path: string,
): ArtifactEntry | undefined {
  if (!Array.isArray(artifacts) || !path) return undefined;
  const target = path.replace(/^\.\//, '');
  const exact = artifacts.find((a) => a.path === target || a.path === `./${target}`);
  if (exact) return exact;
  return artifacts.find((a) => a.path.endsWith(`/${target}`) || target.endsWith(`/${a.path}`));
}

/** Short uppercase file-type badge label derived from extension or artifact kind. */
export function fileTypeLabel(pathOrName: string, kind?: string | null): string {
  const path = typeof pathOrName === 'string' ? pathOrName : '';
  const clean = path.split(/[?#]/)[0] ?? path;
  const base = clean.split('/').pop() ?? clean;
  const dot = base.lastIndexOf('.');
  if (dot > 0 && dot < base.length - 1) {
    // `.kicad_pcb` → PCB: the badge holds about six letters.
    return base
      .slice(dot + 1)
      .toUpperCase()
      .replace(/^KICAD_/, '')
      .slice(0, 6);
  }
  if (typeof kind === 'string' && kind.trim()) {
    const upper = kind
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    return upper.length ? upper.slice(0, 6) : 'FILE';
  }
  return 'FILE';
}

export function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

export type OpenQuestionInfo = {
  title: string;
  detail: string | null;
  needsYou: boolean | null;
};

export function openQuestionInfo(q: Record<string, unknown>): OpenQuestionInfo {
  const title = firstString(q.title, q.question, q.body, q.text, q.summary, q.prompt) ?? 'Open question';
  const detail = firstString(q.detail, q.note, q.context, q.excerpt, q.description);
  const needsRaw = q.needsYou ?? q.needs_you;
  let needsYou: boolean | null = null;
  if (typeof needsRaw === 'boolean') needsYou = needsRaw;
  else if (q.resolved === false) needsYou = true;
  else if (q.resolved === true) needsYou = false;
  else if (q.kind === 'open_question') needsYou = true;
  return { title, detail: detail && detail !== title ? detail : null, needsYou };
}

export function buildSpecHandoffPrompt(input: {
  projectId?: string | null;
  dir?: string | null;
  docs?: ReadonlyArray<{ path: string }> | null;
  openQuestions?: ReadonlyArray<Record<string, unknown>> | null;
  decisions?: ReadonlyArray<Record<string, unknown>> | null;
}): string {
  const projectId = input.projectId ?? 'project';
  const lines: string[] = [];
  lines.push(`Spec & decisions handoff for project "${projectId}" at ${input.dir || '<project folder>'}.`);
  lines.push(
    'Read spec/*.md, decisions/log.jsonl, events/comments.jsonl, doc-locks.json and locks/*.yaml before editing.',
  );
  const docs = (input.docs ?? []).map((d) => d.path).filter(Boolean);
  if (docs.length) lines.push(`Spec files: ${docs.join(', ')}.`);
  lines.push(
    'Respect doc freezes: locked documents are frozen for agents until a human unlocks them; comments live in events/comments.jsonl.',
  );
  const questions = (input.openQuestions ?? []).map((q) => openQuestionInfo(q).title).filter(Boolean);
  if (questions.length) lines.push(`Open questions: ${questions.join('; ')}.`);
  if (input.decisions?.length) lines.push(`Decisions recorded: ${input.decisions.length}.`);
  return lines.join('\n');
}
