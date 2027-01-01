export type Severity = 'error' | 'warning' | 'info';

/** One result of a project check. */
export type Finding = {
  code: string;
  severity: Severity;
  ref: string;
  message: string;
  expected?: string;
  actual?: string;
  next_action?: string;
};

type Printable = {
  code: string;
  severity: string;
  ref: string;
  message: string;
  expected?: unknown;
  actual?: unknown;
  next_action?: string;
};

const LEVEL: Record<string, string> = { error: 'ERROR', warning: 'WARN', info: 'INFO' };

/** One finding as text; `hintBreak` is what separates the message from its expected/actual/next hints. */
export const formatFinding = (finding: Printable, hintBreak = ' '): string => {
  const hints = [
    finding.expected !== undefined ? `expected=${String(finding.expected)}` : '',
    finding.actual !== undefined ? `actual=${String(finding.actual)}` : '',
    finding.next_action !== undefined ? `next=${finding.next_action}` : '',
  ].filter(Boolean);
  const base = `${LEVEL[finding.severity] ?? 'WARN'} [${finding.code}] ${finding.ref}: ${finding.message}`;
  return hints.length > 0 ? `${base}${hintBreak}(${hints.join('; ')})` : base;
};

/** An error that a person waived (same code, same ref) becomes a warning that names the person and the reason. */
export const applyWaivers = <T extends { code: string; ref: string; severity: string; message: string }>(
  findings: T[],
  waivers: ReadonlyArray<{ code: string; ref: string; reason: string; by: string }>,
): T[] =>
  findings.map((finding) => {
    const waiver = waivers.find((item) => item.code === finding.code && item.ref === finding.ref);
    if (waiver === undefined || finding.severity !== 'error') return finding;
    return {
      ...finding,
      severity: 'warning',
      message: `${finding.message} [waived by ${waiver.by}: ${waiver.reason}]`,
    };
  });
