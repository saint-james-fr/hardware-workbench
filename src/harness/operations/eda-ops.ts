import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { stringify as stringifyYaml } from 'yaml';
import { z } from 'zod';
import {
  ADAPTER_INFO,
  formatAdaptersMarkdown,
  kicadNetlistToBredbordDoc,
  parseImportMapping,
  parseKicadNetlist,
} from '../adapters.ts';
import { crossCheckBenchAgainstSimulator, probeCircuit } from '../bench.ts';
import { extractDatasheet } from '../datasheet-extract.ts';
import { checkNormalizedDatasheets, normalizeDatasheet } from '../datasheet-normalized.ts';
import {
  DATASHEET_TEMPLATES,
  datasheetTemplateSkeleton,
  findDatasheetTemplate,
  formatDatasheetTemplatesMarkdown,
} from '../datasheet-templates.ts';
import { fetchDatasheetUrl, importDatasheetFile } from '../datasheet.ts';
import { formatFabCheck, runFabCheck } from '../fab-check.ts';
import { checkFootprints } from '../footprints.ts';
import { analyzeModelGaps } from '../model-gaps.ts';
import { ENCLOSURE_ADAPTER_INFO, formatEnclosureAdaptersMarkdown } from '../enclosure.ts';
import { formatVisualizationAdaptersMarkdown, VISUALIZATION_ADAPTER_INFO } from '../visualization.ts';
import { getPcbPlan, pcbEmitReport, syncPcbExports } from '../pcb.ts';
import { explainSchematic, getSchematicPlan, schematicEmitReport } from '../schematic.ts';
import { appendToolEvent, sha256Artifact } from '../tool-log.ts';
import {
  defineOperation,
  displayProjectPath,
  formatValidateFinding,
  makeOutcome,
  refuseLayoutLoss,
  resolveProjectDir,
  resolveProjectOutputPath,
  resolveProjectPath,
} from './common.ts';
import { READ_ONLY, WRITE, WRITE_OPEN_WORLD } from './types.ts';

export const edaOperations = [
  defineOperation({
    name: 'hwb_schematic_plan',
    cliToolName: 'hwb schematic plan',
    description: 'Read spec/schematic-plan.md for a project (read-only)',
    inputSchema: z.object({ projectDir: z.string(), json: z.boolean().optional() }),
    annotations: READ_ONLY,
    run: ({ projectDir, json }, ctx) => {
      const result = getSchematicPlan(resolveProjectDir(ctx, projectDir));
      const text =
        result.exists && result.markdown !== null
          ? result.markdown
          : `Schematic plan not found: ${result.path}\nCreate spec/schematic-plan.md before schematic emit (scene 3); see docs/conventions/eda-storage.md and docs/agents/agent-routing.md §B.`;
      return makeOutcome({
        ok: result.exists,
        exitCode: result.exists ? 0 : 1,
        data: result,
        jsonValue: result,
        text: json === true ? JSON.stringify(result, null, 2) : text,
      });
    },
  }),
  defineOperation({
    name: 'hwb_schematic_emit',
    cliToolName: 'hwb schematic emit',
    description: 'Report adapter/project/index/manifest readiness for schematic emit (read-only wrapper)',
    inputSchema: z.object({ projectDir: z.string(), variant: z.string().optional(), json: z.boolean().optional() }),
    annotations: READ_ONLY,
    run: ({ projectDir, variant, json }, ctx) => {
      const report = schematicEmitReport(resolveProjectDir(ctx, projectDir), variant ?? null);
      const lines = [
        ...(report.variant ? [`Variant: ${report.variant}`] : []),
        `Adapter: ${report.adapter ?? '(unconfigured)'}`,
        `Project: ${report.projectDir ?? '(missing)'}`,
        `Index: ${report.indexPath ?? '(missing)'} (${report.indexExists ? 'present' : 'missing'})`,
        `Schematic: ${report.schematicPage ?? '(none)'} rev=${report.revision ?? '—'} bom=${report.bomRevision ?? '—'}`,
        `Exports hashed: ${report.exports}`,
        `HEA: electrical=${report.hea.electricalReport ?? 'missing'} dfm=${report.hea.dfmReport ?? 'missing'}`,
        ...report.hea.advisory.map((line) => `HEA advisory: ${line}`),
        `Status: ${report.status}`,
      ];
      return makeOutcome({
        ok: report.status === 'ready',
        exitCode: report.status === 'ready' ? 0 : 1,
        data: report,
        jsonValue: report,
        text: json === true ? JSON.stringify(report, null, 2) : lines.join('\n'),
      });
    },
  }),
  defineOperation({
    name: 'hwb_schematic_explain',
    cliToolName: 'hwb schematic explain',
    description: 'File-based schematic explain over circuits/locks/datasheets with citations (read-only)',
    inputSchema: z.object({
      projectDir: z.string(),
      net: z.string().optional(),
      ref: z.string().optional(),
      block: z.string().optional(),
      datasheet: z.string().optional(),
      page: z.number().optional(),
      section: z.string().optional(),
      json: z.boolean().optional(),
    }),
    annotations: READ_ONLY,
    run: ({ projectDir, net, ref, block, datasheet, page, section, json }, ctx) => {
      const result = explainSchematic(resolveProjectDir(ctx, projectDir), {
        ...(net !== undefined ? { net } : {}),
        ...(ref !== undefined ? { ref } : {}),
        ...(block !== undefined ? { block } : {}),
        ...(datasheet !== undefined ? { datasheet } : {}),
        ...(page !== undefined ? { page } : {}),
        ...(section !== undefined ? { section } : {}),
      });
      return makeOutcome({
        data: result,
        jsonValue: result,
        text: json === true ? JSON.stringify(result, null, 2) : result.markdown,
      });
    },
  }),
  defineOperation({
    name: 'hwb_pcb_plan',
    cliToolName: 'hwb pcb plan',
    description: 'Read spec/pcb-plan.md for a project (read-only)',
    inputSchema: z.object({ projectDir: z.string(), json: z.boolean().optional() }),
    annotations: READ_ONLY,
    run: ({ projectDir, json }, ctx) => {
      const result = getPcbPlan(resolveProjectDir(ctx, projectDir));
      const text =
        result.exists && result.markdown !== null
          ? result.markdown
          : `PCB plan not found: ${result.path}\nCreate spec/pcb-plan.md before pcb layout (scene 6).`;
      return makeOutcome({
        ok: result.exists,
        exitCode: result.exists ? 0 : 1,
        data: result,
        jsonValue: result,
        text: json === true ? JSON.stringify(result, null, 2) : text,
      });
    },
  }),
  defineOperation({
    name: 'hwb_pcb_emit',
    cliToolName: 'hwb pcb emit',
    description: 'Report schematic gate, PCB document, and fab-export readiness (read-only)',
    inputSchema: z.object({ projectDir: z.string(), variant: z.string().optional(), json: z.boolean().optional() }),
    annotations: READ_ONLY,
    run: ({ projectDir, variant, json }, ctx) => {
      const report = pcbEmitReport(resolveProjectDir(ctx, projectDir), variant ?? null);
      const exitOk = report.status === 'ready' || report.status === 'draft';
      const body = `${report.variant ? `Variant: ${report.variant}\n` : ''}Adapter: ${report.adapter ?? '(unconfigured)'}\nSchematic ready: ${report.schematicReady}\nPCB: ${report.pcbPath ?? '(missing)'} (${report.pcbExists ? 'present' : 'missing'})\nGerber in manifest: ${report.gerberPresent}\nFab check: ${report.fabCheck ? `${report.fabCheck.status} (${report.fabCheck.errors} errors, ${report.fabCheck.warnings} warnings)` : 'n/a'}\nStatus: ${report.status}\n${report.message}`;
      return makeOutcome({
        ok: exitOk,
        isError: !exitOk,
        exitCode: exitOk ? 0 : 1,
        data: report,
        jsonValue: report,
        text: json === true ? JSON.stringify(report, null, 2) : body,
      });
    },
  }),
  defineOperation({
    name: 'hwb_pcb_fab_check',
    cliToolName: 'hwb pcb fab-check',
    description:
      'Fail-closed KiCad fabrication gate: netlist/PCB/faceplate/firmware/bundle checks against spec/fab-constraints/<variant>.yaml (read-only)',
    inputSchema: z.object({
      projectDir: z.string(),
      variant: z.string(),
      bundle: z.string().optional().describe('Order bundle directory: also check CPL, BOM, zips and checksums'),
      json: z.boolean().optional(),
    }),
    annotations: READ_ONLY,
    run: ({ projectDir, variant, bundle, json }, ctx) => {
      const result = runFabCheck(resolveProjectDir(ctx, projectDir), {
        variant,
        ...(bundle !== undefined ? { bundle: resolveProjectDir(ctx, bundle) } : {}),
      });
      const passed = result.status === 'pass';
      return makeOutcome({
        ok: passed,
        isError: !passed,
        exitCode: passed ? 0 : 1,
        data: result,
        jsonValue: result,
        text: json === true ? JSON.stringify(result, null, 2) : formatFabCheck(result),
      });
    },
  }),
  defineOperation({
    name: 'hwb_pcb_export_sync',
    cliToolName: 'hwb pcb export-sync',
    description:
      'Copy EDA export files into pcb/versions/<revision>/ and append hashed export rows to eda/manifest.yaml (KiCad fab files are refused while pcb fab-check fails)',
    inputSchema: z.object({
      projectDir: z.string(),
      revision: z.string(),
      files: z.array(z.object({ src: z.string(), kind: z.string(), destName: z.string().optional() })),
      pcbStatus: z.string().optional(),
      variant: z.string().optional(),
      fabCheckWaiver: z.string().optional().describe('Reason to sync fab files despite fab-check errors (recorded)'),
      dryRun: z.boolean().optional(),
      json: z.boolean().optional(),
    }),
    annotations: WRITE,
    run: ({ projectDir, revision, files, pcbStatus, variant, fabCheckWaiver, dryRun, json }, ctx) => {
      const dir = resolveProjectDir(ctx, projectDir);
      const result = syncPcbExports(dir, {
        revision,
        files,
        dryRun: dryRun === true,
        ...(variant !== undefined ? { variant } : {}),
        ...(pcbStatus !== undefined ? { pcbStatus } : {}),
        ...(fabCheckWaiver !== undefined ? { fabCheckWaiver } : {}),
      });
      if (dryRun !== true) {
        const primary = result.files[0];
        appendToolEvent(dir, {
          tool: ctx.toolLogName,
          inputs: {
            revision,
            files: files.map((file) => file.src),
            kinds: files.map((file) => file.kind),
            ...(fabCheckWaiver !== undefined ? { fabCheckWaiver } : {}),
          },
          outputs: {
            artifact: primary?.path ?? result.versionDir,
            ...(primary ? { sha256: primary.sha256 } : {}),
            artifacts: result.files.map((file) => ({ path: file.path, sha256: file.sha256 })),
            version_dir: result.versionDir,
          },
          exit: 0,
          note: `manifest ${result.manifestPath}`,
        });
      }
      const lines = [
        dryRun === true
          ? `Dry-run: would copy ${result.files.length} file(s) into ${result.versionDir}`
          : `Synced ${result.files.length} file(s) into ${result.versionDir}; manifest updated`,
        ...result.files.map((row) => `  ${row.kind}: ${row.path} sha256=${row.sha256}`),
      ];
      return makeOutcome({
        data: result,
        jsonValue: result,
        text: json === true ? JSON.stringify(result, null, 2) : lines.join('\n'),
      });
    },
  }),
  defineOperation({
    name: 'hwb_footprints_check',
    cliToolName: 'hwb footprints check',
    description:
      'Validate spec/footprint-assignments.yaml against a variant circuit and effective EDA adapter (read-only)',
    inputSchema: z.object({ projectDir: z.string(), variant: z.string().optional(), json: z.boolean().optional() }),
    annotations: READ_ONLY,
    run: ({ projectDir, variant, json }, ctx) => {
      const report = checkFootprints(resolveProjectDir(ctx, projectDir), variant ?? null);
      const lines = [
        ...(report.variant ? [`Variant: ${report.variant} (adapter ${report.adapter ?? '—'})`] : []),
        `${report.path}: ${report.coveredRefs}/${report.totalRefs} refs · ${report.message}`,
        `ready=${report.counts.ready} online=${report.counts.online} create-custom=${report.counts.createCustom}`,
        ...report.problems.map(
          (problem) => `  ${problem.severity.toUpperCase()} [${problem.code}] ${problem.ref}: ${problem.message}`,
        ),
      ];
      return makeOutcome({
        ok: report.status === 'ok',
        isError: report.status !== 'ok',
        exitCode: report.status === 'ok' ? 0 : 1,
        data: report,
        jsonValue: report,
        text: json === true ? JSON.stringify(report, null, 2) : lines.join('\n'),
      });
    },
  }),
  defineOperation({
    name: 'hwb_adapter_list',
    cliToolName: 'hwb adapter list',
    description: 'List EDA, visualization and enclosure adapter capabilities/matrices (read-only)',
    inputSchema: z.object({ json: z.boolean().optional() }),
    annotations: READ_ONLY,
    run: ({ json }) => {
      const payload = {
        adapters: ADAPTER_INFO,
        visualizationAdapters: VISUALIZATION_ADAPTER_INFO,
        enclosureAdapters: ENCLOSURE_ADAPTER_INFO,
      };
      return makeOutcome({
        data: payload,
        jsonValue: payload,
        text:
          json === true
            ? JSON.stringify(payload, null, 2)
            : `${formatAdaptersMarkdown()}\n${formatVisualizationAdaptersMarkdown()}\n${formatEnclosureAdaptersMarkdown()}`,
      });
    },
  }),
  defineOperation({
    name: 'hwb_adapter_kicad_import',
    cliToolName: 'hwb adapter kicad-import',
    description:
      'Parse a KiCad/SKiDL .net and optionally write a bredbord circuit YAML under the project (writes circuits/ only). Reports warnings, unmapped refs, and allowUnmapped parity with the CLI.',
    inputSchema: z.object({
      projectDir: z.string(),
      file: z.string(),
      mapping: z
        .record(z.string(), z.any())
        .optional()
        .describe('Mapping keyed by ref: {type,part,pins,...} or { byRef, byPart }'),
      mappingFile: z.string().optional(),
      name: z.string().optional(),
      out: z.string().optional().describe('Project-relative output YAML path under circuits/'),
      allowUnmapped: z
        .boolean()
        .optional()
        .describe('Accept partial import with unmapped refs (otherwise the tool result is marked isError)'),
      layoutReset: z
        .boolean()
        .optional()
        .describe('Allow discarding a desk-pinned placement/wires layout in --out (the human loses their arrangement)'),
      json: z.boolean().optional(),
    }),
    annotations: WRITE,
    run: ({ projectDir, file, mapping, mappingFile, name, out, allowUnmapped, layoutReset, json }, ctx) => {
      const dir = resolveProjectDir(ctx, projectDir);
      const fileAbs = resolveProjectPath(dir, file);
      const parsed = parseKicadNetlist(readFileSync(fileAbs, 'utf8'));
      let parsedMapping: ReturnType<typeof parseImportMapping> =
        mapping !== undefined ? parseImportMapping(mapping) : {};
      const mappingFileAbs = mappingFile !== undefined ? resolveProjectPath(dir, mappingFile) : undefined;
      if (mappingFileAbs !== undefined) {
        parsedMapping = parseImportMapping(readFileSync(mappingFileAbs, 'utf8'));
      }
      const resolvedName = name ?? file.replace(/^.*[\\/]/, '').replace(/\.net$/, '');
      const result = kicadNetlistToBredbordDoc(parsed, {
        name: resolvedName,
        source: fileAbs,
        ...parsedMapping,
      });
      let artifact: string | null = null;
      let artifactAbs: string | null = null;
      if (out !== undefined) {
        const abs = resolveProjectOutputPath(dir, out, ['circuits']);
        const yaml = stringifyYaml(result.doc);
        const refused = layoutReset === true ? null : refuseLayoutLoss(abs, yaml, out);
        if (refused) return refused;
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, yaml, 'utf8');
        artifact = relative(dir, abs).split('\\').join('/');
        artifactAbs = abs;
      }
      const partialFailure = result.unmappedRefs.length > 0 && allowUnmapped !== true;
      if (artifact !== null && artifactAbs !== null) {
        const artifactSha = sha256Artifact(artifactAbs);
        appendToolEvent(dir, {
          tool: ctx.toolLogName,
          inputs: {
            file: displayProjectPath(dir, fileAbs),
            ...(mappingFileAbs !== undefined ? { mapping_file: displayProjectPath(dir, mappingFileAbs) } : {}),
            ...(mapping !== undefined ? { mapping: 'inline' } : {}),
            name: resolvedName,
            allow_unmapped: allowUnmapped === true,
          },
          outputs: {
            artifact,
            sha256: artifactSha,
            artifacts: [{ path: artifact, sha256: artifactSha }],
            parts: Object.keys(result.doc.parts).length,
            nets: Object.keys(result.doc.nets).length,
            unconnected: result.doc.unconnected.length,
            nc_pins: result.ncPinCount,
            warnings: result.warnings.length,
            warning_codes: result.warnings.map((warning) => warning.code),
            unmapped_refs: result.unmappedRefs,
          },
          exit: partialFailure ? 1 : 0,
          ...(partialFailure
            ? { note: 'unmapped refs present; pass allowUnmapped: true to accept partial import' }
            : {}),
        });
      }
      const payload = { ...result, artifact };
      const lines = [
        `Imported ${Object.keys(result.doc.parts).length} parts, ${Object.keys(result.doc.nets).length} nets, ${result.doc.unconnected.length} unconnected (${result.ncPinCount} NC pins)`,
        ...result.warnings.map(
          (warning) =>
            `  ${warning.severity.toUpperCase()} [${warning.code}]${warning.ref !== undefined ? ` ${warning.ref}` : ''}: ${warning.message}`,
        ),
        ...(result.unmappedRefs.length > 0
          ? [
              `  Unmapped refs (skipped): ${result.unmappedRefs.join(', ')}${
                allowUnmapped === true ? '' : ' (pass allowUnmapped: true to accept partial import)'
              }`,
            ]
          : []),
        ...(artifact !== null ? [`Wrote ${artifact}`] : []),
      ];
      return makeOutcome({
        ok: !partialFailure,
        isError: partialFailure,
        exitCode: partialFailure ? 1 : 0,
        data: payload,
        jsonValue: payload,
        text: json === true ? JSON.stringify(payload, null, 2) : lines.join('\n'),
      });
    },
  }),
  defineOperation({
    name: 'hwb_datasheet_fetch',
    cliToolName: 'hwb datasheet fetch',
    description: 'Import or fetch a datasheet PDF + sha256 sidecar for an MPN (writes datasheets/)',
    inputSchema: z.object({
      projectDir: z.string(),
      mpn: z.string(),
      url: z.string().url().optional(),
      file: z.string().optional().describe('Local PDF path (absolute or relative to projectDir)'),
      source: z.string().optional(),
      note: z.string().optional(),
    }),
    annotations: WRITE_OPEN_WORLD,
    mcpDefaultJson: true,
    run: async ({ projectDir, mpn, url, file, source, note }, ctx) => {
      const dir = resolveProjectDir(ctx, projectDir);
      if ((url === undefined) === (file === undefined)) throw new Error('Provide exactly one of url or file');
      const options = { ...(source !== undefined ? { source } : {}), ...(note !== undefined ? { note } : {}) };
      const fileAbs = file !== undefined ? resolveProjectPath(dir, file) : undefined;
      const sidecar =
        url !== undefined
          ? await fetchDatasheetUrl(dir, mpn, url, options)
          : importDatasheetFile(dir, mpn, fileAbs!, options);
      const sidecarPath = `datasheets/${mpn}.sha256.json`;
      const sidecarSha = sha256Artifact(join(dir, sidecarPath));
      appendToolEvent(dir, {
        tool: ctx.toolLogName,
        inputs: {
          mpn,
          ...(url !== undefined ? { url } : { file: displayProjectPath(dir, fileAbs!) }),
          ...(source !== undefined ? { source } : {}),
          ...(note !== undefined ? { note } : {}),
        },
        outputs: {
          artifact: sidecar.file,
          sha256: sidecar.sha256,
          artifacts: [
            { path: sidecar.file, sha256: sidecar.sha256 },
            { path: sidecarPath, sha256: sidecarSha },
          ],
          sidecar: sidecarPath,
          mpn: sidecar.mpn,
          bytes: sidecar.bytes,
          source: sidecar.source,
        },
        exit: 0,
      });
      return makeOutcome({ data: sidecar, text: JSON.stringify(sidecar, null, 2) });
    },
  }),
  defineOperation({
    name: 'hwb_datasheet_extract',
    cliToolName: 'hwb datasheet extract',
    description:
      'Extract pin-table candidate rows from a datasheet PDF (pdftotext -layout) into datasheets/extracted/<MPN>.json (drafting aid; human still locks evidence)',
    inputSchema: z.object({
      projectDir: z.string(),
      mpn: z.string(),
      pages: z
        .array(z.number().int().min(1))
        .optional()
        .describe('Optional explicit pages (default: first pages up to 10)'),
      dryRun: z.boolean().optional().describe('Do not write the extraction artifact'),
      json: z.boolean().optional(),
    }),
    annotations: WRITE,
    mcpDefaultJson: true,
    run: ({ projectDir, mpn, pages, dryRun, json }, ctx) => {
      const dir = resolveProjectDir(ctx, projectDir);
      const result = extractDatasheet(dir, mpn, {
        ...(pages !== undefined ? { pages } : {}),
        write: dryRun !== true,
      });
      if (dryRun !== true) {
        const outputAbs = join(dir, result.output);
        appendToolEvent(dir, {
          tool: ctx.toolLogName,
          inputs: { mpn, ...(pages !== undefined ? { pages } : {}), sidecar: result.sidecar, pdf: result.pdf },
          outputs: {
            artifact: result.output,
            sha256: sha256Artifact(outputAbs),
            rows: result.rows.length,
            pages: result.pages,
            warnings: result.warnings,
          },
          exit: 0,
        });
      }
      const lines = [
        `Extracted ${result.rows.length} pin-row candidate(s) from ${result.pdf} (pages: ${result.pages.join(', ') || 'none'})`,
        ...result.rows.map(
          (row) => `  p.${row.page} pin ${row.pin}: ${row.name}${row.description ? ` — ${row.description}` : ''}`,
        ),
        ...result.warnings.map((warning) => `  WARN: ${warning}`),
        dryRun === true ? 'Dry run — no file written' : `Wrote ${result.output}`,
      ];
      return makeOutcome({
        data: result,
        jsonValue: result,
        text: json === true ? JSON.stringify(result, null, 2) : lines.join('\n'),
      });
    },
  }),
  defineOperation({
    name: 'hwb_datasheet_template',
    cliToolName: 'hwb datasheet template',
    description:
      'Show normalized-datasheet extraction templates per category (expected parameters, sections, aliases, hints + skeleton; open template with gaps/extra/custom sections)',
    inputSchema: z.object({
      category: z
        .string()
        .optional()
        .describe(
          'Category template (e.g. op-amp, regulator, digital-potentiometer, audio-delay, switch, potentiometer)',
        ),
      json: z.boolean().optional(),
    }),
    annotations: READ_ONLY,
    mcpDefaultJson: true,
    run: ({ category, json }) => {
      if (category !== undefined) {
        const template = findDatasheetTemplate(category);
        if (template === null) {
          const available = DATASHEET_TEMPLATES.map((entry) => entry.category);
          const payload = {
            ok: false,
            error: `Unknown datasheet template category: ${category}`,
            available,
          };
          return makeOutcome({
            ok: false,
            isError: true,
            exitCode: 1,
            data: payload,
            jsonValue: payload,
            text:
              json === true
                ? JSON.stringify(payload, null, 2)
                : `No datasheet template for category "${category}". Available: ${available.join(', ')}`,
          });
        }
        const markdown = formatDatasheetTemplatesMarkdown(category);
        const payload = { ok: true, template, skeleton: datasheetTemplateSkeleton(template), markdown };
        return makeOutcome({
          data: payload,
          jsonValue: payload,
          text: json === true ? JSON.stringify(payload, null, 2) : markdown,
        });
      }
      const markdown = formatDatasheetTemplatesMarkdown();
      const payload = { ok: true, templates: DATASHEET_TEMPLATES, markdown };
      return makeOutcome({
        data: payload,
        jsonValue: payload,
        text: json === true ? JSON.stringify(payload, null, 2) : markdown,
      });
    },
  }),
  defineOperation({
    name: 'hwb_datasheet_normalize',
    cliToolName: 'hwb datasheet normalize',
    description:
      'Validate and write an agent-authored normalized datasheet export (datasheets/normalized/<MPN>.json): binds the sidecar sha256, checks min/typ/max ordering and quote/page provenance (advisory; never locks or mutates locks/)',
    inputSchema: z.object({
      projectDir: z.string(),
      mpn: z.string(),
      file: z.string().optional().describe('Draft normalized JSON path (absolute or relative to projectDir)'),
      document: z.unknown().optional().describe('Draft normalized JSON object (alternative to file)'),
      dryRun: z.boolean().optional().describe('Validate without writing the normalized export'),
      json: z.boolean().optional(),
    }),
    annotations: WRITE,
    mcpDefaultJson: true,
    run: ({ projectDir, mpn, file, document, dryRun, json }, ctx) => {
      const dir = resolveProjectDir(ctx, projectDir);
      if ((file === undefined) === (document === undefined)) throw new Error('Provide exactly one of file or document');
      let draft: unknown;
      let fileAbs: string | null = null;
      if (file !== undefined) {
        fileAbs = resolveProjectPath(dir, file);
        if (!existsSync(fileAbs)) throw new Error(`Draft file does not exist: ${fileAbs}`);
        try {
          draft = JSON.parse(readFileSync(fileAbs, 'utf8')) as unknown;
        } catch (error) {
          throw new Error(`Invalid draft JSON (${file}): ${error instanceof Error ? error.message : String(error)}`);
        }
      } else {
        draft = document;
      }
      const result = normalizeDatasheet(dir, mpn, draft, { write: dryRun !== true });
      const errors = result.findings.filter((finding) => finding.severity === 'error');
      const warnings = result.findings.filter((finding) => finding.severity === 'warning');
      const ok = errors.length === 0;
      if (result.written) {
        const outputAbs = join(dir, result.output);
        appendToolEvent(dir, {
          tool: ctx.toolLogName,
          inputs: {
            mpn,
            ...(fileAbs !== null ? { file: displayProjectPath(dir, fileAbs) } : { document: true }),
            source: result.source.sidecar,
          },
          outputs: {
            artifact: result.output,
            sha256: sha256Artifact(outputAbs),
            datasheet_sha256: result.source.sha256,
            counts: result.counts,
            warnings: warnings.length,
          },
          exit: 0,
        });
      }
      const summary = [
        `${result.counts.pins} pins`,
        `${result.counts.absolute_maximum} abs-max`,
        `${result.counts.recommended_operating} recommended`,
        `${result.counts.electrical} electrical`,
        `${result.counts.mechanical} mechanical`,
        `${result.counts.custom_sections} custom section(s)`,
        `${result.counts.gaps} gap(s)`,
      ].join(', ');
      const lines = [
        ok
          ? `${result.written ? 'Wrote' : 'Validated'} normalized datasheet for ${mpn} (${summary})`
          : `Normalized datasheet for ${mpn} has ${errors.length} error(s) — not written`,
        ...result.findings.map(formatValidateFinding),
        ...(dryRun === true && ok ? ['Dry run — no file written'] : result.written ? [`Wrote ${result.output}`] : []),
      ];
      const payload = { ok, ...result };
      return makeOutcome({
        ok,
        isError: !ok,
        exitCode: ok ? 0 : 1,
        data: payload,
        jsonValue: payload,
        text: json === true ? JSON.stringify(payload, null, 2) : lines.join('\n'),
      });
    },
  }),
  defineOperation({
    name: 'hwb_datasheet_check',
    cliToolName: 'hwb datasheet check',
    description: 'Validate project normalized datasheet export(s) under datasheets/normalized/ (read-only)',
    inputSchema: z.object({
      projectDir: z.string(),
      mpn: z.string().optional().describe('Check only this MPN (otherwise all normalized exports)'),
      json: z.boolean().optional(),
    }),
    annotations: READ_ONLY,
    mcpDefaultJson: true,
    run: ({ projectDir, mpn, json }, ctx) => {
      const dir = resolveProjectDir(ctx, projectDir);
      const { results } = checkNormalizedDatasheets(dir, mpn);
      const findings = results.flatMap((result) => result.findings);
      const errors = findings.filter((finding) => finding.severity === 'error');
      const ok = errors.length === 0;
      const lines =
        results.length === 0
          ? ['No normalized datasheet exports found under datasheets/normalized/']
          : results.flatMap((result) => [
              result.exists
                ? `${result.mpn}: ${result.path}${
                    result.counts !== null
                      ? ` (${result.counts.pins} pins, ${result.counts.absolute_maximum} abs-max, ${result.counts.recommended_operating} recommended, ${result.counts.electrical} electrical, ${result.counts.mechanical} mechanical)`
                      : ''
                  }`
                : `${result.mpn}: ${result.path} (missing)`,
              ...result.findings.map(formatValidateFinding),
            ]);
      const payload = { ok, results, findings };
      return makeOutcome({
        ok,
        isError: !ok,
        exitCode: ok ? 0 : 1,
        data: payload,
        jsonValue: payload,
        text: json === true ? JSON.stringify(payload, null, 2) : lines.join('\n'),
      });
    },
  }),
  defineOperation({
    name: 'hwb_model_gaps',
    cliToolName: 'hwb models gaps',
    description:
      'Analyze 3D representation gaps (specific/precision/mechanical/enclosure) and unmodelled simulation parts; suggests assets + hardware-3d-model skill (read-only)',
    inputSchema: z.object({
      projectDir: z.string(),
      netlist: z.string().optional().describe('Optional explicit netlist path (absolute or project-relative)'),
      json: z.boolean().optional(),
    }),
    annotations: READ_ONLY,
    mcpDefaultJson: true,
    run: ({ projectDir, netlist, json }, ctx) => {
      const analysis = analyzeModelGaps(resolveProjectDir(ctx, projectDir), {
        ...(netlist !== undefined ? { netlist } : {}),
      });
      const summary = analysis.summary;
      const lines = [
        `Model gaps — ${summary.circuit_parts} parts, ${summary.project_assets} project asset(s), ${summary.gaps_3d} 3D gap(s), ${summary.gaps_sim} sim gap(s), ${summary.findings} manifest warning(s)`,
        ...(analysis.enclosure !== null
          ? [
              `Enclosure: ${analysis.enclosure.model} (${analysis.enclosure.source}) asset=${analysis.enclosure.asset ?? 'missing'}`,
            ]
          : []),
        ...analysis.gaps.map((gap) => `  [${gap.priority}] ${gap.code} ${gap.ref}: ${gap.actual} → ${gap.next_action}`),
        ...analysis.findings.map(
          (finding) => `  ${finding.severity.toUpperCase()} [${finding.code}] ${finding.ref}: ${finding.actual}`,
        ),
      ];
      return makeOutcome({
        data: analysis,
        jsonValue: analysis,
        text: json === true ? JSON.stringify(analysis, null, 2) : lines.join('\n'),
      });
    },
  }),
  defineOperation({
    name: 'hwb_bench_verify',
    cliToolName: 'hwb bench verify',
    description:
      'Advisory debug-scenario expect-range cross-check against the headless simulator/net rules (returns checks + BENCH_SIM_MISMATCH warnings; physical human results remain authoritative)',
    inputSchema: z.object({ projectDir: z.string(), json: z.boolean().optional() }),
    annotations: READ_ONLY,
    mcpDefaultJson: true,
    run: ({ projectDir, json }, ctx) => {
      const result = crossCheckBenchAgainstSimulator(resolveProjectDir(ctx, projectDir));
      const lines = [
        'Bench simulator cross-check — advisory only; physical human measurements remain authoritative',
        ...result.checks.map((check) => {
          const sim =
            check.simulated !== undefined
              ? ` (${check.simulated.value}${check.simulated.unit} via ${check.simulated.source})`
              : '';
          return `  ${check.status.toUpperCase()} ${check.checklist} #${String(check.step)}: ${check.message}${sim}`;
        }),
        ...result.findings.map(
          (finding) => `  ${finding.severity.toUpperCase()} [${finding.code}] ${finding.ref}: ${finding.message}`,
        ),
        ...(result.checks.length === 0 ? ['  (no typed checklist steps)'] : []),
      ];
      return makeOutcome({
        data: result,
        jsonValue: result,
        text: json === true ? JSON.stringify(result, null, 2) : lines.join('\n'),
      });
    },
  }),
  defineOperation({
    name: 'hwb_sim_probe',
    cliToolName: 'hwb sim probe',
    description:
      'Headless advisory circuit probe (DC voltage, continuity or resistance) across a project net/pin pair using the simulator and conservative net rules; physical measurements remain authoritative',
    inputSchema: z.object({
      projectDir: z.string(),
      kind: z.enum(['dcv', 'acv', 'freq', 'cont', 'ohm']),
      red: z.string().describe('Declared net name or REF.pin, e.g. PWR_5V or U1.8'),
      black: z.string().optional().describe('Declared net name or REF.pin (defaults to GND)'),
      json: z.boolean().optional(),
    }),
    annotations: READ_ONLY,
    mcpDefaultJson: true,
    run: ({ projectDir, kind, red, black, json }, ctx) => {
      const result = probeCircuit(resolveProjectDir(ctx, projectDir), {
        kind,
        red,
        ...(black !== undefined ? { black } : {}),
      });
      const open = result.value === Infinity;
      const finite = result.value !== undefined && Number.isFinite(result.value);
      const payload = {
        ...result,
        ...(open ? { open: true, value: null } : {}),
      };
      const reading = result.supported
        ? result.value === Infinity
          ? 'open'
          : finite
            ? `${result.value}${result.unit ?? ''}`
            : 'unsupported'
        : 'unsupported';
      const lines = [
        `Probe ${kind.toUpperCase()} ${result.probes.red} / ${result.probes.black}: ${reading}${result.source ? ` via ${result.source}` : ''}`,
        `Advisory only: ${result.reason}`,
        ...(result.notes ?? []).map((note) => `- ${note}`),
        'Physical human measurements remain authoritative.',
      ];
      return makeOutcome({
        data: payload,
        jsonValue: payload,
        text: json === true ? JSON.stringify(payload, null, 2) : lines.join('\n'),
      });
    },
  }),
];
