import { describe, expect, it } from 'vitest';

import { buildPcbChecklist, buildPcbHandoffPrompt, detectPcbHandoffMode } from '../src/workspace/pcb-handoff-prompt';
import type { PcbReadiness } from '../src/shared/workspace-types';

const ready: PcbReadiness = {
  adapter: 'easyeda-mcp',
  projectDir: 'eda/demo',
  indexPath: 'eda/demo/demo.eprj3',
  indexExists: true,
  pcbPath: 'eda/demo/pcb/P1.epcb2',
  pcbExists: true,
  manifestPath: 'eda/manifest.yaml',
  manifestExists: true,
  manifestAdapter: 'easyeda-mcp',
  revision: '2026-12-18-proof-v1',
  pcbStatus: 'routed',
  schematicStatus: 'ready',
  schematicReady: true,
  exports: 3,
  gerberPresent: true,
  status: 'ready',
  message: 'ok',
};

const noEvidence: Parameters<typeof buildPcbChecklist>[0] = {
  readiness: undefined,
  variantId: 'prototype-v1',
  circuitPath: 'circuits/prototype-v1.yaml',
  schematicSourceNetlist: null,
  drc: null,
  gerbers: [],
  bomRevision: null,
  jlcExport: null,
};
const states = (input: Partial<typeof noEvidence>): Record<string, string> =>
  Object.fromEntries(buildPcbChecklist({ ...noEvidence, ...input }).map((s) => [s.id, s.state]));

describe('pcb handoff prompt', () => {
  it('detects existing vs greenfield mode', () => {
    expect(detectPcbHandoffMode(null)).toBe('greenfield');
    expect(detectPcbHandoffMode(undefined)).toBe('greenfield');
    expect(detectPcbHandoffMode({ ...ready, pcbExists: false })).toBe('greenfield');
    expect(detectPcbHandoffMode(ready)).toBe('existing-pcb');
  });

  it('marks a step done only with evidence for the active variant and revision', () => {
    expect(states({})).toEqual({
      schematic: 'unknown',
      'pcb-layout': 'unknown',
      drc: 'unknown',
      'fab-check': 'unknown',
      'fab-export': 'unknown',
      'fab-check-bundle': 'unknown',
      'jlc-csv': 'unknown',
      order: 'optional',
    });
    // A status text such as "routed" and `gerberPresent` are claims, not evidence.
    const claimed = states({ readiness: ready });
    expect(claimed.drc).toBe('unknown');
    expect(claimed['fab-export']).toBe('unknown');
    // The schematic of another variant does not count.
    expect(states({ readiness: ready, schematicSourceNetlist: 'circuits/other.yaml' }).schematic).toBe('unknown');
    const proven = states({
      readiness: ready,
      schematicSourceNetlist: 'circuits/prototype-v1.yaml',
      drc: { ok: true, label: 'DRC 0 errors' },
      gerbers: ['pcb/versions/v1/gerbers.zip'],
      jlcExport: 'bom/exports/x.csv',
    });
    expect(proven).toMatchObject({ schematic: 'ok', drc: 'ok', 'fab-export': 'ok', 'jlc-csv': 'ok' });
    expect(proven['fab-check-bundle']).toBe('unknown');
  });

  it('shows the fab check gate of a KiCad board', () => {
    const board = (status: 'pass' | 'fail') =>
      ({
        ...ready,
        adapter: 'kicad',
        fabCheck: { status, errors: status === 'fail' ? 3 : 0, warnings: 1 },
      }) as PcbReadiness;
    expect(states({ readiness: board('pass') })['fab-check']).toBe('ok');
    const failed = buildPcbChecklist({ ...noEvidence, readiness: board('fail') }).find((s) => s.id === 'fab-check');
    expect(failed).toMatchObject({
      state: 'fail',
      sub: 'hwb pcb fab-check --variant prototype-v1: 3 errors, 1 warning',
    });
  });

  it('prompt includes structured sections, skills, concrete paths, and live workspace state', () => {
    const prompt = buildPcbHandoffPrompt({
      projectId: 'demo-pedal',
      name: 'demo-pedal',
      dir: '/proj',
      variantId: 'prototype-v1',
      circuitPath: 'circuits/prototype-v1.yaml',
      adapter: 'easyeda-mcp',
      edaProjectDir: 'eda/demo-pedal',
      readiness: ready,
      mode: 'existing-pcb',
      bomRevision: '2026-12-18-d',
      hasJlcExport: false,
      edaGitPolicy: 'track',
      locks: [
        { ref: 'U1', mpn: 'TL072CP', effectiveStatus: 'locked' },
        { ref: 'U2', mpn: 'PT2399', effectiveStatus: 'draft' },
      ],
      needsYou: [{ title: 'Confirm 1590B enclosure fit', detail: 'G7' }],
    });
    expect(prompt).toContain('# PCB & Fab Handoff (Scene 6)');
    expect(prompt).toContain('## Read first (skills & project state)');
    expect(prompt).toContain('.agents/skills/hardware-pcb-layout/SKILL.md');
    expect(prompt).toContain('.agents/skills/hardware-eda-sync/SKILL.md');
    expect(prompt).toContain('.agents/skills/hardware-bom-order/SKILL.md');
    expect(prompt).toContain('.agents/skills/hardware-pin-bridge/SKILL.md');
    expect(prompt).toContain('existing PCB');
    expect(prompt).toContain('easyeda-cli.mjs');
    expect(prompt).toContain('/proj/eda/demo/demo.eprj3');
    expect(prompt).toContain('--revision 2026-12-18-d --variant prototype-v1');
    expect(prompt).toContain('U2 (PT2399) [draft]');
    expect(prompt).toContain('Confirm 1590B enclosure fit (G7)');
    expect(prompt).toContain('Do not recreate or overwrite the schematic from YAML');
  });

  it('uses sequential step numbers for kicad adapter', () => {
    const prompt = buildPcbHandoffPrompt({
      projectId: 'clocker',
      name: 'clocker',
      dir: '/proj/clocker',
      variantId: 'main',
      circuitPath: 'circuits/main.yaml',
      adapter: 'kicad',
      edaProjectDir: 'eda/clocker',
      readiness: { ...ready, adapter: 'kicad', pcbExists: false, pcbPath: null },
      mode: 'greenfield',
      bomRevision: '2026-12-18-b',
    });
    expect(prompt).toContain('kicad-cli pcb drc');
    expect(prompt).toContain('4. Export JLC PCB fab-only CSV:');
    expect(prompt).not.toContain('easyeda-cli.mjs');
  });

  it('uses KiCad-specific checklist labels and existing-PCB mode when a kicad_pcb exists', () => {
    const kicad: PcbReadiness = {
      ...ready,
      adapter: 'kicad',
      indexPath: null,
      indexExists: false,
      pcbPath: 'eda/kicad/board.kicad_pcb',
      pcbExists: true,
      pcbSource: 'eda/kicad/board.kicad_pcb',
      drc: 'Found 0 DRC violations',
    };
    expect(detectPcbHandoffMode(kicad)).toBe('existing-pcb');
    const steps = buildPcbChecklist({ ...noEvidence, readiness: kicad });
    expect(steps[1]).toMatchObject({
      id: 'pcb-layout',
      title: 'Board file in KiCad',
      sub: 'eda/kicad/board.kicad_pcb',
      state: 'ok',
    });
    expect(steps[2]?.sub).toContain('kicad-cli pcb drc');
    expect(steps[1]?.title).not.toContain('EasyEDA');

    const prompt = buildPcbHandoffPrompt({
      projectId: 'clocker',
      name: 'clocker',
      dir: '/proj/clocker',
      variantId: 'main',
      circuitPath: 'circuits/main.yaml',
      adapter: 'kicad',
      edaProjectDir: 'eda/kicad',
      readiness: kicad,
      mode: 'existing-pcb',
      bomRevision: '2026-12-19-b',
    });
    expect(prompt).toContain('- PCB document: `eda/kicad/board.kicad_pcb`');
    expect(prompt).toContain('3 hashed export(s) recorded in eda/manifest.yaml');
    expect(prompt).toContain('- PCB DRC: Found 0 DRC violations');
  });
});
