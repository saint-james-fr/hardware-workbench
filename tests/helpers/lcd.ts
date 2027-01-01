import type { LcdReading } from '../../src/engine/sim/lcd';

/** The screen's characters as text, two lines (for labels and tests). ¥ and the arrows come out as themselves. */
export function lcdText(reading: LcdReading): string[] {
  const map: Record<number, string> = { 0x5c: '¥', 0x7e: '→', 0x7f: '←', 0xff: '█' };
  return reading.codes.map((line) =>
    line.map((c) => (c === null ? ' ' : (map[c] ?? (c >= 0x20 && c < 0x7f ? String.fromCharCode(c) : ' ')))).join(''),
  );
}
