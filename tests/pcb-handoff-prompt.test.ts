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

describe('pcb handoff prompt', () => {
  it('detects existing vs greenfield mode', () => {
    expect(
      buildPcbChecklist({
        readiness: undefined,
        schematicSourceNetlist: null,
        bomRevision: null,
        hasJlcExport: false,
      }).length,
    ).toBe(6);
    expect(detectPcbHandoffMode(null)).toBe('greenfield');
    expect(detectPcbHandoffMode(undefined)).toBe('greenfield');
    expect(detectPcbHandoffMode({ ...ready, pcbExists: false })).toBe('greenfield');
    expect(detectPcbHandoffMode(ready)).toBe('existing-pcb');
  });

  it('builds checklist with schematic and fab rows', () => {
    const steps = buildPcbChecklist({
      readiness: ready,
      schematicSourceNetlist: 'circuits/prototype-v1.yaml',
      bomRevision: '2026-12-18-d',
      hasJlcExport: true,
    });
    expect(steps.map((s) => s.id)).toEqual(['schematic', 'pcb-layout', 'drc', 'fab-export', 'jlc-csv', 'order']);
    expect(steps[0]?.state).toBe('ok');
    expect(steps[4]?.state).toBe('ok');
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
    expect(prompt).toContain('.cursor/skills/hardware-pcb-layout/SKILL.md');
    expect(prompt).toContain('.cursor/skills/hardware-eda-sync/SKILL.md');
    expect(prompt).toContain('.cursor/skills/hardware-bom-order/SKILL.md');
    expect(prompt).toContain('.cursor/skills/hardware-pin-bridge/SKILL.md');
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
    const steps = buildPcbChecklist({
      readiness: kicad,
      schematicSourceNetlist: 'circuits/main.yaml',
      bomRevision: '2026-12-19-b',
      hasJlcExport: false,
    });
    expect(steps[1]).toMatchObject({
      id: 'pcb-layout',
      title: 'PCB document in KiCad',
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
