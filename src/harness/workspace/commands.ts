// Workspace UI commands: human-channel writes (BOM/orders, spec/notes/comments/locks, bench events, assets, schematic emit).

import { atomicWriteFile } from '../atomic-write';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseDocument } from 'yaml';
import { createBomRevision, exportBom, importBom } from '../bom';
import { createProjectVariant } from '../variants';
import { attachOrder } from '../orders';
import { appendToolEvent } from '../tool-log';
import { appendJsonlRecord } from '../jsonl';
import { compileFromYaml } from '../../engine/compile/pipeline';
import { drawSchematic, type Schematic } from '../../engine/schematic/schematic';
import { schematicPdf } from '../../engine/schematic/pdf';
import { partRef, supplyRef } from '../../shared/refs';
import { isContainedPath } from '../datasheet';
import { resolveProjectPath } from '../project-registry';
import type { ProjectSummary } from '../../shared/project-types';
import { readBuildConfigView } from '../build-config';
import type {
  BomExportResultView,
  BomImportUploadResult,
  BomRevisionCreateResult,
  DecisionEntry,
  DocComment,
  DocEditRequest,
  DocLock,
  DocLockRequest,
  NotesEditRequest,
  OrderAttachUploadResult,
  ProjectNotes,
  SchematicEmitResult,
  SpecDocView,
  VariantCreateResult,
  WorkspaceAsset,
  WorkspaceBenchEventInput,
} from '../../shared/workspace-types';
import {
  WORKSPACE_IMAGE_MAX_BYTES,
  WORKSPACE_NOTES_PATH,
  WorkspaceDataError,
  normalizeImagePaths,
  normalizeRelPath,
  normalizeSpecPath,
  readDocLocks,
  readDocLocksStrict,
  safeProjectPath,
  sniffImageType,
  statFile,
  workspaceContentUrl,
  writeDocLocks,
} from './common';
import { isNonEmptyString, isRecord } from '../../shared/guards';
import {
  ASSEMBLY_SMD_MODES,
  BUILD_MEDIA,
  DESK_MODES,
  isAssemblySmd,
  isBuildMedium,
  isDeskMode,
  normalizeAssemblyConfig,
} from '../../shared/build-config';
import { extractMarkdownTitle } from './read-model';
import { readCachedText } from '../file-cache';

export type WorkspaceWriteOptions = {
  now?: string;
  /** Configured human author name attached as `actor` to written events (empty = omitted). */
  actor?: string;
};

const actorName = (options: { actor?: string }): string | undefined => {
  const value = typeof options.actor === 'string' ? options.actor.trim() : '';
  return value ? value.slice(0, 80) : undefined;
};

const WORKSPACE_NOTES_MAX_CHARS = 1_000_000;
/** Max upload size (base64 data URLs) for BOM imports and order attachments. */
const WORKSPACE_UPLOAD_MAX_BYTES = 25 * 1024 * 1024;

const sha256BufferHex = (data: Buffer | string): string => createHash('sha256').update(data).digest('hex');

const decodeWorkspaceUpload = (
  input: { name?: unknown; dataUrl?: unknown },
  label: string,
): { name: string; buffer: Buffer } => {
  const rawName = typeof input.name === 'string' ? input.name.trim() : '';
  if (!rawName || rawName.includes('/') || rawName.includes('\\') || rawName.includes('\0') || /^\.+$/.test(rawName)) {
    throw new WorkspaceDataError(400, 'INVALID_FILE_NAME', `${label}: invalid file name`);
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._ -]*$/.test(rawName)) {
    throw new WorkspaceDataError(400, 'INVALID_FILE_NAME', `${label}: unsupported characters in file name`);
  }
  if (typeof input.dataUrl !== 'string') {
    throw new WorkspaceDataError(400, 'INVALID_UPLOAD', `${label}: missing file data`);
  }
  const match = /^data:[a-z0-9.+/-]+;base64,([A-Za-z0-9+/=\r\n]+)$/i.exec(input.dataUrl.trim());
  if (!match) {
    throw new WorkspaceDataError(400, 'INVALID_UPLOAD', `${label}: expected a base64 data URL`);
  }
  const buffer = Buffer.from(match[1]!.replace(/\s+/g, ''), 'base64');
  if (buffer.length === 0) throw new WorkspaceDataError(400, 'EMPTY_UPLOAD', `${label}: empty upload`);
  if (buffer.length > WORKSPACE_UPLOAD_MAX_BYTES) {
    throw new WorkspaceDataError(413, 'UPLOAD_TOO_LARGE', `${label}: file is larger than 25 MB`);
  }
  return { name: rawName, buffer };
};

const withTempUploadFiles = <T>(files: Array<{ name: string; buffer: Buffer }>, run: (paths: string[]) => T): T => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hwb-upload-'));
  try {
    const paths = files.map((file) => {
      const abs = path.join(dir, file.name);
      writeFileSync(abs, file.buffer);
      return abs;
    });
    return run(paths);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/** Create a new BOM revision for a variant from the workspace UI (tool-logged). */
export const createWorkspaceBomRevision = (
  projectDir: string,
  input: { variant?: unknown; reason?: unknown; from?: unknown; revision?: unknown; since?: unknown },
  options: WorkspaceWriteOptions = {},
): BomRevisionCreateResult => {
  if (!isRecord(input)) throw new WorkspaceDataError(400, 'INVALID_BODY', 'Request body must be an object');
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (!reason) throw new WorkspaceDataError(400, 'INVALID_REASON', '`reason` is required');
  const variant = typeof input.variant === 'string' && input.variant.trim() ? input.variant.trim() : undefined;
  const from = typeof input.from === 'string' && input.from.trim() ? input.from.trim() : undefined;
  const revision = typeof input.revision === 'string' && input.revision.trim() ? input.revision.trim() : undefined;
  const since = typeof input.since === 'string' && input.since.trim() ? input.since.trim() : undefined;
  let result;
  try {
    result = createBomRevision(projectDir, {
      reason,
      ...(variant ? { variant } : {}),
      ...(from ? { from } : {}),
      ...(revision ? { revision } : {}),
      ...(since ? { since } : {}),
    });
  } catch (error) {
    throw new WorkspaceDataError(
      400,
      'BOM_REVISION_CREATE_FAILED',
      error instanceof Error ? error.message : String(error),
    );
  }
  const versionSha = sha256BufferHex(readFileSync(path.join(projectDir, result.versionPath)));
  const currentSha = sha256BufferHex(readFileSync(path.join(projectDir, result.currentPath)));
  appendToolEvent(projectDir, {
    tool: 'hwb bom new-revision',
    by: 'human',
    ...(actorName(options) ? { actor: actorName(options)! } : {}),
    inputs: {
      variant: result.variant,
      from: result.from,
      ...(revision ? { revision } : {}),
      reason,
      source: 'workspace-ui',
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
  return {
    variant: result.variant,
    revision: result.revision,
    from: result.from,
    versionPath: result.versionPath,
    currentPath: result.currentPath,
  };
};

/** Create a new circuit variant (with its own BOM namespace) from the workspace UI (tool-logged). */
export const createWorkspaceVariant = (
  projectDir: string,
  input: {
    id?: unknown;
    name?: unknown;
    from?: unknown;
    copyLayout?: unknown;
    buildMedium?: unknown;
    deskMode?: unknown;
    assembly?: unknown;
  },
  options: WorkspaceWriteOptions = {},
): VariantCreateResult => {
  if (!isRecord(input)) throw new WorkspaceDataError(400, 'INVALID_BODY', 'Request body must be an object');
  const id = typeof input.id === 'string' ? input.id.trim() : '';
  if (!id) throw new WorkspaceDataError(400, 'INVALID_VARIANT_ID', '`id` is required');
  const name = typeof input.name === 'string' && input.name.trim() ? input.name.trim() : undefined;
  const from = typeof input.from === 'string' && input.from.trim() ? input.from.trim() : undefined;
  const buildMedium =
    input.buildMedium === null || input.buildMedium === undefined
      ? input.buildMedium
      : isBuildMedium(input.buildMedium)
        ? input.buildMedium
        : (() => {
            throw new WorkspaceDataError(
              400,
              'INVALID_BUILD_MEDIUM',
              `Invalid buildMedium ${JSON.stringify(input.buildMedium)} (allowed: ${BUILD_MEDIA.join(', ')})`,
            );
          })();
  const deskMode =
    input.deskMode === null || input.deskMode === undefined
      ? input.deskMode
      : isDeskMode(input.deskMode)
        ? input.deskMode
        : (() => {
            throw new WorkspaceDataError(
              400,
              'INVALID_DESK_MODE',
              `Invalid deskMode ${JSON.stringify(input.deskMode)} (allowed: ${DESK_MODES.join(', ')})`,
            );
          })();
  let assembly: ReturnType<typeof normalizeAssemblyConfig> | null | undefined;
  if (input.assembly === null) assembly = null;
  else if (input.assembly !== undefined) {
    if (!isRecord(input.assembly)) {
      throw new WorkspaceDataError(400, 'INVALID_ASSEMBLY', '`assembly` must be an object');
    }
    if (input.assembly.smd !== undefined && !isAssemblySmd(input.assembly.smd)) {
      throw new WorkspaceDataError(
        400,
        'INVALID_ASSEMBLY',
        `Invalid assembly.smd ${JSON.stringify(input.assembly.smd)} (allowed: ${ASSEMBLY_SMD_MODES.join(', ')})`,
      );
    }
    if (
      input.assembly.breakouts !== undefined &&
      (!Array.isArray(input.assembly.breakouts) ||
        !input.assembly.breakouts.every((id) => typeof id === 'string' && id.trim()))
    ) {
      throw new WorkspaceDataError(400, 'INVALID_ASSEMBLY', 'assembly.breakouts must be a list of module ids');
    }
    assembly = normalizeAssemblyConfig(input.assembly);
  }
  let result;
  try {
    result = createProjectVariant(projectDir, {
      id,
      ...(name ? { name } : {}),
      ...(from ? { from } : {}),
      copyLayout: input.copyLayout === true,
      ...(buildMedium !== undefined ? { buildMedium } : {}),
      ...(deskMode !== undefined ? { deskMode } : {}),
      ...(assembly !== undefined ? { assembly } : {}),
    });
  } catch (error) {
    throw new WorkspaceDataError(400, 'VARIANT_CREATE_FAILED', error instanceof Error ? error.message : String(error));
  }
  const yamlSha = sha256BufferHex(readFileSync(path.join(projectDir, result.path)));
  appendToolEvent(projectDir, {
    tool: 'workspace variant new',
    by: 'human',
    ...(actorName(options) ? { actor: actorName(options)! } : {}),
    inputs: {
      variant: result.id,
      name: result.name,
      ...(from ? { from } : {}),
      copy_layout: input.copyLayout === true,
      source: 'workspace-ui',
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
  return result;
};

const setDocValue = (doc: ReturnType<typeof parseDocument>, key: string, value: unknown): void => {
  if (value === undefined) return;
  if (value === null) doc.delete(key);
  else doc.set(key, value);
};

const setNested = (doc: ReturnType<typeof parseDocument>, parent: string, key: string, value: unknown): void => {
  if (value === undefined) return;
  if (value === null) {
    try {
      doc.deleteIn([parent, key]);
    } catch {
      /* key/path absent */
    }
  } else {
    doc.setIn([parent, key], value);
  }
  const existing = doc.get(parent);
  if (
    existing &&
    typeof existing === 'object' &&
    'items' in existing &&
    Array.isArray((existing as { items: unknown[] }).items) &&
    (existing as { items: unknown[] }).items.length === 0
  ) {
    doc.delete(parent);
  }
};

/** Update project/variant build configuration (hwb.yaml + circuits/<id>.yaml) from the workspace. */
export const updateWorkspaceProjectConfig = (
  projectDir: string,
  input: unknown,
  options: WorkspaceWriteOptions = {},
): { project: Record<string, unknown>; variant: string | null; changed: string[] } => {
  if (!isRecord(input)) throw new WorkspaceDataError(400, 'INVALID_BODY', 'Request body must be an object');
  const projectInput = isRecord(input.project) ? input.project : null;
  const variantInput = isRecord(input.variant) ? input.variant : null;
  const changed: string[] = [];
  const artifacts: Array<{ path: string; sha256: string }> = [];
  let touchedVariant: string | null = null;

  if (projectInput) {
    const manifestPath = path.join(projectDir, 'hwb.yaml');
    const doc = parseDocument(readFileSync(manifestPath, 'utf8'));
    if (projectInput.buildMedium !== undefined) {
      if (projectInput.buildMedium !== null && !isBuildMedium(projectInput.buildMedium)) {
        throw new WorkspaceDataError(400, 'INVALID_BUILD_MEDIUM', 'buildMedium must be breadboard | perfboard | pcb');
      }
      setDocValue(doc, 'build_medium', projectInput.buildMedium);
      changed.push('project.build_medium');
    }
    if (projectInput.deskMode !== undefined) {
      if (projectInput.deskMode !== null && !isDeskMode(projectInput.deskMode)) {
        throw new WorkspaceDataError(400, 'INVALID_DESK_MODE', 'deskMode must be auto | skip');
      }
      setDocValue(doc, 'desk', projectInput.deskMode);
      changed.push('project.desk');
    }
    if (projectInput.assembly !== undefined) {
      if (projectInput.assembly === null) {
        setDocValue(doc, 'assembly', null);
      } else {
        if (!isRecord(projectInput.assembly)) {
          throw new WorkspaceDataError(400, 'INVALID_ASSEMBLY', 'assembly must be an object');
        }
        if (projectInput.assembly.smd !== undefined && !isAssemblySmd(projectInput.assembly.smd)) {
          throw new WorkspaceDataError(400, 'INVALID_ASSEMBLY', 'assembly.smd must be direct | breakout | mixed');
        }
        if (
          projectInput.assembly.breakouts !== undefined &&
          (!Array.isArray(projectInput.assembly.breakouts) ||
            !projectInput.assembly.breakouts.every((id) => typeof id === 'string' && id.trim()))
        ) {
          throw new WorkspaceDataError(400, 'INVALID_ASSEMBLY', 'assembly.breakouts must be a list of module ids');
        }
        const normalized = normalizeAssemblyConfig(projectInput.assembly);
        setDocValue(doc, 'assembly', Object.keys(normalized).length > 0 ? normalized : null);
      }
      changed.push('project.assembly');
    }
    if (changed.some((item) => item.startsWith('project.'))) {
      atomicWriteFile(manifestPath, doc.toString());
      artifacts.push({ path: 'hwb.yaml', sha256: sha256BufferHex(readFileSync(manifestPath)) });
    }
  }

  if (variantInput) {
    const id = typeof variantInput.id === 'string' ? variantInput.id.trim() : '';
    if (!id) throw new WorkspaceDataError(400, 'INVALID_VARIANT_ID', '`variant.id` is required');
    if (!/^[\w.-]+$/.test(id)) throw new WorkspaceDataError(400, 'INVALID_VARIANT_ID', 'Invalid variant id');
    let circuitPath: string | null = null;
    for (const ext of ['yaml', 'yml']) {
      const candidate = path.join(projectDir, 'circuits', `${id}.${ext}`);
      if (existsSync(candidate)) {
        circuitPath = candidate;
        break;
      }
    }
    if (!circuitPath) throw new WorkspaceDataError(404, 'VARIANT_NOT_FOUND', `No circuit variant ${id}`);
    const doc = parseDocument(readFileSync(circuitPath, 'utf8'));
    if (variantInput.buildMedium !== undefined) {
      if (variantInput.buildMedium !== null && !isBuildMedium(variantInput.buildMedium)) {
        throw new WorkspaceDataError(400, 'INVALID_BUILD_MEDIUM', 'buildMedium must be breadboard | perfboard | pcb');
      }
      setNested(doc, 'meta', 'build_medium', variantInput.buildMedium);
      changed.push(`variant.${id}.build_medium`);
    }
    if (variantInput.deskMode !== undefined) {
      if (variantInput.deskMode !== null && !isDeskMode(variantInput.deskMode)) {
        throw new WorkspaceDataError(400, 'INVALID_DESK_MODE', 'deskMode must be auto | skip');
      }
      if (variantInput.deskMode === null) {
        setNested(doc, 'meta', 'layout', null);
        setNested(doc, 'meta', 'desk', null);
      } else if (variantInput.deskMode === 'skip') {
        setNested(doc, 'meta', 'layout', 'netlist');
        const meta = doc.get('meta');
        if (meta && typeof meta === 'object' && 'get' in meta) {
          const desk = (meta as { get: (k: string) => unknown }).get('desk');
          if (typeof desk === 'string') setNested(doc, 'meta', 'desk', null);
        }
      } else {
        const meta = doc.get('meta');
        const layout =
          meta && typeof meta === 'object' && 'get' in meta
            ? (meta as { get: (key: string) => unknown }).get('layout')
            : undefined;
        if (layout === 'desk') {
          // Keep the desk-pinned layout marker; only clear a desk skip alias.
          const deskNode =
            meta && typeof meta === 'object' && 'get' in meta
              ? (meta as { get: (key: string) => unknown }).get('desk')
              : undefined;
          if (typeof deskNode === 'string') setNested(doc, 'meta', 'desk', null);
        } else {
          setNested(doc, 'meta', 'layout', null);
          setNested(doc, 'meta', 'desk', 'auto');
        }
      }
      changed.push(`variant.${id}.desk`);
    }
    if (variantInput.assembly !== undefined) {
      if (variantInput.assembly === null) {
        setNested(doc, 'meta', 'assembly', null);
      } else {
        if (!isRecord(variantInput.assembly)) {
          throw new WorkspaceDataError(400, 'INVALID_ASSEMBLY', 'assembly must be an object');
        }
        if (variantInput.assembly.smd !== undefined && !isAssemblySmd(variantInput.assembly.smd)) {
          throw new WorkspaceDataError(400, 'INVALID_ASSEMBLY', 'assembly.smd must be direct | breakout | mixed');
        }
        if (
          variantInput.assembly.breakouts !== undefined &&
          (!Array.isArray(variantInput.assembly.breakouts) ||
            !variantInput.assembly.breakouts.every((entry) => typeof entry === 'string' && entry.trim()))
        ) {
          throw new WorkspaceDataError(400, 'INVALID_ASSEMBLY', 'assembly.breakouts must be a list of module ids');
        }
        const normalized = normalizeAssemblyConfig(variantInput.assembly);
        setNested(doc, 'meta', 'assembly', Object.keys(normalized).length > 0 ? normalized : null);
      }
      changed.push(`variant.${id}.assembly`);
    }
    atomicWriteFile(circuitPath, doc.toString());
    const rel = path.relative(projectDir, circuitPath).split(path.sep).join('/');
    artifacts.push({ path: rel, sha256: sha256BufferHex(readFileSync(circuitPath)) });
    touchedVariant = id;
  }

  if (artifacts.length > 0) {
    appendToolEvent(projectDir, {
      tool: 'workspace project config',
      by: 'human',
      ...(actorName(options) ? { actor: actorName(options)! } : {}),
      inputs: { ...(projectInput ?? {}), ...(variantInput ? { variant: variantInput } : {}), source: 'workspace-ui' },
      outputs: { artifacts, changed },
      exit: 0,
    });
  }
  const manifest = parseDocument(readFileSync(path.join(projectDir, 'hwb.yaml'), 'utf8')).toJS() as Record<
    string,
    unknown
  >;
  return { project: manifest, variant: touchedVariant, changed };
};

/** Export a BOM revision to an immutable vendor CSV from the workspace UI (tool-logged). */
export const exportWorkspaceBom = (
  projectDir: string,
  input: { vendor?: unknown; revision?: unknown; variant?: unknown },
  options: WorkspaceWriteOptions = {},
): BomExportResultView => {
  if (!isRecord(input)) throw new WorkspaceDataError(400, 'INVALID_BODY', 'Request body must be an object');
  const vendor = typeof input.vendor === 'string' ? input.vendor.trim().toLowerCase() : '';
  if (vendor !== 'digikey' && vendor !== 'jlcpcb') {
    throw new WorkspaceDataError(400, 'INVALID_VENDOR', '`vendor` must be digikey or jlcpcb');
  }
  const revision = typeof input.revision === 'string' && input.revision.trim() ? input.revision.trim() : undefined;
  const variant = typeof input.variant === 'string' && input.variant.trim() ? input.variant.trim() : undefined;
  let result;
  try {
    result = exportBom(projectDir, { vendor, ...(variant ? { variant } : {}), ...(revision ? { revision } : {}) });
  } catch (error) {
    throw new WorkspaceDataError(400, 'BOM_EXPORT_FAILED', error instanceof Error ? error.message : String(error));
  }
  appendToolEvent(projectDir, {
    tool: 'hwb bom export',
    by: 'human',
    ...(actorName(options) ? { actor: actorName(options)! } : {}),
    inputs: { vendor, variant: result.variant, revision: result.revision, source: 'workspace-ui' },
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
  return {
    vendor: result.vendor,
    variant: result.variant,
    revision: result.revision,
    artifact: result.artifact,
    sha256: result.sha256,
    rows: result.rows,
    format: result.format,
  };
};

/** Import an uploaded supplier BOM/SBOM CSV or JSON as a new revision (tool-logged). */
export const importWorkspaceBom = (
  projectDir: string,
  input: { fileName?: unknown; dataUrl?: unknown; reason?: unknown; revision?: unknown; variant?: unknown },
  options: WorkspaceWriteOptions = {},
): BomImportUploadResult => {
  if (!isRecord(input)) throw new WorkspaceDataError(400, 'INVALID_BODY', 'Request body must be an object');
  const file = decodeWorkspaceUpload({ name: input.fileName, dataUrl: input.dataUrl }, 'BOM import');
  if (!/\.(csv|tsv|json)$/i.test(file.name)) {
    throw new WorkspaceDataError(400, 'INVALID_FILE_TYPE', 'BOM import expects a .csv, .tsv or .json file');
  }
  const reason =
    typeof input.reason === 'string' && input.reason.trim() ? input.reason.trim() : `Imported ${file.name}`;
  const revision = typeof input.revision === 'string' && input.revision.trim() ? input.revision.trim() : undefined;
  const variant = typeof input.variant === 'string' && input.variant.trim() ? input.variant.trim() : undefined;
  return withTempUploadFiles([file], ([tmpPath]) => {
    let result;
    try {
      result = importBom(projectDir, {
        file: tmpPath!,
        reason,
        ...(variant ? { variant } : {}),
        ...(revision ? { revision } : {}),
      });
    } catch (error) {
      throw new WorkspaceDataError(400, 'BOM_IMPORT_FAILED', error instanceof Error ? error.message : String(error));
    }
    if (result.versionPath !== null && result.currentPath !== null) {
      const versionSha = sha256BufferHex(readFileSync(path.join(projectDir, result.versionPath)));
      const currentSha = sha256BufferHex(readFileSync(path.join(projectDir, result.currentPath)));
      appendToolEvent(projectDir, {
        tool: 'hwb bom import',
        by: 'human',
        ...(actorName(options) ? { actor: actorName(options)! } : {}),
        inputs: {
          file: file.name,
          reason,
          ...(variant ? { variant } : {}),
          ...(revision ? { revision } : {}),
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
    return {
      variant: result.variant,
      revision: result.revision,
      versionPath: result.versionPath,
      currentPath: result.currentPath,
      items: result.items.length,
      warnings: result.warnings.map((warning) => ({
        code: warning.code,
        severity: warning.severity,
        ...(warning.row !== undefined ? { row: warning.row } : {}),
        ...(warning.ref !== undefined ? { ref: warning.ref } : {}),
        message: warning.message,
      })),
      source: file.name,
      dryRun: result.dryRun,
    };
  });
};

/** Attach uploaded order files (PDF/CSV/invoice) to a BOM revision (tool-logged). */
export const attachWorkspaceOrder = (
  projectDir: string,
  input: {
    files?: unknown;
    vendor?: unknown;
    bomRevision?: unknown;
    variant?: unknown;
    kind?: unknown;
    orderId?: unknown;
    placed?: unknown;
    note?: unknown;
  },
  options: WorkspaceWriteOptions = {},
): OrderAttachUploadResult => {
  if (!isRecord(input)) throw new WorkspaceDataError(400, 'INVALID_BODY', 'Request body must be an object');
  if (!Array.isArray(input.files) || input.files.length === 0) {
    throw new WorkspaceDataError(400, 'MISSING_FILES', 'Upload at least one order file');
  }
  const files = input.files.map((entry, index) =>
    decodeWorkspaceUpload(isRecord(entry) ? entry : {}, `Order file #${index + 1}`),
  );
  const vendor = typeof input.vendor === 'string' ? input.vendor.trim() : '';
  if (!vendor) throw new WorkspaceDataError(400, 'INVALID_VENDOR', '`vendor` is required');
  const bomRevision = typeof input.bomRevision === 'string' ? input.bomRevision.trim() : '';
  if (!bomRevision) throw new WorkspaceDataError(400, 'INVALID_REVISION', '`bomRevision` is required');
  const variant = typeof input.variant === 'string' && input.variant.trim() ? input.variant.trim() : undefined;
  const kindRaw = typeof input.kind === 'string' && input.kind.trim() ? input.kind.trim() : 'parts';
  if (kindRaw !== 'parts' && kindRaw !== 'pcb-fab') {
    throw new WorkspaceDataError(400, 'INVALID_KIND', '`kind` must be parts or pcb-fab');
  }
  const orderId = typeof input.orderId === 'string' && input.orderId.trim() ? input.orderId.trim() : undefined;
  const placed = typeof input.placed === 'string' && input.placed.trim() ? input.placed.trim() : undefined;
  const note = typeof input.note === 'string' && input.note.trim() ? input.note.trim() : undefined;
  return withTempUploadFiles(files, (paths) => {
    let result;
    try {
      result = attachOrder(projectDir, {
        files: paths,
        vendor,
        bomRevision,
        ...(variant ? { variant } : {}),
        kind: kindRaw,
        ...(orderId ? { orderId } : {}),
        ...(placed ? { placed } : {}),
        ...(note ? { note } : {}),
      });
    } catch (error) {
      throw new WorkspaceDataError(400, 'ORDER_ATTACH_FAILED', error instanceof Error ? error.message : String(error));
    }
    const indexSha = sha256BufferHex(readFileSync(path.join(projectDir, result.indexPath)));
    const artifacts = [
      { path: result.indexPath, sha256: indexSha },
      ...result.files.map((file) => ({
        path: file.path,
        sha256: sha256BufferHex(readFileSync(path.join(projectDir, file.path))),
      })),
    ];
    appendToolEvent(projectDir, {
      tool: 'hwb order attach',
      by: 'human',
      ...(actorName(options) ? { actor: actorName(options)! } : {}),
      inputs: {
        vendor: result.orderId ? vendor : vendor,
        variant: result.variant ?? variant,
        bom_revision: bomRevision,
        kind: kindRaw,
        order_id: result.orderId,
        ...(placed ? { placed } : {}),
        ...(note ? { note } : {}),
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
    return {
      variant: result.variant ?? variant ?? null,
      orderId: result.orderId,
      orderDir: result.orderDir,
      indexPath: result.indexPath,
      files: result.files,
      mappingStatus: result.mappingStatus,
      lines: result.lines,
      warnings: result.warnings,
    };
  });
};

/** Write a spec markdown file (human channel) + append a validate-compatible `doc.edit` event. */
export const editSpecDoc = (
  projectDir: string,
  input: DocEditRequest,
  options: WorkspaceWriteOptions = {},
): SpecDocView => {
  if (!isRecord(input) || typeof input.content !== 'string') {
    throw new WorkspaceDataError(400, 'INVALID_BODY', '`content` must be a string');
  }
  const rel = normalizeSpecPath(input.path);
  const abs = safeProjectPath(projectDir, rel);
  const locks = readDocLocks(projectDir);
  if (locks[rel]?.locked === true) {
    throw new WorkspaceDataError(409, 'DOC_FROZEN', `Document is frozen by a human lock: ${rel}`);
  }
  const now = options.now ?? new Date().toISOString();
  const summary = isNonEmptyString(input.summary) ? input.summary.trim() : undefined;
  atomicWriteFile(abs, input.content);
  appendJsonlRecord(path.join(projectDir, 'events/session.jsonl'), {
    ts: now,
    kind: 'doc.edit',
    scene: 1,
    by: 'human',
    ...(actorName(options) ? { actor: actorName(options)! } : {}),
    body: summary ?? `Edited ${rel}`,
    path: rel,
    ...(summary ? { summary } : {}),
  });
  const stat = statFile(abs);
  const lock = locks[rel] ?? null;
  return {
    path: rel,
    title: extractMarkdownTitle(input.content, rel),
    content: input.content,
    updatedAt: stat.updatedAt ?? now,
    edited: true,
    locked: lock?.locked === true,
    lock,
  };
};

/** Append a human comment to `events/comments.jsonl` for an existing project doc. */
export const addDocComment = (
  projectDir: string,
  input: { doc: string; body: string; quote?: string; parent?: string; images?: string[] },
  options: WorkspaceWriteOptions & { id?: string } = {},
): DocComment => {
  if (!isRecord(input) || !isNonEmptyString(input.doc)) {
    throw new WorkspaceDataError(400, 'INVALID_BODY', '`doc` is required');
  }
  if (!isNonEmptyString(input.body)) {
    throw new WorkspaceDataError(400, 'INVALID_BODY', '`body` is required');
  }
  const rel = normalizeRelPath(input.doc);
  let abs: string;
  try {
    abs = resolveProjectPath(projectDir, rel, 'read');
  } catch (error) {
    throw new WorkspaceDataError(400, 'INVALID_PATH', error instanceof Error ? error.message : String(error));
  }
  if (!existsSync(abs)) {
    throw new WorkspaceDataError(404, 'DOC_NOT_FOUND', `Document not found: ${rel}`);
  }
  const images = normalizeImagePaths(projectDir, input.images);
  const comment: DocComment = {
    id: options.id ?? randomUUID(),
    ts: options.now ?? new Date().toISOString(),
    by: 'human',
    ...(actorName(options) ? { actor: actorName(options)! } : {}),
    doc: rel,
    body: input.body.trim(),
  };
  if (isNonEmptyString(input.quote)) comment.quote = input.quote;
  if (isNonEmptyString(input.parent)) comment.parent = input.parent.trim();
  if (images && images.length > 0) comment.images = images;
  appendJsonlRecord(path.join(projectDir, 'events/comments.jsonl'), {
    id: comment.id,
    ts: comment.ts,
    by: comment.by,
    ...(comment.actor !== undefined ? { actor: comment.actor } : {}),
    doc: comment.doc,
    ...(comment.quote !== undefined ? { quote: comment.quote } : {}),
    body: comment.body,
    ...(comment.parent !== undefined ? { parent: comment.parent } : {}),
    ...(comment.images !== undefined ? { images: comment.images } : {}),
  });
  return comment;
};

/** Write `doc-locks.json` atomically (logical doc freeze; distinct from physical `locks/*.yaml`). */
export const setDocLock = (
  projectDir: string,
  relInput: string,
  input: DocLockRequest,
  options: WorkspaceWriteOptions = {},
): { lock: DocLock; docLocks: Record<string, DocLock> } => {
  if (!isRecord(input) || typeof input.locked !== 'boolean') {
    throw new WorkspaceDataError(400, 'INVALID_BODY', '`locked` must be a boolean');
  }
  const rel = normalizeRelPath(relInput);
  let abs: string;
  try {
    abs = resolveProjectPath(projectDir, rel, 'read');
  } catch (error) {
    throw new WorkspaceDataError(400, 'INVALID_PATH', error instanceof Error ? error.message : String(error));
  }
  if (!existsSync(abs)) {
    throw new WorkspaceDataError(404, 'DOC_NOT_FOUND', `Document not found: ${rel}`);
  }
  const locks = readDocLocksStrict(projectDir);
  const lock: DocLock = {
    locked: input.locked,
    by: 'human',
    ...(actorName(options) ? { actor: actorName(options)! } : {}),
    at: options.now ?? new Date().toISOString(),
  };
  if (isNonEmptyString(input.note)) lock.note = input.note.trim();
  locks[rel] = lock;
  writeDocLocks(projectDir, locks);
  return { lock, docLocks: readDocLocks(projectDir) };
};

/** Append a human decision to `decisions/log.jsonl` (validate-compatible shape). */
export const appendDecision = (
  projectDir: string,
  input: {
    topic: string;
    decision: string;
    rejected?: string[];
    refs?: string[];
    scene?: number;
    supersedes?: string;
    note?: string;
  },
  options: WorkspaceWriteOptions & { scene?: number } = {},
): DecisionEntry => {
  if (!isRecord(input) || !isNonEmptyString(input.topic) || !isNonEmptyString(input.decision)) {
    throw new WorkspaceDataError(400, 'INVALID_BODY', '`topic` and `decision` are required');
  }
  const scene = options.scene ?? input.scene ?? 1;
  if (typeof scene !== 'number' || !Number.isInteger(scene) || scene < 1 || scene > 7) {
    throw new WorkspaceDataError(400, 'INVALID_SCENE', '`scene` must be an integer 1..7');
  }
  const stringArray = (value: unknown, key: string): string[] | undefined => {
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
      throw new WorkspaceDataError(400, 'INVALID_BODY', `\`${key}\` must be an array of strings`);
    }
    return value.map((item) => item.trim()).filter(Boolean);
  };
  const rejected = stringArray(input.rejected, 'rejected');
  const refs = stringArray(input.refs, 'refs');
  const decision: DecisionEntry = {
    ts: options.now ?? new Date().toISOString(),
    kind: 'decision',
    scene,
    by: 'human',
    ...(actorName(options) ? { actor: actorName(options)! } : {}),
    topic: input.topic.trim(),
    decision: input.decision.trim(),
  };
  if (rejected && rejected.length > 0) decision.rejected = rejected;
  if (refs && refs.length > 0) decision.refs = refs;
  if (isNonEmptyString(input.supersedes)) decision.supersedes = input.supersedes.trim();
  if (isNonEmptyString(input.note)) decision.note = input.note.trim();
  appendJsonlRecord(path.join(projectDir, 'decisions/log.jsonl'), decision);
  return decision;
};

/** Append a human bench result to `events/bench.jsonl` (scenario/probes-aware, validation-compatible). */
export const appendWorkspaceBenchEvent = (
  projectDir: string,
  input: WorkspaceBenchEventInput,
  options: WorkspaceWriteOptions = {},
): Record<string, unknown> => {
  if (!isRecord(input)) {
    throw new WorkspaceDataError(400, 'INVALID_BODY', 'Request body must be an object');
  }
  const rawStep = input.step;
  const validStep =
    (typeof rawStep === 'number' && Number.isFinite(rawStep) && Number.isInteger(rawStep)) || isNonEmptyString(rawStep);
  if (!validStep) {
    throw new WorkspaceDataError(400, 'INVALID_BODY', '`step` must be an integer or non-empty string');
  }
  const result = input.result;
  if (result !== 'pass' && result !== 'fail' && result !== 'skip') {
    throw new WorkspaceDataError(400, 'INVALID_BODY', '`result` must be pass | fail | skip');
  }
  const record: Record<string, unknown> = {
    ts: options.now ?? new Date().toISOString(),
    kind: 'bench.step',
    scene: 5,
    by: 'human',
    ...(actorName(options) ? { actor: actorName(options)! } : {}),
    step: typeof rawStep === 'string' ? rawStep.trim() : rawStep,
    result,
  };
  if (input.scenario !== undefined) {
    if (!isNonEmptyString(input.scenario)) {
      throw new WorkspaceDataError(400, 'INVALID_BODY', '`scenario` must be a non-empty string');
    }
    record.scenario = input.scenario.trim();
  }
  if (input.measurement !== undefined) {
    if (!isRecord(input.measurement)) {
      throw new WorkspaceDataError(400, 'INVALID_BODY', '`measurement` must be an object');
    }
    record.measurement = input.measurement;
  }
  if (input.probes !== undefined) {
    if (!isRecord(input.probes) && !Array.isArray(input.probes)) {
      throw new WorkspaceDataError(400, 'INVALID_BODY', '`probes` must be an object or array');
    }
    record.probes = input.probes;
  }
  if (input.note !== undefined) {
    if (typeof input.note !== 'string') {
      throw new WorkspaceDataError(400, 'INVALID_BODY', '`note` must be a string');
    }
    if (input.note.trim()) record.note = input.note.trim();
  }
  if (input.selection !== undefined) {
    if (!Array.isArray(input.selection) || input.selection.some((item) => typeof item !== 'string')) {
      throw new WorkspaceDataError(400, 'INVALID_BODY', '`selection` must be an array of strings');
    }
    const selection = input.selection.map((item) => item.trim()).filter(Boolean);
    if (selection.length > 0) record.selection = selection;
  }
  if (input.images !== undefined) {
    const images = normalizeImagePaths(projectDir, input.images);
    if (images && images.length > 0) record.images = images;
  }
  appendJsonlRecord(path.join(projectDir, 'events/bench.jsonl'), record);
  return record;
};

/** Save an uploaded raster image under assets/notes/<sha256-16>.<ext> (content-addressed). */
export const saveWorkspaceAsset = (
  projectDir: string,
  projectId: string,
  input: { dataUrl?: unknown },
): WorkspaceAsset => {
  if (!isRecord(input) || typeof input.dataUrl !== 'string') {
    throw new WorkspaceDataError(400, 'INVALID_BODY', '`dataUrl` must be a base64 image data URL');
  }
  const match = /^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=\r\n]+)$/i.exec(input.dataUrl.trim());
  if (!match) {
    throw new WorkspaceDataError(
      400,
      'INVALID_IMAGE',
      'Only PNG, JPEG, WebP or GIF image data URLs are accepted (no SVG or HTML uploads)',
    );
  }
  const base64 = match[2]!.replace(/\s+/g, '');
  if (base64.length > Math.ceil(WORKSPACE_IMAGE_MAX_BYTES / 3) * 4 + 16) {
    throw new WorkspaceDataError(413, 'IMAGE_TOO_LARGE', 'Image is larger than the 10 MB limit');
  }
  const buffer = Buffer.from(base64, 'base64');
  if (buffer.length === 0) {
    throw new WorkspaceDataError(400, 'INVALID_IMAGE', 'Empty image upload');
  }
  if (buffer.length > WORKSPACE_IMAGE_MAX_BYTES) {
    throw new WorkspaceDataError(413, 'IMAGE_TOO_LARGE', 'Image is larger than the 10 MB limit');
  }
  const type = sniffImageType(buffer);
  if (!type) {
    throw new WorkspaceDataError(400, 'INVALID_IMAGE', 'Uploaded bytes are not a PNG, JPEG, WebP or GIF image');
  }
  const sha256 = createHash('sha256').update(buffer).digest('hex');
  const rel = `assets/notes/${sha256.slice(0, 16)}.${type.ext}`;
  const abs = safeProjectPath(projectDir, rel);
  if (!existsSync(abs)) {
    atomicWriteFile(abs, buffer);
  }
  return {
    path: rel,
    url: workspaceContentUrl(projectId, rel),
    sha256,
    bytes: buffer.length,
    contentType: type.contentType,
  };
};

/** Read the project notebook at notes/notes.md (missing file reads as empty). */
export const readWorkspaceNotes = (projectDir: string): ProjectNotes => {
  const abs = safeProjectPath(projectDir, WORKSPACE_NOTES_PATH);
  const content = readCachedText(abs);
  const stat = statFile(abs);
  return {
    path: WORKSPACE_NOTES_PATH,
    content: content ?? '',
    exists: content !== null,
    updatedAt: stat.updatedAt,
  };
};

/** Write notes/notes.md atomically + append a validate-compatible `doc.edit` session event. */
export const writeWorkspaceNotes = (
  projectDir: string,
  input: NotesEditRequest,
  options: WorkspaceWriteOptions = {},
): ProjectNotes => {
  if (!isRecord(input) || typeof input.content !== 'string') {
    throw new WorkspaceDataError(400, 'INVALID_BODY', '`content` must be a string');
  }
  if (input.content.length > WORKSPACE_NOTES_MAX_CHARS) {
    throw new WorkspaceDataError(413, 'NOTES_TOO_LARGE', 'Notes are larger than the 1,000,000 character limit');
  }
  const abs = safeProjectPath(projectDir, WORKSPACE_NOTES_PATH);
  const previous = readCachedText(abs);
  if (previous === input.content) return readWorkspaceNotes(projectDir);
  const now = options.now ?? new Date().toISOString();
  const summary = isNonEmptyString(input.summary) ? input.summary.trim() : undefined;
  atomicWriteFile(abs, input.content);
  appendJsonlRecord(path.join(projectDir, 'events/session.jsonl'), {
    ts: now,
    kind: 'doc.edit',
    scene: 1,
    by: 'human',
    ...(actorName(options) ? { actor: actorName(options)! } : {}),
    body: summary ?? `Edited ${WORKSPACE_NOTES_PATH}`,
    path: WORKSPACE_NOTES_PATH,
    ...(summary ? { summary } : {}),
  });
  return readWorkspaceNotes(projectDir);
};

/** Draw the variant schematic from its YAML netlist and save a vector PDF under reports/schematic/. */
export const emitWorkspaceSchematic = (
  project: ProjectSummary,
  input: unknown,
  options: WorkspaceWriteOptions = {},
): SchematicEmitResult => {
  if (!isRecord(input)) throw new WorkspaceDataError(400, 'INVALID_BODY', 'Request body must be an object');
  const requested = typeof input.variantId === 'string' ? input.variantId.trim() : '';
  const variant = requested ? project.variants.find((entry) => entry.id === requested) : project.variants[0];
  if (!variant) {
    throw new WorkspaceDataError(
      404,
      'NO_VARIANT',
      requested
        ? `No circuit variant \`${requested}\` in project ${project.id}`
        : `No circuit variant in circuits/ for project ${project.id}`,
    );
  }
  const source = variant.path;
  const sourceAbs = path.resolve(project.dir, source);
  if (!isContainedPath(project.dir, sourceAbs) || !existsSync(sourceAbs)) {
    throw new WorkspaceDataError(404, 'SOURCE_NOT_FOUND', `Source netlist not found: ${source}`);
  }
  const yamlText = readFileSync(sourceAbs, 'utf8');
  let doc: ReturnType<typeof compileFromYaml>['doc'];
  try {
    const buildConfig = readBuildConfigView(project.dir, variant.id);
    doc = compileFromYaml(yamlText, {
      buildMedium: buildConfig.project.buildMedium,
      deskMode: buildConfig.project.deskMode,
      assembly: buildConfig.project.assembly,
    }).doc;
  } catch (error) {
    throw new WorkspaceDataError(
      400,
      'SCHEMATIC_COMPILE_FAILED',
      `Could not compile ${source}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const partIds = new Set(doc.parts.map((part) => part.id));
  const refOf = (id: string): string => (partIds.has(id) ? partRef(doc, id) : supplyRef(doc, id));
  const rawName =
    typeof (doc as unknown as { name?: unknown }).name === 'string'
      ? (doc as unknown as { name: string }).name.trim()
      : '';
  const title = rawName || `${project.name} — ${variant.id}`;
  const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  let schematic: Schematic;
  let pdf: Uint8Array;
  try {
    schematic = drawSchematic(doc, { refOf, title, date });
    pdf = schematicPdf(schematic, title);
  } catch (error) {
    throw new WorkspaceDataError(
      400,
      'SCHEMATIC_DRAW_FAILED',
      `Could not draw schematic from ${source}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const safeVariant = variant.id.replace(/[^A-Za-z0-9._-]+/g, '-') || 'schematic';
  const artifact = `reports/schematic/${safeVariant}-schematic.pdf`;
  const artifactAbs = safeProjectPath(project.dir, artifact);
  mkdirSync(path.dirname(artifactAbs), { recursive: true });
  writeFileSync(artifactAbs, pdf);
  const sha256 = createHash('sha256').update(pdf).digest('hex');
  const emittedAt = new Date().toISOString();
  const symbols = schematic.sheets.reduce((count, sheet) => count + sheet.parts.length, 0);
  appendToolEvent(project.dir, {
    tool: 'workspace schematic emit',
    by: 'human',
    ...(actorName(options) ? { actor: actorName(options)! } : {}),
    inputs: { variant: variant.id, source, format: 'pdf', from: 'workspace-ui' },
    outputs: {
      artifact,
      sha256,
      sheets: schematic.sheets.length,
      symbols,
      nets: schematic.nets.length,
    },
    exit: 0,
  });
  return {
    variantId: variant.id,
    source,
    artifact,
    url: workspaceContentUrl(project.id, artifact),
    sha256,
    bytes: pdf.byteLength,
    emittedAt,
    title,
    sheets: schematic.sheets.length,
    symbols,
    nets: schematic.nets.length,
  };
};
