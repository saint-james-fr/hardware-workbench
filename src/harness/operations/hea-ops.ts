import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import {
  buildHeaStatus,
  formatHeaCatalogMarkdown,
  formatHeaStatusMarkdown,
  heaCalculatorArgsFromInput,
  heaRootDir,
  isHeaCalculatorId,
  readHeaCatalog,
  runHeaCalculator,
} from '../hea.ts';
import { defineOperation, makeOutcome, resolveProjectDir } from './common.ts';
import { READ_ONLY } from './types.ts';

const templateAlias: Record<string, string> = {
  electrical: 'electrical-audit-template.md',
  'electrical-audit': 'electrical-audit-template.md',
  dfm: 'dfm-report-template.md',
  'dfm-report': 'dfm-report-template.md',
};

export const heaOperations = [
  defineOperation({
    name: 'hwb_hea_list',
    cliToolName: 'hwb hea list',
    description: 'List the vendored HEA reference skills, report templates and deterministic calculators (read-only)',
    inputSchema: z.object({ json: z.boolean().optional() }),
    annotations: READ_ONLY,
    run: ({ json }) => {
      const catalog = readHeaCatalog();
      return makeOutcome({
        data: { catalog },
        jsonValue: catalog,
        text: json === true ? JSON.stringify(catalog, null, 2) : formatHeaCatalogMarkdown(catalog),
      });
    },
  }),
  defineOperation({
    name: 'hwb_hea_status',
    cliToolName: 'hwb hea status',
    description:
      'HEA advisory reference status for a project variant: catalog of vendored skills/templates/calculators, audit report paths/status/staleness, and recommended next HEA loop (read-only)',
    inputSchema: z.object({
      projectDir: z.string(),
      variant: z.string().optional(),
      json: z.boolean().optional(),
    }),
    annotations: READ_ONLY,
    run: ({ projectDir, variant, json }, ctx) => {
      const status = buildHeaStatus(resolveProjectDir(ctx, projectDir), variant ?? null);
      return makeOutcome({
        data: status,
        jsonValue: status,
        text: json === true ? JSON.stringify(status, null, 2) : formatHeaStatusMarkdown(status),
      });
    },
  }),
  defineOperation({
    name: 'hwb_hea_calc',
    cliToolName: 'hwb hea calc',
    description:
      'Run a deterministic HEA calculator (ampacity IPC-2152, cpwg impedance, thermal-tj regulator dissipation/junction temperature); read-only advisory text',
    inputSchema: z.object({
      calculator: z.enum(['ampacity', 'cpwg', 'thermal-tj']),
      args: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
      argv: z.array(z.string()).optional().describe('Raw CLI flags (CLI adapter only)'),
      json: z.boolean().optional(),
    }),
    annotations: READ_ONLY,
    run: ({ calculator, args, argv, json }) => {
      if (!isHeaCalculatorId(calculator)) throw new Error(`Unknown HEA calculator: ${String(calculator)}`);
      const scriptArgs = argv ?? heaCalculatorArgsFromInput(calculator, args ?? {});
      const result = runHeaCalculator(calculator, scriptArgs);
      const text =
        json === true
          ? JSON.stringify(result, null, 2)
          : `${result.stdout}${result.stderr ? `\n${result.stderr}` : ''}`.trim();
      return makeOutcome({
        ok: result.ok,
        isError: !result.ok,
        exitCode: result.ok ? 0 : (result.exitCode ?? 1),
        data: result,
        text,
      });
    },
  }),
  defineOperation({
    name: 'hwb_hea_template',
    cliToolName: 'hwb hea template',
    description: 'Print a vendored HEA report template (electrical-audit or dfm-report)',
    inputSchema: z.object({
      template: z.string().describe('electrical-audit | dfm-report | electrical | dfm | <file>.md'),
      json: z.boolean().optional(),
    }),
    annotations: READ_ONLY,
    run: ({ template, json }) => {
      const file = templateAlias[template] ?? (template.endsWith('.md') ? template : `${template}.md`);
      if (!/^[A-Za-z0-9._-]+\.md$/.test(file)) {
        throw new Error('Usage: hwb hea template <electrical-audit|dfm-report>');
      }
      const path = join(heaRootDir(), 'templates', file);
      if (!existsSync(path)) {
        throw new Error(`HEA template not found: ${file}\nAvailable templates: electrical-audit, dfm-report`);
      }
      const content = readFileSync(path, 'utf8');
      return makeOutcome({
        data: { file, content, bytes: Buffer.byteLength(content, 'utf8') },
        jsonValue: { file, content },
        text: json === true ? JSON.stringify({ file, content }, null, 2) : content,
      });
    },
  }),
];
