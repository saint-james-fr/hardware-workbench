import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import type { CircuitDoc } from '../src/engine/circuit.js';
import { compileFromYaml } from '../src/engine/compile/pipeline.js';

describe('merge-desk-boards', () => {
  it('merges two perma1609 desk JSON files into one document', () => {
    const yaml = readFileSync('circuits/clocker/clocker-perfboard-card-b.yaml', 'utf8');
    const { doc: cardB } = compileFromYaml(yaml);
    const cardA: CircuitDoc = {
      ...cardB,
      name: 'clocker-perfboard — card A (desk stub)',
      boards: [{ id: 'card-a', type: 'perma1609', x: 0, z: 0 }],
      parts: cardB.parts.map((part) => ({
        ...part,
        pins: part.pins?.map((pin) =>
          typeof pin === 'object' && pin !== null && 'board' in pin
            ? { ...pin, board: 'card-a' }
            : pin,
        ),
      })),
      wires: cardB.wires.map((wire) => ({
        ...wire,
        a:
          typeof wire.a === 'object' && wire.a !== null && 'board' in wire.a
            ? { ...wire.a, board: 'card-a' }
            : wire.a,
        b:
          typeof wire.b === 'object' && wire.b !== null && 'board' in wire.b
            ? { ...wire.b, board: 'card-a' }
            : wire.b,
      })),
    };

    const dir = mkdtempSync(join(tmpdir(), 'bredbord-merge-'));
    const pathA = join(dir, 'a.json');
    const pathB = join(dir, 'b.json');
    const pathOut = join(dir, 'desk.json');
    writeFileSync(pathA, JSON.stringify(cardA, null, 2));
    writeFileSync(pathB, JSON.stringify(cardB, null, 2));

    execFileSync(
      'npx',
      ['tsx', 'scripts/merge-desk-boards.mts', pathA, pathB, '-o', pathOut],
      { cwd: process.cwd(), stdio: 'pipe' },
    );

    const merged = JSON.parse(readFileSync(pathOut, 'utf8')) as CircuitDoc;
    expect(merged.boards).toHaveLength(2);
    expect(merged.boards.map((b) => b.id).sort()).toEqual(['card-a', 'card-b']);
    expect(merged.boards[1]!.x).toBeGreaterThan(merged.boards[0]!.x ?? 0);
    expect(merged.parts.length).toBe(cardA.parts.length + cardB.parts.length);
  }, 30_000);
});