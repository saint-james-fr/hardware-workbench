import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspacePageModule } from '../src/workspace/types';
import {
  cleanupWorkspaceDomFixtures,
  createWorkspaceDomFixture,
  flushDom,
  installWorkspaceDom,
  type WorkspaceDomFixture,
} from './helpers/workspace-dom';

const teardownDom = installWorkspaceDom();
const deleteDatabase = vi.fn();
vi.stubGlobal('indexedDB', { deleteDatabase }); // happy-dom has none
const { page: benchPage } = await import('../src/workspace/pages/bench');
const { page: bredbordPage } = await import('../src/workspace/pages/bredbord');
const { page: bomPage } = await import('../src/workspace/pages/bom');
const { page: enclosurePage, enclosureCommands, nextRevision } = await import('../src/workspace/pages/enclosure');
const { page: homePage } = await import('../src/workspace/pages/home');
const { page: pcbPage } = await import('../src/workspace/pages/pcb');
const { page: rendersPage } = await import('../src/workspace/pages/renders');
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
      const reading = fixture.rootEl.querySelector<HTMLInputElement>('#bench-reading-input')!;
      const verdict = fixture.rootEl.querySelector<HTMLElement>('.bench-verdict')!;
      expect(verdict.textContent).toBe('Expected 4.5–5.5 V');
      for (const [typed, suggestion] of [
        ['4.1', 'fail'],
        ['4.9', 'pass'],
      ] as const) {
        reading.value = typed;
        reading.dispatchEvent(new Event('input'));
        expect(verdict.dataset.verdict).toBe(suggestion);
      }
      pass!.click();
      await flushDom(10);
      expect(fixture.calls.logBench).toHaveLength(1);
      expect(fixture.calls.logBench[0]).toMatchObject({
        scenario: 'power',
        step: 1,
        result: 'pass',
        measurement: { v_dc: 4.9, unit: 'V' },
      });
      expect(fixture.toasts.some((toast) => toast.message.includes('Logged step 1'))).toBe(true);
      const step1 = fixture.rootEl.querySelector<HTMLButtonElement>('[data-step-key="1"]')!;
      const step2 = fixture.rootEl.querySelector<HTMLButtonElement>('[data-step-key="2"]')!;
      expect(step1.getAttribute('aria-expanded')).toBe('false');
      expect(step2.getAttribute('aria-expanded')).toBe('true');
      expect(fixture.rootEl.textContent).toContain('Visually confirm no bridges before power-up.');
    } finally {
      benchPage.unmount?.();
    }
  });

  it('advances to the next step after logging a failure and keeps the agent brief visible', async () => {
    const fixture = createWorkspaceDomFixture('dom-bench-fail', { page: 'bench' });
    await mount(fixture, benchPage);
    try {
      const fail = Array.from(fixture.rootEl.querySelectorAll<HTMLButtonElement>('button')).find(
        (button) => button.textContent?.trim() === 'Log fail',
      );
      expect(fail, 'Log fail button rendered').toBeTruthy();
      fail!.click();
      await flushDom(10);
      expect(fixture.calls.logBench).toHaveLength(1);
      expect(fixture.calls.logBench[0]).toMatchObject({ scenario: 'power', step: 1, result: 'fail' });
      const step1 = fixture.rootEl.querySelector<HTMLButtonElement>('[data-step-key="1"]')!;
      const step2 = fixture.rootEl.querySelector<HTMLButtonElement>('[data-step-key="2"]')!;
      expect(step1.getAttribute('aria-expanded')).toBe('false');
      expect(step2.getAttribute('aria-expanded')).toBe('true');
      expect(fixture.rootEl.textContent).toContain('Agent brief — step 1: Check 5 V rail');
      expect(fixture.rootEl.querySelector('#bench-diagnosis-text')).toBeTruthy();
    } finally {
      benchPage.unmount?.();
    }
  });

  it('keeps what is typed for another step while a result is being saved', async () => {
    const fixture = createWorkspaceDomFixture('dom-bench-race', { page: 'bench' });
    const { rootEl } = fixture;
    const save = fixture.ctx.api.logBench;
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    fixture.ctx.api.logBench = async (...args) => {
      await gate;
      return save(...args);
    };
    await mount(fixture, benchPage);
    try {
      const button = (label: string): HTMLButtonElement =>
        Array.from(rootEl.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.trim() === label)!;
      button('Log pass').click();
      await flushDom(1);
      rootEl.querySelector<HTMLButtonElement>('[data-step-key="2"]')!.click();
      const reading = rootEl.querySelector<HTMLInputElement>('#bench-reading-input')!;
      reading.value = 'no bridges';
      reading.dispatchEvent(new Event('input'));
      release();
      await flushDom(10);
      expect(fixture.calls.logBench).toHaveLength(1);
      expect(rootEl.querySelector('[data-step-key="2"]')!.getAttribute('aria-expanded')).toBe('true');
      expect(rootEl.querySelector<HTMLInputElement>('#bench-reading-input')!.value).toBe('no bridges');
    } finally {
      benchPage.unmount?.();
    }
  });

  it('does not attach a photo to the step that was opened during its upload', async () => {
    const fixture = createWorkspaceDomFixture('dom-bench-photo', { page: 'bench' });
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    fixture.ctx.api.uploadAsset = async () => {
      await gate;
      return { path: 'reports/assets/late.png' } as Awaited<ReturnType<typeof fixture.ctx.api.uploadAsset>>;
    };
    await mount(fixture, benchPage);
    try {
      const paste = new Event('paste', { bubbles: true, cancelable: true });
      const photo = new File([new Uint8Array([1])], 'late.png', { type: 'image/png' });
      Object.defineProperty(paste, 'clipboardData', { value: { files: [photo], items: [] } });
      fixture.rootEl.querySelector('.bench-attach')!.dispatchEvent(paste);
      await flushDom(10);
      fixture.rootEl.querySelector<HTMLButtonElement>('[data-step-key="2"]')!.click();
      release();
      await flushDom(10);
      expect(fixture.toasts.at(-1)?.message).toContain('not attached');
      Array.from(fixture.rootEl.querySelectorAll<HTMLButtonElement>('button'))
        .find((button) => button.textContent?.trim() === 'Log pass')!
        .click();
      await flushDom(10);
      expect(JSON.stringify(fixture.calls.logBench)).not.toContain('late.png');
    } finally {
      benchPage.unmount?.();
    }
  });

  it('keeps the BOM page busy until the refresh after an export is done', async () => {
    const fixture = createWorkspaceDomFixture('dom-bom-busy', { page: 'bom' });
    await mount(fixture, bomPage);
    try {
      const read = fixture.ctx.api.bom;
      let release = (): void => {};
      const gate = new Promise<void>((resolve) => (release = resolve));
      fixture.ctx.api.bom = async (...args) => {
        await gate;
        return read(...args);
      };
      const exportButton = (): HTMLButtonElement =>
        fixture.rootEl.querySelector<HTMLButtonElement>('[data-testid="bom-export-digikey"]')!;
      const newRevision = (): void =>
        fixture.rootEl.querySelector<HTMLButtonElement>('[data-testid="bom-new-revision"]')!.click();
      exportButton().click();
      await flushDom();
      newRevision();
      expect(document.querySelector('[data-testid="bom-new-revision-reason"]')).toBeNull();
      release();
      await flushDom();
      newRevision();
      expect(document.querySelector('[data-testid="bom-new-revision-reason"]')).toBeTruthy();
    } finally {
      bomPage.unmount?.();
    }
  });

  it('shows checklist-only Bench, Bredbord empty state and PCB CTA for a PCB-only project', async () => {
    const benchFixture = createWorkspaceDomFixture('dom-bench-pcb', { page: 'bench', buildMedium: 'pcb' });
    await mount(benchFixture, benchPage);
    try {
      expect(benchFixture.rootEl.querySelector('[data-testid="bench-desk-skipped-note"]')).toBeTruthy();
      expect(benchFixture.rootEl.textContent!.match(/no 3D desk/g)).toHaveLength(1); // said once
      expect(benchFixture.rootEl.querySelector('iframe')).toBeNull();
      const pass = Array.from(benchFixture.rootEl.querySelectorAll<HTMLButtonElement>('button')).find(
        (button) => button.textContent?.trim() === 'Log pass',
      );
      expect(pass).toBeTruthy();
    } finally {
      benchPage.unmount?.();
    }

    const bredbordFixture = createWorkspaceDomFixture('dom-bredbord-pcb', {
      page: 'bredbord',
      buildMedium: 'pcb',
    });
    await mount(bredbordFixture, bredbordPage);
    try {
      expect(bredbordFixture.rootEl.querySelector('[data-testid="bredbord-desk-skipped"]')).toBeTruthy();
      expect(bredbordFixture.rootEl.querySelector('iframe')).toBeNull();
      expect(bredbordFixture.rootEl.textContent).toContain('Project configuration');
      const links = Array.from(bredbordFixture.rootEl.querySelectorAll('a'), (link) => link.getAttribute('href'));
      expect(links.some((href) => href?.includes('page=schematic'))).toBe(true);
      expect(links.some((href) => href?.includes('page=pcb'))).toBe(true);
    } finally {
      bredbordPage.unmount?.();
    }

    const homeFixture = createWorkspaceDomFixture('dom-home-pcb', { page: 'home', buildMedium: 'pcb' });
    await mount(homeFixture, homePage);
    try {
      expect(homeFixture.rootEl.querySelector('[data-testid="open-pcb"]')).toBeTruthy();
      expect(homeFixture.rootEl.querySelector('[data-testid="open-bredbord"]')).toBeNull();
      const bredbordRow = homeFixture.rootEl.querySelector<HTMLTableRowElement>('tr[data-stage="bredbord"]');
      expect(bredbordRow?.textContent).toContain('Skipped');
      expect(homeFixture.rootEl.querySelector('[data-testid="project-config"]')).toBeTruthy();
    } finally {
      homePage.unmount?.();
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

  it('keeps the saved value and marks the field when a setting is not valid', async () => {
    const fixture = createWorkspaceDomFixture('dom-settings-invalid', { page: 'settings' });
    await mount(fixture, settingsPage);
    try {
      const byId = <T extends HTMLElement>(id: string): T => fixture.rootEl.querySelector<T>(`[data-testid="${id}"]`)!;
      const variant = byId<HTMLInputElement>('settings-default-variant-name');
      variant.value = 'not valid!';
      variant.dispatchEvent(new Event('input', { bubbles: true }));
      const author = byId<HTMLInputElement>('settings-author-name');
      author.value = 'Sam';
      author.dispatchEvent(new Event('input', { bubbles: true }));
      byId('workspace-settings-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await flushDom(10);
      expect(fixture.calls.saveSettings.at(-1)).toMatchObject({
        defaultVariantName: 'prototype-v1',
        authorName: 'Sam',
      });
      expect(variant.getAttribute('aria-invalid')).toBe('true');
      expect(byId('settings-status').textContent).toContain('Not saved: Default variant name');
    } finally {
      settingsPage.unmount?.();
    }
  });

  it('mounts the Renders gallery, filters cards, opens the lightbox and copies the sync command', async () => {
    const fixture = createWorkspaceDomFixture('dom-renders', { page: 'renders' });
    try {
      const dir = fixture.dir;
      const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
      const hwb = readFileSync(join(dir, 'hwb.yaml'), 'utf8');
      writeFileSync(join(dir, 'hwb.yaml'), `${hwb.replace(/\n?$/, '\n')}visualization:\n  adapter: blender\n`, 'utf8');
      mkdirSync(join(dir, 'visualization/versions/prototype-v1/viz-1'), { recursive: true });
      mkdirSync(join(dir, 'visualization/versions/pcb-v1/viz-2'), { recursive: true });
      mkdirSync(join(dir, 'circuits'), { recursive: true });
      mkdirSync(join(dir, 'visualization/renders/prototype-v1'), { recursive: true });
      writeFileSync(join(dir, 'circuits/pcb-v1.yaml'), 'name: PCB v1\nparts: {}\nnets: {}\n');
      writeFileSync(join(dir, 'visualization/versions/prototype-v1/viz-1/hero.png'), 'hero-bytes');
      writeFileSync(join(dir, 'visualization/versions/prototype-v1/viz-1/top.png'), 'top-bytes');
      writeFileSync(join(dir, 'visualization/versions/pcb-v1/viz-2/hero.png'), 'pcb-hero');
      writeFileSync(join(dir, 'visualization/renders/prototype-v1/draft.png'), 'draft-bytes');
      writeFileSync(join(dir, 'visualization/renders/project-draft.png'), 'project-draft-bytes');
      writeFileSync(
        join(dir, 'visualization/manifest.yaml'),
        [
          'adapter: blender',
          'variants:',
          '  prototype-v1:',
          '    adapter: blender',
          '    revision: viz-1',
          '    exports:',
          `      - { ts: 2026-12-21T15:15:00.000Z, kind: hero, path: visualization/versions/prototype-v1/viz-1/hero.png, sha256: "${sha('hero-bytes')}", revision: viz-1 }`,
          `      - { ts: 2026-12-21T15:16:00.000Z, kind: top, path: visualization/versions/prototype-v1/viz-1/top.png, sha256: "${'c'.repeat(64)}", revision: viz-1 }`,
          '  pcb-v1:',
          '    adapter: blender',
          '    revision: viz-2',
          '    exports:',
          `      - { ts: 2026-12-22T09:00:00.000Z, kind: exploded, path: visualization/versions/pcb-v1/viz-2/hero.png, sha256: "${sha('pcb-hero')}", revision: viz-2 }`,
          '',
        ].join('\n'),
      );
      await mount(fixture, rendersPage);

      expect(fixture.rootEl.textContent).toContain('Renders');
      const cards = Array.from(fixture.rootEl.querySelectorAll<HTMLElement>('.render-card'));
      expect(cards).toHaveLength(3);
      expect(cards.map((card) => card.dataset.renderPath)).toContain('visualization/renders/prototype-v1/draft.png');
      expect(cards.map((card) => card.dataset.renderPath)).not.toContain('visualization/renders/project-draft.png');
      expect(cards.some((card) => card.dataset.renderStatus === 'draft')).toBe(true);
      expect(cards.some((card) => card.dataset.renderStatus === 'hash-mismatch')).toBe(true);
      expect(fixture.rootEl.querySelector('[data-testid="renders-warnings"]')?.textContent).toContain('hash mismatch');

      const heroCard = cards.find((card) => card.dataset.renderPath?.endsWith('prototype-v1/viz-1/hero.png'))!;
      const opener = heroCard.querySelector<HTMLButtonElement>('[data-testid="render-open"]')!;
      opener.focus();
      opener.click();
      await flushDom();
      expect(document.querySelector('[data-testid="render-lightbox"]')).toBeTruthy();
      expect(document.querySelector('[data-testid="render-lightbox-media"]')?.getAttribute('src')).toContain(
        'visualization%2Fversions%2Fprototype-v1%2Fviz-1%2Fhero.png',
      );
      // A native modal dialog: the browser handles Escape and the focus trap.
      document.querySelector<HTMLButtonElement>('[data-testid="render-lightbox"] [aria-label="Close dialog"]')!.click();
      await flushDom();
      expect(document.querySelector('[data-testid="render-lightbox"]')).toBeNull();
      expect(document.activeElement).toBe(opener);

      const pickKind = async (kind: string): Promise<void> => {
        const select = fixture.rootEl.querySelector<HTMLSelectElement>('[data-testid="renders-kind"]')!;
        select.value = kind;
        select.dispatchEvent(new Event('change'));
        await flushDom();
      };
      await pickKind('hero');
      expect(
        Array.from(fixture.rootEl.querySelectorAll<HTMLElement>('.render-card')).map((card) => card.dataset.renderKind),
      ).toEqual(['hero']);

      await pickKind('all');
      fixture.rootEl.querySelector<HTMLButtonElement>('[data-testid="renders-scope-all"]')!.click();
      await flushDom();
      expect(fixture.rootEl.querySelectorAll('.render-card')).toHaveLength(5);
      expect(
        Array.from(fixture.rootEl.querySelectorAll<HTMLElement>('.render-card')).map(
          (card) => card.dataset.renderVariant,
        ),
      ).toContain('pcb-v1');
      expect(
        Array.from(fixture.rootEl.querySelectorAll<HTMLElement>('.render-card')).map((card) => card.dataset.renderPath),
      ).toContain('visualization/renders/project-draft.png');

      fixture.rootEl.querySelector<HTMLButtonElement>('[data-testid="render-copy-path"]')!.click();
      await flushDom();
      expect(fixture.toasts.some((toast) => toast.message === 'Render path copied')).toBe(true);
    } finally {
      rendersPage.unmount?.();
    }

    const emptyFixture = createWorkspaceDomFixture('dom-renders-empty', { page: 'renders' });
    try {
      await mount(emptyFixture, rendersPage);
      expect(emptyFixture.rootEl.querySelector('[data-testid="renders-empty"]')).toBeTruthy();
      expect(emptyFixture.rootEl.querySelector('[data-testid="renders-sync-command"]')?.textContent).toContain(
        'visualization sync',
      );
      emptyFixture.rootEl.querySelector<HTMLButtonElement>('[data-testid="renders-copy-command"]')!.click();
      await flushDom();
      expect(emptyFixture.toasts.some((toast) => toast.message === 'Sync command copied')).toBe(true);
      expect(emptyFixture.rootEl.querySelector('[data-testid="renders-gallery"]')).toBeNull();
    } finally {
      rendersPage.unmount?.();
    }
  });

  it('mounts the Enclosure page: optional when unused, setup steps when the variant has no spec', async () => {
    const fixture = createWorkspaceDomFixture('dom-enclosure', { page: 'enclosure' });
    try {
      await mount(fixture, enclosurePage);
      const find = (id: string) => fixture.rootEl.querySelector<HTMLElement>(`[data-testid="${id}"]`);
      expect(find('enclosure-state')?.textContent).toBe('Not used');
      expect(find('enclosure-empty')?.textContent).toContain('optional');
      expect(find('enclosure-findings')).toBeNull();
      find('enclosure-copy-prompt')!.click();
      await flushDom();
      expect(fixture.toasts.at(-1)?.message).toBe('agent prompt copied');

      const hwb = join(fixture.dir, 'hwb.yaml');
      writeFileSync(hwb, `${readFileSync(hwb, 'utf8').trimEnd()}\nenclosure:\n  adapter: build123d\n`);
      find('enclosure-refresh')!.click();
      await flushDom();
      expect(find('enclosure-state')?.textContent).toBe('No spec');
      expect(find('enclosure-printer')?.textContent).toContain('Simulated');
    } finally {
      enclosurePage.unmount?.();
    }
  });

  it('proposes the next free enclosure revision and quotes the project path', () => {
    expect(nextRevision(null, '2026-12-27')).toBe('enc-2026-12-27-a');
    expect(nextRevision('enc-2026-12-27-a', '2026-12-27')).toBe('enc-2026-12-27-b');
    expect(nextRevision('enc-2026-12-26-c', '2026-12-27')).toBe('enc-2026-12-27-a');
    const view = { variant: 'pcb-v1', revision: null } as Parameters<typeof enclosureCommands>[1];
    expect(enclosureCommands('/a b/c', view, '2026-12-27').build).toMatch(/--project ['"]\/a b\/c['"] --revision enc-/);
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
      expect(fixture.rootEl.textContent).toContain('Other variants and revisions (1)');
      expect(fixture.rootEl.textContent).toContain('DRC 0 errors');
      expect(fixture.rootEl.querySelector('[data-testid="pcb-preview"]')).toBeTruthy();
      expect(fixture.rootEl.querySelector('[data-testid="pcb-gerber-select"]')).toBeNull(); // one zip: nothing to pick
      const viewer = fixture.rootEl.querySelector('[data-testid="pcb-gerber-frame"]');
      expect(viewer?.getAttribute('src')).toBe('/gerber-viewer/index.html');
      expect(deleteDatabase).toHaveBeenCalledWith('gerber3d');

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
