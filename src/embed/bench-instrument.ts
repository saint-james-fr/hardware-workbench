// Pure planning for Bench multimeter automation: which meter jacks to wire to which physical probe
// holes, and whether the circuit should be powered/running for the measurement kind.
// No DOM / Three.js; the bridge applies the plan to the live store + simulation.

import { MODE_JACK, type MeterMode, type MeterTerminalName } from '../engine/meter';
import type { HoleRef } from '../engine/circuit';
import type { DeskProbePlacement } from '../shared/desk-bridge';

export type BenchPowerAction = 'on' | 'off' | 'unchanged';

export type BenchMeterLead = {
  role: 'red' | 'black';
  /** Meter terminal the lead plugs into (`V` / `mA` / `A` for red, `COM` for black). */
  jack: MeterTerminalName;
  from: HoleRef;
  to: HoleRef;
  color: 'red' | 'black';
};

export type BenchInstrumentPlan = {
  mode: MeterMode;
  /** Parallel leads to create; empty for current modes (series insertion is not auto-wired). */
  leads: BenchMeterLead[];
  /** Circuit power policy for this measurement kind. */
  power: BenchPowerAction;
  /** True when the meter can be wired directly across the two probes in parallel. */
  parallel: boolean;
  /** Concise note for the Bench UI/status when automation differs from the ideal or is restricted. */
  note: string | null;
};

const VOLTAGE_MODES = new Set<MeterMode>(['dcv', 'acv', 'hz']);
const UNPOWERED_MODES = new Set<MeterMode>(['ohm', 'diode', 'cont']);
const CURRENT_MODES = new Set<MeterMode>(['ma', 'a']);

export const meterModePowerAction = (mode: MeterMode): BenchPowerAction => {
  if (VOLTAGE_MODES.has(mode)) return 'on';
  if (UNPOWERED_MODES.has(mode)) return 'off';
  return 'unchanged';
};

/**
 * Plan the physical meter leads + power state for a Bench step.
 *
 * - Voltage / frequency (`dcv`, `acv`, `hz`): parallel probes, circuit ON/running.
 * - Resistance / diode / continuity (`ohm`, `diode`, `cont`): parallel probes, circuit OFF
 *   (the meter's own test source does the measurement; a powered circuit would bias/damage it).
 * - Current (`ma`, `a`): the meter must be inserted IN SERIES — never auto-wired in parallel.
 *   No leads are created and power is left unchanged; UI shows a series-insertion note.
 * - Off: no leads, no power change.
 */
export function planBenchInstrument(
  mode: MeterMode,
  placements: readonly DeskProbePlacement[],
  meterId: string,
): BenchInstrumentPlan {
  if (mode === 'off') {
    return { mode, leads: [], power: 'unchanged', parallel: false, note: null };
  }
  if (CURRENT_MODES.has(mode)) {
    return {
      mode,
      leads: [],
      power: 'unchanged',
      parallel: false,
      note: 'Current mode needs the meter wired in series; probes were not auto-connected.',
    };
  }

  const red = placements.find((p) => p.role === 'red' && p.probeHole) ?? null;
  const black = placements.find((p) => p.role === 'black' && p.probeHole) ?? null;
  const leads: BenchMeterLead[] = [];
  if (red?.probeHole) {
    leads.push({
      role: 'red',
      jack: MODE_JACK[mode],
      from: { board: meterId, hole: MODE_JACK[mode] },
      to: { board: red.probeHole.board, hole: red.probeHole.hole },
      color: 'red',
    });
  }
  if (black?.probeHole) {
    leads.push({
      role: 'black',
      jack: 'COM',
      from: { board: meterId, hole: 'COM' },
      to: { board: black.probeHole.board, hole: black.probeHole.hole },
      color: 'black',
    });
  }

  const complete = !!red?.probeHole && !!black?.probeHole;
  const power = complete ? meterModePowerAction(mode) : 'unchanged';
  const note =
    leads.length === 0
      ? 'No physical probe holes to connect.'
      : !complete
        ? 'Only one probe target is set; both red and black probes are needed for a measurement.'
        : null;
  return { mode, leads, power, parallel: true, note };
}
