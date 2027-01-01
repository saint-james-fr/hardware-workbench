import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BB400_PROFILE, PERF_AZ18_PROFILE, PERMA_FULL_PROFILE } from '../src/engine/compile/board/profile.js';
import { nodeId } from '../src/engine/compile/board/layout.js';
import { parseHole } from '../src/engine/compile/intent/hole-ref.js';
import { compileFromYaml } from '../src/engine/compile/pipeline.js';
import { lintDeclaredNetlist } from '../src/engine/compile/lvs/netlist-lint.js';
import { parseNetlistYaml } from '../src/engine/compile/intent/parse-doc.js';
import { checkPlacement } from '../src/engine/compile/lvs/placement.js';
import { boardSpec } from '../src/engine/breadboard.js';
import { holeKey } from '../src/engine/circuit.js';
import { readDoc } from '../src/engine/document.js';
import { Connectivity } from '../src/engine/netlist.js';
import { PARTS } from '../src/engine/parts.js';
import { coveredHoles } from '../src/view/covered.js';

describe('compile board profile', () => {
  it('accepts column 30 on perma1609 / bb400', () => {
    expect(parseHole('30j', BB400_PROFILE)).toEqual({ kind: 'main', col: 30, row: 'j' });
    expect(() => parseHole('31a', BB400_PROFILE)).toThrow(/30/);
  });

  it('accepts column 60 on perma-full, rejects 61', () => {
    expect(parseHole('60j', PERMA_FULL_PROFILE)).toEqual({ kind: 'main', col: 60, row: 'j' });
    expect(() => parseHole('61a', PERMA_FULL_PROFILE)).toThrow(/60/);
  });

  it('lints clocker 3-board netlists cleanly with no SKiDL N$* fake nets', () => {
    for (const file of [
      'circuits/clocker/clocker-perfboard.netlist.yaml',
      'circuits/clocker/clocker-perfboard-card-a.netlist.yaml',
      'circuits/clocker/clocker-perfboard-card-b.netlist.yaml',
      'circuits/clocker/clocker-perfboard-iso.netlist.yaml',
    ]) {
      const text = readFileSync(file, 'utf8');
      expect(text).not.toMatch(/\n  N\$\d+:\n/);
      const netlist = parseNetlistYaml(text);
      expect(lintDeclaredNetlist(netlist)).toEqual([]);
    }
  });

  it('exports VBUS including U9.2 from KiCad netlist on combined + ISO board', () => {
    const combined = readFileSync('circuits/clocker/clocker-perfboard.netlist.yaml', 'utf8');
    expect(combined).toMatch(/\n  VBUS:\n/);
    expect(combined).toContain('U9.2');
    const iso = readFileSync('circuits/clocker/clocker-perfboard-iso.netlist.yaml', 'utf8');
    expect(iso).toContain('U9.2');
  });

  it('uses the physical BOB-13655 polarity in every Clocker circuit and published desk', () => {
    const module = PARTS['tlp-optocoupler'];
    expect(module?.kind === 'dip' && module.pinNames).toEqual(['A', 'NC', 'K', 'NC', 'NC', 'GND', 'VO', 'VCC']);
    const dir = 'circuits/clocker';
    const published = new Set(['clocker-perma-full-2x', 'clocker-breadboard-3x30']);

    for (const file of readdirSync(dir).filter((entry) => entry.endsWith('.yaml'))) {
      const text = readFileSync(`${dir}/${file}`, 'utf8');
      const netlist = parseNetlistYaml(text);
      for (const { ref, def } of netlist.rigid) {
        if (def.type !== 'tlp-optocoupler') continue;
        const [ground, supply, output] =
          ref === 'U8'
            ? ['GND', '3V3', 'MIDI_RX']
            : ['GND_ISO', '+5V_ISO', ref === 'U7' ? 'RUN_ISO' : `CLK${Number(ref.slice(1)) - 2}_ISO`];
        for (const [pin, expected] of [
          [6, ground],
          [7, output],
          [8, supply],
        ] as const) {
          const endpoint = `${ref}.${pin}`;
          const nets = netlist.nets.filter(({ pins }) => pins.includes(endpoint)).map(({ name }) => name);
          // On card B alone the off-board MIDI RX connection is intentionally unconnected.
          const isOffBoardMidiRx = ref === 'U8' && pin === 7 && file.startsWith('clocker-perfboard-card-b.');
          expect(nets, `${file} ${endpoint}`).toEqual(isOffBoardMidiRx ? [] : [expected]);
        }
      }

      const stem = file.slice(0, -'.yaml'.length);
      if (published.has(stem)) {
        const actual = JSON.parse(readFileSync(`public/circuits/${stem}.breadboard.json`, 'utf8'));
        const { doc } = compileFromYaml(text);
        expect(actual).toEqual(JSON.parse(JSON.stringify(doc)));
      }
    }

    expect(readFileSync('public/circuits/clocker-breadboard-3x30.yaml', 'utf8')).toBe(
      readFileSync(`${dir}/clocker-breadboard-3x30.yaml`, 'utf8'),
    );
  });

  it('auto-solves breadboard-debug netlist with geometric LVS clean', () => {
    const text = readFileSync('circuits/breadboard-debug.netlist.yaml', 'utf8');
    const { lvs } = compileFromYaml(text);
    expect(lvs.findings).toEqual([]);
  });

  it('compiles all 3 individual clocker boards with geometric LVS clean', () => {
    for (const file of [
      'circuits/clocker/clocker-perfboard-card-a.yaml',
      'circuits/clocker/clocker-perfboard-card-b.yaml',
      'circuits/clocker/clocker-perfboard-iso.yaml',
    ]) {
      const text = readFileSync(file, 'utf8');
      const { lvs, layout, boardOpts } = compileFromYaml(text);
      expect(lvs.findings).toEqual([]);
      expect(checkPlacement(layout, boardOpts).filter((f) => f.severity === 'error')).toEqual([]);
    }
  });

  it('compiles full 3-board clocker perfboard desk (2× perma1609 + bb400) LVS-clean with galvanic isolation', () => {
    const text = readFileSync('circuits/clocker/clocker-perfboard-desk.yaml', 'utf8');
    const { doc, lvs, layout, boardOpts } = compileFromYaml(text);
    expect(lvs.findings).toEqual([]);
    expect(checkPlacement(layout, boardOpts).filter((f) => f.severity === 'error')).toEqual([]);

    expect(doc.boards.map((b) => [b.id, b.type])).toEqual([
      ['card-a', 'perma1609'],
      ['card-b', 'perma1609'],
      ['board-iso', 'bb400'],
    ]);
    expect(doc.parts).toHaveLength(62);

    // Off-board DIN-5 and 3.5 mm jack wires are emitted.
    expect(doc.wires.some((w) => w.a.board === 'J6' || w.b.board === 'J6')).toBe(true);
    expect(doc.wires.some((w) => w.a.board === 'J7' || w.b.board === 'J7')).toBe(true);
    expect(doc.wires.some((w) => w.a.board === 'J1' || w.b.board === 'J1')).toBe(true);

    // Galvanic isolation: GND and GND_ISO never share an extracted net.
    expect(lvs.extraction.netOfPin.get('U9.1')).not.toBe(lvs.extraction.netOfPin.get('U9.3'));
    expect(lvs.extraction.netOfPin.get('U9.2')).not.toBe(lvs.extraction.netOfPin.get('U9.4'));

    // No wires under Pico (card-a cols 1–20, rows d–g) and zero 3D coveredHoles violations.
    const covered = coveredHoles(doc);
    for (const w of doc.wires) {
      for (const end of [w.a, w.b]) {
        expect(covered.has(holeKey(end))).toBe(false);
        if (end.board === 'card-a') {
          const m = /^([d-g])(\d+)$/.exec(end.hole);
          expect(m !== null && Number(m[2]) >= 1 && Number(m[2]) <= 20).toBe(false);
        }
      }
    }
    for (const p of doc.parts) {
      for (const pin of p.pins) {
        const owner = covered.get(holeKey(pin));
        expect(owner === undefined || owner === p.id).toBe(true);
      }
    }
  });

  it('compiles 2× bb830 full-breadboard bench prototype LVS-clean with galvanic isolation and no 3D body collisions', () => {
    const text = readFileSync('circuits/clocker/clocker-breadboard-2x830.yaml', 'utf8');
    const { doc, lvs, layout, boardOpts } = compileFromYaml(text);
    expect(lvs.findings).toEqual([]);
    expect(checkPlacement(layout, boardOpts).filter((f) => f.severity === 'error')).toEqual([]);

    expect(doc.boards.map((b) => [b.id, b.type])).toEqual([
      ['bb-mcu', 'bb830'],
      ['bb-iso', 'bb830'],
    ]);
    expect(doc.parts).toHaveLength(62);
    expect(lvs.extraction.netOfPin.get('U9.1')).not.toBe(lvs.extraction.netOfPin.get('U9.3'));
    expect(lvs.extraction.netOfPin.get('U9.2')).not.toBe(lvs.extraction.netOfPin.get('U9.4'));

    const covered = coveredHoles(doc);
    for (const w of doc.wires) {
      for (const end of [w.a, w.b]) {
        expect(covered.has(holeKey(end))).toBe(false);
        if (end.board === 'bb-mcu') {
          const m = /^([d-g])(\d+)$/.exec(end.hole);
          expect(m !== null && Number(m[2]) >= 1 && Number(m[2]) <= 20).toBe(false);
        }
      }
    }
    for (const p of doc.parts) {
      for (const pin of p.pins) {
        const owner = covered.get(holeKey(pin));
        expect(owner === undefined || owner === p.id).toBe(true);
      }
    }
  });

  it('compiles 2× perma-full Clocker LVS-clean within 60 columns', () => {
    const text = readFileSync('circuits/clocker/clocker-perma-full-2x.yaml', 'utf8');
    const { doc, lvs, layout, boardOpts } = compileFromYaml(text);
    expect(lvs.findings).toEqual([]);
    expect(checkPlacement(layout, boardOpts).filter((f) => f.severity === 'error')).toEqual([]);
    expect(doc.boards.map((b) => [b.id, b.type])).toEqual([
      ['perma-mcu', 'perma-full'],
      ['perma-iso', 'perma-full'],
    ]);
    expect(boardSpec('perma-full').columns).toBe(60);

    const maxCol = (boardId: string): number => {
      let max = 0;
      const bump = (hole: string): void => {
        const m = /(\d+)$/.exec(hole);
        if (m) max = Math.max(max, Number(m[1]));
      };
      for (const p of doc.parts) {
        for (const pin of p.pins) {
          if (pin.board === boardId) bump(pin.hole);
        }
      }
      for (const w of doc.wires) {
        for (const end of [w.a, w.b]) {
          if (end.board === boardId) bump(end.hole);
        }
      }
      return max;
    };
    expect(maxCol('perma-mcu')).toBeLessThanOrEqual(60);
    expect(maxCol('perma-iso')).toBeLessThanOrEqual(60);
  });

  it('models perf-az18 (A–Z × 1–18) with identical connectivity between breadboard.ts and compile layout', () => {
    expect(parseHole('A1', PERF_AZ18_PROFILE)).toEqual({ kind: 'perf', col: 1, row: 1 });
    expect(parseHole('Z18', PERF_AZ18_PROFILE)).toEqual({ kind: 'perf', col: 26, row: 18 });
    expect(() => parseHole('A19', PERF_AZ18_PROFILE)).toThrow();
    expect(() => parseHole('30f', PERF_AZ18_PROFILE)).toThrow();

    const spec = boardSpec('perf-az18');
    expect(spec.holes).toHaveLength(26 * 18);
    expect(spec.rails).toEqual([]);

    // Verify 1-to-1 electrical group parity for every hole on perf-az18.
    const deskGroupToCompileNode = new Map<number, string>();
    const compileNodeToDeskGroup = new Map<string, number>();
    for (const h of spec.holes) {
      const ch = parseHole(h.name, PERF_AZ18_PROFILE);
      const cn = nodeId(ch, { profile: PERF_AZ18_PROFILE });
      const prevCn = deskGroupToCompileNode.get(h.group);
      if (prevCn !== undefined) expect(prevCn).toBe(cn);
      else deskGroupToCompileNode.set(h.group, cn);

      const prevDg = compileNodeToDeskGroup.get(cn);
      if (prevDg !== undefined) expect(prevDg).toBe(h.group);
      else compileNodeToDeskGroup.set(cn, h.group);
    }

    // Pad-per-hole perfboard: zero internal rails or strips — all 468 pads are independent groups.
    expect(new Set(spec.holes.map((h) => h.group)).size).toBe(26 * 18);
    expect(spec.hole('A1')!.group).not.toBe(spec.hole('Z1')!.group);
    expect(spec.hole('A1')!.group).not.toBe(spec.hole('B1')!.group);
    expect(spec.hole('A18')!.group).not.toBe(spec.hole('Z18')!.group);
    expect(spec.hole('E3')!.group).not.toBe(spec.hole('E8')!.group);
    expect(spec.hole('E8')!.group).not.toBe(spec.hole('E9')!.group);
    expect(spec.hole('E9')!.group).not.toBe(spec.hole('E10')!.group);
    expect(spec.hole('E10')!.group).not.toBe(spec.hole('E11')!.group);
    expect(spec.hole('E11')!.group).not.toBe(spec.hole('E16')!.group);
  });

  it('compiles 3-board bench (2× bb400 + perf-az18) LVS-clean, zero readDoc notes, and galvanic isolation', () => {
    const text = readFileSync('circuits/clocker/clocker-breadboard-3x30.yaml', 'utf8');
    const { doc, lvs, layout, boardOpts } = compileFromYaml(text);
    expect(lvs.findings).toEqual([]);
    expect(checkPlacement(layout, boardOpts).filter((f) => f.severity === 'error')).toEqual([]);

    expect(doc.boards.map((b) => [b.id, b.type])).toEqual([
      ['bb-mcu', 'bb400'],
      ['bb-run', 'bb400'],
      ['bb-iso', 'perf-az18'],
    ]);
    expect(doc.parts).toHaveLength(62);

    // Galvanic isolation in compile LVS.
    expect(lvs.extraction.netOfPin.get('U9.1')).not.toBe(lvs.extraction.netOfPin.get('U9.3'));
    expect(lvs.extraction.netOfPin.get('U9.2')).not.toBe(lvs.extraction.netOfPin.get('U9.4'));

    // Zero 3D coveredHoles violations & zero wires under Pico.
    const covered = coveredHoles(doc);
    for (const w of doc.wires) {
      for (const end of [w.a, w.b]) {
        expect(covered.has(holeKey(end))).toBe(false);
        if (end.board === 'bb-mcu') {
          const m = /^([d-g])(\d+)$/.exec(end.hole);
          expect(m !== null && Number(m[2]) >= 1 && Number(m[2]) <= 20).toBe(false);
        }
      }
    }
    for (const p of doc.parts) {
      for (const pin of p.pins) {
        const owner = covered.get(holeKey(pin));
        expect(owner === undefined || owner === p.id).toBe(true);
      }
    }

    // Round-trip through bredbord's readDoc() + Connectivity: zero notes, all 62 parts & wires preserved.
    const loaded = readDoc(JSON.parse(JSON.stringify(doc)));
    expect('error' in loaded).toBe(false);
    if ('error' in loaded) return;
    expect(loaded.notes).toEqual([]);
    expect(loaded.doc.parts).toHaveLength(62);
    expect(loaded.doc.wires).toHaveLength(doc.wires.length);
    const u9 = loaded.doc.parts.find((p) => p.id === 'U9')!;
    const conn = new Connectivity(loaded.doc);
    expect(conn.connected(u9.pins[0]!, u9.pins[2]!)).toBe(false);
    expect(conn.connected(u9.pins[1]!, u9.pins[3]!)).toBe(false);

    // Strict 1-lead-per-hole on ALL boards including perf-az18 (no top-side wire shoved into a pin hole).
    const usedHoles = new Set<string>();
    for (const p of loaded.doc.parts) {
      for (const pin of p.pins) {
        if (/^J\d/.test(pin.board)) continue;
        const k = holeKey(pin);
        expect(usedHoles.has(k), `pin collision at ${k}`).toBe(false);
        usedHoles.add(k);
      }
    }
    for (const w of loaded.doc.wires) {
      if (w.solder) continue;
      for (const end of [w.a, w.b]) {
        if (/^J\d/.test(end.board)) continue;
        const k = holeKey(end);
        expect(usedHoles.has(k), `top-side wire ${w.id} collides at ${k}`).toBe(false);
        usedHoles.add(k);
      }
    }

    // Underside solder traces on bb-iso must be orthogonal and 100% planar (no cross-net pad crossings).
    const solderWires = loaded.doc.wires.filter((w) => w.solder);
    expect(solderWires.length).toBeGreaterThan(0);
    const solderNetAtPad = new Map<string, number>();
    for (const w of solderWires) {
      const ha = parseHole(w.a.hole, PERF_AZ18_PROFILE);
      const hb = parseHole(w.b.hole, PERF_AZ18_PROFILE);
      expect(ha.kind === 'perf' && hb.kind === 'perf').toBe(true);
      if (ha.kind !== 'perf' || hb.kind !== 'perf') continue;
      expect(ha.col === hb.col || ha.row === hb.row).toBe(true);
      const net = conn.netOf(w.a);
      const dc = Math.sign(hb.col - ha.col);
      const dr = Math.sign(hb.row - ha.row);
      for (let col = ha.col, row = ha.row; ; col += dc, row += dr) {
        const padKey = `${w.a.board}:${col},${row}`;
        const prev = solderNetAtPad.get(padKey);
        if (prev !== undefined) expect(prev, `planar solder crossing at ${padKey}`).toBe(net);
        solderNetAtPad.set(padKey, net);
        if (col === hb.col && row === hb.row) break;
      }
    }
  });
});
