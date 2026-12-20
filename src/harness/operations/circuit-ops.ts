import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { compileFromYaml, lvsFromYaml } from '../../engine/compile/pipeline.ts';
import { listCircuitLibrary } from '../circuits-library.ts';
import { defineOperation, formatLvs, makeOutcome, readNetlistInput, resolveRepoPath, slugify } from './common.ts';
import { READ_ONLY, WRITE } from './types.ts';

export const circuitOperations = [
  defineOperation({
    name: 'circuits_list',
    cliToolName: 'hwb circuit list',
    description: 'List YAML circuit files in circuits/',
    inputSchema: z.object({}),
    annotations: READ_ONLY,
    run: (_input, ctx) => {
      const paths = listCircuitLibrary(ctx.repoRoot)
        .filter((item) => item.kind === 'netlist' && item.path.startsWith('circuits/'))
        .map((item) => item.path.slice('circuits/'.length))
        .sort();
      return makeOutcome({
        data: { circuits: paths },
        text: paths.join('\n') || '(no .yaml files)',
      });
    },
  }),
  defineOperation({
    name: 'circuit_read',
    cliToolName: 'hwb circuit read',
    description: 'Read a netlist YAML file under circuits/ or agent-out/ (repo-relative)',
    inputSchema: z.object({
      path: z.string().describe('e.g. circuits/breadboard-debug.netlist.yaml'),
    }),
    annotations: READ_ONLY,
    run: ({ path }, ctx) => {
      const abs = resolveRepoPath(ctx, path);
      const content = readFileSync(abs, 'utf8');
      const rel = relative(ctx.repoRoot, abs).split('\\').join('/');
      return makeOutcome({
        data: { path: rel, content, bytes: Buffer.byteLength(content, 'utf8') },
        text: content,
      });
    },
  }),
  defineOperation({
    name: 'circuit_write',
    cliToolName: 'hwb circuit write',
    description:
      'Write netlist YAML under circuits/ or agent-out/ (overwrites an existing file in those dirs). A file whose layout a human arranged on the desk (meta.layout: desk) keeps its placement/wires: edit parts/nets and leave those sections in place (new parts are placed around them on load); dropping them needs layoutReset: true.',
    inputSchema: z.object({
      path: z.string(),
      yaml: z.string(),
      layoutReset: z
        .boolean()
        .optional()
        .describe('Allow discarding a desk-pinned placement/wires layout (the human loses their arrangement)'),
    }),
    annotations: WRITE,
    run: ({ path, yaml, layoutReset }, ctx) => {
      const abs = resolveRepoPath(ctx, path, { write: true });
      if (existsSync(abs) && layoutReset !== true) {
        const before = (parseYaml(readFileSync(abs, 'utf8')) ?? {}) as Record<string, unknown>;
        const after = (parseYaml(yaml) ?? {}) as Record<string, unknown>;
        const pinned = (before.meta as Record<string, unknown> | undefined)?.layout === 'desk';
        if (pinned && (after.placement === undefined || after.wires === undefined)) {
          return makeOutcome({
            ok: false,
            isError: true,
            exitCode: 1,
            data: { code: 'DESK_LAYOUT_KEPT' },
            text: `Refused: ${path} holds a layout a human arranged on the desk (meta.layout: desk). Keep its placement/wires sections (edit parts/nets only; new parts are placed around them), or pass layoutReset: true to discard it.`,
          });
        }
      }
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, yaml.endsWith('\n') ? yaml : `${yaml}\n`, 'utf8');
      const rel = relative(ctx.repoRoot, abs).split('\\').join('/');
      return makeOutcome({
        data: { path: rel, bytes: Buffer.byteLength(yaml, 'utf8') },
        text: `Wrote ${rel} (${yaml.length} bytes)`,
      });
    },
  }),
  defineOperation({
    name: 'netlist_lvs',
    cliToolName: 'hwb circuit lvs',
    description: 'Run LVS on a netlist (yaml text or repo-relative path under circuits/ or agent-out/)',
    inputSchema: z.object({
      yaml: z.string().optional().describe('YAML netlist text (alternative to path)'),
      path: z
        .string()
        .optional()
        .describe('Repo-relative netlist YAML path under circuits/ or agent-out/ (alternative to yaml)'),
    }),
    annotations: READ_ONLY,
    run: ({ yaml, path }, ctx) => {
      const source = readNetlistInput(ctx, {
        ...(yaml !== undefined ? { yaml } : {}),
        ...(path !== undefined ? { path } : {}),
      });
      const { findings } = lvsFromYaml(source);
      const hasError = findings.some((finding) => finding.severity === 'error');
      const structuredFindings = findings.map((finding) => ({
        severity: finding.severity,
        code: finding.code,
        ref: finding.ref,
        message: finding.message,
      }));
      return makeOutcome({
        ok: !hasError,
        isError: hasError,
        exitCode: hasError ? 1 : 0,
        data: { findings: structuredFindings },
        jsonValue: { ok: !hasError, findings: structuredFindings },
        text: formatLvs(findings),
      });
    },
  }),
  defineOperation({
    name: 'netlist_compile',
    cliToolName: 'hwb circuit compile',
    description:
      'Compile a netlist to bredbord CircuitDoc JSON. Always writes desk JSON to deskJsonPath or spills to agent-out/ and returns the path + summary (never the full JSON inline).',
    inputSchema: z.object({
      yaml: z.string().optional().describe('YAML netlist text (alternative to path)'),
      path: z
        .string()
        .optional()
        .describe('Repo-relative netlist YAML path under circuits/ or agent-out/ (alternative to yaml)'),
      deskJsonPath: z
        .string()
        .optional()
        .describe(
          'Repo-relative output path for CircuitDoc JSON (circuits/ or agent-out/); spill by default in agent-out/',
        ),
    }),
    annotations: WRITE,
    run: ({ yaml, path, deskJsonPath }, ctx) => {
      const source = readNetlistInput(ctx, {
        ...(yaml !== undefined ? { yaml } : {}),
        ...(path !== undefined ? { path } : {}),
      });
      const result = compileFromYaml(source);
      const lvsFindings = result.lvs.findings;
      const hasError = lvsFindings.some((finding) => finding.severity === 'error');
      const lvsText = formatLvs(lvsFindings);
      let relOut: string;
      if (deskJsonPath !== undefined) {
        const abs = resolveRepoPath(ctx, deskJsonPath, { write: true });
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, JSON.stringify(result.doc, null, 2), 'utf8');
        relOut = relative(ctx.repoRoot, abs).split('\\').join('/');
      } else {
        const baseName =
          path !== undefined
            ? (path.replaceAll('\\', '/').split('/').pop() ?? '')
            : typeof result.doc.name === 'string'
              ? result.doc.name
              : '';
        const slug = slugify(baseName.replace(/\.(ya?ml)$/i, '')) || 'circuit';
        const stamp = new Date()
          .toISOString()
          .replace(/[-:]/g, '')
          .replace(/\.\d+Z$/, 'Z');
        const candidate = `agent-out/${slug}-${stamp}-${randomBytes(3).toString('hex')}.breadboard.json`;
        const abs = resolveRepoPath(ctx, candidate, { write: true });
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, JSON.stringify(result.doc, null, 2), 'utf8');
        relOut = relative(ctx.repoRoot, abs).split('\\').join('/');
      }
      const structuredLvs = {
        ok: !hasError,
        findings: lvsFindings.map((finding) => ({
          severity: finding.severity,
          code: finding.code,
          ref: finding.ref,
          message: finding.message,
        })),
      };
      const summary = `${lvsText}\n\nCircuit: ${result.doc.name ?? '(unnamed)'} — ${result.doc.parts.length} parts, ${result.doc.wires.length} wires\n\nWrote desk JSON → ${relOut}`;
      return makeOutcome({
        ok: !hasError,
        isError: hasError,
        exitCode: hasError ? 1 : 0,
        data: {
          circuit: result.doc.name ?? null,
          parts: result.doc.parts.length,
          wires: result.doc.wires.length,
          artifact: relOut,
          lvs: structuredLvs,
        },
        jsonValue: {
          ok: !hasError,
          circuit: result.doc.name ?? null,
          parts: result.doc.parts.length,
          wires: result.doc.wires.length,
          artifact: relOut,
          lvs: structuredLvs,
        },
        text: summary,
      });
    },
  }),
];
