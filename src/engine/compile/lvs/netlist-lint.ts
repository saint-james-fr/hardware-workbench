import type { Netlist } from '../solve/netlist.js';
import type { Finding } from './placement.js';

const allPins = (netlist: Netlist): Set<string> => {
  const pins = new Set<string>();
  for (const p of netlist.rigid) {
    for (const pin of p.def.pins) pins.add(`${p.ref}.${pin.id}`);
  }
  for (const f of netlist.flexible) {
    for (const lead of f.def.leads) pins.add(`${f.ref}.${lead}`);
  }
  for (const o of netlist.offBoard) {
    for (const t of o.terminals) pins.add(`${o.ref}.${t}`);
  }
  return pins;
};

/**
 * What is wrong with the netlist itself, whatever the layout: pins no part has, pins claimed twice, pins
 * both in a net and declared unconnected. Records each pin's net in `declaredOf`.
 */
export const lintNets = (
  nets: Netlist['nets'],
  unconnected: Netlist['unconnected'],
  known: ReadonlySet<string>,
): { findings: Finding[]; declaredOf: Map<string, string> } => {
  const findings: Finding[] = [];
  const declaredOf = new Map<string, string>();

  for (const net of nets) {
    for (const pin of net.pins) {
      if (!known.has(pin)) {
        findings.push({
          severity: 'error',
          code: 'unknown-pin',
          ref: pin,
          message: `net ${net.name}: no part has this pin`,
        });
        continue;
      }
      const already = declaredOf.get(pin);
      if (already !== undefined && already !== net.name) {
        findings.push({
          severity: 'error',
          code: 'duplicate-pin',
          ref: pin,
          message: `listed in both ${already} and ${net.name}`,
        });
      }
      declaredOf.set(pin, net.name);
    }
  }
  for (const pin of unconnected) {
    if (!known.has(pin)) {
      findings.push({
        severity: 'error',
        code: 'unknown-pin',
        ref: pin,
        message: `unconnected: no part has the pin ${pin}`,
      });
    }
    if (declaredOf.has(pin)) {
      findings.push({
        severity: 'error',
        code: 'unconnected-in-net',
        ref: pin,
        message: `${pin} is in a net and also listed under unconnected`,
      });
    }
  }

  const gndPins = new Set(nets.find((n) => n.name === 'GND')?.pins ?? []);
  const isoPins = new Set(nets.find((n) => n.name === 'GND_ISO')?.pins ?? []);
  for (const pin of gndPins) {
    if (isoPins.has(pin)) {
      findings.push({
        severity: 'error',
        code: 'isolation-bridge',
        ref: pin,
        message: `${pin} is on both GND and GND_ISO`,
      });
    }
  }

  return { findings, declaredOf };
};

/** The same for a netlist that is not laid out: a PCB-only variant, or one that could not be placed. */
export const lintDeclaredNetlist = (netlist: Netlist): Finding[] =>
  lintNets(netlist.nets, netlist.unconnected, allPins(netlist)).findings;
