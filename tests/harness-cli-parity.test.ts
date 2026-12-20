import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { runBredbordAudit } from '../src/harness/audit';
import { createBomRevision, exportBom, importBom } from '../src/harness/bom';
import { attachOrder } from '../src/harness/orders';
import { makeTempProject, validateProject } from '../src/harness/project';
import { explainSchematic, getSchematicPlan, schematicEmitReport } from '../src/harness/schematic';
import { buildStatus, formatPrimeMarkdown, formatStatusMarkdown, primeProject } from '../src/harness/status';

const ROOT = join(import.meta.dirname, '..');

const temps: string[] = [];
const track = (dir: string): string => {
  temps.push(join(dir, '..'));
  return dir;
};

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const seedBom = (project: string): void => {
  mkdirSync(join(project, 'bom/versions'), { recursive: true });
  writeFileSync(
    join(project, 'bom/versions/2026-12-18-a.yaml'),
    [
      'revision: 2026-12-18-a',
      'reason: "initial proof BOM"',
      'since: "2026-12-18T00:00:00Z"',
      'items:',
      '  - { ref: U1, mpn: TL072CP, qty: 1, description: "dual op-amp, DIP", footprint: DIP-8 }',
      '  - { ref: R1, mpn: MFR-25FBF52-1M, qty: 2, description: "1M metal film", footprint: axial }',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(project, 'bom/current.yaml'),
    'revision: 2026-12-18-a\nreason: "initial proof BOM"\nsince: "2026-12-18T00:00:00Z"\n',
  );
};

const seedCircuit = (project: string): void => {
  writeFileSync(
    join(project, 'circuits/prototype.yaml'),
    [
      'name: parity circuit',
      'parts:',
      '  U1: { type: dip, part: TL072CP }',
      '  U2: { type: dip, part: PT2399 }',
      '  C1: { type: cap-ceramic, value: 1n }',
      '  R1: { type: resistor, value: 1M }',
      'nets:',
      '  PWR_5V: [U2.1]',
      '  CLK_O: [U2.5, C1.1]',
      '  GND: [U2.3, U2.4, C1.2]',
      '',
    ].join('\n'),
  );
};

describe('P2.1 harness CLI parity', () => {
  it('exports immutable DigiKey and JLCPCB fab CSVs from the current BOM revision', () => {
    const project = track(makeTempProject({ name: 'bom-export' }));
    seedBom(project);
    const digikey = exportBom(project, {
      vendor: 'digikey',
      now: '2026-12-18T09:00:00Z',
    });
    expect(digikey.artifact).toBe('bom/variants/prototype-v1/exports/digikey-2026-12-18-a-20261218T090000Z.csv');
    expect(digikey.rows).toBe(2);
    expect(readFileSync(join(project, digikey.artifact), 'utf8')).toBe(
      [
        'ref,mpn,quantity,description,package',
        'U1,TL072CP,1,"dual op-amp, DIP",DIP-8',
        'R1,MFR-25FBF52-1M,2,1M metal film,axial',
        '',
      ].join('\n'),
    );
    expect(() => exportBom(project, { vendor: 'digikey', now: '2026-12-18T09:00:00Z' })).toThrow(/immutable/);

    const jlc = exportBom(project, {
      vendor: 'jlcpcb',
      now: '2026-12-18T09:00:00Z',
      smtAssembly: false,
      board: 'bom-export',
    });
    expect(jlc.artifact).toBe(
      'bom/variants/prototype-v1/exports/jlcpcb-pcb-fab-only-2026-12-18-a-20261218T090000Z.csv',
    );
    expect(readFileSync(join(project, jlc.artifact), 'utf8')).toBe(
      'board,revision,quantity,layers,thickness_mm,copper_oz,color,surface,smt_assembly\nbom-export,2026-12-18-a,1,2,1.6,1,green,HASL,off\n',
    );
    expect(() => exportBom(project, { vendor: 'mouser' })).toThrow(/Unsupported BOM export vendor/);
    expect(() => exportBom(project, { vendor: 'digikey', revision: '2099-01-01-a' })).toThrow(/not found/);
  });

  it('imports a supplier CSV/JSON as a new source:import revision with mapping warnings', () => {
    const project = track(makeTempProject({ name: 'bom-import' }));
    seedBom(project);
    seedCircuit(project);
    const csv = join(project, 'supplier-sbom.csv');
    writeFileSync(
      csv,
      [
        'Reference,Manufacturer Part,Quantity,Description,Package',
        'U1,TL072CP,1,op-amp,DIP-8',
        'U1,TL072CP,1,duplicate,DIP-8',
        'R1,"MFR-25FBF52-1M",2,resistor,axial',
        'X9,EXTRA-1,1,unknown extra,DIP-8',
        'U2,PT2399,1,delay chip,DIP-16',
        'C1,FILM-1N-63V,1,film cap,THT',
        '',
      ].join('\n'),
    );
    const dry = importBom(project, { file: csv, reason: 'supplier sbom', revision: '2026-12-18-e', dryRun: true });
    expect(dry.dryRun).toBe(true);
    expect(dry.revision).toBeNull();
    expect(dry.items.map((item) => item.ref)).toEqual(['U1', 'R1', 'X9', 'U2', 'C1']);
    expect(dry.warnings.map((warning) => warning.code)).toContain('BOM_IMPORT_DUPLICATE_REF');
    expect(dry.warnings.map((warning) => warning.code)).toContain('BOM_IMPORT_UNKNOWN_REF');
    expect(existsSync(join(project, 'bom/variants/prototype/versions/2026-12-18-e.yaml'))).toBe(false);

    const result = importBom(project, { file: csv, reason: 'supplier sbom', revision: '2026-12-18-e' });
    expect(result.revision).toBe('2026-12-18-e');
    const version = parseYaml(readFileSync(join(project, 'bom/variants/prototype/versions/2026-12-18-e.yaml'), 'utf8'));
    expect(version.source).toBe('import');
    expect(version.previous_revision).toBe('2026-12-18-a');
    expect(version.items).toHaveLength(5);
    expect(version.items[0]).toMatchObject({ ref: 'U1', mpn: 'TL072CP', qty: 1, footprint: 'DIP-8' });
    expect(parseYaml(readFileSync(join(project, 'bom/variants/prototype/current.yaml'), 'utf8')).revision).toBe(
      '2026-12-18-e',
    );
    expect(validateProject(project).findings.filter((finding) => finding.severity === 'error')).toEqual([]);

    const jsonFile = join(project, 'supplier-sbom.json');
    writeFileSync(
      jsonFile,
      JSON.stringify({ items: [{ ref: 'R1', mpn: 'MFR-25FBF52-1M', quantity: 3, description: 'resistor' }] }),
    );
    const jsonResult = importBom(project, {
      file: jsonFile,
      reason: 'json sbom',
      revision: '2026-12-18-f',
      dryRun: true,
    });
    expect(jsonResult.items).toEqual([{ ref: 'R1', mpn: 'MFR-25FBF52-1M', qty: 3, description: 'resistor' }]);
  });

  it('guides a fresh project through scene 1 benchmark before BOM and creates the first BOM revision', () => {
    const project = track(makeTempProject({ name: 'status-kickoff' }));
    const fresh = buildStatus(project);
    expect(fresh.gates.find((gate) => gate.id === 'benchmark')?.done).toBe(false);
    expect(fresh.next).toMatch(/scene-1 kickoff|benchmark/i);
    expect(fresh.next).not.toMatch(/^Create a BOM revision/);
    expect(fresh.counts.bench).toBe(0);

    writeFileSync(
      join(project, 'spec/benchmark.md'),
      '# Circuit benchmark — status-kickoff\n\n## References\n- TL072CP datasheet verified for input buffer.\n\n## Selected parts\n- TL072CP dual op-amp.\n',
    );
    const ready = buildStatus(project);
    expect(ready.gates.find((gate) => gate.id === 'benchmark')?.done).toBe(true);
    expect(ready.next).toMatch(/Create a BOM revision/);
    expect(ready.counts.bench).toBe(0);

    const initial = createBomRevision(project, { reason: 'initial BOM', revision: '2026-12-18-a' });
    expect(initial.from).toBeNull();
    const withBom = buildStatus(project);
    expect(withBom.bomRevision).toBe('2026-12-18-a');
    expect(withBom.gates.find((gate) => gate.id === 'bom')?.done).toBe(true);
  });

  it('runs CLI project new flags, fresh BOM first revision, and actionable schematic plan message', () => {
    const project = track(makeTempProject({ name: 'cli-project-new' }));
    const target = join(project, '..', 'cli-created');
    const run = (args: string[]) =>
      spawnSync(join(ROOT, 'node_modules/.bin/tsx'), [join(ROOT, 'scripts/hwb.ts'), ...args], {
        cwd: ROOT,
        encoding: 'utf8',
      });

    const created = run([
      'project',
      'new',
      target,
      '--name',
      'cli-created',
      '--schematic',
      'kicad',
      '--pcb',
      'import-only',
      '--git-policy',
      'manifest_only',
    ]);
    expect(created.status, created.stderr).toBe(0);
    const manifest = validateProject(target).manifest;
    expect(manifest?.adapters).toEqual({ schematic: 'kicad', pcb: 'import-only' });
    expect(manifest?.eda?.git_policy).toBe('manifest_only');
    expect(readFileSync(join(target, 'decisions/log.jsonl'), 'utf8')).toBe('');

    const bad = run(['project', 'new', join(project, '..', 'cli-bad'), '--schematic', 'eagle']);
    expect(bad.status).toBe(2);
    expect(bad.stderr).toMatch(/invalid --schematic value/);

    const firstBom = run([
      'bom',
      'new-revision',
      '--reason',
      'initial BOM',
      '--id',
      '2026-12-18-a',
      '--project',
      target,
    ]);
    expect(firstBom.status, firstBom.stderr).toBe(0);
    expect(firstBom.stdout).toContain('Created initial BOM revision 2026-12-18-a');
    expect(parseYaml(readFileSync(join(target, 'bom/variants/prototype-v1/current.yaml'), 'utf8')).revision).toBe(
      '2026-12-18-a',
    );

    const plan = run(['schematic', 'plan', '--project', target]);
    expect(plan.status).toBe(1);
    expect(plan.stderr).toContain('Schematic plan not found: spec/schematic-plan.md');
    expect(plan.stderr).toMatch(/docs\/conventions\/eda-storage\.md/);
  }, 30_000);

  it('builds status and prime output including skills and gates', () => {
    const project = track(makeTempProject({ name: 'status-prime' }));
    seedBom(project);
    seedCircuit(project);
    writeFileSync(
      join(project, 'locks/u2-pt2399.yaml'),
      [
        'ref: U2',
        'mpn: PT2399',
        'status: draft',
        'pinout:',
        '  "1": VCC',
        '  "3": AGND',
        '  "4": DGND',
        '  "5": CLK_O',
        'evidence: []',
        '',
      ].join('\n'),
    );
    writeFileSync(
      join(project, 'events/session.jsonl'),
      '{"ts":"2026-12-18T00:00:00Z","kind":"open_question","scene":4,"body":"Lock U2?","needs_you":true}\n',
    );
    const status = buildStatus(project);
    expect(status.name).toBe('status-prime');
    expect(status.bomRevision).toBe('2026-12-18-a');
    expect(status.needsYou.some((need) => need.kind === 'lock')).toBe(true);
    expect(status.needsYou.some((need) => need.kind === 'open_question')).toBe(true);
    expect(status.next).toMatch(/U2 PT2399/);
    expect(formatStatusMarkdown(status)).toContain('## Gates');
    const prime = primeProject(project);
    expect(prime.skills).toContain('hardware-workbench');
    expect(formatPrimeMarkdown(prime)).toContain('# HWB prime — status-prime');
    expect(formatPrimeMarkdown(prime)).toContain('hardware-eda-sync');
  });

  it('explains schematic nets/refs with lock functions and datasheet citations', () => {
    const project = track(makeTempProject({ name: 'schematic-explain' }));
    seedCircuit(project);
    writeFileSync(join(project, 'spec/schematic-plan.md'), '# Schematic plan\n');
    writeFileSync(
      join(project, 'datasheets/PT2399.sha256.json'),
      JSON.stringify({ mpn: 'PT2399', file: 'datasheets/PT2399.pdf', sha256: 'a'.repeat(64), source: 'test' }),
    );
    writeFileSync(
      join(project, 'locks/u2-pt2399.yaml'),
      [
        'ref: U2',
        'mpn: PT2399',
        'status: locked',
        'pinout:',
        '  "1": VCC',
        '  "3": AGND',
        '  "4": DGND',
        '  "5": CLK_O',
        'evidence:',
        '  - type: datasheet',
        '    mpn: PT2399',
        '    page: 3',
        '    section: PIN DESCRIPTION',
        '    sha256_file: datasheets/PT2399.sha256.json',
        'locked_at: "2026-12-18T00:00:00Z"',
        'locked_by: human',
        '',
      ].join('\n'),
    );
    const result = explainSchematic(project, { net: 'CLK_O', ref: 'U2' });
    expect(result.netPins).toHaveLength(1);
    expect(result.netPins[0]).toMatchObject({ pin: 'U2.5', function: 'CLK_O', lockStatus: 'locked', part: 'PT2399' });
    expect(result.citations).toEqual([
      {
        mpn: 'PT2399',
        page: 3,
        section: 'PIN DESCRIPTION',
        sha256_file: 'datasheets/PT2399.sha256.json',
        sha256: 'a'.repeat(64),
      },
    ]);
    expect(result.markdown).toContain('p.3');
    expect(explainSchematic(project, { ref: 'U1' }).refs).toEqual(['U1']);
    expect(() => explainSchematic(project, { net: 'NOPE' })).toThrow(/Net not found/);
    expect(() => explainSchematic(project, { net: 'CLK_O', ref: 'U1' })).toThrow(/no pins on net CLK_O/);

    const plan = getSchematicPlan(project);
    expect(plan.exists).toBe(true);
    expect(plan.markdown).toContain('# Schematic plan');
    mkdirSync(join(project, 'eda/schematic-explain'), { recursive: true });
    writeFileSync(join(project, 'eda/schematic-explain/schematic-explain.eprj3'), '{}\n');
    writeFileSync(
      join(project, 'eda/manifest.yaml'),
      [
        'project_dir: eda/schematic-explain',
        'git_policy: ignore',
        'adapter: easyeda-mcp',
        'exports: []',
        'schematic:',
        '  page: sch/x/P1.esch2',
        '  revision: proof',
        '  bom_revision: 2026-12-18-a',
        '',
      ].join('\n'),
    );
    const emit = schematicEmitReport(project);
    expect(emit.status).toBe('ready');
    expect(emit.indexPath).toBe('eda/schematic-explain/schematic-explain.eprj3');
  });

  it('attaches order files under orders/<id>/ and writes a traceable index', () => {
    const project = track(makeTempProject({ name: 'order-attach' }));
    seedBom(project);
    const invoice = join(project, '..', 'Invoice-123.pdf');
    const csv = join(project, '..', 'order-123.csv');
    writeFileSync(invoice, '%PDF-1.4 test\n');
    writeFileSync(csv, 'ref,mpn\nU1,TL072CP\n');
    const result = attachOrder(project, {
      files: [invoice, csv],
      vendor: 'digikey',
      bomRevision: '2026-12-18-a',
      orderId: '2026-12-18-digikey',
      placed: '2026-12-18T00:32:00Z',
    });
    expect(result.indexPath).toBe('orders/2026-12-18-digikey/index.yaml');
    expect(result.files.map((file) => file.role)).toEqual(['invoice', 'vendor-csv']);
    expect(existsSync(join(project, 'orders/2026-12-18-digikey/Invoice-123.pdf'))).toBe(true);
    expect(existsSync(join(project, 'orders/2026-12-18-digikey/order-123.csv'))).toBe(true);
    const index = parseYaml(readFileSync(join(project, result.indexPath), 'utf8'));
    expect(index).toMatchObject({
      order_id: '2026-12-18-digikey',
      vendor: 'digikey',
      bom_revision: '2026-12-18-a',
      mapping: { status: 'needs-human-check' },
    });
    expect(() =>
      attachOrder(project, {
        files: [invoice],
        vendor: 'digikey',
        bomRevision: '2026-12-18-a',
        orderId: '2026-12-18-digikey',
      }),
    ).toThrow(/already exists/);
    expect(() =>
      attachOrder(project, {
        files: [invoice],
        vendor: 'digikey',
        bomRevision: '2099-01-01-a',
        orderId: 'bad',
      }),
    ).toThrow(/BOM revision file not found/);
  });

  it('runs a structured bredbord audit and writes the report JSON', () => {
    const project = track(makeTempProject({ name: 'bredbord-audit' }));
    seedBom(project);
    seedCircuit(project);
    writeFileSync(
      join(project, 'bom/current.yaml'),
      'revision: 2026-12-18-a\nreason: "initial proof BOM"\nsince: "2026-12-18T00:00:00Z"\n',
    );
    writeFileSync(
      join(project, 'bom/versions/2026-12-18-a.yaml'),
      [
        'revision: 2026-12-18-a',
        'reason: "initial proof BOM"',
        'since: "2026-12-18T00:00:00Z"',
        'items:',
        '  - { ref: U1, mpn: OPA2134PA, qty: 1, footprint: DIP-8 }',
        '  - { ref: U2, mpn: PT2399, qty: 1, footprint: DIP-16 }',
        '  - { ref: X9, mpn: EXTRA, qty: 1, footprint: THT }',
        '',
      ].join('\n'),
    );
    writeFileSync(
      join(project, 'locks/u2-pt2399.yaml'),
      ['ref: U2', 'mpn: PT2399', 'status: draft', 'pinout:', '  "5": CLK_O', 'evidence: []', ''].join('\n'),
    );
    writeFileSync(
      join(project, 'events/bench.jsonl'),
      '{"ts":"2026-12-18T00:00:00Z","kind":"bench.step","step":1,"result":"pass","seeded":true}\n',
    );
    const dry = runBredbordAudit(project, { now: '2026-12-18T10:00:00Z', write: false });
    expect(dry.artifact).toBeNull();
    const codes = dry.report.findings.map((finding) => finding.code);
    expect(codes).toContain('PINOUT_DRAFT_ONLY');
    expect(codes).toContain('MPN_MISMATCH');
    expect(codes).toContain('BOM_REF_NOT_IN_NETLIST');
    expect(codes).toContain('BENCH_SEEDED_ONLY');
    expect(dry.report.seeded).toBe(false);
    expect(dry.report.summary.warning).toBeGreaterThan(0);
    expect(existsSync(join(project, 'reports/bredbord-audit-2026-12-18.json'))).toBe(false);

    const written = runBredbordAudit(project, { now: '2026-12-18T10:00:00Z' });
    expect(written.artifact).toBe('reports/bredbord-audit-2026-12-18.json');
    expect(written.sha256).toMatch(/^[0-9a-f]{64}$/);
    const saved = JSON.parse(readFileSync(join(project, written.artifact!), 'utf8'));
    expect(saved.report_kind).toBe('cli-audit');
    expect(saved.findings.some((finding: { code: string }) => finding.code === 'PINOUT_DRAFT_ONLY')).toBe(true);
  });

  it('keeps archived audit reports immutable and reports draft procurement + spec.mpn fallback', () => {
    const project = track(makeTempProject({ name: 'bredbord-audit-immutable' }));
    writeFileSync(
      join(project, 'circuits/prototype.yaml'),
      ['name: audit-mpn-fallback', 'parts:', '  U1: { type: dip, mpn: TL072CP }', 'nets: {}', ''].join('\n'),
    );
    mkdirSync(join(project, 'bom/versions'), { recursive: true });
    writeFileSync(
      join(project, 'bom/versions/2026-12-18-a.yaml'),
      [
        'revision: 2026-12-18-a',
        'reason: "draft bom"',
        'since: "2026-12-18T00:00:00Z"',
        'status: draft',
        'items:',
        '  - { ref: U1, mpn: OPA2134PA, qty: 1, footprint: DIP-8 }',
        '',
      ].join('\n'),
    );
    writeFileSync(
      join(project, 'bom/current.yaml'),
      'revision: 2026-12-18-a\nreason: "draft bom"\nsince: "2026-12-18T00:00:00Z"\n',
    );
    const first = runBredbordAudit(project, { now: '2026-12-18T10:00:00Z' });
    expect(first.artifact).toBe('reports/bredbord-audit-2026-12-18.json');
    const codes = first.report.findings.map((finding) => finding.code);
    expect(codes).toContain('BOM_PROCUREMENT_UNVERIFIED');
    expect(codes).toContain('MPN_MISMATCH');
    const original = readFileSync(join(project, first.artifact!), 'utf8');
    expect(original).toContain('"code": "BOM_PROCUREMENT_UNVERIFIED"');
    expect(() => runBredbordAudit(project, { now: '2026-12-18T11:00:00Z' })).toThrow(/already exists|immutable/i);
    expect(readFileSync(join(project, first.artifact!), 'utf8')).toBe(original);
    const forced = runBredbordAudit(project, { now: '2026-12-18T11:00:00Z', force: true });
    expect(forced.artifact).toBe('reports/bredbord-audit-2026-12-18.json');
    expect(readFileSync(join(project, first.artifact!), 'utf8')).toContain('2026-12-18T11:00:00Z');
    const explicit = runBredbordAudit(project, {
      now: '2026-12-18T11:00:00Z',
      out: 'reports/bredbord-audit-2026-12-18-cli.json',
    });
    expect(explicit.artifact).toBe('reports/bredbord-audit-2026-12-18-cli.json');
    expect(() => runBredbordAudit(project, { now: '2026-12-19T00:00:00Z', out: '../escape.json' })).toThrow(
      /relative|escapes|stay under|\.\./i,
    );
    expect(() => runBredbordAudit(project, { now: '2026-12-19T00:00:00Z', out: 'hwb.yaml' })).toThrow(/protected/i);
  });

  it('does not auto-log direct harness module calls (CLI/MCP wrappers own tool events)', () => {
    const project = track(makeTempProject({ name: 'harness-no-tool-log' }));
    seedBom(project);
    exportBom(project, { vendor: 'digikey', now: '2026-12-18T09:00:00Z' });
    runBredbordAudit(project, { now: '2026-12-18T10:00:00Z', write: false });
    expect(existsSync(join(project, 'events/tool.jsonl'))).toBe(false);
  });

  it('emits findings for missing netlist and BOM revision inputs', () => {
    const project = track(makeTempProject({ name: 'bredbord-audit-missing' }));
    const result = runBredbordAudit(project, { now: '2026-12-18T10:00:00Z', write: false });
    const codes = result.report.findings.map((finding) => finding.code);
    expect(codes).toContain('NETLIST_MISSING');
    expect(codes).toContain('BOM_REVISION_MISSING');
    expect(() => runBredbordAudit(project, { bomRevision: '../escape', write: false })).toThrow(
      /BOM revision id must look like/,
    );
  });
});
