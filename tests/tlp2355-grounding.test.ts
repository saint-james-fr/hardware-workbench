import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { stringify as stringifyYaml } from 'yaml';
import {
  kicadNetlistToBredbordDoc,
  parseKicadNetlist,
  type ImportPartMapping,
} from '../src/harness/adapters';
import { makeTempProject, validateProject } from '../src/harness/project';

const FIXTURES = join(import.meta.dirname, 'fixtures');
const temps: string[] = [];
const track = (dir: string): string => {
  temps.push(join(dir, '..'));
  return dir;
};

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const correctLock = (pinout: Record<string, string>): string =>
  stringifyYaml({
    ref: 'U3',
    mpn: 'TLP2355',
    package: 'BOB-13655 (SO-6 on DIP-8)',
    status: 'draft',
    pinout,
    evidence: [],
  });

describe('TLP2355 BOB-13655 grounding regression fixture (Clocker lesson)', () => {
  it('maps SO-6 chip pins through the SparkFun BOB-13655 pads to DIP 1/3/6/7/8, not chip numbers', () => {
    const netText = readFileSync(join(FIXTURES, 'tlp2355-bob-13655.net'), 'utf8');
    const mapping = JSON.parse(
      readFileSync(join(FIXTURES, 'tlp2355-bob-13655.mapping.json'), 'utf8'),
    ) as Record<string, ImportPartMapping>;
    const result = kicadNetlistToBredbordDoc(parseKicadNetlist(netText), {
      name: 'clocker-tlp2355-fixture',
      mapping,
    });
    expect(result.unmappedRefs).toEqual([]);
    expect(result.doc.parts.U3).toMatchObject({ type: 'tlp-optocoupler', part: 'TLP2355' });
    // Chip SO-6 pin 1→DIP 1, 3→DIP 3 like the old plan; 4 GND→DIP 6, 5 VO→DIP 7, 6 VCC→DIP 8 (corrected).
    expect(result.doc.nets.CLK_J1).toEqual(['U3.1']);
    expect(result.doc.nets.GND).toEqual(['U3.3']);
    expect(result.doc.nets.GND_ISO).toEqual(['U3.6']);
    expect(result.doc.nets.J1_TIP).toEqual(['U3.7']);
    expect(result.doc.nets['+5V_ISO']).toEqual(['U3.8']);
    // BOB pads 2, 4, 5 are deliberately unconnected (the three consecutive chip leads land on 6/7/8).
    expect(result.doc.unconnected).toEqual(['U3.2', 'U3.4', 'U3.5']);
  });

  it('accepts the breakout-layer lock and catches a chip-pin-layer lock collapse in hwb validate', () => {
    const netText = readFileSync(join(FIXTURES, 'tlp2355-bob-13655.net'), 'utf8');
    const mapping = JSON.parse(
      readFileSync(join(FIXTURES, 'tlp2355-bob-13655.mapping.json'), 'utf8'),
    ) as Record<string, ImportPartMapping>;
    const converted = kicadNetlistToBredbordDoc(parseKicadNetlist(netText), {
      name: 'clocker-tlp2355',
      mapping,
    });
    const project = track(makeTempProject({ name: 'tlp2355-grounding' }));
    writeFileSync(join(project, 'circuits/clocker-optos.yaml'), stringifyYaml(converted.doc));
    writeFileSync(
      join(project, 'locks/u3-tlp2355.yaml'),
      correctLock({
        '1': 'A (chip pin 1)',
        '2': 'NC (BOB pad 2)',
        '3': 'K (chip pin 3)',
        '4': 'NC (BOB pad 4)',
        '5': 'NC (BOB pad 5)',
        '6': 'GND_ISO (chip pin 4)',
        '7': 'VO (chip pin 5)',
        '8': 'VCC / +5V_ISO (chip pin 6)',
      }),
    );
    const correctFindings = validateProject(project).findings.filter(
      (finding) => finding.code.startsWith('LOCK_') || finding.code.startsWith('CIRCUIT_'),
    );
    expect(correctFindings).toEqual([]);

    // Old layer-collapse mistake: put chip SO-6 pin numbers/functions into the lock instead of DIP pads.
    writeFileSync(
      join(project, 'locks/u3-tlp2355.yaml'),
      correctLock({
        '1': 'A (chip pin 1)',
        '3': 'K (chip pin 3)',
        '4': 'GND_ISO (chip pin 4)',
        '5': 'VO (chip pin 5)',
        '6': 'VCC / +5V_ISO (chip pin 6)',
      }),
    );
    const wrongFindings = validateProject(project).findings;
    const missing = wrongFindings.find((finding) => finding.code === 'LOCK_PINOUT_MISSING');
    expect(missing).toBeDefined();
    expect(missing?.expected).toContain('7');
    expect(missing?.expected).toContain('8');
    expect(missing?.expected).toContain('2');
  });
});
