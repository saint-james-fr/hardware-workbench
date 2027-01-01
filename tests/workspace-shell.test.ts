import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanupWorkspaceDomFixtures,
  createWorkspaceDomFixture,
  flushDom,
  installWorkspaceDom,
  type WorkspaceDomFixture,
} from './helpers/workspace-dom';

const teardownDom = installWorkspaceDom();
const { mountWorkspaceShell } = await import('../src/workspace/shell');

beforeEach(() => {
  document.body.innerHTML = '';
  window.matchMedia = () =>
    ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList;
});
afterEach(() => cleanupWorkspaceDomFixtures());
afterAll(() => teardownDom());

const openShell = async (name: string, page = 'history'): Promise<WorkspaceDomFixture> => {
  const fixture = createWorkspaceDomFixture(name);
  window.history.replaceState({}, '', `/app/?page=${page}&project=${fixture.id}&variant=prototype-v1`);
  mountWorkspaceShell(fixture.rootEl, fixture.ctx.api);
  await flushDom(12);
  return fixture;
};
const key = (target: EventTarget, name: string, init: KeyboardEventInit = {}): void => {
  target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init }));
};

// One shell for the whole file: it puts its listeners on the document, and a page has one shell.
describe('workspace shell', () => {
  it('runs a command from the palette with the keyboard, and gives the focus back', async () => {
    const fixture = await openShell('shell-palette');
    const button = fixture.rootEl.querySelector<HTMLButtonElement>('[data-testid="palette-button"]')!;
    const palette = (): HTMLElement | null => document.querySelector('.palette');
    const input = (): HTMLInputElement => palette()!.querySelector('input')!;
    const selected = (): string => palette()!.querySelector('[aria-selected="true"]')!.textContent!;

    button.focus();
    key(document.body, 'k', { metaKey: true });
    expect(document.activeElement).toBe(input());
    key(input(), 'k', { metaKey: true });
    expect(palette()).toBeNull();
    expect(document.activeElement).toBe(button);

    button.click();
    const first = selected();
    key(input(), 'ArrowDown');
    expect(selected()).not.toBe(first);
    key(input(), 'ArrowUp');
    key(input(), 'ArrowUp');
    expect(selected()).toBe([...palette()!.querySelectorAll('[role="option"]')].at(-1)!.textContent);

    input().value = 'nothing like this';
    input().dispatchEvent(new Event('input'));
    expect(palette()!.textContent).toContain('No matching command');
    key(input(), 'Enter');
    expect(palette()).not.toBeNull();

    input().value = 'defaults settings';
    input().dispatchEvent(new Event('input'));
    key(input(), 'Enter');
    expect(palette()).toBeNull();
    await flushDom(12);
    expect(window.location.search).toContain('page=settings');
  });

  it('creates a variant from the picker and opens it', async () => {
    const fixture = await openShell('shell-variant');
    const createVariant = vi.spyOn(fixture.ctx.api, 'createVariant');
    const select = fixture.rootEl.querySelector<HTMLSelectElement>('[data-testid="variant-select"]')!;
    select.value = [...select.options].at(-1)!.value;
    select.dispatchEvent(new Event('change'));

    const field = <T extends HTMLElement>(id: string): T => document.querySelector<T>(`#${id}`)!;
    const submit = async (): Promise<void> => {
      field<HTMLInputElement>('variant-new-id').form!.requestSubmit();
      await flushDom(12);
    };
    await submit();
    expect(document.querySelector('.ws-modal')!.textContent).toContain('Enter a variant id.');
    expect(createVariant).not.toHaveBeenCalled();

    expect(field<HTMLSelectElement>('variant-new-desk-mode').textContent).toContain('Desk + LVS on');
    field<HTMLInputElement>('variant-new-id').value = 'rev-2';
    field<HTMLSelectElement>('variant-new-build-medium').value = 'pcb';
    await submit();
    expect(createVariant).toHaveBeenCalledWith(fixture.id, { id: 'rev-2', buildMedium: 'pcb' });
    expect(document.querySelector('.ws-modal')).toBeNull();
  });
});
