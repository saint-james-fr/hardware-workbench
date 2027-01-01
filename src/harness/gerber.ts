/** Just enough of a fab ZIP to compare it with the board it came from: entry names, and where holes and pads are. */
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';

import type { Point } from './kicad-pcb.ts';

export type ZipEntry = { name: string; text: () => string };

/** Entries of a zip central directory. ponytail: no zip64; fab zips are tiny. */
export const readZip = (path: string): ZipEntry[] => {
  const buf = readFileSync(path);
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error('not a zip archive');
  let offset = buf.readUInt32LE(end + 16);
  return Array.from({ length: buf.readUInt16LE(end + 10) }, () => {
    if (buf.readUInt32LE(offset) !== 0x02014b50) throw new Error('corrupt zip central directory');
    const method = buf.readUInt16LE(offset + 10);
    const size = buf.readUInt32LE(offset + 20);
    const nameLength = buf.readUInt16LE(offset + 28);
    const local = buf.readUInt32LE(offset + 42);
    const name = buf.toString('utf8', offset + 46, offset + 46 + nameLength);
    offset += 46 + nameLength + buf.readUInt16LE(offset + 30) + buf.readUInt16LE(offset + 32);
    const text = (): string => {
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + size);
      if (method !== 0 && method !== 8) throw new Error(`${name}: unsupported zip compression`);
      return (method === 8 ? inflateRawSync(data) : data).toString('utf8');
    };
    return { name, text };
  });
};

/** Pad flashes and circle centres of a Gerber layer, in millimetres, y up. */
export const readGerberPoints = (text: string): { flashes: Point[]; centres: Point[] } => {
  const format = /%FSLAX\d(\d)Y\d\d\*%/.exec(text);
  if (!format) throw new Error('not a Gerber file (no %FSLAX format)');
  const scale = (/%MOIN\*%/.test(text) ? 25.4 : 1) / 10 ** Number(format[1]);
  const flashes: Point[] = [];
  const centres: Point[] = [];
  let x = 0;
  let y = 0;
  // Coordinates are modal: a missing axis keeps its last value.
  for (const line of text.matchAll(/^(?:X(-?\d+))?(?:Y(-?\d+))?(?:I(-?\d+))?(?:J(-?\d+))?D0?([123])\*/gm)) {
    const from: Point = [x, y];
    if (line[1] !== undefined) x = Number(line[1]) * scale;
    if (line[2] !== undefined) y = Number(line[2]) * scale;
    if (line[5] === '3') flashes.push([x, y]);
    if (line[3] !== undefined || line[4] !== undefined) {
      centres.push([from[0] + Number(line[3] ?? 0) * scale, from[1] + Number(line[4] ?? 0) * scale]);
    }
  }
  return { flashes, centres };
};

/** Hole centres of an Excellon file with decimal coordinates, in millimetres, y up; a slot counts as its middle. */
export const readDrillPoints = (text: string): Point[] => {
  const scale = /^INCH/m.test(text) ? 25.4 : 1;
  const points: Point[] = [];
  let x = 0;
  let y = 0;
  let slotStart: Point | null = null;
  const read = (value: string | undefined, last: number): number => {
    if (value === undefined) return last;
    if (!value.includes('.')) throw new Error('drill file without decimal coordinates; export it in decimal format');
    return Number(value) * scale;
  };
  for (const line of text.matchAll(/^(G0[01])?(?:X(-?[\d.]+))?(?:Y(-?[\d.]+))?(?:G85X(-?[\d.]+)Y(-?[\d.]+))?\r?$/gm)) {
    if (line[2] === undefined && line[3] === undefined) continue;
    x = read(line[2], x);
    y = read(line[3], y);
    const start: Point = [x, y];
    if (line[1] === 'G00') {
      slotStart = start;
      continue;
    }
    const from: Point | null = line[1] === 'G01' ? slotStart : line[4] !== undefined ? start : null;
    if (line[4] !== undefined) [x, y] = [read(line[4], x), read(line[5], y)];
    points.push(from ? [(from[0] + x) / 2, (from[1] + y) / 2] : [x, y]);
  }
  return points;
};
