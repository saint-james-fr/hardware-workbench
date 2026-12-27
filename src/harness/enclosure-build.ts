/**
 * Build and check of the optional 3D-printed enclosure: turns the spec, the fab constraints and the KiCad boards into
 * one job for `scripts/enclosure/enclosure.py`, and keeps the files as a revision only when the check passes.
 */
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { stringify as stringifyYaml } from 'yaml';

import { isNonEmptyString, isRecord } from '../shared/guards.ts';
import type { EnclosureFinding, EnclosurePartReport } from '../shared/workspace-types';
import { assertValidBomVariant } from './bom.ts';
import {
  ENGINE_DIR,
  enclosurePython,
  exportFindings,
  exportRows,
  inputHashes,
  manifestRel,
  manifestScope,
  readReport,
  readSpec,
  resolveEnclosureConfig,
  scopeSources,
  staleFindings,
  type EnclosureCheckCode,
  type EnclosureConfig,
  type EnclosureSpec,
  type StoredReport,
} from './enclosure.ts';
import { fabConstraintsSchema } from './fab-check.ts';
import { readCachedYamlObject } from './file-cache.ts';
import { readKicadPcb, transformPoint, type KicadBoard, type KicadFootprint, type Point } from './kicad-pcb.ts';
import { cachedSha256Artifact, listVisualizationVariants } from './visualization.ts';
import { readRepoWorkspaceSettings, resolveToolBinary } from './workspace-tools.ts';

const DENSITY_G_CM3: Record<string, number> = { PLA: 1.24, PETG: 1.27, ABS: 1.04, ASA: 1.07 };
const NO_HEIGHT_LIBRARIES = new Set(['TestPoint', 'MountingHole', 'Fiducial', 'NetTie', 'Symbol', 'Jumper']);
const OUTWARD: Record<string, Point> = { top: [0, 1], bottom: [0, -1], left: [-1, 0], right: [1, 0] };

type Prepared = {
  config: EnclosureConfig;
  spec: EnclosureSpec | null;
  findings: EnclosureFinding[];
  pcbRel: string | null;
  faceRel: string | null;
  /** File and fact hashes; a different value later means the enclosure is out of date. */
  inputs: Record<string, string>;
  /** Everything Python needs except file paths; null when a finding makes the run pointless. */
  job: Record<string, unknown> | null;
  /** 3D model name → refs that must appear in the exported STEP. */
  models: Map<string, string[]>;
};

/** Python stops at the first missing input; the finding already says which one. */
const BLOCKING = new Set<string>(['ENC_SPEC_MISSING', 'ENC_SPEC_INVALID', 'ENC_SOURCE_MISSING']);

const mountingHoles = (board: KicadBoard): Array<[number, number, number]> =>
  board.footprints
    .filter((fp) => fp.library === 'MountingHole' || /^M?H\d+$/.test(fp.ref))
    .flatMap((fp) => fp.pads.filter((pad) => pad.drill >= 2).slice(0, 1))
    .map((pad) => [pad.x, -pad.y, pad.drill]);

const prepare = (root: string, variant: string): Prepared => {
  const config = resolveEnclosureConfig(root);
  const findings: EnclosureFinding[] = [];
  const fail = (code: EnclosureCheckCode, ref: string, message: string, next_action?: string): void => {
    findings.push({ code, severity: 'error', ref, message, ...(next_action ? { next_action } : {}) });
  };
  const empty = { config, findings, pcbRel: null, faceRel: null, inputs: {}, job: null, models: new Map() };
  const spec = readSpec(root, variant, findings);
  if (spec === null) return { ...empty, spec };
  const inputs = inputHashes(root, variant, config, spec);
  const { pcb: pcbRel, face: faceRel } = scopeSources(root, variant);

  const readBoard = (rel: string): KicadBoard | null => {
    if (!/\.kicad_pcb$/i.test(rel)) {
      fail('ENC_SOURCE_MISSING', rel, 'only KiCad boards are supported', 'Import the board into KiCad first');
      return null;
    }
    try {
      return readKicadPcb(readFileSync(join(root, rel), 'utf8'));
    } catch (error) {
      fail('ENC_SOURCE_MISSING', rel, error instanceof Error ? error.message : String(error));
      return null;
    }
  };
  if (pcbRel === null) {
    fail('ENC_SOURCE_MISSING', variant, 'eda/manifest.yaml names no pcb.source for this variant');
  }
  const board = pcbRel === null ? null : readBoard(pcbRel);
  if (faceRel !== null) readBoard(faceRel);
  if (faceRel !== null && spec.stack === undefined) {
    fail('ENC_SPEC_INVALID', 'stack', 'the variant has a faceplate: give the standoff height and its source');
  }

  const fabRel = `spec/fab-constraints/${variant}.yaml`;
  const fab = fabConstraintsSchema.safeParse(readCachedYamlObject(join(root, fabRel)));
  if (!fab.success) {
    fail(
      'ENC_SOURCE_MISSING',
      fabRel,
      'missing or invalid: connector openings come from its edge_connectors',
      'Fix it with hwb pcb fab-check',
    );
  }
  for (const part of Object.values(spec.parts)) {
    if (part.kind !== 'script') continue;
    const abs = resolve(root, part.script);
    const home = resolve(root, config.project_dir);
    if (!abs.startsWith(`${home}/`) || !existsSync(abs)) {
      fail('ENC_SOURCE_MISSING', part.script, `the script must exist under ${config.project_dir}/`);
    }
  }
  const prepared = { config, spec, findings, pcbRel, faceRel, inputs, models: new Map<string, string[]>() };
  if (board === null || !fab.success) return { ...prepared, job: null };

  const at = (fp: KicadFootprint, local: Point): Point => {
    const [x, y] = transformPoint(local, fp.rotation, [fp.x, fp.y]);
    return [x, -y];
  };
  const byRef = new Map(board.footprints.map((fp) => [fp.ref, fp]));
  const envelopes: unknown[] = [];
  const used = new Set<string>();
  for (const fp of board.footprints) {
    for (const model of fp.models) prepared.models.set(model, [...(prepared.models.get(model) ?? []), fp.ref]);
    const key = fp.ref in spec.envelopes ? fp.ref : fp.lib;
    const envelope = spec.envelopes[key];
    if (envelope !== undefined) {
      used.add(key);
      if (fp.layer !== 'F.Cu') {
        fail('ENC_SIZE_MISSING', fp.ref, 'envelopes only work on the top side', 'Link a 3D model in KiCad');
        continue;
      }
      envelopes.push({ ref: fp.ref, x: fp.x, y: -fp.y, rotation: fp.rotation, solids: envelope.solids });
    } else if (fp.models.length === 0 && !NO_HEIGHT_LIBRARIES.has(fp.library) && !(fp.ref in spec.no_height)) {
      fail(
        'ENC_SIZE_MISSING',
        fp.ref,
        `${fp.lib} has no 3D model and no size: the check would not see it`,
        `Add envelopes.${fp.lib} from the datasheet, or link a 3D model in KiCad`,
      );
    }
  }
  for (const key of Object.keys(spec.envelopes)) {
    if (!used.has(key)) fail('ENC_SPEC_INVALID', `envelopes.${key}`, 'no footprint or ref with this name on the board');
  }

  const lifts = Object.entries(spec.lifts).flatMap(([ref, lift]) => {
    const fp = byRef.get(ref);
    if (fp === undefined || fp.models.length === 0) {
      fail('ENC_SPEC_INVALID', `lifts.${ref}`, 'no part with a 3D model has this ref');
      return [];
    }
    const pads = fp.pads.length > 0 ? fp.pads : [{ x: fp.x, y: fp.y }];
    const mean = (pick: 'x' | 'y'): number => pads.reduce((sum, pad) => sum + pad[pick], 0) / pads.length;
    return fp.models.map((model) => ({ ref, model, x: mean('x'), y: -mean('y'), mm: lift.mm }));
  });

  const assumed = new Map<string, string[]>();
  const plugs = Object.entries(fab.data.edge_connectors).flatMap(([ref, connector]) => {
    const fp = byRef.get(ref);
    if (fp === undefined) return []; // fab-check reports it
    const plug = spec.plugs[ref] ?? spec.plugs[fp.lib];
    if (plug === undefined) {
      fail('ENC_PLUG_MISSING', ref, `no plug size for ${fp.lib}`, `Add plugs.${fp.lib}: axis height, size and source`);
      return [];
    }
    if (plug.assumed) assumed.set(plug.source, [...(assumed.get(plug.source) ?? []), ref]);
    const [x, y] = at(fp, connector.opening);
    const [dx, dy] = OUTWARD[connector.edge]!;
    const size = typeof plug.size_mm === 'number' ? { d: plug.size_mm } : { w: plug.size_mm[0], h: plug.size_mm[1] };
    return [{ ref, kind: fp.lib, x, y, dx, dy, axis_mm: plug.axis_mm, length_mm: plug.length_mm, ...size }];
  });

  for (const [source, refs] of assumed) {
    findings.push({
      code: 'ENC_PLUG_ASSUMED',
      severity: 'warning',
      ref: refs.join(', '),
      message: `plug size is an assumption (${source})`,
      next_action: 'Measure the real plug, correct the size, then remove `assumed`',
    });
  }
  if (findings.some((finding) => BLOCKING.has(finding.code))) return { ...prepared, job: null };
  return {
    ...prepared,
    job: {
      seat_z: board.thickness,
      faceplate_z: faceRel === null ? null : board.thickness + spec.stack!.standoff_mm,
      holes: mountingHoles(board),
      lifts,
      envelopes,
      plugs,
      parts: Object.fromEntries(
        Object.entries(spec.parts).map(([name, part]) => [
          name,
          part.kind === 'script' ? { ...part, script: resolve(root, part.script) } : part,
        ]),
      ),
      printer: { ...config.printer, density_g_cm3: DENSITY_G_CM3[config.printer.material] },
      limits: { ...spec.limits, wall_mm: spec.limits.wall_mm ?? Math.round(300 * config.printer.nozzle_mm) / 100 },
    },
  };
};

// ---- tools ----

const SETUP_HINT = 'Run `npm run enclosure:setup` in hardware-workbench';

const kicadCli = (): string | null => resolveToolBinary('kicadCli', readRepoWorkspaceSettings().tools);

const exportStep = (cli: string, pcb: string, out: string): void => {
  // Origin 0,0 keeps the STEP in board coordinates (y negated), so footprints can be placed on it.
  const run = spawnSync(
    cli,
    ['pcb', 'export', 'step', '--force', '--subst-models', '--user-origin', '0x0mm', '--output', out, pcb],
    { encoding: 'utf8', timeout: 120_000 },
  );
  if (run.status !== 0 || !existsSync(out)) {
    throw new Error(`kicad-cli could not export ${pcb}: ${(run.stderr || run.error?.message || '').slice(-400)}`);
  }
};

type EngineReport = {
  findings: EnclosureFinding[];
  parts: Record<string, EnclosurePartReport>;
  models: Record<string, number>;
};

const runEngine = (root: string, prepared: Prepared, workDir: string, job: Record<string, unknown>): EngineReport => {
  const python = enclosurePython(prepared.config);
  if (python === null) throw new Error(`No Python with build123d. ${SETUP_HINT}`);
  const cli = kicadCli();
  if (cli === null) throw new Error('kicad-cli not found: install KiCad');
  const boardStep = join(workDir, 'board.step');
  exportStep(cli, join(root, prepared.pcbRel!), boardStep);
  const faceStep = prepared.faceRel === null ? null : join(workDir, 'faceplate.step');
  if (faceStep !== null) exportStep(cli, join(root, prepared.faceRel!), faceStep);
  const run = spawnSync(python, [join(ENGINE_DIR, 'enclosure.py')], {
    encoding: 'utf8',
    timeout: 300_000,
    maxBuffer: 16 * 1024 * 1024,
    input: JSON.stringify({ ...prepared.job, ...job, board_step: boardStep, faceplate_step: faceStep }),
  });
  if (run.status !== 0) {
    const reason = (run.stderr || run.error?.message || `exit ${String(run.status)}`).trim().split('\n').slice(-3);
    throw new Error(`Enclosure engine failed: ${reason.join(' ')}`);
  }
  return JSON.parse(run.stdout) as EngineReport;
};

/** The models KiCad could not find are missing from the STEP without an error: count them. */
const missingModels = (expected: Map<string, string[]>, seen: Record<string, number>): EnclosureFinding[] =>
  [...expected].flatMap(([model, refs]) =>
    (seen[model] ?? 0) >= refs.length
      ? []
      : [
          {
            code: 'ENC_SIZE_MISSING',
            severity: 'error' as const,
            ref: refs.join(', '),
            message: `3D model ${model} is linked in KiCad but absent from the exported STEP`,
            expected: refs.length,
            actual: seen[model] ?? 0,
            next_action: 'Fix the model path in KiCad, or give the size in envelopes',
          },
        ],
  );

const applyWaivers = (spec: EnclosureSpec | null, findings: EnclosureFinding[]): EnclosureFinding[] =>
  findings.map((finding) => {
    const waiver = spec?.waivers.find((w) => w.code === finding.code && w.ref === finding.ref);
    if (waiver === undefined || finding.severity !== 'error') return finding;
    return {
      ...finding,
      severity: 'warning',
      message: `${finding.message} [waived by ${waiver.by}: ${waiver.reason}]`,
    };
  });

const statusOf = (findings: EnclosureFinding[]): 'pass' | 'fail' =>
  findings.some((finding) => finding.severity === 'error') ? 'fail' : 'pass';

// ---- operations ----

const assertVariant = (root: string, raw: string): string => {
  if (!existsSync(join(root, 'hwb.yaml'))) throw new Error(`Not a hardware project (missing hwb.yaml): ${root}`);
  const variant = assertValidBomVariant(raw);
  const known = listVisualizationVariants(root);
  if (!known.includes(variant)) {
    throw new Error(`Unknown variant "${variant}". Project variants: ${known.join(', ') || '(none)'}`);
  }
  return variant;
};

const assertConfigured = (config: EnclosureConfig): void => {
  if (config.adapter === 'none') {
    throw new Error('This project has no enclosure adapter. To opt in, set `enclosure.adapter: build123d` in hwb.yaml');
  }
};

export type EnclosureBuildResult = {
  status: 'pass' | 'fail';
  variant: string;
  revision: string;
  /** Immutable version folder when the check passed, else the drafts folder. */
  outputDir: string;
  synced: boolean;
  dryRun: boolean;
  files: Array<{ kind: string; path: string; sha256: string }>;
  manifestPath: string;
  parts: Record<string, EnclosurePartReport>;
  findings: EnclosureFinding[];
};

/** Make the parts, check the exported files, and keep them as a revision only when the check passes. */
export const buildEnclosure = (
  projectDir: string,
  options: { variant: string; revision: string; dryRun?: boolean },
): EnclosureBuildResult => {
  const root = resolve(projectDir);
  const variant = assertVariant(root, options.variant);
  const revision = options.revision.trim();
  if (!/^\w[\w.-]{0,63}$/.test(revision)) throw new Error(`Invalid enclosure revision id: ${options.revision}`);
  const prepared = prepare(root, variant);
  const { config } = prepared;
  assertConfigured(config);
  const versionRel = `${config.project_dir}/versions/${variant}/${revision}`;
  const manifestAbs = join(root, manifestRel(config));
  if (existsSync(join(root, versionRel))) {
    throw new Error(`Enclosure revision "${revision}" already exists for ${variant}; revisions are immutable`);
  }
  if (existsSync(manifestAbs) && readCachedYamlObject(manifestAbs) === null) {
    throw new Error(`${manifestRel(config)} is unreadable YAML; fix it before building`);
  }

  const workDir = mkdtempSync(join(tmpdir(), 'hwb-enclosure-'));
  try {
    const out = join(workDir, 'out');
    mkdirSync(out);
    let engine: EngineReport = { findings: [], parts: {}, models: {} };
    if (prepared.job !== null) {
      engine = runEngine(root, prepared, workDir, { mode: 'build', out_dir: out });
      prepared.findings.push(...missingModels(prepared.models, engine.models), ...engine.findings);
    }
    const findings = applyWaivers(prepared.spec, prepared.findings);
    const status = statusOf(findings);
    const ts = new Date().toISOString();
    const report: StoredReport = {
      variant,
      revision,
      built_at: ts,
      status,
      printer: config.printer,
      inputs: prepared.inputs,
      parts: engine.parts,
      findings,
    };
    writeFileSync(join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);

    const synced = status === 'pass';
    const outputDir = synced ? versionRel : `${config.project_dir}/drafts/${variant}`;
    const files = readdirSync(out)
      .sort()
      .map((name) => ({ kind: name, path: `${outputDir}/${name}`, sha256: cachedSha256Artifact(join(out, name)) }));
    const dryRun = options.dryRun === true;
    if (!dryRun) {
      const target = join(root, outputDir);
      if (!synced) {
        rmSync(target, { recursive: true, force: true });
        mkdirSync(target, { recursive: true });
        writeFileSync(join(root, config.project_dir, 'drafts/.gitignore'), '*\n');
      }
      mkdirSync(target, { recursive: true });
      for (const file of files) copyFileSync(join(out, file.kind), join(root, file.path));
      if (synced) {
        const manifest = structuredClone(readCachedYamlObject(manifestAbs) ?? {});
        const variants = isRecord(manifest.variants) ? manifest.variants : {};
        const scope = isRecord(variants[variant]) ? variants[variant] : {};
        scope.revision = revision;
        scope.exports = [
          ...(Array.isArray(scope.exports) ? scope.exports : []),
          ...files.map((file) => ({ ts, ...file, revision })),
        ];
        variants[variant] = scope;
        manifest.adapter = config.adapter;
        manifest.variants = variants;
        writeFileSync(manifestAbs, stringifyYaml(manifest));
      }
    }
    return {
      status,
      variant,
      revision,
      outputDir,
      synced: synced && !dryRun,
      dryRun,
      files,
      manifestPath: manifestRel(config),
      parts: engine.parts,
      findings,
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
};

export type EnclosureCheckResult = {
  status: 'pass' | 'fail';
  variant: string;
  revision: string | null;
  parts: Record<string, EnclosurePartReport>;
  findings: EnclosureFinding[];
};

/** Re-check the files of a built revision against today's boards and datasheet sizes. Never writes to the project. */
export const checkEnclosure = (
  projectDir: string,
  options: { variant: string; revision?: string | null },
): EnclosureCheckResult => {
  const root = resolve(projectDir);
  const variant = assertVariant(root, options.variant);
  const prepared = prepare(root, variant);
  assertConfigured(prepared.config);
  const scope = manifestScope(root, prepared.config, variant);
  const revision = options.revision?.trim() || (isNonEmptyString(scope?.revision) ? scope.revision : null);
  const rows = exportRows(scope).filter((row) => row.revision === revision);
  const findings = [...prepared.findings];
  if (revision === null || rows.length === 0) {
    findings.push({
      code: 'ENC_EXPORT_MISSING',
      severity: 'error',
      ref: revision ?? variant,
      message: 'no built enclosure for this variant and revision',
      next_action: 'Run hwb enclosure build',
    });
    return { status: 'fail', variant, revision, parts: {}, findings };
  }
  const broken = exportFindings(root, rows);
  findings.push(...broken, ...staleFindings(readReport(root, rows)?.inputs ?? {}, prepared.inputs));
  let parts: Record<string, EnclosurePartReport> = {};
  const fileOf = (kind: string): string | null => {
    const row = rows.find((item) => item.kind === kind);
    return row === undefined ? null : resolve(root, row.path);
  };
  const files: Record<string, { step: string; stl: string }> = {};
  for (const name of Object.keys(prepared.spec?.parts ?? {})) {
    const [step, stl] = [fileOf(`${name}.step`), fileOf(`${name}.stl`)];
    if (step !== null && stl !== null) files[name] = { step, stl };
    else {
      findings.push({
        code: 'ENC_EXPORT_MISSING',
        severity: 'error',
        ref: name,
        message: `revision ${revision} has no STEP and STL of this part`,
      });
    }
  }
  if (prepared.job !== null && !broken.some((finding) => finding.code === 'ENC_EXPORT_MISSING')) {
    const workDir = mkdtempSync(join(tmpdir(), 'hwb-enclosure-'));
    try {
      const engine = runEngine(root, prepared, workDir, { mode: 'check', files });
      findings.push(...missingModels(prepared.models, engine.models), ...engine.findings);
      parts = engine.parts;
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }
  const settled = applyWaivers(prepared.spec, findings);
  return { status: statusOf(settled), variant, revision, parts, findings: settled };
};
