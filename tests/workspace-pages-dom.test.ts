import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { WorkspacePageModule } from '../src/workspace/types';
import {
  cleanupWorkspaceDomFixtures,
  createWorkspaceDomFixture,
  flushDom,
  installWorkspaceDom,
  type WorkspaceDomFixture,
} from './helpers/workspace-dom';

const teardownDom = installWorkspaceDom();
const { page: benchPage } = await import('../src/workspace/pages/bench');
const { page: bomPage } = await import('../src/workspace/pages/bom');
const { page: settingsPage } = await import('../src/workspace/pages/settings');
const { page: specPage } = await import('../src/workspace/pages/spec');

beforeEach(() => {
  document.body.innerHTML = '';
  window.matchMedia = () =>
    ({
      matches: false,
      media: '',
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList;
});

afterEach(() => {
  cleanupWorkspaceDomFixtures();
});

afterAll(() => {
  teardownDom();
});

const mount = async (fixture: WorkspaceDomFixture, page: WorkspacePageModule): Promise<void> => {
  await page.mount(fixture.rootEl, fixture.ctx);
  await flushDom();
};

describe('workspace pages mount through WorkspacePageModule', () => {
  it('mounts the BOM page with real revision data and wires header actions', async () => {
    const fixture = createWorkspaceDomFixture('dom-bom', { page: 'bom' });
    await mount(fixture, bomPage);
    try {
      expect(fixture.rootEl.textContent).toContain('BOM & orders');
      expect(fixture.rootEl.querySelector('[data-testid="bom-selected"]')?.textContent).toContain('2026-12-19-a');
      expect(fixture.rootEl.querySelector('[data-testid="bom-items-count"]')?.textContent).toMatch(/2 lines/);
      expect(fixture.rootEl.textContent).toContain('10k');

      fixture.rootEl.querySelector<HTMLButtonElement>('[data-testid="bom-export-digikey"]')!.click();
      await flushDom();
      expect(fixture.calls.exportBom).toHaveLength(1);
      expect(fixture.calls.exportBom[0]).toMatchObject({ vendor: 'digikey', revision: '2026-12-19-a' });
      expect(fixture.toasts.some((toast) => toast.message.includes('Exported'))).toBe(true);

      fixture.rootEl.querySelector<HTMLButtonElement>('[data-testid="bom-new-revision"]')!.click();
      await flushDom(1);
      expect(document.querySelector('[data-testid="bom-new-revision-reason"]')).toBeTruthy();
    } finally {
      bomPage.unmount?.();
    }
  });

  it('mounts the Bench page with a scenario, logs a pass, and reloads events', async () => {
    const fixture = createWorkspaceDomFixture('dom-bench', { page: 'bench' });
    await mount(fixture, benchPage);
    try {
      expect(fixture.rootEl.textContent).toContain('Power rail smoke test');
      expect(fixture.rootEl.textContent).toContain('Check 5 V rail');

      const pass = Array.from(fixture.rootEl.querySelectorAll<HTMLButtonElement>('button')).find(
        (button) => button.textContent?.trim() === 'Log pass',
      );
      expect(pass, 'Log pass button rendered').toBeTruthy();
      pass!.click();
      await flushDom(10);
      expect(fixture.calls.logBench).toHaveLength(1);
      expect(fixture.calls.logBench[0]).toMatchObject({ scenario: 'power', step: 1, result: 'pass' });
      expect(fixture.toasts.some((toast) => toast.message.includes('Logged step 1'))).toBe(true);
    } finally {
      benchPage.unmount?.();
    }
  });

  it('mounts the Spec page, toggles a doc freeze and adds a decision through its forms', async () => {
    const fixture = createWorkspaceDomFixture('dom-spec', { page: 'spec' });
    await mount(fixture, specPage);
    try {
      expect(fixture.rootEl.textContent).toContain('Spec & decisions');
      expect(fixture.rootEl.textContent).toContain('Goals');
      expect(fixture.rootEl.textContent).toContain('Build a verifiable DOM fixture pedal.');

      fixture.rootEl.querySelector<HTMLButtonElement>('[data-testid="doc-lock-toggle"]')!.click();
      await flushDom(10);
      expect(fixture.calls.setDocLock).toEqual([{ path: 'spec/goals.md', locked: true }]);

      const topic = fixture.rootEl.querySelector<HTMLInputElement>('#spec-decision-topic')!;
      const decision = fixture.rootEl.querySelector<HTMLTextAreaElement>('#spec-decision-decision')!;
      topic.value = 'dom.test';
      decision.value = 'Page forms write through the workspace API';
      const form = fixture.rootEl.querySelector<HTMLButtonElement>('[data-testid="add-decision"]')!.closest('form')!;
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await flushDom(10);
      expect(fixture.calls.addDecision).toHaveLength(1);
      expect(fixture.calls.addDecision[0]).toMatchObject({
        topic: 'dom.test',
        decision: 'Page forms write through the workspace API',
      });
    } finally {
      specPage.unmount?.();
    }
  });

  it('mounts the Settings page, changes an adapter and autosaves through the API', async () => {
    const fixture = createWorkspaceDomFixture('dom-settings', { page: 'settings' });
    await mount(fixture, settingsPage);
    try {
      expect(fixture.rootEl.querySelector('[data-testid="workspace-settings-form"]')).toBeTruthy();
      expect(fixture.rootEl.querySelector('[data-testid="settings-schematic-adapter"]')).toBeTruthy();

      const schematic = fixture.rootEl.querySelector<HTMLSelectElement>('[data-testid="settings-schematic-adapter"]')!;
      schematic.value = 'kicad';
      schematic.dispatchEvent(new Event('change', { bubbles: true }));
      const form = fixture.rootEl.querySelector<HTMLFormElement>('[data-testid="workspace-settings-form"]')!;
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await flushDom(10);
      expect(fixture.calls.saveSettings.length).toBeGreaterThan(0);
      expect((fixture.calls.saveSettings.at(-1) as { adapters?: { schematic?: string } }).adapters?.schematic).toBe(
        'kicad',
      );
    } finally {
      settingsPage.unmount?.();
    }
  });
});
