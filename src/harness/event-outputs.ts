// The `outputs` of tool events that both the CLI/MCP operations and the workspace write.

import { join } from 'node:path';
import type { BomExportResult, BomImportResult, BomRevisionResult } from './bom.ts';
import type { OrderAttachResult } from './orders.ts';
import { sha256Artifact } from './tool-log.ts';
import type { CreateVariantResult } from './variants.ts';

/** `artifact` + `sha256` of the first file, and every file with its hash. */
const hashed = (projectDir: string, paths: string[]) => {
  const artifacts = paths.map((path) => ({ path, sha256: sha256Artifact(join(projectDir, path)) }));
  return { artifact: artifacts[0]!.path, sha256: artifacts[0]!.sha256, artifacts };
};

export const bomRevisionOutputs = (projectDir: string, result: BomRevisionResult) => ({
  ...hashed(projectDir, [result.versionPath, result.currentPath]),
  variant: result.variant,
  revision: result.revision,
  from: result.from,
});

export const variantOutputs = (projectDir: string, result: CreateVariantResult) => ({
  ...hashed(projectDir, [result.path]),
  variant: result.id,
  bom_current: result.bomCurrentPath,
});

export const bomExportOutputs = (result: BomExportResult) => ({
  artifact: result.artifact,
  sha256: result.sha256,
  artifacts: [{ path: result.artifact, sha256: result.sha256 }],
  vendor: result.vendor,
  variant: result.variant,
  revision: result.revision,
  rows: result.rows,
  format: result.format,
});

/** Null for a dry run, which writes nothing. */
export const bomImportOutputs = (projectDir: string, result: BomImportResult) =>
  result.dryRun || result.versionPath === null || result.currentPath === null
    ? null
    : {
        ...hashed(projectDir, [result.versionPath, result.currentPath]),
        variant: result.variant,
        revision: result.revision,
        items: result.items.length,
        warnings: result.warnings.length,
        warning_codes: result.warnings.map((warning) => warning.code),
        source_sha256: result.sourceSha256,
      };

export const orderOutputs = (projectDir: string, result: OrderAttachResult) => ({
  ...hashed(projectDir, [result.indexPath, ...result.files.map((file) => file.path)]),
  order_id: result.orderId,
  order_dir: result.orderDir,
  mapping_status: result.mappingStatus,
  lines: result.lines.length,
  lines_matched: result.lines.filter((line) => line.bom_ref !== null).length,
  warnings: result.warnings.length,
  ...(result.warnings.length > 0 ? { warning_messages: result.warnings } : {}),
});
