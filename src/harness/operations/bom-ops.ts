import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { runBredbordAudit } from '../audit.ts';
import { createBomRevision, diffBomRevisions, exportBom, formatBomDiff, importBom, migrateLegacyBom } from '../bom.ts';
import { attachOrder } from '../orders.ts';
import { appendToolEvent, sha256Artifact } from '../tool-log.ts';
import { createProjectVariant } from '../variants.ts';
import {
  assertRevision,
  defineOperation,
  displayProjectPath,
  fileUriToPath,
  makeOutcome,
  resolveProjectDir,
  resolveProjectPath,
} from './common.ts';
import { READ_ONLY, WRITE } from './types.ts';

export const bomOperations = [
  defineOperation({
    name: 'hwb_bom_new_revision',
    cliToolName: 'hwb bom new-revision',
    description:
      'Create a new BOM revision for a variant copied from that variant current/--from (or empty items on first revision) and update bom/variants/<variant>/current.yaml',
    inputSchema: z.object({
      projectDir: z.string(),
      reason: z.string(),
      variant: z.string().optional().describe('Circuit variant id (defaults to the project first variant)'),
      from: z.string().optional(),
      revision: z.string().optional().describe('Explicit revision id (YYYY-MM-DD-<suffix>)'),
      since: z.string().optional(),
    }),
    annotations: WRITE,
    mcpDefaultJson: true,
    run: (input, ctx) => {
      const dir = resolveProjectDir(ctx, input.projectDir);
      const safeFrom = input.from !== undefined ? assertRevision(input.from, 'from') : undefined;
      const safeRevision = input.revision !== undefined ? assertRevision(input.revision, 'revision') : undefined;
      const result = createBomRevision(dir, {
        reason: input.reason,
        ...(input.variant !== undefined ? { variant: input.variant } : {}),
        ...(safeFrom !== undefined ? { from: safeFrom } : {}),
        ...(safeRevision !== undefined ? { revision: safeRevision } : {}),
        ...(input.since !== undefined ? { since: input.since } : {}),
      });
      const versionSha = sha256Artifact(join(dir, result.versionPath));
      const currentSha = sha256Artifact(join(dir, result.currentPath));
      appendToolEvent(dir, {
        tool: ctx.toolLogName,
        inputs: {
          variant: result.variant,
          from: result.from,
          ...(safeRevision !== undefined ? { revision: safeRevision } : {}),
          reason: input.reason,
        },
        outputs: {
          artifact: result.versionPath,
          sha256: versionSha,
          artifacts: [
            { path: result.versionPath, sha256: versionSha },
            { path: result.currentPath, sha256: currentSha },
          ],
          variant: result.variant,
          revision: result.revision,
          from: result.from,
        },
        exit: 0,
      });
      return makeOutcome({
        data: result,
        text:
          result.from !== null
            ? `Created BOM revision ${result.revision} from ${result.from} in variant ${result.variant}\n  ${result.versionPath}\n  ${result.currentPath}`
            : `Created initial BOM revision ${result.revision} in variant ${result.variant}\n  ${result.versionPath}\n  ${result.currentPath}`,
      });
    },
  }),
  defineOperation({
    name: 'hwb_variant_new',
    cliToolName: 'hwb variant new',
    description: 'Create a new circuit variant (circuits/<id>.yaml + its variant-scoped BOM namespace)',
    inputSchema: z.object({
      projectDir: z.string(),
      id: z.string(),
      name: z.string().optional(),
      from: z.string().optional().describe('Copy parts/nets/unconnected from an existing variant id'),
      copyLayout: z.boolean().optional().describe('Also copy desk layout (placement/wires) from --from'),
    }),
    annotations: WRITE,
    mcpDefaultJson: true,
    run: (input, ctx) => {
      const dir = resolveProjectDir(ctx, input.projectDir);
      const result = createProjectVariant(dir, {
        id: input.id,
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.from !== undefined ? { from: input.from } : {}),
        ...(input.copyLayout === true ? { copyLayout: true } : {}),
      });
      const yamlSha = sha256Artifact(join(dir, result.path));
      appendToolEvent(dir, {
        tool: ctx.toolLogName,
        inputs: {
          variant: input.id,
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.from !== undefined ? { from: input.from } : {}),
          copy_layout: input.copyLayout === true,
        },
        outputs: {
          artifact: result.path,
          sha256: yamlSha,
          artifacts: [{ path: result.path, sha256: yamlSha }],
          variant: result.id,
          bom_current: result.bomCurrentPath,
        },
        exit: 0,
      });
      return makeOutcome({
        data: result,
        text: `Created variant ${result.id} (${result.path})\n  ${result.bomCurrentPath}`,
      });
    },
  }),
  defineOperation({
    name: 'hwb_bom_diff',
    cliToolName: 'hwb bom diff',
    description: 'Diff two BOM revisions (per-ref added/removed/changed fields)',
    inputSchema: z.object({
      projectDir: z.string(),
      from: z.string(),
      to: z.string(),
      variant: z.string().optional(),
      json: z.boolean().optional(),
    }),
    annotations: READ_ONLY,
    run: ({ projectDir, from, to, json }, ctx) => {
      const safeFrom = assertRevision(from, 'from');
      const safeTo = assertRevision(to, 'to');
      const diff = diffBomRevisions(resolveProjectDir(ctx, projectDir), safeFrom, safeTo);
      return makeOutcome({
        data: diff,
        jsonValue: diff,
        text: json === true ? JSON.stringify(diff, null, 2) : formatBomDiff(diff),
      });
    },
  }),
  defineOperation({
    name: 'hwb_bom_export',
    cliToolName: 'hwb bom export',
    description:
      'Export an immutable DigiKey or JLCPCB fab-only CSV from a variant BOM revision (writes bom/variants/<variant>/exports/)',
    inputSchema: z.object({
      projectDir: z.string(),
      vendor: z.enum(['digikey', 'jlcpcb']),
      variant: z.string().optional(),
      revision: z.string().optional(),
      smtAssembly: z.boolean().optional(),
      board: z.string().optional(),
      quantity: z.number().optional(),
      layers: z.number().optional(),
      thicknessMm: z.number().optional(),
      copperOz: z.number().optional(),
      color: z.string().optional(),
      surface: z.string().optional(),
    }),
    annotations: WRITE,
    mcpDefaultJson: true,
    run: (input, ctx) => {
      const safeRevision = input.revision !== undefined ? assertRevision(input.revision, 'revision') : undefined;
      const dir = resolveProjectDir(ctx, input.projectDir);
      const result = exportBom(dir, {
        vendor: input.vendor,
        ...(input.variant !== undefined ? { variant: input.variant } : {}),
        ...(safeRevision !== undefined ? { revision: safeRevision } : {}),
        ...(input.smtAssembly !== undefined ? { smtAssembly: input.smtAssembly } : {}),
        ...(input.board !== undefined ? { board: input.board } : {}),
        ...(input.quantity !== undefined ? { quantity: input.quantity } : {}),
        ...(input.layers !== undefined ? { layers: input.layers } : {}),
        ...(input.thicknessMm !== undefined ? { thicknessMm: input.thicknessMm } : {}),
        ...(input.copperOz !== undefined ? { copperOz: input.copperOz } : {}),
        ...(input.color !== undefined ? { color: input.color } : {}),
        ...(input.surface !== undefined ? { surface: input.surface } : {}),
      });
      appendToolEvent(dir, {
        tool: ctx.toolLogName,
        inputs: {
          vendor: input.vendor,
          variant: result.variant,
          revision: result.revision,
          smt_assembly: input.smtAssembly ?? false,
          ...(input.board !== undefined ? { board: input.board } : {}),
          ...(input.quantity !== undefined ? { quantity: input.quantity } : {}),
          ...(input.layers !== undefined ? { layers: input.layers } : {}),
          ...(input.thicknessMm !== undefined ? { thickness_mm: input.thicknessMm } : {}),
          ...(input.copperOz !== undefined ? { copper_oz: input.copperOz } : {}),
          ...(input.color !== undefined ? { color: input.color } : {}),
          ...(input.surface !== undefined ? { surface: input.surface } : {}),
        },
        outputs: {
          artifact: result.artifact,
          sha256: result.sha256,
          artifacts: [{ path: result.artifact, sha256: result.sha256 }],
          vendor: result.vendor,
          variant: result.variant,
          revision: result.revision,
          rows: result.rows,
          format: result.format,
        },
        exit: 0,
      });
      return makeOutcome({
        data: result,
        text: `Exported ${result.vendor} BOM ${result.revision} → ${result.artifact}`,
      });
    },
  }),
  defineOperation({
    name: 'hwb_bom_import',
    cliToolName: 'hwb bom import',
    description: 'Normalize a supplier BOM/SBOM CSV or JSON into a new source:import BOM revision with warnings',
    inputSchema: z.object({
      projectDir: z.string(),
      file: z.string().describe('Supplier CSV/JSON path (absolute or relative to projectDir)'),
      reason: z.string(),
      variant: z.string().optional(),
      revision: z.string().optional(),
      since: z.string().optional(),
      dryRun: z.boolean().optional(),
    }),
    annotations: WRITE,
    mcpDefaultJson: true,
    run: (input, ctx) => {
      const dir = resolveProjectDir(ctx, input.projectDir);
      const safeRevision = input.revision !== undefined ? assertRevision(input.revision, 'revision') : undefined;
      const result = importBom(dir, {
        file: resolveProjectPath(dir, input.file),
        reason: input.reason,
        ...(input.variant !== undefined ? { variant: input.variant } : {}),
        ...(safeRevision !== undefined ? { revision: safeRevision } : {}),
        ...(input.since !== undefined ? { since: input.since } : {}),
        dryRun: input.dryRun === true,
      });
      if (!result.dryRun && result.versionPath !== null && result.currentPath !== null) {
        const versionSha = sha256Artifact(join(dir, result.versionPath));
        const currentSha = sha256Artifact(join(dir, result.currentPath));
        appendToolEvent(dir, {
          tool: ctx.toolLogName,
          inputs: {
            file: displayProjectPath(dir, fileUriToPath(result.source)),
            reason: input.reason,
            ...(input.variant !== undefined ? { variant: input.variant } : {}),
            ...(safeRevision !== undefined ? { revision: safeRevision } : {}),
            ...(result.revision !== null ? { imported_revision: result.revision } : {}),
            dry_run: false,
            source_sha256: result.sourceSha256,
          },
          outputs: {
            artifact: result.versionPath,
            sha256: versionSha,
            artifacts: [
              { path: result.versionPath, sha256: versionSha },
              { path: result.currentPath, sha256: currentSha },
            ],
            variant: result.variant,
            revision: result.revision,
            items: result.items.length,
            warnings: result.warnings.length,
            warning_codes: result.warnings.map((warning) => warning.code),
            source_sha256: result.sourceSha256,
          },
          exit: 0,
        });
      }
      return makeOutcome({ data: result, text: JSON.stringify(result, null, 2) });
    },
  }),
  defineOperation({
    name: 'hwb_order_attach',
    cliToolName: 'hwb order attach',
    description: 'Attach order files under orders/<id>/ and write a traceable index.yaml',
    inputSchema: z.object({
      projectDir: z.string(),
      files: z.array(z.string()).min(1),
      vendor: z.string(),
      bomRevision: z.string(),
      variant: z.string().optional(),
      kind: z.string().optional(),
      orderId: z.string().optional(),
      placed: z.string().optional(),
      note: z.string().optional(),
    }),
    annotations: WRITE,
    mcpDefaultJson: true,
    run: (input, ctx) => {
      const dir = resolveProjectDir(ctx, input.projectDir);
      const safeBomRevision = assertRevision(input.bomRevision, 'bomRevision');
      const result = attachOrder(dir, {
        files: input.files.map((file) => resolveProjectPath(dir, file)),
        vendor: input.vendor,
        bomRevision: safeBomRevision,
        ...(input.variant !== undefined ? { variant: input.variant } : {}),
        ...(input.kind !== undefined ? { kind: input.kind } : {}),
        ...(input.orderId !== undefined ? { orderId: input.orderId } : {}),
        ...(input.placed !== undefined ? { placed: input.placed } : {}),
        ...(input.note !== undefined ? { note: input.note } : {}),
      });
      const indexSha = sha256Artifact(join(dir, result.indexPath));
      const artifacts = [
        { path: result.indexPath, sha256: indexSha },
        ...result.files.map((file) => ({
          path: file.path,
          sha256: sha256Artifact(join(dir, file.path)),
        })),
      ];
      appendToolEvent(dir, {
        tool: ctx.toolLogName,
        inputs: {
          vendor: input.vendor,
          variant: result.variant,
          bom_revision: safeBomRevision,
          ...(input.kind !== undefined ? { kind: input.kind } : {}),
          order_id: result.orderId,
          ...(input.placed !== undefined ? { placed: input.placed } : {}),
          ...(input.note !== undefined ? { note: input.note } : {}),
          files: result.files.map((file) => file.path),
        },
        outputs: {
          artifact: result.indexPath,
          sha256: indexSha,
          artifacts,
          order_id: result.orderId,
          order_dir: result.orderDir,
          mapping_status: result.mappingStatus,
          lines: result.lines.length,
          lines_matched: result.lines.filter((line) => line.bom_ref !== null).length,
          warnings: result.warnings.length,
          ...(result.warnings.length > 0 ? { warning_messages: result.warnings } : {}),
        },
        exit: 0,
      });
      return makeOutcome({ data: result, text: JSON.stringify(result, null, 2) });
    },
  }),
  defineOperation({
    name: 'hwb_bredbord_audit',
    cliToolName: 'hwb bredbord audit',
    description: 'Build (and normally archive) a structured bredbord audit report for a project',
    inputSchema: z.object({
      projectDir: z.string(),
      variant: z.string().optional(),
      bomRevision: z.string().optional(),
      netlist: z.string().optional(),
      out: z.string().optional().describe('Project-relative report path under reports/'),
      dryRun: z.boolean().optional(),
      json: z.boolean().optional(),
      force: z.boolean().optional().describe('Allow overwriting an existing report artifact'),
    }),
    annotations: WRITE,
    run: (input, ctx) => {
      const dir = resolveProjectDir(ctx, input.projectDir);
      const safeBomRevision =
        input.bomRevision !== undefined ? assertRevision(input.bomRevision, 'bomRevision') : undefined;
      const write = input.dryRun !== true;
      const result = runBredbordAudit(dir, {
        ...(input.variant !== undefined ? { variant: input.variant } : {}),
        ...(safeBomRevision !== undefined ? { bomRevision: safeBomRevision } : {}),
        ...(input.netlist !== undefined ? { netlist: input.netlist } : {}),
        ...(input.out !== undefined ? { out: input.out } : {}),
        force: input.force === true,
        write,
      });
      if (write && result.artifact !== null) {
        const auditSha = result.sha256 ?? sha256Artifact(join(dir, result.artifact));
        appendToolEvent(dir, {
          tool: ctx.toolLogName,
          inputs: {
            ...(input.variant !== undefined ? { variant: input.variant } : {}),
            ...(safeBomRevision !== undefined ? { bom_revision: safeBomRevision } : {}),
            ...(input.netlist !== undefined ? { netlist: input.netlist } : {}),
            ...(input.out !== undefined ? { out: input.out } : {}),
            force: input.force === true,
          },
          outputs: {
            artifact: result.artifact,
            sha256: auditSha,
            artifacts: [{ path: result.artifact, sha256: auditSha }],
            errors: result.report.summary.error,
            warnings: result.report.summary.warning,
            infos: result.report.summary.info,
            findings: result.report.findings.length,
            bom_revision: result.report.bom_revision,
            circuit: result.report.circuit,
          },
          exit: result.report.summary.error > 0 ? 1 : 0,
        });
      }
      const text =
        input.json === true
          ? JSON.stringify(result, null, 2)
          : `Audit ${result.artifact ?? '(dry-run)'} — ${result.report.summary.error} error(s), ${result.report.summary.warning} warning(s), ${result.report.summary.info} info\n` +
            result.report.findings
              .map((finding) => `${finding.severity.toUpperCase()} [${finding.code}] ${finding.ref}: ${finding.actual}`)
              .join('\n');
      return makeOutcome({
        data: result,
        jsonValue: result,
        text,
        exitCode: result.report.summary.error > 0 ? 1 : 0,
      });
    },
  }),
  defineOperation({
    name: 'hwb_bom_migrate',
    cliToolName: 'hwb bom migrate',
    description: 'Migrate a legacy project-level BOM store into variant-scoped bom/variants/<variant>/',
    inputSchema: z.object({ projectDir: z.string(), variant: z.string().optional(), json: z.boolean().optional() }),
    annotations: WRITE,
    mcpDefaultJson: true,
    run: ({ projectDir, variant, json }, ctx) => {
      const dir = resolveProjectDir(ctx, projectDir);
      const result = migrateLegacyBom(dir, variant ? { variant } : {});
      if (result.migrated) {
        const artifactPaths: string[] = [];
        if (result.variant !== null) {
          for (const revision of result.revisions) {
            artifactPaths.push(`bom/variants/${result.variant}/versions/${revision}.yaml`);
          }
          if (existsSync(join(dir, `bom/variants/${result.variant}/current.yaml`))) {
            artifactPaths.push(`bom/variants/${result.variant}/current.yaml`);
          }
          for (const moved of result.movedFiles) {
            if (moved.startsWith('bom/exports/')) {
              artifactPaths.push(`bom/variants/${result.variant}/exports/${moved.slice('bom/exports/'.length)}`);
            } else if (moved.startsWith('orders/') && existsSync(join(dir, moved))) {
              artifactPaths.push(moved);
            }
          }
        }
        const artifacts = [...new Set(artifactPaths)]
          .filter((path) => existsSync(join(dir, path)))
          .map((path) => ({ path, sha256: sha256Artifact(join(dir, path)) }));
        const primary = artifacts[0];
        appendToolEvent(dir, {
          tool: ctx.toolLogName,
          inputs: { ...(variant ? { variant } : {}) },
          outputs: {
            ...(primary ? { artifact: primary.path, sha256: primary.sha256 } : {}),
            artifacts,
            variant: result.variant,
            revisions: result.revisions,
            moved_files: result.movedFiles,
          },
          exit: 0,
        });
      }
      const text =
        json === true
          ? JSON.stringify(result, null, 2)
          : result.migrated
            ? result.variant !== null
              ? `Migrated ${result.revisions.length} BOM revision(s) to variant ${result.variant}\n  bom/variants/${result.variant}/`
              : 'Cleaned legacy BOM placeholder files'
            : 'No legacy BOM store to migrate.';
      return makeOutcome({ data: result, text });
    },
  }),
];
