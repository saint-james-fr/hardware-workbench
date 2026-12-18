// Virtual point multimeter: probe any two holes/pins on a compiled desk without adding a
// physical meter part or leads. Continuity and ohms use the same unpowered ohmmeter solve
// as the bench meter; DC volts reads the live simulator's net voltages.

import type { CircuitDoc, HoleRef, Id } from './circuit';
import {
  displayValue,
  ohmsFromVolts,
  testSource,
  type MeterDisplay,
  type MeterMode,
} from './meter';
import type { Connectivity } from './netlist';
import { ohmmeterVoltsBetween, type SimResult } from './sim/simulator';

export type VirtualMeterMode = 'cont' | 'ohm' | 'dcv' | 'diode';

export const VIRTUAL_METER_MODES: readonly VirtualMeterMode[] = ['cont', 'ohm', 'dcv', 'diode'];

export const VIRTUAL_MODE_NAMES: Record<VirtualMeterMode, string> = {
  cont: 'Continuity',
  ohm: 'Resistance',
  dcv: 'DC volts',
  diode: 'Diode test',
};

const PHYSICAL_MODE: Record<VirtualMeterMode, MeterMode> = {
  cont: 'cont',
  ohm: 'ohm',
  dcv: 'dcv',
  diode: 'diode',
};

export type VirtualMeterReading = {
  mode: VirtualMeterMode;
  display: MeterDisplay;
  /** Value in base units: ohms for cont/ohm, volts for dcv/diode; null when not measurable. */
  value: number | null;
  sameNet: boolean;
  note: string | null;
};

export const measureBetween = (
  doc: CircuitDoc,
  conn: Connectivity,
  a: HoleRef,
  b: HoleRef,
  mode: VirtualMeterMode,
  opts: { result?: SimResult; pressed?: ReadonlySet<Id> } = {},
): VirtualMeterReading => {
  const netA = conn.netOf(a);
  const netB = conn.netOf(b);
  const sameNet = netA >= 0 && netA === netB;
  const missing = netA < 0 || netB < 0;

  if (mode === 'dcv') {
    const result = opts.result;
    if (!result || !result.live) {
      return {
        mode,
        display: displayValue(PHYSICAL_MODE[mode], 0)!,
        value: 0,
        sameNet,
        note: 'Power off — turn the circuit on to read DC volts',
      };
    }
    const va = result.volts(a);
    const vb = result.volts(b);
    if (va === null || vb === null || !Number.isFinite(va) || !Number.isFinite(vb)) {
      return {
        mode,
        display: displayValue(PHYSICAL_MODE[mode], NaN)!,
        value: null,
        sameNet,
        note: 'Floating / no electrical model on this net',
      };
    }
    const value = va - vb;
    return {
      mode,
      display: displayValue(PHYSICAL_MODE[mode], value)!,
      value,
      sameNet,
      note: sameNet ? 'Same net — probes are shorted together' : null,
    };
  }

  if (missing) {
    const src = testSource(mode);
    return {
      mode,
      display: displayValue(PHYSICAL_MODE[mode], mode === 'diode' ? src.volts : Infinity)!,
      value: null,
      sameNet: false,
      note: 'No hole there (or not on the board)',
    };
  }

  const src = testSource(mode);
  const volts = ohmmeterVoltsBetween(doc, conn, a, b, src, opts.pressed);
  const value = mode === 'diode' ? volts : ohmsFromVolts(volts, src.volts, src.ohms);
  const display = displayValue(PHYSICAL_MODE[mode], value)!;
  return {
    mode,
    display,
    value,
    sameNet,
    note: sameNet
      ? mode === 'cont'
        ? 'Beep — same copper'
        : 'Same net — probes are shorted together'
      : null,
  };
};
