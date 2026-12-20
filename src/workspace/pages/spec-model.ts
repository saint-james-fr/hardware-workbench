// Pure Spec & decisions page view-model helpers (decision labels/state, doc path matching, prompts).

import type { DecisionEntry, DocLock, SpecWorkspaceView } from '../../shared/workspace-types';
import type { WorkspacePageContext } from '../types';
import { buildSpecHandoffPrompt, formatTimestamp, openQuestionInfo } from '../view-utils';

export const SPEC_PAGE_LEAD =
  'Edit spec files and decisions in place, comment on them, and freeze documents to block agent edits.';

export function decisionTopic(decision: DecisionEntry): string {
  if (typeof decision.topic === 'string' && decision.topic.trim()) return decision.topic.trim();
  if (typeof decision.id === 'string' && decision.id.trim()) return decision.id.trim();
  return 'decision';
}

export function decisionStates(
  decision: DecisionEntry,
  locks: Record<string, DocLock>,
): { locked: boolean; edited: boolean } {
  const decisionLogLocked = locks['decisions/log.jsonl']?.locked === true;
  const locked =
    decision.locked === true || decision.frozen === true || decisionLogLocked || decision.kind === 'decision.lock';
  const edited = decision.edited === true || decision.seeded === false || decision.kind === 'decision.edit';
  return { locked, edited };
}

export function sameDocPath(a: string, b: string): boolean {
  const clean = (value: string): string => value.trim().replace(/^\.\//, '');
  const left = clean(a);
  const right = clean(b);
  return left === right || left.replace(/^spec\//, '') === right.replace(/^spec\//, '');
}

export function splitCsv(value: string): string[] {
  return value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

export function lockSummaryText(lock: DocLock | null): string {
  if (!lock) return '';
  const who = lock.by ? ` by ${lock.by}` : '';
  const when = lock.at ? ` at ${formatTimestamp(lock.at)}` : '';
  const note = lock.note ? ` — ${lock.note}` : '';
  return `${who}${when}${note}`;
}

export function specHandoffPrompt(ctx: WorkspacePageContext, view: SpecWorkspaceView | null): string {
  return buildSpecHandoffPrompt({
    projectId: ctx.projectId,
    dir: ctx.project?.dir ?? '',
    docs: view?.docs ?? [],
    openQuestions: view?.openQuestions ?? [],
    decisions: view?.decisions ?? [],
  });
}

export function specQuestionsPrompt(ctx: WorkspacePageContext, view: SpecWorkspaceView): string {
  const lines: string[] = [
    `Open questions for project "${ctx.projectId ?? 'project'}" at ${ctx.project?.dir || '<project folder>'}.`,
    '',
  ];
  if (!view.openQuestions.length) {
    lines.push('No open questions are currently recorded in the workspace.');
  } else {
    view.openQuestions.forEach((question, index) => {
      const info = openQuestionInfo(question);
      const flags = info.needsYou === true ? ' [needs you]' : info.needsYou === false ? ' [resolved]' : '';
      lines.push(`${index + 1}. ${info.title}${flags}${info.detail ? ` — ${info.detail}` : ''}`);
    });
    lines.push(
      '',
      'Discuss and decide these with the human, then write outcomes to spec/*.md, decisions/log.jsonl and events/session.jsonl. Respect doc freezes and human-only physical-fact locks.',
    );
  }
  return lines.join('\n');
}
