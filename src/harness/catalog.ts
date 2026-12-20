// Catalog metadata exposed to agents (CLI `hwb parts` + MCP `hwb_parts`).
// Single source of truth: the compile YAML mapping (`listYamlPartTypes`) and the
// bredbord desk palette (`PARTS` + simulator models in `CHIP_MODELS`).

import { listYamlPartTypes } from '../engine/compile/intent/parts-from-spec.ts';
import { PARTS, pinCount, type PartDef } from '../engine/parts.ts';
import { CHIP_MODELS } from '../engine/sim/chips.ts';

export type CatalogDeskPart = {
  id: string;
  kind: PartDef['kind'];
  title: string;
  subtitle: string;
  pins: number | null;
  /** true = modelled by the simulator, false = unmodelled, null = connector/not applicable */
  simModel: boolean | null;
};

export type PartsCatalog = {
  yaml: {
    rigid: string[];
    flexible: string[];
    offBoard: string[];
    /** Explicit compile footprints (mostly datasheet MPNs). */
    knownDips: string[];
    /** Desk DIP def ids accepted as `{ type: dip, part: <id> }` (no `pins:` required). */
    deskDips: string[];
  };
  desk: CatalogDeskPart[];
};

const simModelled = (def: PartDef): boolean | null => {
  switch (def.kind) {
    case 'resistor':
    case 'led':
    case 'diode':
    case 'pot':
    case 'slide':
    case 'pushswitch':
    case 'button':
    case 'dipswitch':
    case 'display':
    case 'bargraph':
    case 'network':
    case 'transistor':
    case 'capacitor':
    case 'power':
    case 'nano':
    case 'pico':
    case 'lcd':
      return true;
    case 'dip':
      return CHIP_MODELS[def.id] !== undefined;
    case 'sip':
      return def.id === 'b0505s';
    case 'jack':
      return null;
    default:
      return false;
  }
};

export const buildPartsCatalog = (): PartsCatalog => {
  const yaml = listYamlPartTypes();
  const desk = Object.values(PARTS)
    .map((def): CatalogDeskPart => ({
      id: def.id,
      kind: def.kind,
      title: def.title,
      subtitle: def.subtitle,
      pins: def.kind === 'jack' || def.kind === 'transistor' || def.kind === 'power' ? null : pinCount(def),
      simModel: simModelled(def),
    }))
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
  return { yaml, desk };
};

export const formatPartsCatalogMarkdown = (catalog: PartsCatalog = buildPartsCatalog()): string => {
  const lines: string[] = [];
  lines.push('# HWB parts catalog');
  lines.push('');
  lines.push('## YAML `parts[].type` values accepted by the compiler');
  lines.push('');
  lines.push(`- rigid (\`type: <t>\`): ${catalog.yaml.rigid.map((t) => `\`${t}\``).join(', ')}`);
  lines.push(`- flexible (\`type: <t>\`): ${catalog.yaml.flexible.map((t) => `\`${t}\``).join(', ')}`);
  lines.push(
    `- off-board (\`type: <t>\` + \`offBoard\` + \`terminals\`): ${catalog.yaml.offBoard.map((t) => `\`${t}\``).join(', ')}`,
  );
  lines.push('');
  lines.push('## Desk DIP parts (`{ type: dip, part: <id> }`, `pins:` optional)');
  lines.push('');
  const dips = catalog.desk.filter((p) => p.kind === 'dip');
  lines.push('| part id | pins | sim model | title |');
  lines.push('| --- | --- | --- | --- |');
  for (const p of dips) {
    lines.push(
      `| \`${p.id}\` | ${p.pins ?? '—'} | ${p.simModel === true ? 'yes' : 'no'} | ${p.title} — ${p.subtitle} |`,
    );
  }
  lines.push('');
  lines.push('## Notes');
  lines.push('');
  lines.push(
    '- `type: dip, part: <id>` accepts any desk DIP id above; the MPN is usually not the def id (use `NE555`, not `NE555P`).',
  );
  lines.push(
    '- A generic `{ type: dip, part: X, pins: N }` still compiles only if `X` exists in the desk palette; compile rejects unknown desk defs instead of emitting a document the desk would silently drop.',
  );
  lines.push(
    '- Displays/controls newly exposed to YAML: `lcd-1602`, `7seg-cc`/`7seg-ca` (+ `color:`), `bargraph`, `button`, `slide-switch`, `push-switch`, `dip-switch-4`/`dip-switch-8`, `nano`, `power`.',
  );
  lines.push(
    '- `potentiometer` accepts a `value:` label, but the desk/sim footprint is the fixed 10k pot footprint; `value` is not simulated as a different resistance yet.',
  );
  lines.push(
    '- Simulator model column comes from `CHIP_MODELS` / part kind; `no` parts still compile/LVS but readings may float/inert.',
  );
  lines.push('');
  lines.push('## Desk palette (all `PARTS` defs)');
  lines.push('');
  lines.push('| def id | kind | title | subtitle | sim |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const p of catalog.desk) {
    const sim = p.simModel === null ? 'connector' : p.simModel ? 'yes' : 'no';
    lines.push(`| \`${p.id}\` | ${p.kind} | ${p.title} | ${p.subtitle} | ${sim} |`);
  }
  lines.push('');
  return lines.join('\n');
};
