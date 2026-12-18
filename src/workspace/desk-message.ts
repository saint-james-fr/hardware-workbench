// Trusted postMessage validation for workspace pages hosting the embedded desk iframe.

import { isDeskToWorkspaceMessage, type DeskToWorkspaceMessage } from '../shared/desk-bridge';

export type DeskEventLike = { origin?: unknown; source?: unknown; data?: unknown };

/** Validate a window `message` event: same origin, exact iframe source, known desk payload. */
export function isTrustedDeskEvent(
  event: DeskEventLike,
  expectedOrigin: string,
  expectedWindow: unknown,
): event is DeskEventLike & { data: DeskToWorkspaceMessage } {
  if (!expectedWindow || event.source !== expectedWindow) return false;
  if (event.origin !== expectedOrigin) return false;
  return isDeskToWorkspaceMessage(event.data);
}
