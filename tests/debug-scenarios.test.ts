import { describe, expect, it } from 'vitest';
import {
  DebugScenarioError,
  mergeBenchScenarioResults,
  parseDebugScenario,
  parseDebugScenarioYaml,
  parseDebugStep,
  parseProbePoint,
} from '../src/shared/debug-scenarios';

const VALID_YAML = `id: j2-right-output
title: Right output missing — J2 tip open
created_by: agent
goal: Find why the right output is silent without changing the layout.
selection: [J2, U4]
steps:
  - step: 2
    title: Check J2 tip continuity
    explain: An open jack tip is a common cause of missing right output.
    refs: [J2, U4]
    probes:
      red: { ref: J2, pin: tip }
      black: { ref: GND }
    expected: beep / < 50 Ω
  - step: check-net
    title: Check AUDIO_R net
    detail: probe net to GND
    probes:
      red: { net: AUDIO_R }
      black: { hole: f30 }
`;

describe('debug scenario parser', () => {
  it('parses a valid scenario YAML with probe target shapes', () => {
    const res = parseDebugScenarioYaml(VALID_YAML, {
      sourcePath: 'reports/debug-scenarios/j2-right-output.yaml',
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.errors).toEqual([]);
    expect(res.scenario.id).toBe('j2-right-output');
    expect(res.scenario.title).toContain('Right output missing');
    expect(res.scenario.createdBy).toBe('agent');
    expect(res.scenario.selection).toEqual(['J2', 'U4']);
    expect(res.scenario.sourcePath).toBe('reports/debug-scenarios/j2-right-output.yaml');
    expect(res.scenario.steps).toHaveLength(2);
    const first = res.scenario.steps[0]!;
    expect(first.step).toBe(2);
    expect(first.probes).toEqual({
      red: { ref: 'J2', pin: 'tip' },
      black: { ref: 'GND' },
    });
    const second = res.scenario.steps[1]!;
    expect(second.step).toBe('check-net');
    expect(second.probes).toEqual({
      red: { net: 'AUDIO_R' },
      black: { hole: 'f30' },
    });
  });

  it('parses multimeter instrument settings and rejects unknown modes/fields', () => {
    const step = parseDebugStep({
      step: 1,
      title: 'Check isolated rail',
      probes: { red: { ref: 'U9', pin: 4 }, black: { ref: 'U9', pin: 3 } },
      instrument: { kind: 'multimeter', mode: 'dcv' },
    }, 0);
    expect(step.instrument).toEqual({ kind: 'multimeter', mode: 'dcv' });

    const errors = (() => {
      try {
        parseDebugStep({
          step: 1,
          title: 'Bad',
          instrument: { kind: 'scope', mode: 'bogus', extra: true },
        }, 0);
        return null;
      } catch (error) {
        return error as DebugScenarioError;
      }
    })();
    expect(errors?.errors.some((e) => e.includes('unknown field `extra`'))).toBe(true);
    expect(errors?.errors.some((e) => e.includes('`kind` must be `multimeter`'))).toBe(true);
    expect(errors?.errors.some((e) => e.includes('`mode` must be one of'))).toBe(true);
  });

  it('accepts probe point shapes and rejects malformed/mixed ones', () => {
    expect(parseProbePoint({ ref: 'J2', pin: 1, hole: 'f30' })).toEqual({
      ref: 'J2',
      pin: 1,
      hole: 'f30',
    });
    expect(parseProbePoint({ net: ' GND ' })).toEqual({ net: 'GND' });
    expect(parseProbePoint({ hole: 'a10' })).toEqual({ hole: 'a10' });

    expect(() => parseProbePoint({ ref: 'J2', net: 'GND' })).toThrow(DebugScenarioError);
    expect(() => parseProbePoint({ pin: 2 })).toThrow(/pin.*requires.*ref/i);
    expect(() => parseProbePoint({})).toThrow(/requires/i);
    expect(() => parseProbePoint({ ref: 'J2', extra: true })).toThrow(/unknown probe field/);
    expect(() => parseProbePoint({ net: 42 })).toThrow(/non-empty string/);
  });

  it('returns structured errors for invalid scenarios/steps (never executes silently)', () => {
    const invalidYaml = `id: bad id!
title: ""
created_by: agent
steps:
  - step: 2
    title: ""
    probes:
      red: { ref: J2, net: GND }
      green: { ref: GND }
unknown_top: true
`;
    const res = parseDebugScenarioYaml(invalidYaml);
    expect(res.ok).toBe(false);
    expect(res.scenario).toBeNull();
    expect(res.errors.length).toBeGreaterThanOrEqual(4);
    expect(res.errors.some((e) => e.includes('unknown field `unknown_top`'))).toBe(true);
    expect(res.errors.some((e) => e.includes('`id` is required'))).toBe(true);
    expect(res.errors.some((e) => e.includes('`title` is required'))).toBe(true);
    expect(res.errors.some((e) => e.includes('cannot be combined'))).toBe(true);
    expect(res.errors.some((e) => e.includes('unknown probe `green`'))).toBe(true);

    const badYaml = parseDebugScenarioYaml('id: [unclosed');
    expect(badYaml.ok).toBe(false);
    expect(badYaml.errors[0]).toMatch(/YAML parse error/);

    expect(() => parseDebugScenario({ id: 'x', title: 'X', created_by: 'agent', steps: [] })).toThrow(
      DebugScenarioError,
    );
    expect(() =>
      parseDebugStep({ step: 1.5, title: 'x', expected: 3, refs: [1] }, 0),
    ).toThrow(DebugScenarioError);
    const stepRes = (() => {
      try {
        parseDebugStep({ step: 1.5, title: 'x', expected: 3 }, 0);
        return null;
      } catch (error) {
        return error as DebugScenarioError;
      }
    })();
    expect(stepRes?.errors.some((e) => e.includes('`step`'))).toBe(true);
    expect(stepRes?.errors.some((e) => e.includes('`expected`'))).toBe(true);
  });
});

describe('bench result merge', () => {
  it('merges events by scenario id + step and keeps legacy events on the fallback scenario', () => {
    const scenario = parseDebugScenario({
      id: 'j2-right-output',
      title: 'Right output',
      created_by: 'agent',
      steps: [
        { step: 2, title: 'Continuity' },
        { step: 'check-net', title: 'Net check' },
      ],
    });
    const legacy = {
      id: 'legacy-bench',
      title: 'Legacy checklist',
      createdBy: 'agent',
      legacy: true,
      steps: [
        { step: 1, title: 'Legacy one' },
        { step: 2, title: 'Legacy two' },
      ],
    };
    const events = [
      { ts: '2026-12-19T00:00:00Z', scenario: 'j2-right-output', step: 2, result: 'fail' },
      { ts: '2026-12-19T00:01:00Z', step: 1, result: 'pass' },
      { ts: '2026-12-19T00:02:00Z', step: 2, result: 'pass', note: 'legacy fixed' },
      { ts: '2026-12-19T00:03:00Z', scenario: 'j2-right-output', step: 2, result: 'pass' },
      { ts: '2026-12-19T00:04:00Z', scenario: 'j2-right-output', step: 'check-net', result: 'skip' },
    ];
    const merged = mergeBenchScenarioResults([scenario, legacy], events);
    expect(merged.defaultScenarioId).toBe('j2-right-output');
    expect(merged.scenarios).toHaveLength(2);
    const custom = merged.scenarios[0]!;
    expect(custom.steps[0]!.status).toBe('pass');
    expect(custom.steps[0]!.lastEvent?.result).toBe('pass');
    expect(custom.steps[1]!.status).toBe('skip');
    expect(custom.lastEvent?.ts).toBe('2026-12-19T00:04:00Z');
    // Legacy scenario ignores scenario-tagged events and receives untagged events.
    const legacyView = merged.scenarios[1]!;
    expect(legacyView.steps[0]!.status).toBe('pass');
    expect(legacyView.steps[1]!.status).toBe('pass');
    expect(legacyView.steps[1]!.lastEvent?.note).toBe('legacy fixed');
  });

  it('returns null statuses and first scenario id when no matching events exist', () => {
    const scenario = parseDebugScenario({
      id: 'first',
      title: 'First',
      created_by: 'agent',
      steps: [{ step: 1, title: 'one' }],
    });
    const merged = mergeBenchScenarioResults([scenario], []);
    expect(merged.defaultScenarioId).toBe('first');
    expect(merged.scenarios[0]!.steps[0]!.status).toBeNull();
    expect(merged.scenarios[0]!.steps[0]!.lastEvent).toBeNull();
    expect(mergeBenchScenarioResults([], []).defaultScenarioId).toBeNull();
  });
});
