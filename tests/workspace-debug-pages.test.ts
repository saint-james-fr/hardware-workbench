import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isDeskProbePoint } from '../src/shared/desk-bridge.js';
import type { DebugScenarioView } from '../src/shared/workspace-types.js';
import { deskIframeTitle } from '../src/workspace/fullscreen.js';
import { buildDeskUrl } from '../src/shared/urls.js';
import {
  buildBenchLogInput,
  buildDeskFocusForStep,
  buildDiagnosisPrompt,
  buildFrameMessageForStep,
  buildSelectionPrompt,
  defaultStepKey,
  deriveStepStatuses,
  describeDeskFocus,
  filterScenarioEvents,
  formatEventTimestamp,
  formatMeasurement,
  formatProbeLabel,
  mapDebugProbeToDesk,
  nextStepKeyAfter,
  selectionSummary,
  selectionTokens,
  stepKey,
} from '../src/workspace/pages/bench-model.js';
import { isTrustedDeskEvent } from '../src/workspace/desk-message.js';

const src = (rel: string): string => readFileSync(join(process.cwd(), rel), 'utf8');

describe('workspace page module contracts', () => {
  it('writes no raw HTML from data', () => {
    for (const file of ['src/workspace/pages/bredbord.ts', 'src/workspace/pages/bench.ts'])
      expect(src(file)).not.toMatch(/\.innerHTML|insertAdjacentHTML|outerHTML/);
  });
});

describe('desk embed URLs and labels', () => {
  it('builds same-origin embed URLs and omits a missing variant', () => {
    expect(buildDeskUrl('demo-pedal', 'prototype-v1', 'breadboard')).toBe(
      '/desk/?project=demo-pedal&variant=prototype-v1&embed=breadboard',
    );
    expect(buildDeskUrl('demo-pedal', null, 'bench')).toBe('/desk/?project=demo-pedal&embed=bench');
    expect(buildDeskUrl('demo-pedal', '', 'bench')).toBe('/desk/?project=demo-pedal&embed=bench');
    expect(buildDeskUrl('a b&c', 'v/1', 'bench')).toBe('/desk/?project=a+b%26c&variant=v%2F1&embed=bench');
  });

  it('names project and variant in the iframe title', () => {
    expect(deskIframeTitle('demo-pedal', 'prototype-v1')).toContain('demo-pedal');
    expect(deskIframeTitle('demo-pedal', 'prototype-v1')).toContain('prototype-v1');
    expect(deskIframeTitle('demo-pedal', null)).toBe('Live Hardware Workbench 3D desk — demo-pedal');
  });
});

describe('probe target mapping and step focus', () => {
  it('maps DebugProbePoint shapes to valid DeskProbePoint values', () => {
    expect(mapDebugProbeToDesk({ ref: 'J2', pin: 'tip' })).toEqual({ ref: 'J2', pin: 'tip' });
    expect(mapDebugProbeToDesk({ ref: 'U4', pin: 3, hole: 'f12' })).toEqual({
      ref: 'U4',
      pin: 3,
      hole: 'f12',
    });
    expect(mapDebugProbeToDesk({ hole: 'f30' })).toEqual({ hole: 'f30' });
    expect(mapDebugProbeToDesk({ net: 'GND' })).toEqual({ net: 'GND' });
    expect(mapDebugProbeToDesk({})).toBeNull();
    expect(mapDebugProbeToDesk(null)).toBeNull();
    for (const probe of [{ ref: 'J2', pin: 'tip' }, { hole: 'f30' }, { net: 'GND' }]) {
      const mapped = mapDebugProbeToDesk(probe);
      expect(mapped && isDeskProbePoint(mapped)).toBe(true);
    }
  });

  it('formats probe labels with ref/pin/hole/net', () => {
    expect(formatProbeLabel({ ref: 'J2', pin: 'tip' })).toBe('J2 · pin tip');
    expect(formatProbeLabel({ ref: 'U4', pin: 3, hole: 'f12' })).toBe('U4 · pin 3 · f12');
    expect(formatProbeLabel({ hole: 'f30' })).toBe('f30');
    expect(formatProbeLabel({ net: 'GND' })).toBe('net GND');
    expect(formatProbeLabel(undefined)).toBe('Not set');
  });

  it('focuses probes first, then the first ref, else clears', () => {
    expect(
      buildDeskFocusForStep({
        step: 2,
        title: 'Check J2',
        probes: { red: { ref: 'J2', pin: 'tip' }, black: { ref: 'GND' } },
      }),
    ).toEqual({
      kind: 'probes',
      red: { ref: 'J2', pin: 'tip' },
      black: { ref: 'GND' },
    });
    expect(
      buildDeskFocusForStep({
        step: 1,
        title: 'One probe',
        probes: { red: { net: 'AUDIO_R' } },
      }),
    ).toEqual({ kind: 'probes', red: { net: 'AUDIO_R' } });
    expect(
      buildDeskFocusForStep({
        step: 3,
        title: 'Part only',
        refs: ['U4', 'J2'],
        probes: { red: { hole: '' } },
      }),
    ).toEqual({ kind: 'part', ref: 'U4' });
    expect(buildDeskFocusForStep({ step: 4, title: 'Nothing', refs: [] })).toEqual({
      kind: 'clear',
    });
    expect(buildDeskFocusForStep(null)).toEqual({ kind: 'clear' });
  });

  it('frames probe steps on the tight probe box and part steps on a ref', () => {
    expect(buildFrameMessageForStep({ step: 1, title: 'A', refs: ['U4', 'J2'] })).toEqual({
      type: 'hwb:frame',
      ref: 'U4',
    });
    expect(
      buildFrameMessageForStep({
        step: 2,
        title: 'B',
        probes: { red: { ref: 'J2', pin: 'tip' } },
      }),
    ).toEqual({ type: 'hwb:frame' });
    expect(buildFrameMessageForStep({ step: 3, title: 'C' })).toEqual({ type: 'hwb:frame' });
  });

  it('carries multimeter mode into the probe focus without changing the probe targets', () => {
    expect(
      buildDeskFocusForStep({
        step: 2,
        title: 'Check isolated rail',
        probes: { red: { ref: 'U9', pin: 4 }, black: { ref: 'U9', pin: 3 } },
        instrument: { kind: 'multimeter', mode: 'dcv' },
      }),
    ).toEqual({
      kind: 'probes',
      red: { ref: 'U9', pin: 4 },
      black: { ref: 'U9', pin: 3 },
      instrument: { kind: 'multimeter', mode: 'dcv' },
    });
    expect(
      buildDeskFocusForStep({
        step: 2,
        title: 'Bad mode ignored',
        probes: { red: { ref: 'U9', pin: 4 } },
        instrument: { kind: 'multimeter', mode: 'not-a-mode' },
      }),
    ).toEqual({ kind: 'probes', red: { ref: 'U9', pin: 4 } });
  });

  it('describes focus states for the subtle desk status', () => {
    expect(describeDeskFocus({ kind: 'clear' })).toBe('cleared');
    expect(describeDeskFocus({ kind: 'part', ref: 'U4' })).toBe('part U4');
    expect(
      describeDeskFocus({
        kind: 'probes',
        red: { ref: 'J2', pin: 'tip' },
        black: { net: 'GND' },
      }),
    ).toBe('red J2 · pin tip · black net GND');
  });
});

describe('step statuses and defaults', () => {
  it('derives pass/fail/skip/open/pending with open on the first unresolved step', () => {
    expect(deriveStepStatuses([{ status: 'pass' }, { status: null }, { status: null }, { status: 'skip' }])).toEqual([
      'pass',
      'open',
      'pending',
      'skip',
    ]);
    expect(deriveStepStatuses([{ status: 'fail' }, { status: null }, { status: null }])).toEqual([
      'fail',
      'pending',
      'pending',
    ]);
    expect(deriveStepStatuses([{ status: 'pass' }, { status: null }])).toEqual(['pass', 'open']);
  });

  it('defaults the active step to first fail, then first unlogged, then first', () => {
    expect(
      defaultStepKey([
        { step: 1, status: 'pass' },
        { step: 2, status: 'fail' },
        { step: 3, status: null },
      ]),
    ).toBe('2');
    expect(
      defaultStepKey([
        { step: 1, status: 'pass' },
        { step: 'setup', status: null },
      ]),
    ).toBe('setup');
    expect(defaultStepKey([{ step: 1, status: 'pass' }])).toBe('1');
    expect(defaultStepKey([])).toBeNull();
    expect(stepKey(3)).toBe('3');
  });

  it('returns the next step key in procedure order, null after the last step', () => {
    expect(nextStepKeyAfter([{ step: 1 }, { step: 2 }, { step: 'check' }], 1)).toBe('2');
    expect(nextStepKeyAfter([{ step: 1 }, { step: 2 }, { step: 'check' }], 2)).toBe('check');
    expect(nextStepKeyAfter([{ step: 1 }, { step: 2 }], 2)).toBeNull();
    expect(nextStepKeyAfter([{ step: 1 }], 'missing')).toBeNull();
    expect(nextStepKeyAfter([], 1)).toBeNull();
  });
});

describe('bench logging payload', () => {
  it('parses key=value readings into measurement and keeps free text as note', () => {
    expect(
      buildBenchLogInput({
        scenarioId: 'j2-right-output',
        step: 2,
        result: 'pass',
        reading: 'v_dc=4.52 ohms=0.2',
      }),
    ).toEqual({
      scenario: 'j2-right-output',
      step: 2,
      result: 'pass',
      measurement: { v_dc: 4.52, ohms: 0.2 },
    });

    expect(buildBenchLogInput({ step: 1, result: 'fail', reading: 'OL — open', note: 'probe slipped' })).toEqual({
      step: 1,
      result: 'fail',
      note: 'OL — open · probe slipped',
    });
  });

  it('stores a bare number as the measurement its step asks for', () => {
    const log = (reading: string): unknown =>
      buildBenchLogInput({ step: 1, result: 'pass', reading, kind: 'dcv', unit: 'V' });
    expect(log('4.52')).toEqual({ step: 1, result: 'pass', measurement: { v_dc: 4.52, unit: 'V' } });
    expect(log('4,52 V')).toEqual({ step: 1, result: 'pass', measurement: { v_dc: 4.52, unit: 'V' } });
    expect(log('4520mV')).toEqual({ step: 1, result: 'pass', measurement: { v_dc: 4520, unit: 'mV' } });
    expect(log('OL')).toEqual({ step: 1, result: 'pass', note: 'OL' });
    expect(buildBenchLogInput({ step: 1, result: 'pass', reading: '0.2', kind: 'cont' })).toMatchObject({
      measurement: { ohms: 0.2 },
    });
  });

  it('preserves free text mixed with key=value tokens and flattens selection', () => {
    const input = buildBenchLogInput({
      scenarioId: 's1',
      step: 2,
      result: 'fail',
      reading: 'v_dc=4.52 OL',
      selection: {
        refs: ['J2', 'U4'],
        nets: ['GND', 'J2'],
        holes: ['f30'],
      },
    });
    expect(input).toEqual({
      scenario: 's1',
      step: 2,
      result: 'fail',
      measurement: { v_dc: 4.52 },
      note: 'v_dc=4.52 OL',
      selection: ['J2', 'U4', 'GND', 'f30'],
    });
    expect(selectionTokens(null)).toEqual([]);
    expect(selectionSummary({ refs: ['J2'], nets: ['GND'], holes: ['f30'] })).toBe('refs: J2; nets: GND; holes: f30');
    expect(selectionSummary({ refs: [], nets: [], holes: [] })).toBe('nothing selected');
  });
});

describe('scenario events and formatting', () => {
  const scenario = (steps: DebugScenarioView['steps']): DebugScenarioView => ({
    id: 's1',
    title: 'Scenario',
    createdBy: 'agent',
    steps,
  });

  it('filters scoped events, falls back to step lastEvents, sorts latest first and ignores unscoped events', () => {
    expect(
      filterScenarioEvents(
        [
          { ts: '2026-12-18T00:40:00Z', scenario: 's1', step: 1, result: 'pass' },
          { ts: '2026-12-18T00:42:00Z', scenario: 's1', step: 2, result: 'fail' },
          { ts: '2026-12-18T00:43:00Z', scenario: 'other', step: 1, result: 'pass' },
        ],
        scenario([]),
      ).map((e) => e.step),
    ).toEqual([2, 1]);

    expect(
      filterScenarioEvents(
        [{ ts: '2026-12-18T00:44:00Z', step: 9, result: 'pass' }],
        scenario([
          {
            step: 1,
            title: 'A',
            status: 'pass',
            lastEvent: { ts: '2026-12-18T00:40:00Z', step: 1, result: 'pass' },
          },
        ]),
      ).map((e) => e.step),
    ).toEqual([1]);

    expect(filterScenarioEvents([{ ts: '2026-12-18T00:40:00Z', step: 1, result: 'pass' }], scenario([]))).toEqual([]);
  });

  it('formats timestamps and measurements deterministically', () => {
    expect(formatEventTimestamp('2026-12-18T00:40:11Z')).toBe('2026-12-18 00:40:11');
    expect(formatEventTimestamp('not a date')).toBe('not a date');
    expect(formatEventTimestamp(undefined)).toBe('—');
    expect(formatMeasurement({ v_dc: 4.52, net: 'GND' })).toBe('v_dc=4.52, net=GND');
    expect(formatMeasurement(undefined)).toBe('');
  });
});

describe('agent handoff prompts', () => {
  it('builds a generic mismatch diagnosis prompt with probes, reading and selection', () => {
    const prompt = buildDiagnosisPrompt({
      projectId: 'demo-project',
      variantId: 'rev-a',
      scenario: {
        id: 'j2-open',
        title: 'Output missing',
        goal: 'Find why the right output is silent',
        sourcePath: 'reports/debug-scenarios/j2-open.yaml',
      },
      step: {
        step: 2,
        title: 'Check J2 tip continuity',
        explain: 'An open jack tip blocks the signal.',
        expected: 'beep / < 50 Ω',
        probes: { red: { ref: 'J2', pin: 'tip' }, black: { ref: 'GND' } },
        refs: ['J2', 'U4'],
      },
      reading: 'OL',
      note: 'meter on continuity',
      selection: { refs: ['J2'], nets: ['GND'], holes: ['f30'] },
      lastResult: 'open',
    });
    expect(prompt).toContain('Project: demo-project (variant rev-a)');
    expect(prompt).toContain('Scenario: j2-open — Output missing');
    expect(prompt).toContain('reports/debug-scenarios/j2-open.yaml');
    expect(prompt).toContain('Step: 2 — Check J2 tip continuity');
    expect(prompt).toContain('Expected: beep / < 50 Ω');
    expect(prompt).toContain('red → J2 · pin tip; black → GND');
    expect(prompt).toContain('Human reading: OL');
    expect(prompt).toContain('Human note: meter on continuity');
    expect(prompt).toContain('Desk selection: refs: J2; nets: GND; holes: f30');
    expect(prompt).toContain('mismatch');
    expect(prompt).not.toContain('demo-pedal');
  });

  it('builds a selection context prompt', () => {
    const text = buildSelectionPrompt({
      projectId: 'demo-project',
      variantId: null,
      scenario: { id: 's1', title: 'Scenario' },
      step: { step: 1, title: 'First' },
      selection: { refs: ['U4'], nets: ['GND'], holes: [] },
    });
    expect(text).toContain('Project: demo-project');
    expect(text).toContain('Refs: U4');
    expect(text).toContain('Nets: GND');
    expect(text).toContain('Holes: —');
  });
});

describe('desk bridge message validation', () => {
  const win = {} as Window;

  it('accepts same-origin, matching-source, valid desk messages', () => {
    expect(
      isTrustedDeskEvent(
        {
          origin: 'http://localhost:5173',
          source: win,
          data: { type: 'hwb:ready', projectId: 'p1', variantId: null },
        },
        'http://localhost:5173',
        win,
      ),
    ).toBe(true);
    expect(
      isTrustedDeskEvent(
        {
          origin: 'http://localhost:5173',
          source: win,
          data: {
            type: 'hwb:selection',
            selection: { refs: ['J2'], nets: ['GND'], holes: ['f30'] },
          },
        },
        'http://localhost:5173',
        win,
      ),
    ).toBe(true);
    expect(
      isTrustedDeskEvent(
        {
          origin: 'http://localhost:5173',
          source: win,
          data: { type: 'hwb:focus-applied', focus: { kind: 'part', ref: 'U4' } },
        },
        'http://localhost:5173',
        win,
      ),
    ).toBe(true);
  });

  it('rejects wrong origin, wrong source, missing window and malformed payloads', () => {
    const valid = {
      origin: 'http://localhost:5173',
      source: win,
      data: { type: 'hwb:ready', projectId: 'p1', variantId: null },
    };
    expect(isTrustedDeskEvent(valid, 'http://localhost:5173', win)).toBe(true);
    expect(isTrustedDeskEvent({ ...valid, origin: 'http://evil.test' }, 'http://localhost:5173', win)).toBe(false);
    expect(isTrustedDeskEvent({ ...valid, source: {} }, 'http://localhost:5173', win)).toBe(false);
    expect(isTrustedDeskEvent(valid, 'http://localhost:5173', null)).toBe(false);
    expect(
      isTrustedDeskEvent(
        {
          origin: 'http://localhost:5173',
          source: win,
          data: { type: 'hwb:selection', selection: { refs: [1], nets: [], holes: [] } },
        },
        'http://localhost:5173',
        win,
      ),
    ).toBe(false);
    expect(
      isTrustedDeskEvent(
        { origin: 'http://localhost:5173', source: win, data: { type: 'unknown' } },
        'http://localhost:5173',
        win,
      ),
    ).toBe(false);
  });
});
