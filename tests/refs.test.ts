import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { CircuitDoc } from '../src/engine/circuit';
import { allocId, createDoc } from '../src/engine/circuit';
import { findPartByRef } from '../src/embed/resolve';
import { partRef } from '../src/shared/refs';

const clockerDesk = JSON.parse(
  readFileSync(new URL('../public/circuits/clocker-breadboard-3x30.breadboard.json', import.meta.url), 'utf8'),
) as CircuitDoc;

describe('partRef', () => {
  it('keeps YAML / compile reference designators (Clocker bench)', () => {
    expect(partRef(clockerDesk, 'U10')).toBe('U10');
    expect(partRef(clockerDesk, 'U8')).toBe('U8');
    expect(partRef(clockerDesk, 'A1')).toBe('A1');
    expect(partRef(clockerDesk, 'J6')).toBe('J6');
  });

  it('numbers parts placed in the desk with allocId', () => {
    const doc = createDoc();
    const id = allocId(doc, 'p');
    doc.parts.push({ id, def: '74LS04', pins: [] });
    expect(partRef(doc, id)).toBe('U1');
  });

  it('keeps a netlist name that is not letters and digits, and numbers around it', () => {
    const doc: CircuitDoc = { ...createDoc(), compileMeta: clockerDesk.compileMeta! };
    doc.parts.push({ id: 'PICO', def: 'pico', pins: [] }, { id: 'p3', def: '74LS04', pins: [] });
    expect(partRef(doc, 'PICO')).toBe('PICO');
    expect(partRef(doc, 'p3')).toBe('U1');
  });

  it('finds a part by its exact id before its numbered name', () => {
    const doc = createDoc();
    doc.parts.push({ id: 'p1', def: '74LS04', pins: [] }, { id: 'U2', def: '74LS04', pins: [] });
    expect(findPartByRef(doc, 'U2')?.id).toBe('U2');
    expect(findPartByRef(doc, 'U1')?.id).toBe('p1');
  });
});
