import { z } from 'zod';
import { buildEnclosure, checkEnclosure } from '../enclosure-build.ts';
import { formatEnclosureReport, readEnclosureView } from '../enclosure.ts';
import { appendToolEvent } from '../tool-log.ts';
import { defineOperation, makeOutcome, resolveProjectDir } from './common.ts';
import { READ_ONLY, WRITE } from './types.ts';

export const enclosureOperations = [
  defineOperation({
    name: 'hwb_enclosure_status',
    cliToolName: 'hwb enclosure status',
    description:
      'Report the optional 3D-printed enclosure of a variant: adapter, spec, built revision, changed or stale files (read-only, no CAD run)',
    inputSchema: z.object({ projectDir: z.string(), variant: z.string(), json: z.boolean().optional() }),
    annotations: READ_ONLY,
    run: ({ projectDir, variant, json }, ctx) => {
      const view = readEnclosureView(resolveProjectDir(ctx, projectDir), { variant });
      const failed = view.state === 'invalid';
      const printer = `${view.printer.name}${view.printer.simulated ? ' (simulated)' : ''}, ${view.printer.material}`;
      return makeOutcome({
        ok: !failed,
        isError: failed,
        exitCode: failed ? 1 : 0,
        data: view,
        jsonValue: view,
        text:
          json === true
            ? JSON.stringify(view, null, 2)
            : [
                `Adapter: ${view.adapter}${view.configured ? '' : ' (optional; set enclosure.adapter: build123d in hwb.yaml to opt in)'}`,
                `Engine: ${view.engineReady ? 'ready' : 'not installed (npm run enclosure:setup)'}`,
                `Spec: ${view.specPath} (${view.specExists ? 'present' : 'missing'})`,
                `Printer: ${printer}`,
                formatEnclosureReport({ ...view, status: view.state }),
              ].join('\n'),
      });
    },
  }),
  defineOperation({
    name: 'hwb_enclosure_check',
    cliToolName: 'hwb enclosure check',
    description:
      'Fail-closed check of a built enclosure: re-reads the exported STEP/STL and tests clashes, clearances, plug access, assembly, screws, walls and printability against the KiCad boards and spec/enclosures/<variant>.yaml (read-only)',
    inputSchema: z.object({
      projectDir: z.string(),
      variant: z.string(),
      revision: z.string().optional().describe('Default: the current revision of the variant'),
      json: z.boolean().optional(),
    }),
    annotations: READ_ONLY,
    run: ({ projectDir, variant, revision, json }, ctx) => {
      const result = checkEnclosure(resolveProjectDir(ctx, projectDir), {
        variant,
        ...(revision !== undefined ? { revision } : {}),
      });
      const passed = result.status === 'pass';
      return makeOutcome({
        ok: passed,
        isError: !passed,
        exitCode: passed ? 0 : 1,
        data: result,
        jsonValue: result,
        text: json === true ? JSON.stringify(result, null, 2) : formatEnclosureReport(result),
      });
    },
  }),
  defineOperation({
    name: 'hwb_enclosure_build',
    cliToolName: 'hwb enclosure build',
    description:
      'Build the 3D-printed parts of a variant (STEP, STL, 3MF, assembly GLB), check the exported files, and keep them as an immutable hashed revision under mechanical/ only when the check passes (else mechanical/drafts/)',
    inputSchema: z.object({
      projectDir: z.string(),
      variant: z.string(),
      revision: z.string(),
      dryRun: z.boolean().optional(),
      json: z.boolean().optional(),
    }),
    annotations: WRITE,
    run: ({ projectDir, variant, revision, dryRun, json }, ctx) => {
      const dir = resolveProjectDir(ctx, projectDir);
      const result = buildEnclosure(dir, { variant, revision, dryRun: dryRun === true });
      const passed = result.status === 'pass';
      if (!result.dryRun) {
        appendToolEvent(dir, {
          tool: ctx.toolLogName,
          inputs: { variant, revision },
          outputs: {
            artifact: result.outputDir,
            artifacts: result.files.map((file) => ({ path: file.path, sha256: file.sha256 })),
            variant,
            status: result.status,
            errors: result.findings.filter((finding) => finding.severity === 'error').length,
          },
          exit: passed ? 0 : 1,
          note: passed ? `manifest ${result.manifestPath}` : 'check failed: kept as a draft, no revision',
        });
      }
      const where = result.dryRun
        ? 'Dry-run: nothing written'
        : passed
          ? `Kept as revision ${revision} in ${result.outputDir}; manifest ${result.manifestPath}`
          : `Not kept: the check failed. Draft files are in ${result.outputDir}`;
      return makeOutcome({
        ok: passed,
        isError: !passed,
        exitCode: passed ? 0 : 1,
        data: result,
        jsonValue: result,
        text: json === true ? JSON.stringify(result, null, 2) : `${formatEnclosureReport(result)}\n${where}`,
      });
    },
  }),
];
