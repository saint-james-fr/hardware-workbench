// Agent handoff prompt for the EDA adapter step. Kept in its own module (not workspace/ui.ts) so
// the schematic page does not depend on the big shared UI module's cache and stays easy to test.

export function buildEdaHandoffPrompt(input: {
  projectId?: string | null;
  name?: string | null;
  dir?: string | null;
  variantId?: string | null;
  circuitPath?: string | null;
  adapter?: string | null;
  edaProjectDir?: string | null;
  hasProject?: boolean;
}): string {
  const name = input.name || input.projectId || 'project';
  const dir = input.dir || '<project folder>';
  const adapter = input.adapter || 'easyeda-mcp';
  const variant = input.variantId || '<variant>';
  const circuit = input.circuitPath || `circuits/${variant}.yaml`;
  const edaDir = input.edaProjectDir || `eda/${name}`;
  const lines: string[] = [];
  lines.push(
    `Hand off Hardware Workbench project "${name}" at ${dir} to the EDA adapter "${adapter}".`,
  );
  lines.push(
    `Source of truth: variant "${variant}" netlist ${circuit}. Read hwb.yaml, spec/schematic-plan.md, ${circuit}, eda/manifest.yaml, locks/*.yaml and events/tool.jsonl first.`,
  );
  lines.push('');
  lines.push(
    'This handoff is agent-driven — do not expect the browser/app to run the EDA tool. Use the adapter CLI/MCP through the hardware-eda-sync skill.',
  );
  if (adapter === 'easyeda-mcp') {
    lines.push(
      `EasyEDA Pro (MCP/CLI): target folder project ${edaDir}/<name>.eprj3${input.hasProject ? ' (exists — update it rather than recreating)' : ' (create it)'}. Drive EasyEDA Pro with the workspace guard: run \`node scripts/easyeda-cli.mjs <args...>\` from the visualizer repo with full filesystem access; never launch EasyEDA Pro from a sandboxed shell (it pops "File Permission Denied" when it cannot write ~/Documents/EasyEDA-Pro and ~/.config/EasyEDA-Pro). Verify \`doctor\` first, use absolute forward-slash paths, \`open --path <abs> --headless true\`, and close sessions you opened.`,
    );
    lines.push(
      `Build the schematic from ${circuit} with net-label wiring (PO rule: short pin stubs labelled with the exact YAML net name, one canonical name per net, supplies via named power/ground labels). Place library symbols on a readable grid, set Convert-to-PCB on placed parts, then run format validate, schematic DRC and a JLCEDA netlist export; check netlist parity (nets/pins) against ${circuit}. Include the off-board/connector parts from the netlist.`,
    );
  } else if (adapter === 'kicad' || adapter === 'skidl') {
    lines.push(
      `KiCad/SKiDL adapter: produce/update the schematic + PCB source files under ${edaDir} from ${circuit} (use the adapter workflow/skill), validate them, and export the netlist for parity against ${circuit}.`,
    );
  } else {
    lines.push(
      `Adapter "${adapter}": import or emit the schematic artifacts from ${circuit} following the adapter workflow, then check netlist parity.`,
    );
  }
  lines.push(
    `Record results: update eda/manifest.yaml (adapter, project_dir, schematic source_netlist=${circuit}, revision, status, parity/DRC summaries and hashed exports), append meaningful commands to events/tool.jsonl and key choices to decisions/log.jsonl. Respect hwb.yaml eda.git_policy. Report the project path, parity/DRC status and any remaining gaps.`,
  );
  return lines.join('\n');
}
