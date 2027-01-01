import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { buildPartsCatalog, formatPartsCatalogMarkdown } from '../catalog.ts';
import {
  commitAgentVersion,
  labelVersion,
  listVersions,
  restoreVersion,
  variantYamlPath,
  type DeskRetention,
} from '../desk-state.ts';
import { buildContext, createProject, formatContextMarkdown, validateProject } from '../project.ts';
import { resolveInsideRoot } from '../safe-path.ts';
import { buildStatus, formatPrimeMarkdown, formatStatusMarkdown, primeProject } from '../status.ts';
import { appendDecisionEvent, appendSessionEvent, appendToolEvent, sha256Artifact, type EventBy } from '../tool-log.ts';
import { readRepoWorkspaceSettings } from '../workspace-tools.ts';
import {
  defineOperation,
  displayProjectPath,
  expandHome,
  formatValidateFinding,
  makeOutcome,
  resolveProjectDir,
  resolveProjectOutputPath,
} from './common.ts';
import { READ_ONLY, WRITE, WRITE_NON_DESTRUCTIVE } from './types.ts';

const retentionOf = (): DeskRetention => {
  const settings = readRepoWorkspaceSettings().retention;
  return { maxVersions: settings.deskHistoryMaxVersions, maxAgeDays: settings.deskHistoryMaxAgeDays };
};

export const projectOperations = [
  defineOperation({
    name: 'hwb_parts',
    cliToolName: 'parts',
    description:
      'List supported YAML part types, desk DIP ids, desk palette parts and simulator-model availability (read-only)',
    inputSchema: z.object({ json: z.boolean().optional().describe('Return catalog as JSON') }),
    annotations: READ_ONLY,
    run: ({ json }) => {
      const catalog = buildPartsCatalog();
      return makeOutcome({
        data: { catalog },
        jsonValue: catalog,
        text: json === true ? JSON.stringify(catalog, null, 2) : formatPartsCatalogMarkdown(catalog),
      });
    },
  }),
  defineOperation({
    name: 'hwb_validate',
    cliToolName: 'validate',
    description: 'Validate a hardware project directory with hwb conventions (read-only)',
    inputSchema: z.object({
      projectDir: z.string().describe('Project directory (absolute path or ~/...)'),
      strict: z.boolean().optional().describe('Treat validation warnings as errors (CLI --strict)'),
      json: z.boolean().optional().describe('Return findings as JSON'),
    }),
    annotations: READ_ONLY,
    run: ({ projectDir, strict, json }, ctx) => {
      const dir = resolveProjectDir(ctx, projectDir);
      const useStrict = strict ?? readRepoWorkspaceSettings().gateStrictness === 'strict';
      const { findings } = validateProject(dir, { strict: useStrict });
      const errors = findings.filter((finding) => finding.severity === 'error').length;
      const warnings = findings.filter((finding) => finding.severity === 'warning').length;
      const body =
        findings.length === 0
          ? 'HWB conventions: OK\n\n0 error(s), 0 warning(s)'
          : `${findings.map(formatValidateFinding).join('\n')}\n\n${errors} error(s), ${warnings} warning(s)`;
      return makeOutcome({
        ok: errors === 0,
        exitCode: errors > 0 ? 1 : 0,
        data: { projectDir: dir, findings },
        text: json === true ? JSON.stringify({ projectDir: dir, findings }, null, 2) : body,
      });
    },
  }),
  defineOperation({
    name: 'hwb_context',
    cliToolName: 'context',
    description: 'Return the cold-agent resume pack for a hardware project (read-only)',
    inputSchema: z.object({
      projectDir: z.string().describe('Project directory (absolute path or ~/...)'),
      json: z.boolean().optional().describe('Return context as JSON'),
    }),
    annotations: READ_ONLY,
    run: ({ projectDir, json }, ctx) => {
      const dir = resolveProjectDir(ctx, projectDir);
      const context = buildContext(dir);
      return makeOutcome({
        data: context,
        jsonValue: context,
        text: json === true ? JSON.stringify(context, null, 2) : formatContextMarkdown(context),
      });
    },
  }),
  defineOperation({
    name: 'hwb_status',
    cliToolName: 'status',
    description: 'Show hardware project gates, needs-you items, and next step (read-only)',
    inputSchema: z.object({
      projectDir: z.string().describe('Project directory (absolute path or ~/...)'),
      json: z.boolean().optional().describe('Return status as JSON'),
    }),
    annotations: READ_ONLY,
    run: ({ projectDir, json }, ctx) => {
      const dir = resolveProjectDir(ctx, projectDir);
      const status = buildStatus(dir);
      return makeOutcome({
        data: status,
        jsonValue: status,
        text: json === true ? JSON.stringify(status, null, 2) : formatStatusMarkdown(status),
      });
    },
  }),
  defineOperation({
    name: 'hwb_prime',
    cliToolName: 'prime',
    description: 'Session primer for a hardware project: reviewed skills + gates/next state (read-only)',
    inputSchema: z.object({
      projectDir: z.string().describe('Project directory (absolute path or ~/...)'),
      json: z.boolean().optional().describe('Return skills + status as JSON'),
    }),
    annotations: READ_ONLY,
    run: ({ projectDir, json }, ctx) => {
      const dir = resolveProjectDir(ctx, projectDir);
      const prime = primeProject(dir);
      const payload = { skills: prime.skills, status: prime.status };
      return makeOutcome({
        data: payload,
        jsonValue: payload,
        text: json === true ? JSON.stringify(payload, null, 2) : formatPrimeMarkdown(prime),
      });
    },
  }),
  defineOperation({
    name: 'hwb_desk_history',
    cliToolName: 'hwb desk history',
    description:
      'Version history of a project variant desk (Google-Docs style: every desk autosave, agent commit, direct file edit and restore), newest first (read-only)',
    inputSchema: z.object({
      projectDir: z.string().describe('Project directory (absolute path or ~/...)'),
      variant: z.string().describe('Variant id, e.g. prototype-v1 (circuits/<variant>.yaml)'),
    }),
    annotations: READ_ONLY,
    run: ({ projectDir, variant }, ctx) => {
      const dir = resolveProjectDir(ctx, projectDir);
      const versions = listVersions(dir, variant, variantYamlPath(dir, variant), { retention: retentionOf() });
      const lines = versions.map(
        (version) =>
          `${version.id}  ${version.ts}  ${version.author}  ${version.label ? `[${version.label}] ` : ''}${version.message ?? version.summary}`,
      );
      return makeOutcome({
        data: { versions },
        text: lines.join('\n') || '(no versions yet)',
      });
    },
  }),
  defineOperation({
    name: 'hwb_desk_commit',
    cliToolName: 'hwb desk commit',
    description:
      'After editing circuits/<variant>.yaml in a project, sign the current file as an agent version with what you changed (shows in the desk History as "Agent"; the open desk takes it in live and Ctrl+Z can undo it)',
    inputSchema: z.object({
      projectDir: z.string().describe('Project directory (absolute path or ~/...)'),
      variant: z.string().describe('Variant id, e.g. prototype-v1'),
      message: z.string().describe('What you changed and why, one line'),
    }),
    annotations: WRITE_NON_DESTRUCTIVE,
    run: ({ projectDir, variant, message }, ctx) => {
      const dir = resolveProjectDir(ctx, projectDir);
      const artifact = variantYamlPath(dir, variant);
      const version = commitAgentVersion(dir, variant, artifact, message, { retention: retentionOf() });
      const sha256 = sha256Artifact(join(dir, artifact));
      appendToolEvent(dir, {
        tool: ctx.toolLogName,
        inputs: { variant, message },
        outputs: {
          artifact,
          sha256,
          artifacts: [{ path: artifact, sha256 }],
          version_id: version.id,
          author: version.author,
        },
        exit: 0,
      });
      return makeOutcome({
        data: { version },
        text: `Version ${version.id} by agent: ${version.message ?? version.summary}`,
      });
    },
  }),
  defineOperation({
    name: 'hwb_desk_restore',
    cliToolName: 'hwb desk restore',
    description: 'Restore a desk history version as a new current version without losing history',
    inputSchema: z.object({
      projectDir: z.string(),
      variant: z.string(),
      versionId: z.string(),
    }),
    annotations: WRITE,
    run: ({ projectDir, variant, versionId }, ctx) => {
      const dir = resolveProjectDir(ctx, projectDir);
      const artifact = variantYamlPath(dir, variant);
      const result = restoreVersion(dir, variant, artifact, versionId, { retention: retentionOf() });
      const sha256 = sha256Artifact(join(dir, artifact));
      appendToolEvent(dir, {
        tool: ctx.toolLogName,
        inputs: { variant, version_id: versionId },
        outputs: {
          artifact,
          sha256,
          artifacts: [{ path: artifact, sha256 }],
          restored_from: versionId,
          version_id: result.version.id,
        },
        exit: 0,
      });
      return makeOutcome({
        data: { version: result.version, restoredFrom: versionId },
        text: `Restored ${versionId} as version ${result.version.id}`,
      });
    },
  }),
  defineOperation({
    name: 'hwb_desk_label',
    cliToolName: 'hwb desk label',
    description: 'Name (or un-name with an empty label) a desk history version',
    inputSchema: z.object({
      projectDir: z.string(),
      variant: z.string(),
      versionId: z.string(),
      label: z.string(),
    }),
    annotations: WRITE_NON_DESTRUCTIVE,
    run: ({ projectDir, variant, versionId, label }, ctx) => {
      const dir = resolveProjectDir(ctx, projectDir);
      const version = labelVersion(dir, variant, variantYamlPath(dir, variant), versionId, label);
      const artifact = `.hwb/desk-history/${variant}/index.jsonl`;
      const sha256 = sha256Artifact(join(dir, artifact));
      appendToolEvent(dir, {
        tool: ctx.toolLogName,
        inputs: { variant, version_id: versionId, label },
        outputs: {
          artifact,
          sha256,
          artifacts: [{ path: artifact, sha256 }],
          version_id: version.id,
          label: version.label ?? null,
        },
        exit: 0,
      });
      return makeOutcome({
        data: { version },
        text: version.label ? `Named ${versionId} “${version.label}”` : `Removed the name of ${versionId}`,
      });
    },
  }),
  defineOperation({
    name: 'hwb_project_new',
    cliToolName: 'hwb project new',
    description:
      'Scaffold a new full HWB project directory from the template (build medium, schematic/pcb adapters, eda git policy, verification mode, starter variant name and author identity options; workspace UI scaffold applies workspace settings defaults)',
    inputSchema: z.object({
      dir: z.string().describe('Target directory (absolute or relative to repo root)'),
      name: z.string().optional(),
      visualizerRepo: z.string().optional(),
      buildMedium: z.enum(['breadboard', 'perfboard', 'pcb']).optional(),
      deskMode: z.enum(['auto', 'skip']).optional(),
      assembly: z
        .object({
          smd: z.enum(['direct', 'breakout', 'mixed']).optional(),
          breakouts: z.array(z.string()).optional(),
        })
        .optional(),
      schematicAdapter: z.enum(['easyeda-mcp', 'kicad', 'skidl', 'import-only']).optional(),
      pcbAdapter: z.enum(['easyeda-mcp', 'kicad', 'skidl', 'import-only']).optional(),
      edaGitPolicy: z.enum(['track', 'ignore', 'manifest_only']).optional(),
      visualizationAdapter: z
        .enum(['none', 'blender'])
        .optional()
        .describe('Optional visualization adapter (none default or blender/Cycles)'),
      enclosureAdapter: z
        .enum(['none', 'build123d'])
        .optional()
        .describe('Optional 3D-printed enclosure adapter (none default)'),
      verificationMode: z.enum(['full-bench', 'desk-analysis']).optional(),
      variantName: z.string().optional(),
      authorName: z.string().optional(),
    }),
    annotations: WRITE,
    run: (input, ctx) => {
      const target = expandHome(input.dir);
      const absoluteTarget = target.startsWith('/') ? target : join(ctx.repoRoot, target);
      const created = createProject(absoluteTarget, {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.visualizerRepo !== undefined ? { visualizerRepo: input.visualizerRepo } : {}),
        ...(input.buildMedium !== undefined ? { buildMedium: input.buildMedium } : {}),
        ...(input.deskMode !== undefined ? { deskMode: input.deskMode } : {}),
        ...(input.assembly !== undefined ? { assembly: input.assembly } : {}),
        ...(input.schematicAdapter !== undefined ? { schematicAdapter: input.schematicAdapter } : {}),
        ...(input.pcbAdapter !== undefined ? { pcbAdapter: input.pcbAdapter } : {}),
        ...(input.edaGitPolicy !== undefined ? { edaGitPolicy: input.edaGitPolicy } : {}),
        ...(input.visualizationAdapter !== undefined ? { visualizationAdapter: input.visualizationAdapter } : {}),
        ...(input.enclosureAdapter !== undefined ? { enclosureAdapter: input.enclosureAdapter } : {}),
        ...(input.verificationMode !== undefined ? { verificationMode: input.verificationMode } : {}),
        ...(input.variantName !== undefined ? { variantName: input.variantName } : {}),
        ...(input.authorName !== undefined ? { authorName: input.authorName } : {}),
      });
      const hwbYamlSha = sha256Artifact(join(created, 'hwb.yaml'));
      appendToolEvent(created, {
        tool: ctx.toolLogName,
        inputs: {
          dir: created,
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.visualizerRepo !== undefined ? { visualizer_repo: input.visualizerRepo } : {}),
          ...(input.buildMedium !== undefined ? { build_medium: input.buildMedium } : {}),
          ...(input.deskMode !== undefined ? { desk_mode: input.deskMode } : {}),
          ...(input.assembly !== undefined ? { assembly: input.assembly } : {}),
          ...(input.schematicAdapter !== undefined ? { schematic_adapter: input.schematicAdapter } : {}),
          ...(input.pcbAdapter !== undefined ? { pcb_adapter: input.pcbAdapter } : {}),
          ...(input.edaGitPolicy !== undefined ? { eda_git_policy: input.edaGitPolicy } : {}),
          ...(input.visualizationAdapter !== undefined ? { visualization_adapter: input.visualizationAdapter } : {}),
          ...(input.enclosureAdapter !== undefined ? { enclosure_adapter: input.enclosureAdapter } : {}),
          ...(input.verificationMode !== undefined ? { verification_mode: input.verificationMode } : {}),
          ...(input.variantName !== undefined ? { variant: input.variantName } : {}),
          ...(input.authorName !== undefined ? { actor: input.authorName } : {}),
        },
        outputs: {
          artifact: 'hwb.yaml',
          sha256: hwbYamlSha,
          artifacts: [{ path: 'hwb.yaml', sha256: hwbYamlSha }],
          project_dir: created,
        },
        exit: 0,
        note: 'scaffolded from project template',
      });
      return makeOutcome({
        data: { project_dir: created },
        text: `Created full HWB project at ${created}`,
      });
    },
  }),
  defineOperation({
    name: 'hwb_log',
    cliToolName: 'hwb log',
    description:
      'Append a schema-valid decision (stream decision → decisions/log.jsonl) or session event (stream session → events/session.jsonl); defaults by: agent and returns the JSON event (does not self-log a tool event)',
    inputSchema: z.object({
      projectDir: z.string(),
      stream: z.enum(['decision', 'session']),
      kind: z
        .string()
        .optional()
        .describe('Session event kind (required for session; decision defaults to kind decision)'),
      topic: z.string().optional().describe('Decision topic (required for decision stream)'),
      decision: z.string().optional().describe('Decision text (required for decision stream)'),
      body: z.string().optional().describe('Session body text (required for session stream)'),
      scene: z.number().int().min(1).max(7).optional(),
      by: z.enum(['human', 'agent', 'tool']).optional().describe('Defaults to agent'),
      actor: z.string().optional().describe('Optional human author name'),
      rejected: z.array(z.string()).optional().describe('Rejected alternatives (decision stream)'),
      refs: z.array(z.string()).optional().describe('Paths or URLs (decision stream)'),
      needsYou: z.boolean().optional().describe('Marks an open question needing the PO (session stream)'),
      needs_you: z.boolean().optional().describe('Alias of needsYou (JSONL field name)'),
      resolved: z.boolean().optional().describe('Marks a session item resolved'),
    }),
    annotations: WRITE,
    mcpDefaultJson: true,
    run: (input, ctx) => {
      const dir = resolveProjectDir(ctx, input.projectDir);
      const eventBy: EventBy | undefined = input.by;
      const actor = input.actor?.trim() || undefined;
      if (input.stream === 'decision') {
        if (input.topic === undefined || input.decision === undefined) {
          throw new Error('hwb_log decision stream requires `topic` and `decision`');
        }
        const event = appendDecisionEvent(dir, {
          ...(input.kind !== undefined ? { kind: input.kind } : {}),
          topic: input.topic,
          decision: input.decision,
          ...(input.scene !== undefined ? { scene: input.scene } : {}),
          ...(eventBy !== undefined ? { by: eventBy } : {}),
          ...(actor !== undefined ? { actor } : {}),
          ...(input.rejected !== undefined ? { rejected: input.rejected } : {}),
          ...(input.refs !== undefined ? { refs: input.refs } : {}),
        });
        return makeOutcome({
          data: event,
          text: `Logged decision ${String(event.topic ?? input.topic)} → decisions/log.jsonl`,
        });
      }
      if (input.kind === undefined || input.body === undefined) {
        throw new Error('hwb_log session stream requires `kind` and `body`');
      }
      const event = appendSessionEvent(dir, {
        kind: input.kind,
        body: input.body,
        ...(input.scene !== undefined ? { scene: input.scene } : {}),
        ...(eventBy !== undefined ? { by: eventBy } : {}),
        ...(actor !== undefined ? { actor } : {}),
        ...(input.needsYou !== undefined || input.needs_you !== undefined
          ? { needs_you: input.needsYou ?? input.needs_you }
          : {}),
        ...(input.resolved !== undefined ? { resolved: input.resolved } : {}),
      });
      return makeOutcome({
        data: event,
        text: `Logged session ${String(event.kind ?? input.kind)} → events/session.jsonl`,
      });
    },
  }),
  defineOperation({
    name: 'hwb_project_file_read',
    cliToolName: 'hwb file read',
    description:
      'Read a text file inside a linked hardware project (project-relative path; read-only). Use project-file-write for spec/notes/bench-scenario/circuit authoring.',
    inputSchema: z.object({
      projectDir: z.string(),
      path: z.string().describe('Project-relative file path, e.g. spec/goals.md or circuits/prototype-v1.yaml'),
      json: z.boolean().optional().describe('Return JSON {path, content, bytes} instead of raw content'),
    }),
    annotations: READ_ONLY,
    run: ({ projectDir, path, json }, ctx) => {
      const dir = resolveProjectDir(ctx, projectDir);
      const abs = resolveInsideRoot(dir, path, { label: 'Read path' });
      if (!existsSync(abs) || !statSync(abs).isFile()) throw new Error(`Project file not found: ${path}`);
      const buffer = readFileSync(abs);
      if (buffer.includes(0)) {
        throw new Error(`Project file is binary and cannot be read as text: ${path}`);
      }
      const content = buffer.toString('utf8');
      const rel = displayProjectPath(dir, abs);
      return makeOutcome({
        data: { path: rel, content, bytes: buffer.byteLength },
        jsonValue: { path: rel, content, bytes: buffer.byteLength },
        text: json === true ? JSON.stringify({ path: rel, content, bytes: buffer.byteLength }, null, 2) : content,
      });
    },
  }),
  defineOperation({
    name: 'hwb_project_file_write',
    cliToolName: 'hwb file write',
    description:
      'Write a project text file under spec/, circuits/, notes/notes.md, or reports/debug-scenarios/ (project-relative; safe-path checked; desk-pinned circuit layouts are preserved unless layoutReset is true). Auto-logs a tool.run event.',
    inputSchema: z.object({
      projectDir: z.string(),
      path: z
        .string()
        .describe('Project-relative path under spec/, circuits/, notes/notes.md, or reports/debug-scenarios/'),
      content: z.string(),
      layoutReset: z
        .boolean()
        .optional()
        .describe('Allow dropping a desk-pinned placement/wires layout on a circuit YAML'),
      json: z.boolean().optional(),
    }),
    annotations: WRITE,
    run: (input, ctx) => {
      const dir = resolveProjectDir(ctx, input.projectDir);
      const normalized = input.path.replaceAll('\\', '/').replace(/^\.\//, '');
      if (normalized.startsWith('notes/') && normalized !== 'notes/notes.md') {
        throw new Error('Only notes/notes.md is writable under notes/');
      }
      if (normalized.startsWith('spec/') && !/\.md$/i.test(normalized)) {
        throw new Error('Spec writes must be markdown files under spec/');
      }
      if (normalized.startsWith('circuits/') && !/\.ya?ml$/i.test(normalized)) {
        throw new Error('Circuit writes must be YAML files under circuits/');
      }
      if (normalized.startsWith('reports/debug-scenarios/') && !/\.ya?ml$/i.test(normalized)) {
        throw new Error('Bench scenario writes must be YAML files under reports/debug-scenarios/');
      }
      const abs = resolveProjectOutputPath(dir, normalized, ['spec', 'circuits', 'notes', 'reports/debug-scenarios']);
      if (normalized.startsWith('circuits/') && existsSync(abs) && input.layoutReset !== true) {
        const before = parseYaml(readFileSync(abs, 'utf8'));
        const after = parseYaml(input.content);
        const pinned =
          typeof before === 'object' &&
          before !== null &&
          (before as { meta?: { layout?: string } }).meta?.layout === 'desk';
        const afterRecord = typeof after === 'object' && after !== null ? (after as Record<string, unknown>) : {};
        if (pinned && (afterRecord.placement === undefined || afterRecord.wires === undefined)) {
          return makeOutcome({
            ok: false,
            isError: true,
            exitCode: 1,
            data: { code: 'DESK_LAYOUT_KEPT' },
            text: `Refused: ${normalized} holds a layout a human arranged on the desk (meta.layout: desk). Keep its placement/wires sections (edit parts/nets only; new parts are placed around them), or pass layoutReset: true to discard it.`,
          });
        }
      }
      const bytes = Buffer.byteLength(input.content, 'utf8');
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, input.content, 'utf8');
      const sha = sha256Artifact(abs);
      const rel = displayProjectPath(dir, abs);
      appendToolEvent(dir, {
        tool: ctx.toolLogName,
        inputs: {
          path: rel,
          bytes,
          layout_reset: input.layoutReset === true,
        },
        outputs: {
          artifact: rel,
          sha256: sha,
          artifacts: [{ path: rel, sha256: sha }],
          bytes,
        },
        exit: 0,
      });
      return makeOutcome({
        data: { path: rel, sha256: sha, bytes },
        text: `Wrote ${rel} (${bytes} bytes)`,
      });
    },
  }),
];
