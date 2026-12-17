#!/usr/bin/env node
/**
 * Merge two compiled bredbord desk JSON files into one multi-board document.
 * Usage: npx tsx scripts/merge-desk-boards.mts <a.json> <b.json> -o out.json
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { CircuitDoc } from '../src/engine/circuit.ts';

const args = process.argv.slice(2);
const paths = args.filter((a) => !a.startsWith('-'));
const outFlag = args.indexOf('-o');
if (paths.length < 2 || outFlag < 0) {
  console.error('Usage: merge-desk-boards.mts <a.json> <b.json> -o out.json');
  process.exit(2);
}

const [pathA, pathB] = paths.map((p) => resolve(p!));
const outPath = resolve(args[outFlag + 1]!);

const a = JSON.parse(readFileSync(pathA, 'utf8')) as CircuitDoc;
const b = JSON.parse(readFileSync(pathB, 'utf8')) as CircuitDoc;

const boardGapMm = 90;
const bOffsetX =
  a.boards.reduce((max, board) => Math.max(max, board.x + boardGapMm), boardGapMm);

const boards = [
  ...a.boards,
  ...b.boards.map((board, i) => ({
    ...board,
    id: board.id === 'card-b' ? board.id : `b${i + 2}`,
    x: (board.x ?? 0) + bOffsetX,
  })),
];

const remapBoard = (id: string): string => {
  const hit = b.boards.find((br) => br.id === id);
  return hit?.id ?? id;
};

const bParts = b.parts.map((part) => ({
  ...part,
  pins: part.pins?.map((pin) =>
    typeof pin === 'object' && pin !== null && 'board' in pin
      ? { ...pin, board: remapBoard(String(pin.board)) }
      : pin,
  ),
}));

const bWires = b.wires.map((wire) => ({
  ...wire,
  from:
    typeof wire.from === 'object' && wire.from !== null && 'board' in wire.from
      ? { ...wire.from, board: remapBoard(String(wire.from.board)) }
      : wire.from,
  to:
    typeof wire.to === 'object' && wire.to !== null && 'board' in wire.to
      ? { ...wire.to, board: remapBoard(String(wire.to.board)) }
      : wire.to,
}));

const merged: CircuitDoc = {
  ...a,
  name: `${a.name} + ${b.name}`,
  boards,
  parts: [...a.parts, ...bParts],
  wires: [...a.wires, ...bWires],
};

writeFileSync(outPath, JSON.stringify(merged, null, 2));
console.log(`Wrote ${outPath} (${boards.length} boards, ${merged.parts.length} parts)`);