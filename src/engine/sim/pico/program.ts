// What a Pico program says about itself. The Pico SDK lays "binary info" into every program it builds (what
// `picotool info` prints): its name and what each pin it uses is for.

export interface PicoProgram {
  /** Empty when the program doesn't say. */
  name: string;
  /** The GPIOs the program has a use for and what it calls them, "TFT SCL", lowest first. */
  pins: { gpio: number; label: string }[];
}

const FLASH = 0x10000000;
const BLOCK = 512;
const RP2040_FAMILY = 0xe48bff56;

/** The flash a UF2 file writes, as blocks of bytes and where each goes; empty if it isn't one for the RP2040. */
export function uf2Blocks(bytes: Uint8Array): { address: number; data: Uint8Array }[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: { address: number; data: Uint8Array }[] = [];
  for (let o = 0; o + BLOCK <= bytes.length; o += BLOCK) {
    if (view.getUint32(o, true) !== 0x0a324655 || view.getUint32(o + 4, true) !== 0x9e5d5157) continue;
    // A block that isn't for the flash, or is for another chip: one file can hold the Pico's program and the Pico 2's.
    const flags = view.getUint32(o + 8, true);
    if (flags & 1 || (flags & 0x2000 && view.getUint32(o + 28, true) !== RP2040_FAMILY)) continue;
    const size = view.getUint32(o + 16, true);
    if (size > 476) continue;
    out.push({ address: view.getUint32(o + 12, true), data: bytes.subarray(o + 32, o + 32 + size) });
  }
  return out;
}

const HEADER_START = 0x7188ebf2;
const HEADER_END = 0xe71aa390;
/** The kinds of entry read here (pico/binary_info/structure.h). */
const ID_AND_STRING = 6;
const PINS_WITH_NAMES = 9;
const PROGRAM_NAME = 0x02031c86;

export function readProgram(uf2: Uint8Array): PicoProgram {
  const program: PicoProgram = { name: '', pins: [] };
  const blocks = uf2Blocks(uf2).filter((b) => b.address >= FLASH);
  const end = blocks.reduce((n, b) => Math.max(n, b.address - FLASH + b.data.length), 0);
  // The Pico's flash is 2 MB; anything past 16 MB can't even be addressed.
  if (!end || end > 1 << 24) return program;
  const flash = new Uint8Array(end);
  for (const b of blocks) flash.set(b.data, b.address - FLASH);
  const view = new DataView(flash.buffer);
  const u32 = (address: number): number => {
    const o = address - FLASH;
    return o >= 0 && o + 4 <= end ? view.getUint32(o, true) : 0;
  };
  const text = (address: number): string => {
    const from = address - FLASH;
    if (from < 0 || from >= end) return '';
    const to = flash.indexOf(0, from);
    return new TextDecoder().decode(flash.subarray(from, to < 0 || to - from > 200 ? from + 200 : to));
  };

  // A header in the first 64 words after the boot stage points at the list of entries.
  let list: [number, number] | null = null;
  for (let a = FLASH + 0x100; a < FLASH + 0x200; a += 4)
    if (u32(a) === HEADER_START && u32(a + 16) === HEADER_END) list = [u32(a + 4), u32(a + 8)];
  if (!list) return program;

  for (let a = list[0]; a < list[1]; a += 4) {
    const at = u32(a);
    const type = u32(at) & 0xffff;
    if (type === ID_AND_STRING) {
      if (u32(at + 4) === PROGRAM_NAME) program.name = text(u32(at + 8));
    } else if (type === PINS_WITH_NAMES) {
      // One name for all the pins in the mask, or one each, lowest pin first.
      const names = text(u32(at + 8)).split('|');
      const mask = u32(at + 4);
      let n = 0;
      for (let gpio = 0; gpio < 30; gpio++)
        if ((mask >>> gpio) & 1) program.pins.push({ gpio, label: names[Math.min(n++, names.length - 1)] });
    }
  }
  program.pins.sort((a, b) => a.gpio - b.gpio);
  return program;
}
