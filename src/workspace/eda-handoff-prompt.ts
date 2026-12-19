// Agent handoff prompt for the EDA adapter step. Kept in its own module (not workspace/ui.ts) so
// the schematic page does not depend on the big shared UI module's cache and stays easy to test.

export type HandoffLockSummary = {
  ref: string;
  mpn?: string | null;
  status?: string | null;
  effectiveStatus?: string | null;
  staleReason?: string | null;
};

export type HandoffNeedsYouItem = {
  title: string;
  detail?: string | null;
};

export type EdaHandoffPromptInput = {
  projectId?: string | null;
  name?: string | null;
  dir?: string | null;
  variantId?: string | null;
  circuitPath?: string | null;
  adapter?: string | null;
  edaProjectDir?: string | null;
  edaProjectName?: string | null;
  /** Concrete project file path (e.g. eda/demo-pedal/demo-pedal.eprj3) when known. */
  primaryPath?: string | null;
  hasProject?: boolean;
  /** Source netlist currently recorded in eda/manifest.yaml, if any. */
  manifestSourceNetlist?: string | null;
  /** True when the manifest's schematic source_netlist differs from the selected variant circuitPath. */
  stale?: boolean;
  bomRevision?: string | null;
  edaGitPolicy?: string | null;
  locks?: HandoffLockSummary[] | null;
  needsYou?: HandoffNeedsYouItem[] | null;
};

function joinForward(base: string, rel: string): string {
  const cleanRel = rel.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!base || /^<.*>$/.test(base.trim())) return cleanRel;
  if (/^\//.test(rel)) return rel.replace(/\\/g, '/');
  return `${base.replace(/\\/g, '/').replace(/\/+$/, '')}/${cleanRel}`;
}

function summarizeLocks(locks: HandoffLockSummary[] | null | undefined): {
  line: string;
  hasBlockers: boolean;
} {
  if (!locks || locks.length === 0) {
    return {
      line: 'none recorded yet (verify pinouts with `hardware-datasheet` + `hardware-pin-bridge` before placing ICs)',
      hasBlockers: false,
    };
  }
  const locked: string[] = [];
  const attention: string[] = [];
  for (const lock of locks) {
    const state = (lock.effectiveStatus || lock.status || 'unknown').toLowerCase();
    if (state === 'locked') {
      locked.push(lock.ref);
    } else {
      const detail = lock.staleReason ? `${state}: ${lock.staleReason}` : state;
      attention.push(`${lock.ref}${lock.mpn ? ` (${lock.mpn})` : ''} [${detail}]`);
    }
  }
  if (attention.length === 0) {
    return { line: `${locked.length} human-locked (${locked.join(', ')})`, hasBlockers: false };
  }
  return {
    line: `${locked.length} locked; ${attention.length} need attention — ${attention.join(', ')}`,
    hasBlockers: true,
  };
}

export function buildEdaHandoffPrompt(input: EdaHandoffPromptInput): string {
  const name = input.name || input.projectId || 'project';
  const dir = input.dir || '<project folder>';
  const adapter = input.adapter || 'easyeda-mcp';
  const variant = input.variantId || '<variant>';
  const circuit = input.circuitPath || `circuits/${variant}.yaml`;
  const edaDir = input.edaProjectDir || `eda/${name}`;
  const edaName = input.edaProjectName || name;
  const defaultEprj = `${edaDir.replace(/\/+$/, '')}/${edaName}.eprj3`;
  const targetEprjRel =
    input.primaryPath && input.primaryPath.endsWith('.eprj3') ? input.primaryPath : defaultEprj;
  const targetEprjAbs = joinForward(dir, targetEprjRel);
  const modeLabel = input.stale
    ? `re-emit stale schematic (${input.manifestSourceNetlist ?? 'previous netlist'} → ${circuit})`
    : input.hasProject
      ? 'update existing EDA project'
      : 'create new EDA project';

  const lockInfo = summarizeLocks(input.locks);
  const skills = ['.cursor/skills/hardware-eda-sync/SKILL.md', '.cursor/skills/hardware-pin-bridge/SKILL.md'];
  if (lockInfo.hasBlockers || !input.locks?.length) {
    skills.push('.cursor/skills/hardware-datasheet/SKILL.md');
  }
  if (adapter === 'kicad' || adapter === 'skidl') {
    skills.push('skidl-circuit-design (when using SKiDL)');
  }

  const lines: string[] = [];

  lines.push(`# EDA Schematic Handoff — ${name} (${variant})`);
  lines.push('');
  lines.push(
    `Hand off Hardware Workbench project "${name}" at \`${dir}\` to EDA adapter \`${adapter}\` (${modeLabel}).`,
  );
  lines.push(
    'This handoff is agent-driven — do not expect the browser/workspace app to drive the EDA tool.',
  );
  lines.push('');

  lines.push('## Read first (skills & project state)');
  lines.push(`- Read skills first: ${skills.map((s) => `\`${s}\``).join(', ')}.`);
  lines.push(
    `- Run cold-start checks (CLI or \`hwb_*\` MCP): \`hwb status ${dir}\`, \`hwb validate ${dir}\`, and \`hwb schematic emit --project ${dir}\`.`,
  );
  lines.push(
    `- Read source files: \`hwb.yaml\`, \`spec/schematic-plan.md\`, \`${circuit}\` (source of truth), \`eda/manifest.yaml\`, \`locks/*.yaml\`, and \`events/tool.jsonl\`.`,
  );
  lines.push('');

  lines.push('## Live workspace snapshot');
  lines.push(`- Project dir: \`${dir}\``);
  lines.push(`- Variant & netlist: \`${variant}\` → \`${circuit}\``);
  lines.push(`- Adapter & mode: \`${adapter}\` — ${modeLabel}`);
  lines.push(`- EDA project target: \`${adapter === 'easyeda-mcp' ? targetEprjRel : edaDir}\``);
  if (input.bomRevision) {
    lines.push(`- Active BOM revision: \`${input.bomRevision}\``);
  }
  if (input.edaGitPolicy) {
    lines.push(`- EDA git policy: \`${input.edaGitPolicy}\``);
  }
  lines.push(`- Pinout locks (G2): ${lockInfo.line}`);
  if (input.stale && input.manifestSourceNetlist) {
    lines.push(
      `- Stale notice: \`eda/manifest.yaml\` currently tracks \`${input.manifestSourceNetlist}\`, not \`${circuit}\` — reconcile schematic and manifest to \`${circuit}\`.`,
    );
  }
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
      '- **EasyEDA sandbox rule:** never launch EasyEDA Pro from a sandboxed shell (it pops "File Permission Denied" when it cannot write `~/Documents/EasyEDA-Pro/` and `~/.config/EasyEDA-Pro/`). Always run `node scripts/easyeda-cli.mjs <args...>` from the hardware-workbench repo with full filesystem access.',
    );
    lines.push(
      '- Do not edit `.eprj3` / `.esch2` files on disk while the EasyEDA GUI has the project open; use the CLI/MCP `invoke` API and close every headless session you open (`session close --session <id>`).',
    );
    lines.push(
      '- **Net-label wiring (PO rule):** no long point-to-point wires. Place library symbols on a readable grid with short pin stubs labelled with the exact YAML net name (one canonical name per net; supplies via named power/ground labels/flags).',
    );
  }
  lines.push(
    '- **Three-layer grounding:** keep datasheet pinout (`locks/*.yaml`), breakout/module map (`modules/*.yaml`), and circuit netlist (`circuits/*.yaml`) separate — never collapse or invent pin mappings.',
  );
  lines.push(
    '- **Human-only locks (G2):** never mark a lock `locked` or `locked_by: human`. If a required IC lock is missing or stale, prepare evidence/draft lock and stop to flag it for human sign-off before claiming schematic-ready.',
  );
  lines.push('');

  lines.push('## Execution steps');
  if (adapter === 'easyeda-mcp') {
    lines.push(
      '1. Preflight EasyEDA bridge: `node scripts/easyeda-cli.mjs doctor` (confirm `connected: true`). Discover APIs via `doc api --class-name DMT_Schematic` rather than guessing.',
    );
    lines.push(
      `2. Open project headless with absolute forward-slash path: \`node scripts/easyeda-cli.mjs open --path ${targetEprjAbs} --headless true\`${input.hasProject ? ' (update the existing project rather than recreating it).' : ' (create the folder project first if missing).'}`,
    );
    lines.push(
      `3. Populate/sync schematic from \`${circuit}\` using net-label wiring, including all off-board/connector parts from the netlist. Set **Convert to PCB** on every placed part (otherwise JLCEDA netlist export omits components).`,
    );
    lines.push(
      `4. Run \`format validate\` on generated \`.esch2\`, run schematic DRC (0 errors), and export a JLCEDA netlist; verify exact net + pin count parity against \`${circuit}\`.`,
    );
    lines.push(
      '5. Close the headless session you opened (`session close --session <id>`), leaving any user GUI session untouched.',
    );
  } else if (adapter === 'kicad' || adapter === 'skidl') {
    lines.push(
      `1. Generate or update the schematic source files under \`${edaDir}\` from \`${circuit}\` (follow \`spec/schematic-plan.md\` and the KiCad/SKiDL workflow; use \`hwb adapter kicad-import\` only when importing an existing \`.net\` into YAML).`,
    );
    lines.push(
      `2. Run ERC / schematic validation (0 errors) and export a netlist from the generated schematic.`,
    );
    lines.push(
      `3. Verify net + pin parity against \`${circuit}\` (including connectors/off-board parts and \`unconnected\` pins) and confirm footprint assignments match${input.bomRevision ? ` BOM revision \`${input.bomRevision}\`` : ' the current BOM'}.`,
    );
  } else {
    lines.push(
      `1. Import or emit the schematic artifacts under \`${edaDir}\` from \`${circuit}\` following the \`${adapter}\` adapter workflow.`,
    );
    lines.push(
      `2. Run adapter ERC/DRC and export a netlist, then verify exact net + pin parity against \`${circuit}\`.`,
    );
  }
  lines.push('');

  lines.push('## Record & report');
  lines.push(
    `- Update \`eda/manifest.yaml\` (\`adapter: ${adapter}\`, \`project_dir\`, \`schematic.source_netlist: ${circuit}\`, revision, status, parity & DRC summaries, and hashed \`exports[]\` rows).`,
  );
  lines.push(
    '- Append meaningful commands/results to `events/tool.jsonl` and any schematic/part choices to `decisions/log.jsonl`. Respect `hwb.yaml` `eda.git_policy`.',
  );
  lines.push(
    `- Re-run \`hwb validate ${dir}\` and \`hwb schematic emit --project ${dir}\` to confirm the schematic gate is green.`,
  );
  lines.push(
    '- Report back: EDA project path, netlist parity counts, schematic DRC summary, updated manifest/export paths + sha256, and any open lock/gate blockers.',
  );

  return lines.join('\n');
}
