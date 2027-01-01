import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runBredbordAudit } from '../src/harness/audit';
import { analyzeModelGaps } from '../src/harness/model-gaps';
import { makeTempProject } from '../src/harness/project';

const temps: string[] = [];
const track = (dir: string): string => {
  temps.push(join(dir, '..'));
  return dir;
};

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const writeFile = (project: string, rel: string, content: string | Buffer): void => {
  const abs = join(project, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content);
};

const sha256 = (content: string | Buffer): string => createHash('sha256').update(content).digest('hex');

const seedBom = (project: string, refs: Array<{ ref: string; mpn: string }>): void => {
  writeFile(
    project,
    'bom/variants/prototype-v1/versions/2026-12-18-a.yaml',
    [
      'revision: 2026-12-18-a',
      'reason: "3d audit test BOM"',
      'since: "2026-12-18T00:00:00Z"',
      'status: draft',
      'items:',
      ...refs.map(
        (item) => `  - { ref: ${item.ref}, mpn: ${item.mpn}, qty: 1, description: "${item.mpn}", footprint: THT }`,
      ),
      '',
    ].join('\n'),
  );
  writeFile(
    project,
    'bom/variants/prototype-v1/current.yaml',
    'revision: 2026-12-18-a\nreason: "3d audit test BOM"\nsince: "2026-12-18T00:00:00Z"\n',
  );
};

const basicCircuit = [
  'name: model-gaps',
  'parts:',
  '  U1: { type: dip, part: PT2399 }',
  '  U5: { type: lm78l05 }',
  '  X1: { type: mystery-module }',
  '  J1:',
  '    type: jack-6.35mm',
  '    terminals: [tip, sleeve]',
  '    offBoard: { x: 0, y: 0, z: -40 }',
  '  R1: { type: resistor, value: 1k }',
  '  C1: { type: cap-ceramic, value: 100n }',
  'nets: {}',
  '',
].join('\n');

describe('3D / simulation model gap analysis', () => {
  it('detects enclosure, unknown def, placeholder jack and unmodelled sim parts, and skips generic parts', () => {
    const project = track(makeTempProject({ name: 'model-gaps' }));
    writeFile(
      project,
      'spec/goals.md',
      '# Goals\n\n- Enclosure: **1590B** selected for v1 (125B/1590N1 future compact option).\n',
    );
    writeFile(project, 'circuits/prototype.yaml', basicCircuit);
    seedBom(project, [
      { ref: 'U1', mpn: 'PT2399' },
      { ref: 'U5', mpn: 'LM78L05' },
      { ref: 'X1', mpn: 'MYSTERY-1' },
      { ref: 'J1', mpn: 'Switchcraft 112BX' },
      { ref: 'R1', mpn: 'MFR-25FBF52-1K' },
      { ref: 'C1', mpn: 'FILM-100N-63V' },
    ]);

    const analysis = analyzeModelGaps(project);
    const enclosureGap = analysis.gaps.find((gap) => gap.code === '3D_GAP' && gap.ref === 'ENCLOSURE.1590B');
    expect(enclosureGap).toMatchObject({
      kind: '3d',
      priority: 'high',
      code: '3D_GAP',
      asset_hint: 'assets/parts/enclosure-1590b.glb',
    });
    expect(enclosureGap!.expected).toContain('1590B');
    expect(enclosureGap!.next_action).toContain('hardware-3d-model');
    expect(enclosureGap!.next_action).toContain('assets/parts/manifest.yaml');
    expect(analysis.enclosure).toMatchObject({
      model: '1590B',
      ref: 'ENCLOSURE.1590B',
      asset: null,
    });

    const unknownGap = analysis.gaps.find((gap) => gap.code === '3D_GAP' && gap.ref === 'X1');
    expect(unknownGap).toMatchObject({
      kind: '3d',
      priority: 'high',
      code: '3D_GAP',
      asset_hint: 'assets/parts/X1.glb',
    });

    const jackGap = analysis.gaps.find((gap) => gap.code === '3D_GAP' && gap.refs.includes('J1'));
    expect(jackGap).toMatchObject({
      kind: '3d',
      priority: 'medium',
      code: '3D_GAP',
      asset_hint: 'assets/parts/jack-6.35mm.glb',
    });

    // Generic shared catalog parts do not get 3D gaps.
    for (const genericRef of ['U1', 'U5', 'R1', 'C1']) {
      expect(analysis.gaps.some((gap) => gap.code === '3D_GAP' && gap.refs.includes(genericRef))).toBe(false);
    }
    const statusByRef = new Map(analysis.parts.map((part) => [part.ref, part]));
    expect(statusByRef.get('U1')).toMatchObject({
      quality: 'catalog-generic',
      def: 'PT2399',
      kind: 'dip',
      sim_modeled: false,
    });
    expect(statusByRef.get('U5')).toMatchObject({
      quality: 'catalog-generic',
      def: 'LM78L05',
      kind: 'sip',
      sim_modeled: false,
    });
    expect(statusByRef.get('J1')).toMatchObject({
      quality: 'catalog-placeholder',
      kind: 'jack',
      sim_modeled: true,
    });
    expect(statusByRef.get('X1')).toMatchObject({ quality: 'missing', sim_modeled: false });
    expect(statusByRef.get('R1')).toMatchObject({ quality: 'catalog-generic', sim_modeled: true });

    const simGaps = analysis.gaps.filter((gap) => gap.code === 'SIM_MODEL_GAP');
    const tlRef = simGaps.find((gap) => gap.refs.includes('U1'));
    expect(tlRef).toBeDefined();
    expect(tlRef).toMatchObject({ kind: 'simulation', priority: 'low', code: 'SIM_MODEL_GAP' });
    expect(tlRef!.next_action).toContain('hardware-3d-model');
    expect(tlRef!.next_action).toContain('assets/parts/manifest.yaml');
    expect(simGaps.some((gap) => gap.refs.includes('U5'))).toBe(true);
    expect(simGaps.some((gap) => gap.refs.includes('J1'))).toBe(false);
    expect(simGaps.some((gap) => gap.refs.includes('R1'))).toBe(false);

    // Audit surfaces the same model gaps as non-error info findings and stays read-only on dry-run.
    const dry = runBredbordAudit(project, { now: '2026-12-19T10:00:00Z', write: false });
    const codes = dry.report.findings.map((finding) => finding.code);
    expect(codes).toContain('3D_GAP');
    expect(codes).toContain('SIM_MODEL_GAP');
    expect(codes).toContain('OFFBOARD_OK');
    expect(dry.report.summary.error).toBe(0);
    expect(existsSync(join(project, 'reports/bredbord-audit-2026-12-19.json'))).toBe(false);
    const enclosureFinding = dry.report.findings.find(
      (finding) => finding.code === '3D_GAP' && finding.ref === 'ENCLOSURE.1590B',
    );
    expect(enclosureFinding).toMatchObject({ severity: 'info' });
    expect(enclosureFinding!.next_action).toContain('hardware-3d-model');
  });

  it('recognizes attached assets, suppresses gaps, and validates manifest provenance/hash', () => {
    const project = track(makeTempProject({ name: 'model-assets' }));
    writeFile(project, 'spec/goals.md', '# Goals\n\nEnclosure: **1590B**.\n');
    writeFile(project, 'circuits/prototype.yaml', basicCircuit);

    const enclosureBytes = Buffer.from('glTF fake enclosure bytes\n');
    const enclosureSha = sha256(enclosureBytes);
    writeFile(project, 'assets/parts/enclosure-1590b.glb', enclosureBytes);
    writeFile(project, 'assets/parts/jack-6.35mm.glb', Buffer.from('glTF fake jack\n'));
    writeFile(project, 'assets/parts/X1.glb', Buffer.from('glTF fake custom module\n'));
    writeFile(
      project,
      'assets/parts/manifest.yaml',
      [
        'assets:',
        '  - id: enclosure-1590b',
        '    path: assets/parts/enclosure-1590b.glb',
        '    ref: ENCLOSURE.1590B',
        '    type: enclosure',
        '    source_url: https://example.test/hammond-1590b-drawing',
        '    license: CC-BY-4.0',
        '    dimensions_mm: [112, 60.5, 31]',
        '    units: mm',
        '    origin: center-bottom',
        '    scale: 1.0',
        `    sha256: ${enclosureSha}`,
        '    modeler: agent',
        '    date: 2026-12-19',
        '    validated_by_human: false',
        '    notes: test fixture',
        '',
      ].join('\n'),
    );

    let analysis = analyzeModelGaps(project);
    expect(analysis.gaps.filter((gap) => gap.code === '3D_GAP')).toEqual([]);
    expect(analysis.enclosure).toMatchObject({
      model: '1590B',
      asset: 'assets/parts/enclosure-1590b.glb',
    });
    const statusByRef = new Map(analysis.parts.map((part) => [part.ref, part]));
    expect(statusByRef.get('X1')).toMatchObject({
      quality: 'project-asset',
      asset: 'assets/parts/X1.glb',
    });
    expect(statusByRef.get('J1')).toMatchObject({
      quality: 'project-asset',
      asset: 'assets/parts/jack-6.35mm.glb',
    });
    const ok = analysis.findings.find(
      (finding) => finding.code === '3D_ASSET_OK' && finding.ref === 'assets/parts/enclosure-1590b.glb',
    );
    expect(ok).toMatchObject({ severity: 'info' });
    expect(ok!.actual).toContain('sha256 ok');
    expect(ok!.actual).toContain('validated_by_human: false');

    // Manifest is optional: filename-recognized assets still suppress gaps.
    rmSync(join(project, 'assets/parts/manifest.yaml'));
    analysis = analyzeModelGaps(project);
    expect(analysis.gaps.filter((gap) => gap.code === '3D_GAP')).toEqual([]);
    expect(
      analysis.findings.some(
        (finding) =>
          finding.code === '3D_ASSET_OK' &&
          finding.ref === 'assets/parts/X1.glb' &&
          finding.actual.includes('no assets/parts/manifest.yaml entry'),
      ),
    ).toBe(true);

    // Hash mismatch is a warning; malformed fields are warnings; never a gap while the file exists.
    writeFile(project, 'assets/parts/enclosure-1590b.glb', Buffer.from('tampered bytes\n'));
    writeFile(
      project,
      'assets/parts/manifest.yaml',
      [
        'assets:',
        '  - id: enclosure-1590b',
        '    path: assets/parts/enclosure-1590b.glb',
        '    ref: ENCLOSURE.1590B',
        '    type: enclosure',
        `    sha256: ${enclosureSha}`,
        '    dimensions_mm: [112, 60.5]',
        '    validated_by_human: maybe',
        '',
      ].join('\n'),
    );
    analysis = analyzeModelGaps(project);
    const warnCodes = analysis.findings
      .filter((finding) => finding.severity === 'warning')
      .map((finding) => finding.code);
    expect(warnCodes).toContain('3D_ASSET_HASH_MISMATCH');
    expect(warnCodes).toContain('3D_ASSET_MANIFEST_FIELD');
    expect(analysis.gaps.filter((gap) => gap.code === '3D_GAP')).toEqual([]);

    // A manifest entry pointing at a missing file warns and leaves the enclosure gap open.
    rmSync(join(project, 'assets/parts/enclosure-1590b.glb'));
    analysis = analyzeModelGaps(project);
    expect(
      analysis.findings.some(
        (finding) =>
          finding.code === '3D_ASSET_MANIFEST_MISSING_ASSET' &&
          finding.ref === 'assets/parts/enclosure-1590b.glb' &&
          finding.severity === 'warning',
      ),
    ).toBe(true);
    expect(analysis.gaps.some((gap) => gap.code === '3D_GAP' && gap.ref === 'ENCLOSURE.1590B')).toBe(true);
  });

  it('reports verified EDA, seeded bench and matched orders as info', () => {
    const project = track(makeTempProject({ name: 'audit-extra-codes' }));
    writeFile(
      project,
      'spec/goals.md',
      [
        '# Goals',
        '',
        '- Enclosure: **1590B** selected for v1.',
        '- DS-1 accepted: proof-only topology for v1 PROOF; production analog topology deferred.',
        '',
      ].join('\n'),
    );
    writeFile(
      project,
      'circuits/prototype.yaml',
      [
        'name: audit-extra-codes',
        'parts:',
        '  U1: { type: dip, part: TL072CP }',
        '  U2: { type: dip, part: PT2399 }',
        '  J1:',
        '    type: jack-6.35mm',
        '    terminals: [tip, sleeve]',
        '    offBoard: { x: 0, y: 0, z: -40 }',
        '  R1: { type: resistor, value: 1k }',
        'nets:',
        '  N1: [U1.1, J1.tip]',
        '  N2: [U1.2, R1.1]',
        '  N3: [U1.4, R1.2]',
        '  N4: [U2.1]',
        '',
      ].join('\n'),
    );
    seedBom(project, [
      { ref: 'U1', mpn: 'TL072CP' },
      { ref: 'U2', mpn: 'PT2399' },
      { ref: 'J1', mpn: 'Switchcraft 112BX' },
      { ref: 'R1', mpn: 'MFR-25FBF52-1K' },
      { ref: 'X9', mpn: 'EXTRA-PART' },
    ]);
    writeFile(
      project,
      'decisions/log.jsonl',
      [
        '{"ts":"2026-12-18T00:00:00Z","kind":"decision","scene":3,"by":"human","topic":"proof.ds1.topology","decision":"DS-1 accepted: proof-only topology for v1 PROOF; production analog topology deferred","refs":["spec/goals.md"]}',
        '{"ts":"2026-12-18T00:01:00Z","kind":"decision","scene":7,"by":"human","topic":"rev2.tap-tempo","decision":"STM32 tap tempo into PT2399 VCO; separate firmware repo","refs":["spec/goals.md"]}',
        '{"ts":"2026-12-18T00:02:00Z","kind":"decision","scene":2,"by":"human","topic":"proof.ds2.order-bench","decision":"DS-2(a): live physical order/bench waived; seeds stay labeled seeded","refs":["events/bench.jsonl"]}',
        '',
      ].join('\n'),
    );
    writeFile(
      project,
      'events/bench.jsonl',
      '{"ts":"2026-12-18T00:00:00Z","kind":"bench.step","step":1,"result":"pass","seeded":true}\n',
    );
    writeFile(
      project,
      'orders/2026-12-18-digikey/index.yaml',
      [
        'order_id: 2026-12-18-digikey',
        'vendor: digikey',
        'kind: parts',
        'placed: "2026-12-18T00:32:00Z"',
        'bom_revision: 2026-12-18-a',
        'files: []',
        'lines:',
        '  - order_line: 1',
        '    bom_ref: U1',
        '    mpn: TL072CP',
        '    qty: 1',
        'mapping:',
        '  status: matched',
        '  bom_revision: 2026-12-18-a',
        '  live_physical_order: waived',
        '  note: "Seeded historical order; live physical order waived"',
        '',
      ].join('\n'),
    );

    const parity = JSON.stringify({
      all_nets_exact_after_jack_terminal_alias: true,
      missing_nets: [],
      extra_nets: [],
    });
    const schDrc = JSON.stringify({ counts: { fatalError: 0, error: 0, warn: 1 } });
    const pcbDrc = JSON.stringify({
      drc: { error_count: 0, warning_count: 0, boolean_gate: true },
      board_outline: { size_mm: [101.6, 58.42], layers: 2 },
      components: 4,
      copper_lines: 10,
      routing: { auto_routed_nets: 3, total_nets: 4 },
    });
    writeFile(project, 'reports/schematic/parity.json', parity);
    writeFile(project, 'reports/schematic/drc.json', schDrc);
    writeFile(project, 'pcb/versions/drc.json', pcbDrc);
    writeFile(project, 'eda/audit-extra-codes/sch/test/P1.esch2', '{}\n');
    writeFile(
      project,
      'eda/manifest.yaml',
      [
        'project_dir: eda/audit-extra-codes',
        'git_policy: ignore',
        'adapter: easyeda-mcp',
        'exports:',
        '  - ts: "2026-12-18T00:00:00Z"',
        '    kind: schematic-netlist-parity',
        '    path: reports/schematic/parity.json',
        `    sha256: "${sha256(parity)}"`,
        '  - ts: "2026-12-18T00:00:00Z"',
        '    kind: schematic-drc',
        '    path: reports/schematic/drc.json',
        `    sha256: "${sha256(schDrc)}"`,
        '  - ts: "2026-12-18T00:00:00Z"',
        '    kind: pcb-drc',
        '    path: pcb/versions/drc.json',
        `    sha256: "${sha256(pcbDrc)}"`,
        'schematic:',
        '  page: sch/test/P1.esch2',
        '  revision: proof-only',
        '  bom_revision: 2026-12-18-a',
        '  components: 4',
        '  net_labels: 9',
        '  nets: 4',
        '  status: proof-only-netlabel-wired-netlist-drc-verified',
        'pcb:',
        '  file: pcb/test.epcb2',
        '  revision: 2026-12-18-proof',
        '  bom_revision: 2026-12-18-a',
        '  status: routed-drc-clean',
        '',
      ].join('\n'),
    );

    const result = runBredbordAudit(project, { now: '2026-12-19T10:00:00Z', write: false });
    const codes = result.report.findings.map((finding) => finding.code);
    for (const expectedCode of [
      'OFFBOARD_OK',
      'EDA_SCHEMATIC_VERIFIED_PROOF_ONLY',
      'EDA_PCB_ROUTED_DRC_CLEAN',
      'ORDER_MAPPING_MATCHED',
      'BENCH_SEEDED_ONLY',
      'BOM_REF_NOT_IN_NETLIST',
      '3D_GAP',
      'SIM_MODEL_GAP',
    ]) {
      expect(codes, expectedCode).toContain(expectedCode);
    }
    expect(codes).not.toContain('MPN_MISMATCH');
    expect(result.report.summary.error).toBe(0);
    // One finding per fact, and the finding says what is seeded or waived.
    const actual = (code: string) => result.report.findings.filter((finding) => finding.code === code);
    expect(actual('BENCH_SEEDED_ONLY').map((finding) => finding.actual)).toEqual([
      expect.stringContaining('waiver recorded in decisions/log.jsonl#proof.ds2.order-bench'),
    ]);
    expect(actual('ORDER_MAPPING_MATCHED').map((finding) => finding.actual)).toEqual([
      expect.stringContaining('not a live order'),
    ]);
    expect(codes.filter((code) => /TL072|REV2|TOPOLOGY/.test(code))).toEqual([]);
    const schematic = result.report.findings.find((finding) => finding.code === 'EDA_SCHEMATIC_VERIFIED_PROOF_ONLY');
    expect(schematic).toMatchObject({ severity: 'info' });
    expect(schematic!.ref).toBe('eda/audit-extra-codes/sch/test/P1.esch2');
    const pcb = result.report.findings.find((finding) => finding.code === 'EDA_PCB_ROUTED_DRC_CLEAN');
    expect(pcb).toMatchObject({ severity: 'info' });
    expect(pcb!.actual).toContain('2-layer 101.6x58.42 mm');
  });
});
