import { describe, expect, it } from 'vitest';
import { compileFromYaml, lvsFromYaml } from '../src/engine/compile/pipeline';
import { isDeskSkipped, deskLayoutMode } from '../src/engine/compile/intent/desk-policy';
import type { NetlistDoc } from '../src/engine/compile/intent/parse-doc';
import { validateProject } from '../src/harness/project';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const PCB_ONLY_YAML = `name: pcb-only fixture
meta:
  layout: netlist
parts:
  R1: { type: resistor, value: 1k }
  C1: { type: cap-ceramic, value: 100n }
nets:
  A: [R1.1, C1.1]
  B: [R1.2, C1.2]
`;

describe('desk policy (PCB-only variants)', () => {
  it('detects meta.layout netlist and meta.desk skip', () => {
    const netlist = { meta: { layout: 'netlist' }, parts: {} } as NetlistDoc;
    expect(isDeskSkipped(netlist)).toBe(true);
    expect(deskLayoutMode(netlist)).toBe('skip');
    const skipDesk = { meta: { desk: 'skip' }, parts: {} } as NetlistDoc;
    expect(isDeskSkipped(skipDesk)).toBe(true);
  });

  it('skips geometry LVS with LVS_DESK_SKIPPED and still lints the netlist', () => {
    const bad = `${PCB_ONLY_YAML}unconnected: [R1.1]`;
    const { findings, extraction } = lvsFromYaml(bad);
    expect(extraction.nets).toEqual([]);
    expect(findings.some((f) => f.code === 'LVS_DESK_SKIPPED' && f.severity === 'warning')).toBe(true);
    expect(findings.some((f) => f.severity === 'error' && f.ref.includes('R1.1'))).toBe(true);
  });

  it('compiles without breadboard auto-place failure', () => {
    const manyParts: Record<string, { type: string; value: string }> = {};
    for (let i = 1; i <= 40; i++) manyParts[`R${i}`] = { type: 'resistor', value: '1k' };
    const yaml = `name: dense pcb
meta:
  layout: netlist
parts:
${Object.entries(manyParts)
  .map(([ref]) => `  ${ref}: { type: resistor, value: 1k }`)
  .join('\n')}
nets:
  N1: [R1.1, R2.1]
unconnected: [R3.1]
`;
    expect(() => compileFromYaml(yaml)).not.toThrow();
    const compiled = compileFromYaml(yaml);
    expect(compiled.doc.compileMeta?.deskSkipped).toBe(true);
    expect(compiled.doc.compileMeta?.declaredNets.length).toBeGreaterThan(0);
  });

  it('hwb validate reports DESK_BREDBORD_SKIPPED info', () => {
    const root = mkdtempSync(join(tmpdir(), 'hwb-desk-skip-'));
    writeFileSync(
      join(root, 'hwb.yaml'),
      'mode: full\nname: skip-fixture\nadapters:\n  schematic: easyeda\n  pcb: easyeda\n',
    );
    for (const dir of ['spec', 'bom', 'circuits', 'locks', 'datasheets', 'eda', 'orders', 'decisions', 'events']) {
      mkdirSync(join(root, dir), { recursive: true });
    }
    writeFileSync(join(root, 'circuits/pcb-v.yaml'), PCB_ONLY_YAML);
    writeFileSync(join(root, 'decisions/log.jsonl'), '');
    writeFileSync(join(root, 'events/session.jsonl'), '');
    const { findings } = validateProject(root);
    expect(findings.some((f) => f.code === 'DESK_BREDBORD_SKIPPED' && f.severity === 'info')).toBe(true);
  });
});
