import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { runBredbordAudit } from '../src/harness/audit';
import {
  createBomRevision,
  exportBom,
  migrateLegacyBom,
  readBomVersion,
} from '../src/harness/bom';
import { attachOrder } from '../src/harness/orders';
import { makeTempProject, validateProject } from '../src/harness/project';
import { createProjectVariant } from '../src/harness/variants';
import {
  createWorkspaceBomRevision,
  createWorkspaceVariant,
  readBomWorkspace,
  readWorkspaceOverview,
} from '../src/harness/workspace-data';
import { findProject } from '../src/harness/project-registry';

const temps: string[] = [];
const track = (dir: string): string => {
  temps.push(join(dir, '..'));
  return dir;
};
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const projectWithVariant = (name: string, variant = 'prototype-v1'): string =>
  track(makeTempProject({ name, variantName: variant }));

const summaryFor = (project: string) => {
  const root = join(project, '..');
  const id = project.split('/').filter(Boolean).at(-1)!;
  const summary = findProject([root], id, null);
  if (!summary) throw new Error('summary not found');
  return summary;
};

describe('variant creation', () => {
  it('creates blank and copied variants with their own BOM namespace', () => {
    const project = projectWithVariant('variant-create');
    writeFileSync(
      join(project, 'circuits/prototype-v1.yaml'),
      [
        'name: Main',
        'parts:',
        '  U1: { type: dip, part: TL072CP }',
        'nets:',
        '  VCC: [U1.8]',
        'unconnected: []',
        'placement:',
        '  U1: { x: 1, y: 2 }',
        'wires: []',
        '',
      ].join('\n'),
    );
    const blank = createProjectVariant(project, { id: 'rev-2', name: 'Rev 2' });
    expect(blank).toEqual({
      id: 'rev-2',
      name: 'Rev 2',
      path: 'circuits/rev-2.yaml',
      bomCurrentPath: 'bom/variants/rev-2/current.yaml',
    });
    expect(parseYaml(readFileSync(join(project, 'circuits/rev-2.yaml'), 'utf8'))).toMatchObject({
      name: 'Rev 2',
      parts: {},
      nets: {},
      unconnected: [],
    });
    expect(parseYaml(readFileSync(join(project, 'bom/variants/rev-2/current.yaml'), 'utf8'))).toMatchObject({
      variant: 'rev-2',
      revision: null,
    });

    createProjectVariant(project, { id: 'rev-3', from: 'prototype-v1' });
    const copiedDoc = parseYaml(readFileSync(join(project, 'circuits/rev-3.yaml'), 'utf8')) as Record<string, unknown>;
    expect(copiedDoc.parts).toEqual({ U1: { type: 'dip', part: 'TL072CP' } });
    expect(copiedDoc.nets).toEqual({ VCC: ['U1.8'] });
    expect(copiedDoc.placement).toBeUndefined();
    expect(copiedDoc.wires).toBeUndefined();

    const withLayout = createProjectVariant(project, {
      id: 'rev-4',
      from: 'prototype-v1',
      copyLayout: true,
    });
    expect(withLayout.path).toBe('circuits/rev-4.yaml');
    const layoutDoc = parseYaml(readFileSync(join(project, 'circuits/rev-4.yaml'), 'utf8')) as Record<string, unknown>;
    expect(layoutDoc.placement).toEqual({ U1: { x: 1, y: 2 } });
    expect(Array.isArray(layoutDoc.wires)).toBe(true);

    expect(() => createProjectVariant(project, { id: 'rev-2' })).toThrow(/already exists/);
    expect(() => createProjectVariant(project, { id: '../bad' })).toThrow(/simple slug/);
    expect(() => createProjectVariant(project, { id: 'library' })).toThrow(/library/);
    expect(() => createProjectVariant(project, { id: 'x', from: 'missing' })).toThrow(/Variant not found/);
    expect(validateProject(project).findings.filter((f) => f.severity === 'error')).toEqual([]);
  });
});

describe('variant-scoped BOM', () => {
  it('keeps revisions, exports, orders and overviews isolated per variant', () => {
    const project = projectWithVariant('variant-bom');
    writeFileSync(
      join(project, 'circuits/prototype-v1.yaml'),
      'name: Proto\nparts:\n  U1: { type: dip, part: TL072CP }\nnets: {}\n',
    );
    createProjectVariant(project, { id: 'rev-2', name: 'Rev 2' });
    writeFileSync(
      join(project, 'circuits/rev-2.yaml'),
      'name: Rev 2\nparts:\n  U2: { type: dip, part: PT2399 }\nnets: {}\n',
    );

    const a = createBomRevision(project, {
      variant: 'prototype-v1',
      reason: 'proto bom',
      revision: '2026-12-19-a',
      since: '2026-12-19T00:00:00Z',
    });
    expect(a.variant).toBe('prototype-v1');
    expect(a.versionPath).toBe('bom/variants/prototype-v1/versions/2026-12-19-a.yaml');
    const b = createBomRevision(project, {
      variant: 'rev-2',
      reason: 'rev2 bom',
      revision: '2026-12-19-a',
      since: '2026-12-19T00:00:00Z',
    });
    expect(b.variant).toBe('rev-2');
    expect(b.versionPath).toBe('bom/variants/rev-2/versions/2026-12-19-a.yaml');
    expect(readBomVersion(project, '2026-12-19-a', 'prototype-v1').variant).toBe('prototype-v1');
    expect(readBomVersion(project, '2026-12-19-a', 'rev-2').variant).toBe('rev-2');

    const summary = summaryFor(project);
    const protoView = readBomWorkspace(summary, { variant: 'prototype-v1' });
    const revView = readBomWorkspace(summary, { variant: 'rev-2' });
    expect(protoView.variant).toBe('prototype-v1');
    expect(revView.variant).toBe('rev-2');
    expect(protoView.versions.map((v) => [v.variant, v.revision])).toEqual([['prototype-v1', '2026-12-19-a']]);
    expect(revView.versions.map((v) => [v.variant, v.revision])).toEqual([['rev-2', '2026-12-19-a']]);

    const exported = exportBom(project, {
      vendor: 'digikey',
      variant: 'rev-2',
      revision: '2026-12-19-a',
      now: '2026-12-19T01:00:00Z',
    });
    expect(exported.variant).toBe('rev-2');
    expect(exported.artifact).toBe('bom/variants/rev-2/exports/digikey-2026-12-19-a-20261219T010000Z.csv');
    expect(readBomWorkspace(summary, { variant: 'prototype-v1' }).exports).toEqual([]);
    expect(readBomWorkspace(summary, { variant: 'rev-2' }).exports).toEqual([exported.artifact]);

    const orderFile = join(project, '..', 'invoice.pdf');
    writeFileSync(orderFile, '%PDF-1.4\n');
    const order = attachOrder(project, {
      files: [orderFile],
      vendor: 'digikey',
      variant: 'rev-2',
      bomRevision: '2026-12-19-a',
      orderId: 'rev2-order',
    });
    expect(order.variant).toBe('rev-2');
    const index = parseYaml(readFileSync(join(project, 'orders/rev2-order/index.yaml'), 'utf8'));
    expect(index).toMatchObject({ variant: 'rev-2', bom_revision: '2026-12-19-a' });
    expect(readBomWorkspace(summary, { variant: 'prototype-v1' }).orders).toEqual([]);
    expect(readBomWorkspace(summary, { variant: 'rev-2' }).orders).toEqual(['orders/rev2-order']);

    const overviewProto = readWorkspaceOverview(summary, null, { variantId: 'prototype-v1' });
    const overviewRev = readWorkspaceOverview(summary, null, { variantId: 'rev-2' });
    expect(overviewProto.bom?.variant).toBe('prototype-v1');
    expect(overviewRev.bom?.variant).toBe('rev-2');
    expect(validateProject(project).findings.filter((f) => f.severity === 'error')).toEqual([]);
  });

  it('audits a BOM revision against its own variant netlist', () => {
    const project = projectWithVariant('variant-audit');
    writeFileSync(
      join(project, 'circuits/prototype-v1.yaml'),
      'name: Proto\nparts:\n  U1: { type: dip, mpn: TL072CP }\nnets: {}\n',
    );
    createProjectVariant(project, { id: 'rev-2' });
    writeFileSync(
      join(project, 'circuits/rev-2.yaml'),
      'name: Rev 2\nparts:\n  U2: { type: dip, mpn: PT2399 }\nnets: {}\n',
    );
    mkdirSync(join(project, 'bom/variants/rev-2/versions'), { recursive: true });
    writeFileSync(
      join(project, 'bom/variants/rev-2/versions/2026-12-19-a.yaml'),
      [
        'revision: 2026-12-19-a',
        'variant: rev-2',
        'reason: "rev2 bom"',
        'since: "2026-12-19T00:00:00Z"',
        'items:',
        '  - { ref: U2, mpn: PT2399, qty: 1 }',
        '',
      ].join('\n'),
    );
    writeFileSync(
      join(project, 'bom/variants/rev-2/current.yaml'),
      'variant: rev-2\nrevision: 2026-12-19-a\nreason: "rev2 bom"\nsince: "2026-12-19T00:00:00Z"\n',
    );
    const audit = runBredbordAudit(project, { write: false, variant: 'rev-2' });
    expect(audit.report.variant).toBe('rev-2');
    expect(audit.report.circuit).toBe('circuits/rev-2.yaml');
    const codes = audit.report.findings.map((f) => f.code);
    expect(codes).not.toContain('MPN_MISMATCH');
    expect(codes).not.toContain('NETLIST_REF_MISSING_FROM_BOM');
  });
});

describe('legacy BOM migration', () => {
  it('moves legacy project-global BOM files + exports + order links into the variant store', () => {
    const project = track(makeTempProject({ name: 'legacy-migrate' }));
    mkdirSync(join(project, 'circuits'), { recursive: true });
    writeFileSync(
      join(project, 'circuits/main-v1.yaml'),
      'name: Main\nparts:\n  U1: { type: dip, part: TL072CP }\nnets: {}\n',
    );
    mkdirSync(join(project, 'bom/versions'), { recursive: true });
    mkdirSync(join(project, 'bom/exports'), { recursive: true });
    writeFileSync(
      join(project, 'bom/versions/2026-12-18-a.yaml'),
      [
        'revision: 2026-12-18-a',
        'reason: "legacy rev"',
        'since: "2026-12-18T00:00:00Z"',
        'items:',
        '  - { ref: U1, mpn: TL072CP, qty: 1 }',
        '',
      ].join('\n'),
    );
    writeFileSync(
      join(project, 'bom/current.yaml'),
      'revision: 2026-12-18-a\nreason: "legacy rev"\nsince: "2026-12-18T00:00:00Z"\n',
    );
    writeFileSync(join(project, 'bom/exports/digikey-2026-12-18-a.csv'), 'ref,mpn\nU1,TL072CP\n');
    mkdirSync(join(project, 'orders/legacy-order'), { recursive: true });
    writeFileSync(
      join(project, 'orders/legacy-order/index.yaml'),
      [
        'order_id: legacy-order',
        'vendor: digikey',
        'bom_revision: 2026-12-18-a',
        'lines: []',
        'mapping: { status: needs-human-check }',
        '',
      ].join('\n'),
    );

    const migrated = migrateLegacyBom(project);
    expect(migrated.migrated).toBe(true);
    expect(migrated.variant).toBe('main-v1');
    expect(migrated.revisions).toEqual(['2026-12-18-a']);
    expect(existsSync(join(project, 'bom/current.yaml'))).toBe(false);
    expect(existsSync(join(project, 'bom/versions'))).toBe(false);
    expect(existsSync(join(project, 'bom/variants/main-v1/current.yaml'))).toBe(true);
    expect(existsSync(join(project, 'bom/variants/main-v1/exports/digikey-2026-12-18-a.csv'))).toBe(true);
    expect(existsSync(join(project, 'bom/exports'))).toBe(false);
    const version = parseYaml(
      readFileSync(join(project, 'bom/variants/main-v1/versions/2026-12-18-a.yaml'), 'utf8'),
    );
    expect(version).toMatchObject({ revision: '2026-12-18-a', variant: 'main-v1' });
    const current = parseYaml(readFileSync(join(project, 'bom/variants/main-v1/current.yaml'), 'utf8'));
    expect(current).toMatchObject({ variant: 'main-v1', revision: '2026-12-18-a' });
    const order = parseYaml(readFileSync(join(project, 'orders/legacy-order/index.yaml'), 'utf8'));
    expect(order).toMatchObject({ variant: 'main-v1', bom_revision: '2026-12-18-a' });
    expect(validateProject(project).findings.filter((f) => f.severity === 'error')).toEqual([]);

    const again = migrateLegacyBom(project);
    expect(again.migrated).toBe(false);
  });

  it('removes a placeholder legacy pointer on a fresh project without creating a variant', () => {
    const project = track(makeTempProject({ name: 'legacy-placeholder' }));
    mkdirSync(join(project, 'bom'), { recursive: true });
    writeFileSync(join(project, 'bom/current.yaml'), 'revision: null\nreason: "not initialized"\nsince: null\n');
    const migrated = migrateLegacyBom(project);
    expect(migrated).toMatchObject({ migrated: true, variant: null });
    expect(existsSync(join(project, 'bom/current.yaml'))).toBe(false);
    expect(validateProject(project).findings.filter((f) => f.severity === 'error')).toEqual([]);
  });
});

describe('workspace variant/BOM actions', () => {
  it('creates variants and revisions through workspace wrappers and logs tool events', () => {
    const project = projectWithVariant('ws-actions');
    const variant = createWorkspaceVariant(project, { id: 'rev-2', name: 'Rev 2' });
    expect(variant.id).toBe('rev-2');
    expect(existsSync(join(project, 'circuits/rev-2.yaml'))).toBe(true);
    const revision = createWorkspaceBomRevision(project, {
      variant: 'rev-2',
      reason: 'initial rev2 BOM',
      revision: '2026-12-19-a',
    });
    expect(revision).toMatchObject({
      variant: 'rev-2',
      revision: '2026-12-19-a',
      versionPath: 'bom/variants/rev-2/versions/2026-12-19-a.yaml',
    });
    const events = readFileSync(join(project, 'events/tool.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { tool: string; inputs: Record<string, unknown> });
    expect(events.map((event) => event.tool)).toEqual(['workspace variant new', 'hwb bom new-revision']);
    expect(events[1]!.inputs.variant).toBe('rev-2');
  });

  it('wires new revision/variant actions and scope labels in the workspace UI source', () => {
    const bom = readFileSync(join(process.cwd(), 'src/workspace/pages/bom.ts'), 'utf8');
    expect(bom).toContain("'data-testid': 'bom-new-revision'");
    expect(bom).toContain('openNewRevisionDialog');
    expect(bom).toContain('newBomRevision');
    expect(bom).toContain("metaCell('Variant'");
    const shell = readFileSync(join(process.cwd(), 'src/workspace/shell.ts'), 'utf8');
    expect(shell).toContain("'data-testid': 'variant-new'");
    expect(shell).toContain('openNewVariantDialog');
    expect(shell).toContain('Active variant');
    expect(shell).toContain('createVariant');
  });
});
