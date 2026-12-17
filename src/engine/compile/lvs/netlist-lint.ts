import type { Netlist } from "../solve/netlist.js";
import type { Finding } from "./placement.js";
import type { Extraction } from "./extract.js";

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

const emptyExtraction = (): Extraction => ({
  nets: [],
  netOfPin: new Map(),
  netOfNode: new Map(),
  unplaced: [],
});

/**
 * Vérifie un YAML « netlist seule » sans placement : pattes connues, pas de
 * double déclaration, unconnected, et séparation GND / GND_ISO au niveau déclaré.
 */
export const lintDeclaredNetlist = (netlist: Netlist): { findings: Finding[]; extraction: Extraction } => {
  const findings: Finding[] = [];
  const known = allPins(netlist);
  const declaredOf = new Map<string, string>();

  for (const net of netlist.nets) {
    for (const pin of net.pins) {
      if (!known.has(pin)) {
        findings.push({
          severity: "error",
          code: "patte-inconnue",
          ref: pin,
          message: `net ${net.name} : aucun composant du montage n'a cette patte`,
        });
        continue;
      }
      const already = declaredOf.get(pin);
      if (already !== undefined && already !== net.name) {
        findings.push({
          severity: "error",
          code: "patte-en-double",
          ref: pin,
          message: `déclarée à la fois dans ${already} et dans ${net.name}`,
        });
      }
      declaredOf.set(pin, net.name);
    }
  }

  for (const pin of netlist.unconnected) {
    if (!known.has(pin)) {
      findings.push({
        severity: "error",
        code: "patte-inconnue",
        ref: pin,
        message: `unconnected : patte inconnue ${pin}`,
      });
    }
    if (declaredOf.has(pin)) {
      findings.push({
        severity: "error",
        code: "unconnected-declare",
        ref: pin,
        message: `${pin} est à la fois connectée et listée dans unconnected`,
      });
    }
  }

  const gndPins = new Set(
    netlist.nets.find((n) => n.name === "GND")?.pins ?? [],
  );
  const isoPins = new Set(
    netlist.nets.find((n) => n.name === "GND_ISO")?.pins ?? [],
  );
  for (const pin of gndPins) {
    if (isoPins.has(pin)) {
      findings.push({
        severity: "error",
        code: "isolation-bridge",
        ref: pin,
        message: `${pin} est sur GND et GND_ISO`,
      });
    }
  }

  return { findings, extraction: emptyExtraction() };
};