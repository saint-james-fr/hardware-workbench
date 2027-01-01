// @vitest-environment happy-dom
// What a person types or signs on the desk: nothing typed is lost, nothing unseen is signed.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Store } from '../src/app/store';
import type { CircuitDoc } from '../src/engine/circuit';
import { numberField } from '../src/ui/card';
import { CodePanel } from '../src/ui/codepanel';
import { Inspector } from '../src/ui/inspector';
import { LocksDrawer } from '../src/ui/locks-drawer';
import { NoteLayer } from '../src/ui/notes';
import type { ProjectDetail, ProjectLock } from '../src/shared/project-types';

const sim = {
  isOn: false,
  isPaused: false,
  result: { live: false, mcus: new Map(), problems: [] },
  memoryOf: () => null,
  picoFirmwareName: () => '',
  picoProgram: () => null,
  picoStatus: () => '',
  setPicoFirmware() {},
};

const docWith = (def: string, pins: number, extra: object = {}): CircuitDoc =>
  ({
    version: 1,
    boards: [{ id: 'b1', type: 'bb830', x: 0, z: 0 }],
    wires: [],
    parts: [
      { id: 'p2', def, pins: Array.from({ length: pins }, (_, i) => ({ board: 'b1', hole: `a${i + 1}` })), ...extra },
    ],
    nextId: 10,
  }) as unknown as CircuitDoc;

const type = (selector: string, text: string): void => {
  const box = document.querySelector<HTMLTextAreaElement>(selector)!;
  box.value = text;
  box.dispatchEvent(new Event('input'));
};

beforeEach(() => {
  sim.isOn = false;
  document.body.innerHTML = '<div id="work"></div><div id="codep"></div><div id="card"></div><input id="rom-file">';
});

describe('the card of a Pico', () => {
  const open = (): { store: Store; card: Inspector } => {
    const store = new Store(docWith('pico', 40));
    const tools = {
      group: [],
      selection: { kind: 'part', id: 'p2' },
      pointCardPins() {},
      clearNetTraceFocus() {},
    };
    const card = new Inspector({ store, tools, sim, sync: {}, toast() {} } as never, () => {});
    store.subscribe(() => card.refresh());
    card.refresh();
    return { store, card };
  };

  it('keeps the code that is being typed when the power goes on', () => {
    const { card } = open();
    type('#card textarea', 'print(1)');
    sim.isOn = true;
    card.refresh();
    expect(document.querySelector<HTMLTextAreaElement>('#card textarea')!.value).toBe('print(1)');
  });

  it('takes back the program saved last with undo', () => {
    const { store } = open();
    const save = (text: string): void => {
      type('#card textarea', text);
      [...document.querySelectorAll<HTMLButtonElement>('#card button')]
        .find((b) => b.textContent!.startsWith('Save'))!
        .click();
    };
    save('one');
    save('two');
    store.undo();
    expect(document.querySelector<HTMLTextAreaElement>('#card textarea')!.value).toBe('one');
  });
});

describe('the Code panel', () => {
  it('asks before a written program is lost, and does not carry a draft into the next circuit', () => {
    const store = new Store(docWith('AT28C256', 28));
    const panel = new CodePanel(
      store,
      sim as never,
      () => {},
      () => {},
    );
    panel.open('p2');
    type('#codep textarea', '  .org $8000\n  lda #$42');
    document.querySelector<HTMLButtonElement>('#codep .ctools .primary')!.click();
    expect(store.changed).toBe(true);
    store.replace(docWith('AT28C256', 28, { source: '; circuit B' }));
    panel.forget();
    panel.refresh();
    expect(document.querySelector<HTMLTextAreaElement>('#codep textarea')!.value).toBe('; circuit B');
  });
});

it('a number box that is emptied keeps its value', () => {
  const set = vi.fn();
  const range = { min: 0, max: 30, step: 1, unit: 'V', label: 'Voltage' };
  const box = numberField(
    () => {},
    () => 5,
    range,
    set,
  ).querySelector('input')!;
  box.value = '';
  box.dispatchEvent(new Event('change'));
  expect(set).not.toHaveBeenCalled();
});

it('a note is kept the moment its text loses the focus', () => {
  const store = new Store(docWith('pico', 40));
  const canvas = document.createElement('canvas');
  const view = { renderer: { domElement: canvas }, camera: {} };
  const notes = new NoteLayer(document.body, view as never, store, { holeWorld: () => null } as never);
  notes.start({ board: 'b1', hole: 'a1' });
  const text = document.querySelector<HTMLElement>('.note-t')!;
  text.textContent = 'Clock';
  text.dispatchEvent(new Event('blur'));
  expect(store.doc.notes?.map((n) => n.text)).toEqual(['Clock']);
});

describe('the Locks drawer', () => {
  const lock = (ref: string, status: ProjectLock['status']): ProjectLock => ({
    path: `locks/${ref.toLowerCase()}.yaml`,
    ref,
    mpn: 'PT2399',
    package: 'DIP-16',
    status,
    effectiveStatus: status,
    staleReason: null,
    pinout: { '10': 'OP1-IN', '2': 'REF' },
    evidence: [{ type: 'datasheet', page: 3, sha256_file: 'datasheets/PT2399.sha256.json' }],
    locked_by: null,
    locked_at: null,
    pinout_sha256: null,
    evidence_sha256: null,
    note: null,
  });

  it('shows the pinout and the datasheet page of each lock, unsigned ones first', () => {
    document.body.innerHTML = `<aside id="d" hidden><b data-locks-title></b><i data-locks-count></i>
      <button data-locks-close></button><div data-locks-list></div></aside>`;
    const host = document.querySelector<HTMLElement>('#d')!;
    const toggle = vi.fn(async () => {});
    const drawer = new LocksDrawer(host, () => {}, toggle);
    drawer.setProject({
      id: 'demo',
      locks: [lock('U1', 'locked'), lock('U2', 'draft')],
      docs: [{ path: 'datasheets/PT2399.pdf', group: 'datasheets', kind: 'pdf', label: '', bytes: 1 }],
    } as unknown as ProjectDetail);
    drawer.open();
    const cards = [...host.querySelectorAll<HTMLElement>('.lock-card')];
    expect(cards.map((c) => c.querySelector('strong')!.textContent)).toEqual([
      'U2 · PT2399 · DIP-16',
      'U1 · PT2399 · DIP-16',
    ]);
    expect([...cards[0]!.querySelectorAll('.lock-pins div')].map((row) => row.textContent)).toEqual([
      '2REF',
      '10OP1-IN',
    ]);
    expect(cards[0]!.querySelector('a')!.getAttribute('href')).toBe(
      '/api/projects/demo/content?path=datasheets%2FPT2399.pdf#page=3',
    );
    cards[0]!.querySelector('button')!.click();
    expect(toggle).toHaveBeenCalledWith(expect.objectContaining({ ref: 'U2' }));
  });
});
