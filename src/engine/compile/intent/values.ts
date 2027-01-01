import { NetlistError } from './errors.js';

/** `100k` → 100000, `4M7` → 4700000, `220` → 220. YAML rend `220` en nombre. */
export const parseOhms = (value: string | number): number => {
  const text = String(value);
  const match = /^(\d+(?:\.\d+)?)([kKmM]?)(\d*)$/.exec(text.trim().replace(/[Ωω]$/, ''));
  if (match === null) throw new NetlistError(`Unreadable resistance value "${text}"`);
  const [, whole = '', suffix = '', fraction = ''] = match;
  const scale = suffix === '' ? 1 : suffix.toLowerCase() === 'k' ? 1e3 : 1e6;
  return Math.round(Number(fraction === '' ? whole : `${whole}.${fraction}`) * scale);
};

/** `100n` → 100e-9, `10u/25V` → 10e-6. Tension après `/` ignorée. */
export const parseFarads = (value: string | number): number => {
  if (typeof value === 'number') return value;
  const capPart = String(value).trim().split('/')[0]?.trim() ?? '';
  if (capPart === '') throw new NetlistError(`Unreadable capacitance value "${value}"`);

  const nano = /^(\d+(?:\.\d+)?)\s*n(F)?$/i.exec(capPart);
  if (nano !== null) return Number(nano[1]) * 1e-9;

  const micro = /^(\d+(?:\.\d+)?)\s*(u|µ)(F)?$/i.exec(capPart) ?? /^(\d+(?:\.\d+)?)\s*(uF|µF)$/i.exec(capPart);
  if (micro !== null) return Number(micro[1]) * 1e-6;

  const pico = /^(\d+(?:\.\d+)?)\s*p(F)?$/i.exec(capPart);
  if (pico !== null) return Number(pico[1]) * 1e-12;

  throw new NetlistError(`Unreadable capacitance value "${value}"`);
};

/** The value in ohms or farads of a part that has one. */
export const specValue = (spec: { type: string; value?: string | number } | undefined): number | undefined => {
  if (spec?.value === undefined) return undefined;
  if (spec.type === 'resistor' || spec.type === 'potentiometer') {
    return typeof spec.value === 'number' ? spec.value : parseOhms(spec.value);
  }
  return spec.type === 'cap-ceramic' || spec.type === 'cap-electrolytic' ? parseFarads(spec.value) : undefined;
};
