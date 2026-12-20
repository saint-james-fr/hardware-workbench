import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
const { page: pcbPage } = await import('../src/workspace/pages/pcb');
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

  it('mounts the PCB page with EDA links, variant files, preview, DRC chip and collapsed prompt', async () => {
    const fixture = createWorkspaceDomFixture('dom-pcb', { page: 'pcb' });
    try {
      const dir = fixture.dir;
      writeFileSync(
        join(dir, 'hwb.yaml'),
        [
          'name: dom-pcb',
          'mode: full',
          'adapters:',
          '  schematic: kicad',
          '  pcb: kicad',
          'eda:',
          '  project_dir: eda/kicad',
          '  git_policy: track',
          'visualizer:',
          '  repo: /x',
          '  circuits_dir: circuits',
          '',
        ].join('\n'),
        'utf8',
      );
      writeFileSync(
        join(dir, 'eda/manifest.yaml'),
        [
          'project_dir: eda/kicad',
          'git_policy: track',
          'adapter: kicad',
          'exports: []',
          'variants:',
          '  prototype-v1:',
          '    adapter: kicad',
          '    project_dir: eda/kicad',
          '    git_policy: track',
          '    schematic:',
          '      source: eda/kicad/board.kicad_sch',
          '      status: clean',
          '    pcb:',
          '      source: eda/kicad/board.kicad_pcb',
          '      revision: pcb-v1',
          '      bom_revision: 2026-12-19-a',
          '      status: ready',
          '      exports:',
          '        gerber: pcb/versions/pcb-v1/board-gerbers.zip',
          '        drc-report: pcb/versions/pcb-v1/drc-report.txt',
          '    exports:',
          '      - { ts: 2026-12-20T10:00:00Z, kind: gerber, path: pcb/versions/pcb-v1/board-gerbers.zip, sha256: aaa111bbb222 }',
          '      - { ts: 2026-12-20T10:01:00Z, kind: drc-report, path: pcb/versions/pcb-v1/drc-report.txt, sha256: ccc333ddd444 }',
          '',
        ].join('\n'),
        'utf8',
      );
      mkdirSync(join(dir, 'eda/kicad'), { recursive: true });
      writeFileSync(join(dir, 'eda/kicad/board.kicad_sch'), '(kicad_sch)', 'utf8');
      writeFileSync(join(dir, 'eda/kicad/board.kicad_pcb'), '(kicad_pcb)', 'utf8');
      writeFileSync(join(dir, 'eda/kicad/dom-pcb.kicad_pro'), '{}', 'utf8');
      mkdirSync(join(dir, 'pcb/versions/pcb-v1'), { recursive: true });
      writeFileSync(join(dir, 'pcb/versions/pcb-v1/board-gerbers.zip'), 'zip', 'utf8');
      writeFileSync(join(dir, 'pcb/versions/pcb-v1/drc-report.txt'), '** Found 0 DRC violations **\n', 'utf8');
      mkdirSync(join(dir, 'pcb/versions/old-rev'), { recursive: true });
      writeFileSync(join(dir, 'pcb/versions/old-rev/old.zip'), 'old', 'utf8');
      mkdirSync(join(dir, 'reports/previews'), { recursive: true });
      writeFileSync(join(dir, 'reports/previews/board-v1-top.png'), 'png', 'utf8');

      await mount(fixture, pcbPage);

      expect(fixture.rootEl.textContent).toContain('PCB & fab');
      const openEda = fixture.rootEl.querySelector<HTMLButtonElement>('[data-testid="pcb-open-eda"]');
      expect(openEda?.textContent).toContain('Open KiCad project');
      expect(openEda?.getAttribute('href')).toBeNull();
      openEda?.click();
      await flushDom();
      expect(fixture.calls.openInApp).toContain('eda/kicad/dom-pcb.kicad_pro');

      const openPcb = fixture.rootEl.querySelector<HTMLButtonElement>('[data-testid="pcb-open-pcb-file"]');
      expect(openPcb?.textContent).toContain('Open KiCad PCB');
      expect(openPcb?.getAttribute('href')).toBeNull();
      openPcb?.click();
      await flushDom();
      expect(fixture.calls.openInApp).toContain('eda/kicad/board.kicad_pcb');

      const rows = Array.from(
        fixture.rootEl.querySelectorAll<HTMLElement>('[data-testid="pcb-files-list"] .file-item'),
      );
      const paths = rows.map((row) => row.dataset.path);
      expect(paths).toContain('eda/kicad/board.kicad_pcb');
      expect(paths).toContain('pcb/versions/pcb-v1/board-gerbers.zip');
      expect(paths).toContain('pcb/versions/pcb-v1/drc-report.txt');
      expect(paths).not.toContain('pcb/versions/old-rev/old.zip');
      const sourceRow = rows.find((row) => row.dataset.path === 'eda/kicad/board.kicad_pcb');
      expect(sourceRow?.tagName).toBe('BUTTON');
      sourceRow?.click();
      await flushDom();
      expect(fixture.calls.openInApp.filter((path) => path === 'eda/kicad/board.kicad_pcb').length).toBe(2);
      expect(fixture.rootEl.textContent).toContain('Other PCB files on disk (1)');
      expect(fixture.rootEl.textContent).toContain('DRC 0 errors');
      expect(fixture.rootEl.querySelector('[data-testid="pcb-preview"]')).toBeTruthy();

      const prompt = fixture.rootEl.querySelector<HTMLDetailsElement>('[data-testid="pcb-handoff-prompt"]');
      expect(prompt).toBeTruthy();
      expect(prompt?.open).toBe(false);

      fixture.rootEl.querySelector<HTMLButtonElement>('[data-testid="pcb-reveal-folder"]')?.click();
      await flushDom();
      expect(fixture.toasts.some((toast) => toast.message.includes('Opened'))).toBe(true);
    } finally {
      pcbPage.unmount?.();
    }
  });
});
