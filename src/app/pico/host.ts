// The app's side of the Picos on the desk: where the RP2040 core and the programs a Pico comes with are
// fetched from, what a program says about itself, the keys typed to one, and the sound its amplifiers play.

import type { PartDoc } from '../../engine/circuit';
import coreUrl from 'rp2040-wasm/rp2040.wasm?url';
import romUrl from 'rp2040-wasm/bootrom-b2.bin?url';
import PicoWorker from '../../engine/sim/pico/worker?worker&inline';
import { ownUf2, picoFirmware, setPicoFiles, type PicoFirmware } from '../../engine/sim/pico/chip';
import { readProgram, type PicoProgram } from '../../engine/sim/pico/program';
import { assetUrls } from '../../shared/urls';

const get = (path: string): Promise<ArrayBuffer> =>
  fetch(path).then((r) => {
    // A dev server answers with the app's page for a file that isn't there.
    if (!r.ok || r.headers.get('content-type')?.startsWith('text/html')) throw new Error(`${path} is missing`);
    return r.arrayBuffer();
  });

let core: Promise<WebAssembly.Module> | null = null;
let rom: Promise<Uint8Array> | null = null;
const firmware = new Map<PicoFirmware, Promise<Uint8Array>>();
/** What each program says about itself, once it's been fetched. */
const programs = new Map<PicoFirmware, PicoProgram>();
let changed: () => void = () => {};

/** The program a Pico comes with, fetched once; served beside the app (see firmware/). */
function fetchFirmware(name: PicoFirmware): Promise<Uint8Array> {
  let got = firmware.get(name);
  if (!got) {
    const at = new URL(assetUrls.picoFirmware(name, import.meta.env.BASE_URL), location.href);
    got = get(at.href).then((bytes) => {
      const uf2 = new Uint8Array(bytes);
      programs.set(name, readProgram(uf2));
      changed();
      return uf2;
    });
    firmware.set(name, got);
    got.catch(() => firmware.delete(name));
  }
  return got;
}

setPicoFiles({
  core: () =>
    (core ??= get(coreUrl)
      .then((bytes) => WebAssembly.compile(bytes))
      .catch((err: unknown) => {
        core = null;
        throw err;
      })),
  rom: () =>
    (rom ??= get(romUrl)
      .then((bytes) => new Uint8Array(bytes))
      .catch((err: unknown) => {
        rom = null;
        throw err;
      })),
  firmware: fetchFirmware,
  thread: () => new PicoWorker(),
});

/** `fn` is called when a program has been fetched and has more to say about itself. */
export function onPicoProgram(fn: () => void): void {
  changed = fn;
}

const own = new WeakMap<Uint8Array, PicoProgram>();

/** What the Pico's program says about itself, or null until it's been fetched. */
export function picoProgramOf(part: PartDoc): PicoProgram | null {
  const file = ownUf2(part.id);
  if (file) {
    let program = own.get(file.bytes);
    if (!program) own.set(file.bytes, (program = readProgram(file.bytes)));
    return program;
  }
  const name = picoFirmware(part);
  if (!programs.has(name)) void fetchFirmware(name).catch(() => {});
  return programs.get(name) ?? null;
}
