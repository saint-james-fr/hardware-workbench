/**
 * Convert a KiCad netlist (SKiDL export) to clean bredbord netlist-only YAML.
 *
 * Key rules:
 *  - SKiDL NCNet exports (`N$1`, `N$2`, …) are no-connects → emitted in `unconnected:`, NEVER `nets:`.
 *  - Every component belongs to exactly ONE board (zero duplicated passives):
 *      - `card-a`    (perma1609, 30 cols): Pico + U1 clock buffer + pot + LED
 *      - `card-b`    (perma1609, 30 cols): U2 RUN buffer + MIDI IN/OUT
 *      - `board-iso` (bb400,     30 cols): B0505S + 5× TLP2355 optos + output stage + J1–J5
 *
 * Usage: npx tsx scripts/kicad-net-to-bredbord-yaml.mts <path/to/file.net> [out.yaml]
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { stringify } from 'yaml';

type CompInfo = { ref: string; lib: string; part: string; value: string };
type BoardKey = 'card-a' | 'card-b' | 'board-iso';

const BOARD_META: Record<BoardKey, { type: 'perma1609' | 'bb400'; x: number; z: number; title: string; suffix: string }> = {
  'card-a': { type: 'perma1609', x: 0, z: 0, title: 'card A (MCU + clock buffer)', suffix: 'card-a' },
  'card-b': { type: 'perma1609', x: 96, z: 0, title: 'card B (RUN + MIDI)', suffix: 'card-b' },
  'board-iso': { type: 'bb400', x: 48, z: -76, title: 'board ISO (B0505S + optos)', suffix: 'iso' },
};

/** Exact, disjoint per-ref board assignment derived from clocker perfboard.py functional blocks. */
const BOARD_OF_REF: Readonly<Record<string, BoardKey>> = {
  // card-a: Pico, controls, clock buffer U1
  A1: 'card-a',
  U1: 'card-a',
  RV1: 'card-a',
  D1: 'card-a',
  R8: 'card-a',
  R21: 'card-a',
  R22: 'card-a',
  R23: 'card-a',
  R24: 'card-a',
  R27: 'card-a',
  C1: 'card-a',
  C14: 'card-a',
  C15: 'card-a',

  // card-b: RUN buffer U2 + MIDI IN (U8/J6/D2/R6) + MIDI OUT (U10/Q1/J7/R7,R9,R10,R26,R28)
  U2: 'card-b',
  U8: 'card-b',
  U10: 'card-b',
  Q1: 'card-b',
  D2: 'card-b',
  J6: 'card-b',
  J7: 'card-b',
  R6: 'card-b',
  R7: 'card-b',
  R9: 'card-b',
  R10: 'card-b',
  R25: 'card-b',
  R26: 'card-b',
  R28: 'card-b',
  C2: 'card-b',
  C12: 'card-b',
  C13: 'card-b',
  C16: 'card-b',

  // board-iso: isolated DC/DC U9 + 5× TLP2355 optos U3–U7 + jacks J1–J5
  U9: 'board-iso',
  U3: 'board-iso',
  U4: 'board-iso',
  U5: 'board-iso',
  U6: 'board-iso',
  U7: 'board-iso',
  J1: 'board-iso',
  J2: 'board-iso',
  J3: 'board-iso',
  J4: 'board-iso',
  J5: 'board-iso',
  R1: 'board-iso',
  R2: 'board-iso',
  R3: 'board-iso',
  R4: 'board-iso',
  R5: 'board-iso',
  R11: 'board-iso',
  R12: 'board-iso',
  R13: 'board-iso',
  R14: 'board-iso',
  R15: 'board-iso',
  R29: 'board-iso',
  C3: 'board-iso',
  C4: 'board-iso',
  C5: 'board-iso',
  C6: 'board-iso',
  C7: 'board-iso',
  C8: 'board-iso',
  C9: 'board-iso',
  C10: 'board-iso',
  C11: 'board-iso',
};

const OFF_BOARD_POS: Readonly<Record<string, { x: number; y: number; z: number }>> = {
  J1: { x: 16, y: 0, z: -116 },
  J2: { x: 32, y: 0, z: -116 },
  J3: { x: 48, y: 0, z: -116 },
  J4: { x: 64, y: 0, z: -116 },
  J5: { x: 80, y: 0, z: -116 },
  J6: { x: 152, y: 0, z: -14 },
  J7: { x: 152, y: 0, z: 14 },
};

const parseComponents = (text: string): Map<string, CompInfo> => {
  const out = new Map<string, CompInfo>();
  const blocks = text.split(/(?=\n    \(comp\n)/);
  for (const block of blocks) {
    const ref = /\(ref "([^"]+)"/.exec(block)?.[1];
    const value = /\(value "([^"]*)"/.exec(block)?.[1] ?? '';
    const lib = /\(lib "([^"]+)"/.exec(block)?.[1];
    const part = /\(part "([^"]+)"/.exec(block)?.[1];
    if (ref === undefined || lib === undefined || part === undefined) continue;
    out.set(ref, { ref, lib, part, value });
  }
  return out;
};

const partSpec = (info: CompInfo): Record<string, unknown> => {
  const { lib, part, value, ref } = info;
  if (part === 'RaspberryPi_Pico') return { type: 'pico-h' };
  if (part === '74AHCT125') return { type: 'dip', part: 'SN74AHCT125N' };
  if (part === '74HC04') return { type: 'dip', part: 'SN74HC04N' };
  if (part === 'TME-0505S') return { type: 'b0505s', part: 'B0505S-1WR3' };
  if (part === 'TLP2310') return { type: 'tlp-optocoupler', part: value || 'TLP2355' };
  if (part === 'R') return { type: 'resistor', value };
  if (part === 'C') return { type: 'cap-ceramic', value };
  if (part === 'C_Polarized') return { type: 'cap-electrolytic', value };
  if (part === 'LED') return { type: 'led-5mm', color: 'verte' };
  if (part === 'D') return { type: 'diode', part: value };
  if (part === 'R_Potentiometer') return { type: 'potentiometer', value };
  if (part === '2N7000') return { type: 'nmos-2n7000', part: '2N7000' };
  if (part === 'AudioJack2') {
    return {
      type: 'jack-3.5mm',
      terminals: ['tip', 'sleeve'],
      offBoard: OFF_BOARD_POS[ref] ?? { x: 90, y: 0, z: -4 },
    };
  }
  if (part === 'DIN-5_180degree') {
    return {
      type: 'din5',
      terminals: ['1', '2', '3', '4', '5'],
      offBoard: OFF_BOARD_POS[ref] ?? { x: 152, y: 0, z: 0 },
    };
  }
  throw new Error(`${ref}: unmapped KiCad part ${lib}/${part}`);
};

/** SOIC-6 TLP pin on KiCad symbol → BOB-13655 breakout hole number. */
const TLP_SOIC_TO_BREAKOUT: Readonly<Record<string, string>> = {
  '1': '1',
  '3': '3',
  '4': '6',
  '5': '7',
  '6': '8',
};

const normalizePin = (ref: string, pin: string, parts: Map<string, CompInfo>): string => {
  if (/^J[1-5]$/.test(ref)) {
    if (pin === 'T') return 'tip';
    if (pin === 'S') return 'sleeve';
  }
  const info = parts.get(ref);
  if (info?.part === 'LED' || info?.part === 'D') {
    if (pin === '1') return 'k';
    if (pin === '2') return 'a';
  }
  if (info?.part === 'TLP2310') {
    const mapped = TLP_SOIC_TO_BREAKOUT[pin];
    if (mapped !== undefined) return mapped;
  }
  return pin;
};

const isSkidlNcNet = (name: string): boolean => /^N\$\d+$/.test(name);

const parseNets = (
  text: string,
  parts: Map<string, CompInfo>,
): { nets: Record<string, string[]>; ncPins: string[] } => {
  const nets: Record<string, string[]> = {};
  const ncPins: string[] = [];
  const start = text.indexOf('\n  (nets\n');
  if (start < 0) throw new Error('No (nets section in file');
  const slice = text.slice(start);
  const blocks = slice.split(/\n    \(net\s+\(code \d+\)/);
  for (const block of blocks.slice(1)) {
    const name = /\(name "([^"]*)"\)/.exec(block)?.[1];
    if (name === undefined || name === '') continue;
    const pins: string[] = [];
    const nodeRe = /\(ref "([^"]+)"\)\s*\n\s*\(pin "([^"]+)"/g;
    let m: RegExpExecArray | null;
    while ((m = nodeRe.exec(block)) !== null) {
      pins.push(`${m[1]}.${normalizePin(m[1]!, m[2]!, parts)}`);
    }
    if (pins.length === 0) continue;
    if (isSkidlNcNet(name)) {
      ncPins.push(...pins);
    } else {
      nets[name] = [...new Set(pins)].sort();
    }
  }
  return { nets, ncPins: [...new Set(ncPins)].sort() };
};

const collectUnconnected = (
  cardParts: Record<string, Record<string, unknown>>,
  cardNets: Record<string, string[]>,
  ncPins: readonly string[],
): string[] => {
  const declared = new Set(Object.values(cardNets).flat());
  const out = new Set<string>();
  for (const pin of ncPins) {
    const ref = pin.split('.')[0]!;
    if (ref in cardParts && !declared.has(pin)) out.add(pin);
  }
  // BOB-13655: breakout holes 2, 4, 5 are NC (KiCad TLP2310 only names SOIC pins).
  for (const [ref, spec] of Object.entries(cardParts)) {
    if (spec.type === 'tlp-optocoupler') {
      for (const n of ['2', '4', '5']) {
        const p = `${ref}.${n}`;
        if (!declared.has(p)) out.add(p);
      }
    }
  }
  return [...out].sort();
};

const main = (): void => {
  const netPath = resolve(process.argv[2] ?? '');
  if (!netPath) {
    console.error('Usage: kicad-net-to-bredbord-yaml.mts <file.net> [out.yaml]');
    process.exit(1);
  }
  const text = readFileSync(netPath, 'utf8');
  const comps = parseComponents(text);

  const missing = [...comps.keys()].filter((ref) => !(ref in BOARD_OF_REF));
  if (missing.length > 0) {
    throw new Error(`Unassigned components in BOARD_OF_REF: ${missing.join(', ')}`);
  }

  const allParts: Record<string, Record<string, unknown>> = {};
  for (const info of comps.values()) {
    allParts[info.ref] = partSpec(info);
  }
  const { nets: allNets, ncPins } = parseNets(text, comps);

  const mkSingleBoardDoc = (boardKey: BoardKey) => {
    const meta = BOARD_META[boardKey];
    const cardParts = Object.fromEntries(
      Object.entries(allParts).filter(([ref]) => BOARD_OF_REF[ref] === boardKey),
    );
    const refSet = new Set(Object.keys(cardParts));
    const cardNets: Record<string, string[]> = {};
    const crossBoardPins: string[] = [];
    for (const [name, pins] of Object.entries(allNets)) {
      const local = pins.filter((p) => refSet.has(p.split('.')[0]!));
      if (local.length >= 2) {
        cardNets[name] = local;
      } else if (local.length === 1) {
        // Pin connects to another board in the combined 3-board desk.
        crossBoardPins.push(local[0]!);
      }
    }
    const unconnected = [
      ...new Set([...collectUnconnected(cardParts, cardNets, ncPins), ...crossBoardPins]),
    ].sort();

    return {
      name: `clocker-perfboard — ${meta.title}`,
      source: netPath,
      meta: {
        project: 'clocker',
        board: meta.type,
        desk: {
          boards: [{ id: boardKey, type: meta.type, x: 0, z: 0 }],
        },
      },
      board: { kind: meta.type },
      parts: cardParts,
      nets: cardNets,
      unconnected,
    };
  };

  const combinedDoc = {
    name: 'clocker-perfboard (3 boards: A + B + ISO)',
    source: netPath,
    meta: {
      project: 'clocker',
      board: 'perma1609',
      desk: {
        boards: (Object.keys(BOARD_META) as BoardKey[]).map((id) => ({
          id,
          type: BOARD_META[id].type,
          x: BOARD_META[id].x,
          z: BOARD_META[id].z,
        })),
      },
    },
    board: { kind: 'perma1609' },
    parts: allParts,
    nets: allNets,
    unconnected: collectUnconnected(allParts, allNets, ncPins),
  };

  const outPath = process.argv[3] ? resolve(process.argv[3]) : undefined;
  if (outPath === undefined) {
    process.stdout.write(stringify(combinedDoc));
    return;
  }
  mkdirSync(dirname(outPath), { recursive: true });
  const base = outPath.replace(/\.netlist\.yaml$/, '');
  for (const boardKey of Object.keys(BOARD_META) as BoardKey[]) {
    const suffix = BOARD_META[boardKey].suffix;
    writeFileSync(`${base}-${suffix}.netlist.yaml`, stringify(mkSingleBoardDoc(boardKey)));
  }
  writeFileSync(outPath, stringify(combinedDoc));
  console.log(
    `Exported ${Object.keys(allParts).length} parts, ${Object.keys(allNets).length} nets (${ncPins.length} SKiDL NC pins excluded from nets).`,
  );
};

main();
