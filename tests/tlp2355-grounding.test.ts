import { createHash } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { stringify as stringifyYaml } from 'yaml';
import {
  kicadNetlistToBredbordDoc,
  parseKicadNetlist,
  type ImportPartMapping,
} from '../src/harness/adapters';
import { evidenceSha256, pinoutSha256 } from '../src/harness/lock-hashes';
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

const FULL_PINOUT = {
  '1': 'A (chip pin 1)',
  '2': 'NC (BOB pad 2)',
  '3': 'K (chip pin 3)',
  '4': 'NC (BOB pad 4)',
  '5': 'NC (BOB pad 5)',
  '6': 'GND_ISO (chip pin 4)',
  '7': 'VO (chip pin 5)',
  '8': 'VCC / +5V_ISO (chip pin 6)',
};

const seedDatasheet = (project: string, mpn: string): string => {
  const pdf = Buffer.from('%PDF-1.4\n% TLP2355 breakout datasheet\n');
  const sha = createHash('sha256').update(pdf).digest('hex');
  writeFileSync(join(project, `datasheets/${mpn}.pdf`), pdf);
  writeFileSync(
    join(project, `datasheets/${mpn}.sha256.json`),
    JSON.stringify({
      mpn,
      file: `datasheets/${mpn}.pdf`,
      sha256: sha,
      bytes: pdf.byteLength,
      source: 'https://example.test/TLP2355.pdf',
      fetched_at: '2026-12-18T09:00:00Z',
    }),
    'utf8',
  );
  return sha;
};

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

  it('accepts a locked breakout-layer lock with a valid sidecar and digest binding', () => {
    const netText = readFileSync(join(FIXTURES, 'tlp2355-bob-13655.net'), 'utf8');
    const mapping = JSON.parse(
      readFileSync(join(FIXTURES, 'tlp2355-bob-13655.mapping.json'), 'utf8'),
    ) as Record<string, ImportPartMapping>;
    const converted = kicadNetlistToBredbordDoc(parseKicadNetlist(netText), {
      name: 'clocker-tlp2355-locked',
      mapping,
    });
    const project = track(makeTempProject({ name: 'tlp2355-locked' }));
    writeFileSync(join(project, 'circuits/clocker-optos.yaml'), stringifyYaml(converted.doc));
    const sha = seedDatasheet(project, 'TLP2355');
    const evidence = [
      {
        type: 'datasheet',
        mpn: 'TLP2355',
        page: 1,
        section: 'BOB-13655 pin mapping',
        sha256_file: 'datasheets/TLP2355.sha256.json',
        sha256: sha,
      },
    ];
    writeFileSync(
      join(project, 'locks/u3-tlp2355.yaml'),
      stringifyYaml({
        ref: 'U3',
        mpn: 'TLP2355',
        package: 'BOB-13655 (SO-6 on DIP-8)',
        status: 'locked',
        pinout: FULL_PINOUT,
        evidence,
        pinout_sha256: pinoutSha256(FULL_PINOUT),
        evidence_sha256: evidenceSha256(evidence),
        locked_at: '2026-12-19T10:00:00Z',
        locked_by: 'human',
      }),
    );
    const findings = validateProject(project).findings.filter(
      (finding) => finding.code.startsWith('LOCK_') || finding.code.startsWith('CIRCUIT_'),
    );
    expect(findings).toEqual([]);

    // Residual limitation: validate checks coverage/MPN/package, not function labels — swapping
    // functions between two already-covered pins would still pass and remains a human/datasheet risk.
    const swappedPinout = { ...FULL_PINOUT, '1': 'K (swapped)', '3': 'A (swapped)' };
    const swappedEvidence = [
      {
        type: 'datasheet',
        mpn: 'TLP2355',
        page: 1,
        sha256_file: 'datasheets/TLP2355.sha256.json',
        sha256: sha,
      },
    ];
    writeFileSync(
      join(project, 'locks/u3-tlp2355.yaml'),
      stringifyYaml({
        ref: 'U3',
        mpn: 'TLP2355',
        package: 'BOB-13655 (SO-6 on DIP-8)',
        status: 'locked',
        pinout: swappedPinout,
        evidence: swappedEvidence,
        pinout_sha256: pinoutSha256(swappedPinout),
        evidence_sha256: evidenceSha256(swappedEvidence),
        locked_at: '2026-12-19T10:00:00Z',
        locked_by: 'human',
      }),
    );
    expect(
      validateProject(project).findings.filter((finding) => finding.code.startsWith('LOCK_')),
    ).toEqual([]);
  });

  it('catches a package mismatch against an explicit package on the breakout part', () => {
    const netText = readFileSync(join(FIXTURES, 'tlp2355-bob-13655.net'), 'utf8');
    const mapping = JSON.parse(
      readFileSync(join(FIXTURES, 'tlp2355-bob-13655.mapping.json'), 'utf8'),
    ) as Record<string, ImportPartMapping>;
    const converted = kicadNetlistToBredbordDoc(parseKicadNetlist(netText), {
      name: 'clocker-tlp2355-package',
      mapping,
    });
    const project = track(makeTempProject({ name: 'tlp2355-package-mismatch' }));
    const mismatchedDoc = {
      ...converted.doc,
      parts: {
        ...converted.doc.parts,
        U3: { ...converted.doc.parts.U3, package: 'SO-6' },
      },
    };
    writeFileSync(join(project, 'circuits/clocker-optos.yaml'), stringifyYaml(mismatchedDoc));
    const sha = seedDatasheet(project, 'TLP2355');
    const packageEvidence = [
      {
        type: 'datasheet',
        mpn: 'TLP2355',
        page: 1,
        sha256_file: 'datasheets/TLP2355.sha256.json',
        sha256: sha,
      },
    ];
    writeFileSync(
      join(project, 'locks/u3-tlp2355.yaml'),
      stringifyYaml({
        ref: 'U3',
        mpn: 'TLP2355',
        package: 'BOB-13655 (SO-6 on DIP-8)',
        status: 'locked',
        pinout: FULL_PINOUT,
        evidence: packageEvidence,
        pinout_sha256: pinoutSha256(FULL_PINOUT),
        evidence_sha256: evidenceSha256(packageEvidence),
        locked_at: '2026-12-19T10:00:00Z',
        locked_by: 'human',
      }),
    );
    const mismatch = validateProject(project).findings.find(
      (finding) => finding.code === 'LOCK_PACKAGE_MISMATCH',
    );
    expect(mismatch).toBeDefined();
    expect(mismatch?.expected).toBe('BOB-13655 (SO-6 on DIP-8)');
    expect(mismatch?.actual).toBe('SO-6');
  });
});
