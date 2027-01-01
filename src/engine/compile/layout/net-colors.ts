import type { WireColor } from '../../circuit.js';
import type { WireRole } from './wire-roles.js';

const POWER = /^(vbus|vcc|vdd|v\+|3v3|5v|12v|\+\d)/i;
const GROUND = /^(gnd|agnd|vss|dgnd|masse)/i;
const SIGNAL_ROLES: readonly WireRole[] = ['signal', 'clock', 'data', 'spare', 'white'];

export const roleForNet = (name: string | undefined): WireRole => {
  if (name === undefined) return 'spare';
  if (GROUND.test(name)) return 'gnd';
  if (POWER.test(name)) return 'vcc';

  let hash = 2166136261;
  for (let i = 0; i < name.length; i++) {
    hash ^= name.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return SIGNAL_ROLES[(hash >>> 0) % SIGNAL_ROLES.length]!;
};

/** Map breadborder wire roles to bredbord WireColor names. */
export const roleToBredbordColor = (role: WireRole): WireColor => {
  switch (role) {
    case 'vcc':
      return 'red';
    case 'gnd':
      return 'black';
    case 'clock':
      return 'orange';
    case 'data':
      return 'blue';
    case 'signal':
      return 'yellow';
    case 'white':
      return 'white';
    default:
      return 'green';
  }
};
