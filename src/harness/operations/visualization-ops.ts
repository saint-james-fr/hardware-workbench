import { z } from 'zod';
import { appendToolEvent } from '../tool-log.ts';
import { syncVisualizationExports, visualizationStatus } from '../visualization.ts';
import { defineOperation, makeOutcome, resolveProjectDir } from './common.ts';
import { READ_ONLY, WRITE } from './types.ts';

export const visualizationOperations = [
  defineOperation({
    name: 'hwb_visualization_status',
    cliToolName: 'hwb visualization status',
    description:
      'Report visualization adapter configuration, free Blender/Cycles prerequisite detection, manifest and rendered-output hashes (read-only)',
    inputSchema: z.object({
      projectDir: z.string(),
      variant: z.string().optional(),
      smoke: z.boolean().optional().describe('Run a tiny headless Blender import smoke check (slower)'),
      json: z.boolean().optional(),
    }),
    annotations: READ_ONLY,
    mcpDefaultJson: true,
    run: ({ projectDir, variant, smoke, json }, ctx) => {
      const result = visualizationStatus(resolveProjectDir(ctx, projectDir), {
        ...(variant !== undefined ? { variant } : {}),
        ...(smoke === true ? { smoke: true } : {}),
      });
      const ok = result.status === 'ready' || result.status === 'draft';
      const lines = [
        ...(result.variant ? [`Variant: ${result.variant}`] : []),
        `Adapter: ${result.adapter}`,
        `Status: ${result.status} — ${result.message}`,
        `Blender: ${result.blender.found ? `${result.blender.version ?? '(version unknown)'} at ${result.blender.executable} (${result.blender.source ?? 'detected'})` : 'not found'}`,
        ...(result.blender.headlessSmoke
          ? [
              `Headless smoke: ${result.blender.headlessSmoke.ok ? 'ok' : `FAILED (${result.blender.headlessSmoke.error ?? 'unknown'})`}`,
            ]
          : []),
        `Project: ${result.projectDir ?? '(missing)'}`,
        `Manifest: ${result.manifestPath} (${result.manifestExists ? 'present' : 'missing'})`,
        `Renders: ${result.renders}${result.renderKinds.length > 0 ? ` [${result.renderKinds.join(', ')}]` : ''}${result.revision ? ` rev=${result.revision}` : ''}`,
        ...result.findings.map(
          (finding) => `  ${finding.severity.toUpperCase()} [${finding.code}] ${finding.ref}: ${finding.message}`,
        ),
        'Pre-requirements: free Blender (brew install --cask blender or blender.org), headless Cycles CPU-safe; see docs/workbench/agent-setup.md and docs/conventions/visualization.md.',
      ];
      return makeOutcome({
        ok: ok || result.status === 'unconfigured',
        isError: result.status === 'invalid' || result.status === 'missing-blender',
        exitCode: result.status === 'invalid' || result.status === 'missing-blender' ? 1 : 0,
        data: result,
        jsonValue: result,
        text: json === true ? JSON.stringify(result, null, 2) : lines.join('\n'),
      });
    },
  }),
  defineOperation({
    name: 'hwb_visualization_sync',
    cliToolName: 'hwb visualization sync',
    description:
      'Copy rendered images/videos into visualization/versions/... and append hashed export rows to visualization/manifest.yaml',
    inputSchema: z.object({
      projectDir: z.string(),
      revision: z.string(),
      files: z.array(z.object({ src: z.string(), kind: z.string(), destName: z.string().optional() })),
      variant: z.string().optional(),
      dryRun: z.boolean().optional(),
      json: z.boolean().optional(),
    }),
    annotations: WRITE,
    run: ({ projectDir, revision, files, variant, dryRun, json }, ctx) => {
      const dir = resolveProjectDir(ctx, projectDir);
      const result = syncVisualizationExports(dir, {
        revision,
        files,
        ...(variant !== undefined ? { variant } : {}),
        dryRun: dryRun === true,
      });
      if (dryRun !== true) {
        const primary = result.files[0];
        appendToolEvent(dir, {
          tool: ctx.toolLogName,
          inputs: {
            revision,
            files: files.map((file) => file.src),
            kinds: files.map((file) => file.kind),
            ...(variant !== undefined ? { variant } : {}),
          },
          outputs: {
            artifact: primary?.path ?? result.versionDir,
            ...(primary ? { sha256: primary.sha256 } : {}),
            artifacts: result.files.map((file) => ({ path: file.path, sha256: file.sha256 })),
            version_dir: result.versionDir,
            variant: result.variant,
            unchanged: result.unchanged,
          },
          exit: 0,
          note: `manifest ${result.manifestPath}`,
        });
      }
      const lines = [
        result.unchanged
          ? `${dryRun === true ? 'Dry-run: ' : ''}Revision ${result.revision} is already synced unchanged in ${result.versionDir}`
          : dryRun === true
            ? `Dry-run: would copy ${result.files.length} render(s) into ${result.versionDir}`
            : `Synced ${result.files.length} render(s) into ${result.versionDir}; manifest updated`,
        ...(result.variant ? [`  variant: ${result.variant}`] : []),
        ...result.files.map((row) => `  ${row.kind}: ${row.path} sha256=${row.sha256}`),
      ];
      return makeOutcome({
        data: result,
        jsonValue: result,
        text: json === true ? JSON.stringify(result, null, 2) : lines.join('\n'),
      });
    },
  }),
];
