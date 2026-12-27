import { describe, expect, it } from 'vitest';
import { isDeskToWorkspaceMessage, isWorkspaceToDeskMessage } from '../src/shared/desk-bridge.js';
import { controlsOffsetInFrame } from '../src/workspace/desk-layout.js';
import {
  formatLvsClipboard,
  formatLvsFinding,
  isLvsStatus,
  lvsCountText,
  lvsStatusOf,
  lvsSummaryText,
} from '../src/shared/lvs.js';

describe('LVS status model', () => {
  it('reports ok only when there are no findings at all', () => {
    expect(lvsStatusOf([])).toEqual({ ok: true, errors: 0, warnings: 0, findings: [] });
    const status = lvsStatusOf([
      { severity: 'error', code: 'MISSING_WIRE', ref: 'U1.2', message: 'Net GND is open' },
      { severity: 'warning', code: 'crowded-hole', ref: 'f12', message: 'cramped' },
      { severity: 'error', code: 'SHORT', ref: 'f3', message: 'shorted' },
    ]);
    expect(status.ok).toBe(false);
    expect(status.errors).toBe(2);
    expect(status.warnings).toBe(1);
    expect(status.findings).toHaveLength(3);
  });

  it('formats counts, summary and clipboard text', () => {
    const ok = lvsStatusOf([]);
    expect(lvsCountText(ok)).toBe('');
    expect(lvsSummaryText(ok)).toBe('Layout matches YAML netlist');
    expect(formatLvsClipboard(ok)).toBe('Compile / LVS: OK — layout matches YAML netlist');

    const one = lvsStatusOf([{ severity: 'error', code: 'E1', ref: 'U1', message: 'broken' }]);
    expect(lvsCountText(one)).toBe('1 error');
    expect(lvsSummaryText(one)).toBe('Layout does not match YAML netlist — 1 error');
    expect(formatLvsFinding(one.findings[0]!)).toBe('[ERROR] [E1] U1 — broken');
    expect(formatLvsClipboard(one)).toBe('Compile / LVS — 1 error\n[ERROR] [E1] U1 — broken');

    const warnings = lvsStatusOf([
      { severity: 'warning', code: 'W1', ref: 'f1', message: 'a' },
      { severity: 'warning', code: 'W2', ref: 'f2', message: 'b' },
    ]);
    expect(warnings.ok).toBe(false);
    expect(lvsCountText(warnings)).toBe('2 warnings');
    expect(formatLvsClipboard(warnings)).toContain('[WARNING] [W1] f1 — a');
  });

  it('validates bridge payloads', () => {
    const status = lvsStatusOf([{ severity: 'error', code: 'E1', ref: 'U1', message: 'broken' }]);
    expect(isLvsStatus(status)).toBe(true);
    expect(isLvsStatus(null)).toBe(false);
    expect(isLvsStatus({ ok: false, errors: -1, warnings: 0, findings: [] })).toBe(false);
    expect(
      isLvsStatus({
        ok: false,
        errors: 1,
        warnings: 0,
        findings: [{ severity: 'fatal', code: 'x', ref: 'y', message: 'z' }],
      }),
    ).toBe(false);
    expect(isDeskToWorkspaceMessage({ type: 'hwb:lvs', status })).toBe(true);
    expect(isDeskToWorkspaceMessage({ type: 'hwb:lvs', status: null })).toBe(true);
    expect(isDeskToWorkspaceMessage({ type: 'hwb:lvs', status: { ok: true } })).toBe(false);
  });
});

describe('LVS UI contract', () => {
  it('keeps the top bar of the desk clear of the workspace controls, and the saved/History pill off the bar, when framed', () => {
    expect(controlsOffsetInFrame({ left: 10, right: 262.4, top: 13.6 }, { left: 0, top: 0 })).toEqual({
      right: 262,
      top: 14,
    });
    expect(controlsOffsetInFrame({ left: 10, right: 10, top: 0 }, { left: 20, top: 52 })).toEqual({
      right: 0,
      top: 0,
    });
    expect(isWorkspaceToDeskMessage({ type: 'hwb:controls', right: 262, top: 10 })).toBe(true);
    expect(isWorkspaceToDeskMessage({ type: 'hwb:controls', right: '262', top: 10 })).toBe(false);
  });
});
