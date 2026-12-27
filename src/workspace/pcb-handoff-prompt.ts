// Agent handoff prompt for PCB layout & fab (Scene 6). Complements schematic eda-handoff-prompt.ts.

import type { PcbReadiness } from '../shared/workspace-types.ts';

export type PcbHandoffMode = 'greenfield' | 'existing-pcb';

/** `ok` needs evidence for the active variant and revision; without evidence a step is `unknown`. */
export type PcbChecklistStep = {
  id: string;
  title: string;
  sub: string;
  /** `missing`: the file is not there. `unknown`: nothing says that the check was run. */
  state: 'ok' | 'fail' | 'missing' | 'unknown' | 'optional';
};

const count = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

export function detectPcbHandoffMode(readiness: PcbReadiness | null | undefined): PcbHandoffMode {
  if (readiness?.pcbExists) return 'existing-pcb';
  return 'greenfield';
}

type AdapterKind = 'easyeda' | 'kicad' | 'other';

const adapterKind = (adapter: string | null | undefined): AdapterKind => {
  if (adapter === 'easyeda-mcp') return 'easyeda';
  if (adapter === 'kicad' || adapter === 'skidl' || (typeof adapter === 'string' && /kicad/i.test(adapter))) {
    return 'kicad';
  }
  return 'other';
};

const baseName = (path: string): string => path.split('/').pop() ?? path;

export function buildPcbChecklist(input: {
  readiness: PcbReadiness | null | undefined;
  variantId: string | null;
  /** Netlist of the active variant, and the one its EDA schematic was made from. */
  circuitPath: string | null;
  schematicSourceNetlist: string | null;
  /** DRC result recorded for this variant. */
  drc: { ok: boolean; label: string } | null;
  /** Gerber files of the active revision that exist on disk. */
  gerbers: readonly string[];
  bomRevision: string | null;
  /** JLCPCB board spec exported for this variant and BOM revision. */
  jlcExport: string | null;
}): PcbChecklistStep[] {
  const r = input.readiness ?? null;
  const steps: PcbChecklistStep[] = [];
  const kind = adapterKind(r?.adapter);
  const tool = kind === 'easyeda' ? 'EasyEDA' : kind === 'kicad' ? 'KiCad' : 'the PCB tool';
  const revision = r?.revision ? `revision ${r.revision}` : 'this variant';
  const hasBoard = r?.pcbExists === true;

  const source = input.schematicSourceNetlist;
  const otherSource = source !== null && source !== input.circuitPath;
  steps.push({
    id: 'schematic',
    title: `Schematic in ${tool}`,
    sub: otherSource
      ? `Made from ${source}, not from ${input.circuitPath ?? 'this variant'}`
      : source !== null
        ? "Made from this variant's netlist"
        : 'No schematic is recorded for this variant in eda/manifest.yaml',
    state: source === null ? 'missing' : r?.schematicReady === true && !otherSource ? 'ok' : 'unknown',
  });

  steps.push({
    id: 'pcb-layout',
    title: `Board file in ${tool}`,
    sub: hasBoard ? baseName(r?.pcbPath ?? '') : 'No board file exists for this variant',
    state: hasBoard ? 'ok' : 'missing',
  });

  steps.push({
    id: 'drc',
    title: 'Design rule check (DRC)',
    sub: input.drc
      ? `${input.drc.label}, ${revision}`
      : `No result recorded for ${revision}. ${kind === 'kicad' ? 'Run kicad-cli pcb drc' : `Run the DRC in ${tool}`} and record it in eda/manifest.yaml`,
    state: !hasBoard || !input.drc ? 'unknown' : input.drc.ok ? 'ok' : 'fail',
  });

  const fab = r?.fabCheck;
  const fabCommand = `hwb pcb fab-check --variant ${input.variantId ?? '<id>'}`;
  steps.push({
    id: 'fab-check',
    title: 'Fab check on the board',
    sub:
      kind === 'easyeda'
        ? 'KiCad only. For EasyEDA, do the same checks by hand and record them in the HEA report'
        : fab
          ? `${count(fab.errors, 'error')}, ${count(fab.warnings, 'warning')}`
          : `Run ${fabCommand}`,
    state: !fab ? 'unknown' : fab.status === 'pass' ? 'ok' : 'fail',
  });

  steps.push({
    id: 'fab-export',
    title: 'Gerber files',
    sub: input.gerbers.length
      ? input.gerbers.map(baseName).join(', ')
      : `No Gerber file recorded for ${revision}. Add it with hwb pcb export-sync`,
    state: input.gerbers.length ? 'ok' : 'missing',
  });

  // Reads are not logged, so nothing in the project can prove this one.
  steps.push({
    id: 'fab-check-bundle',
    title: 'Fab check on the upload folder',
    sub: kind === 'easyeda' ? 'Check the exact files you upload by hand' : `Run ${fabCommand} --bundle <folder>`,
    state: 'unknown',
  });

  steps.push({
    id: 'jlc-csv',
    title: 'JLCPCB board spec (no parts)',
    sub: input.jlcExport ?? `Not exported for BOM ${input.bomRevision ?? '(none)'}. Use Exports on the BOM page`,
    state: input.jlcExport ? 'ok' : 'missing',
  });

  steps.push({
    id: 'order',
    title: 'Attach the PCB order',
    sub: 'After your own check of the fit, DRC and fab files. Use Attach order on the BOM page',
    state: 'optional',
  });

  return steps;
}

export type PcbHandoffPromptInput = {
  projectId?: string | null;
  name?: string | null;
  dir?: string | null;
  variantId?: string | null;
  circuitPath?: string | null;
  adapter?: string | null;
  edaProjectDir?: string | null;
  edaProjectName?: string | null;
  readiness: PcbReadiness | null | undefined;
  mode: PcbHandoffMode;
  bomRevision?: string | null;
  hasJlcExport?: boolean;
  edaGitPolicy?: string | null;
  locks?: Array<{
    ref: string;
    mpn?: string | null;
    status?: string | null;
    effectiveStatus?: string | null;
    staleReason?: string | null;
  }> | null;
  needsYou?: Array<{ title: string; detail?: string | null }> | null;
};

function joinForward(base: string, rel: string): string {
  const cleanRel = rel.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!base || /^<.*>$/.test(base.trim())) return cleanRel;
  if (/^\//.test(rel)) return rel.replace(/\\/g, '/');
  return `${base.replace(/\\/g, '/').replace(/\/+$/, '')}/${cleanRel}`;
}

function summarizePcbLocks(locks: PcbHandoffPromptInput['locks']): {
  line: string;
  hasBlockers: boolean;
} {
  if (!locks || locks.length === 0) {
    return { line: 'none recorded yet', hasBlockers: false };
  }
  const locked: string[] = [];
  const attention: string[] = [];
  for (const lock of locks) {
    const state = (lock.effectiveStatus || lock.status || 'unknown').toLowerCase();
    if (state === 'locked') locked.push(lock.ref);
    else
      attention.push(
        `${lock.ref}${lock.mpn ? ` (${lock.mpn})` : ''} [${lock.staleReason ? `${state}: ${lock.staleReason}` : state}]`,
      );
  }
  if (attention.length === 0) {
    return { line: `${locked.length} human-locked (${locked.join(', ')})`, hasBlockers: false };
  }
  return {
    line: `${locked.length} locked; ${attention.length} need attention — ${attention.join(', ')}`,
    hasBlockers: true,
  };
}

export function buildPcbHandoffPrompt(input: PcbHandoffPromptInput): string {
  const r = input.readiness ?? null;
  const name = input.name || input.projectId || 'project';
  const dir = input.dir || '<project folder>';
  const adapter = input.adapter || 'easyeda-mcp';
  const variant = input.variantId || '<variant>';
  const circuit = input.circuitPath || `circuits/${variant}.yaml`;
  const edaDir = input.edaProjectDir || r?.projectDir || `eda/${name}`;
  const edaName = input.edaProjectName || name;
  const indexRel = r?.indexPath || `${edaDir.replace(/\/+$/, '')}/${edaName}.eprj3`;
  const indexAbs = joinForward(dir, indexRel);
  const variantFlag = input.variantId ? ` --variant ${variant}` : '';
  const bomRev = input.bomRevision || '<bom-rev>';
  const modeLabel = input.mode === 'existing-pcb' ? 'existing PCB' : 'greenfield';
  const lockInfo = summarizePcbLocks(input.locks);

  const skills = [
    '.agents/skills/hardware-pcb-layout/SKILL.md',
    '.agents/skills/hardware-eda-sync/SKILL.md',
    '.agents/skills/hardware-bom-order/SKILL.md',
  ];
  if (lockInfo.hasBlockers) {
    skills.push('.agents/skills/hardware-pin-bridge/SKILL.md');
  }

  const lines: string[] = [];

  lines.push(`# PCB & Fab Handoff (Scene 6) — ${name} (${variant})`);
  lines.push('');
  lines.push(
    `PCB & fab handoff for Hardware Workbench project "${name}" at \`${dir}\` (adapter \`${adapter}\`, variant \`${variant}\`, mode **${modeLabel}**).`,
  );
  lines.push('Agent-driven only — the workspace PCB page does not drive the EDA tool.');
  lines.push('');

  lines.push('## Read first (skills & project state)');
  lines.push(`- Read skills first: ${skills.map((s) => `\`${s}\``).join(', ')}.`);
  lines.push(
    `- Run cold-start checks (CLI or \`hwb_*\` MCP): \`hwb status ${dir}\`, \`hwb schematic emit --project ${dir}${variantFlag}\` (must be ready), \`hwb pcb plan --project ${dir}\`, and \`hwb pcb emit --project ${dir}${variantFlag}\`.`,
  );
  lines.push(
    `- Read source files: \`hwb.yaml\`, \`spec/pcb-plan.md\`, \`${circuit}\`, \`eda/manifest.yaml\`, \`locks/*.yaml\`, and \`events/tool.jsonl\`.`,
  );
  if (adapter === 'easyeda-mcp') {
    lines.push(
      '- EasyEDA invoke recipes: `docs/workbench/easyeda-invoke/README.md` (`run-pcb-drc.mjs`, `export-gerber-hint.mjs`).',
    );
  }
  lines.push('');

  lines.push('## Live workspace snapshot');
  lines.push(`- Project dir: \`${dir}\``);
  lines.push(`- Variant & netlist: \`${variant}\` → \`${circuit}\``);
  lines.push(`- Adapter & mode: \`${adapter}\` — **${modeLabel}**`);
  lines.push(`- PCB readiness: \`${r?.status ?? 'unknown'}\` — ${r?.message ?? '(run hwb pcb emit)'}`);
  lines.push(`- Schematic gate: ${r?.schematicReady ? 'ready' : `not ready (${r?.schematicStatus ?? 'unknown'})`}`);
  if (adapter === 'easyeda-mcp') {
    lines.push(`- EDA project index: \`${indexRel}\`${r?.indexExists === false ? ' (missing)' : ''}`);
  }
  if (r?.pcbPath) {
    lines.push(`- PCB document: \`${r.pcbPath}\`${r.pcbStatus ? ` (status: ${r.pcbStatus})` : ''}`);
  } else if (r?.pcbSource) {
    lines.push(`- Declared PCB source (not found on disk): \`${r.pcbSource}\``);
  }
  lines.push(
    `- PCB revision & exports: \`${r?.revision ?? '—'}\` · ${r?.exports ?? 0} hashed export(s) recorded in eda/manifest.yaml`,
  );
  if (r?.drc) lines.push(`- PCB DRC: ${r.drc}`);
  const fab = r?.fabCheck;
  if (fab) lines.push(`- Fab check: ${fab.status} (${count(fab.errors, 'error')}, ${count(fab.warnings, 'warning')})`);
  lines.push(
    `- Active BOM revision: \`${bomRev}\` · JLC fab CSV: ${input.hasJlcExport ? 'present' : 'not exported yet'}`,
  );
  if (input.edaGitPolicy) {
    lines.push(`- EDA git policy: \`${input.edaGitPolicy}\``);
  }
  lines.push(`- Pinout locks (G2): ${lockInfo.line}`);
  if (input.needsYou && input.needsYou.length > 0) {
    const items = input.needsYou
      .slice(0, 4)
      .map((item) => (item.detail ? `${item.title} (${item.detail})` : item.title))
      .join('; ');
    lines.push(`- Open human items: ${items}`);
  }
  lines.push('');

  lines.push('## Hard rules & stop conditions');
  if (adapter === 'easyeda-mcp') {
    lines.push(
      '- **Never launch EasyEDA Pro from a sandboxed shell** — always run `node scripts/easyeda-cli.mjs <args...>` from the hardware-workbench repo with **full filesystem access**.',
    );
    lines.push(
      '- Do not edit `.epcb2` / `.eprj3` on disk while the EasyEDA GUI has the project open; close every headless session you open (`session close --session <id>`).',
    );
  }
  if (input.mode === 'existing-pcb') {
    lines.push('- **Do not recreate or overwrite the schematic from YAML** in **existing PCB** mode.');
  }
  lines.push(
    '- **Prerequisites:** if `hwb schematic emit` is not ready or required IC locks (G2) are stale/unlocked, stop and resolve those before claiming PCB-ready.',
  );
  lines.push(
    '- **No unhashed claims:** never claim fab-ready without hashed Gerber + pick-place + DRC exports recorded in `eda/manifest.yaml`.',
  );
  lines.push(
    '- **Human gate G7:** stop before placing any fab order — human must confirm enclosure/mechanical fit, DRC, and fab files first.',
  );
  lines.push('');

  lines.push('## Execution steps');
  if (adapter === 'easyeda-mcp') {
    lines.push(
      `1. Preflight EasyEDA bridge: \`node scripts/easyeda-cli.mjs doctor\` (confirm \`connected: true\`), then open headless: \`node scripts/easyeda-cli.mjs open --path ${indexAbs} --headless true\`.`,
    );
    if (input.mode === 'existing-pcb') {
      lines.push(
        `2. Inspect existing PCB doc \`${r?.pcbPath ?? '(discover .epcb2)'}\` without recreating the schematic. Verify footprints against BOM revision \`${bomRev}\` and board outline/mounting holes against \`spec/pcb-plan.md\`.`,
      );
      lines.push(
        '3. Run strict PCB DRC (`docs/workbench/easyeda-invoke/run-pcb-drc.mjs`) until 0 errors. If EasyEDA saved `.epcb2` omits `preferenceConfig`/`display` fields on generated records during `format validate`, patch minimally and re-verify headless.',
      );
    } else {
      lines.push(
        `2. From the verified schematic, ${r?.pcbPath ? 'update' : 'create'} the PCB: ensure **Convert to PCB** on all placed parts, set board outline & mounting holes per \`spec/pcb-plan.md\` (enclosure/mechanical decisions), and verify footprints match BOM revision \`${bomRev}\`.`,
      );
      lines.push(
        '3. Place and route (iterate `invoke` scripts + strict PCB DRC until 0 errors). If EasyEDA saved `.epcb2` omits `preferenceConfig`/`display` fields during `format validate`, patch minimally and re-verify headless.',
      );
    }
    lines.push(
      '4. Export Gerber zip + pick-and-place + DRC report (and optional JLCEDA netlist export for parity spot-check vs YAML). Close the headless session you opened.',
    );
    lines.push(
      `5. Ingest & hash versioned exports into \`pcb/versions/<revision>/\` and \`eda/manifest.yaml\`: \`hwb pcb export-sync --project ${dir}${variantFlag} --revision <rev> --file <abs-gerber.zip>:gerber --file <abs-cpl.csv>:pick-place --file <abs-drc.json>:drc\`.`,
    );
  } else if (adapter === 'kicad' || adapter === 'skidl') {
    lines.push(
      `1. Update or generate the KiCad PCB under \`${edaDir}\` from the verified schematic, matching board outline/mechanical constraints in \`spec/pcb-plan.md\` and footprints in BOM revision \`${bomRev}\`.`,
    );
    lines.push(
      `2. Run KiCad PCB DRC (\`kicad-cli pcb drc\`) until 0 errors, verify netlist parity against the YAML netlist, and run \`hwb pcb fab-check --project ${dir}${variantFlag}\` until 0 errors (constraints: \`spec/fab-constraints/${variant}.yaml\`, from the datasheets).`,
    );
    lines.push(
      `3. Export Gerber zip, drill files, and pick-and-place, then ingest & hash them with \`hwb pcb export-sync --project ${dir}${variantFlag} --revision <rev> --file <abs>:gerber ...\`. Then run the fab check again with \`--bundle <dir>\` on the exact folder that is uploaded.`,
    );
  } else {
    lines.push(
      `1. Emit/update PCB artifacts under \`${edaDir}\` per the \`${adapter}\` adapter workflow and \`spec/pcb-plan.md\`.`,
    );
    lines.push(
      `2. Run adapter PCB DRC until 0 errors, then copy exports into \`pcb/versions/<revision>/\` and hash them with \`hwb pcb export-sync --project ${dir}${variantFlag} --revision <rev> ...\`.`,
    );
  }
  const fabStep = adapter === 'easyeda-mcp' ? 6 : adapter === 'kicad' || adapter === 'skidl' ? 4 : 3;
  lines.push(
    `${fabStep}. Export JLC PCB fab-only CSV: \`hwb bom export --vendor jlcpcb --revision ${bomRev}${variant !== '<variant>' ? ` --variant ${variant}` : ''} --project ${dir}\`.`,
  );
  lines.push('');

  lines.push('## Record & report');
  lines.push(
    '- Update `eda/manifest.yaml` (`pcb.revision`, `pcb.status`, `pcb.drc`, `pcb.exports`, and `exports[]` sha256 rows), append commands/results to `events/tool.jsonl`, and log enclosure/fit/routing decisions in `decisions/log.jsonl`.',
  );
  lines.push(
    `- Re-run \`hwb validate ${dir}\` and \`hwb pcb emit --project ${dir}${variantFlag}\` to confirm readiness.`,
  );
  lines.push(
    '- Report back: project path, `hwb pcb emit` status, PCB DRC summary, versioned export paths + sha256, JLC CSV path, and remaining gaps / G7 items for human review.',
  );

  return lines.join('\n');
}
