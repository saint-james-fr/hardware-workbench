import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  EMBED_HIDDEN_SELECTORS,
  EMBED_KEPT_MENU_LABELS,
  embedClasses,
  embedModeOf,
  sanitizeEmbedUrl,
} from '../src/embed/mode';

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

describe('embed mode detection', () => {
  it('treats breadboard/bench/other non-empty values as embed', () => {
    expect(embedModeOf('')).toEqual({ active: false, kind: 'generic', value: null });
    expect(embedModeOf('?project=demo-pedal')).toEqual({ active: false, kind: 'generic', value: null });
    expect(embedModeOf('?embed=breadboard')).toEqual({
      active: true,
      kind: 'breadboard',
      value: 'breadboard',
    });
    expect(embedModeOf('?embed=bench&project=demo-pedal')).toEqual({
      active: true,
      kind: 'bench',
      value: 'bench',
    });
    expect(embedModeOf('?embed=1')).toEqual({ active: true, kind: 'generic', value: '1' });
    expect(embedClasses(embedModeOf('?embed=breadboard'))).toEqual(['embed', 'embed-breadboard']);
    expect(embedClasses(embedModeOf('?embed=bench'))).toEqual(['embed', 'embed-bench']);
    expect(embedClasses(embedModeOf('?embed=1'))).toEqual(['embed']);
    expect(embedClasses(embedModeOf(''))).toEqual([]);
  });

  it('strips ?panel=docs only in embed mode', () => {
    let replaced: string | null = null;
    const history = {
      replaceState: (_data: unknown, _title: string, url: string | URL | null) => {
        replaced = String(url);
      },
    };
    sanitizeEmbedUrl(
      {
        href: 'http://localhost:5173/app/?embed=bench&panel=docs&project=demo-pedal',
        search: '?embed=bench&panel=docs&project=demo-pedal',
      },
      history,
    );
    expect(replaced).not.toBeNull();
    expect(replaced).toContain('embed=bench');
    expect(replaced).toContain('project=demo-pedal');
    expect(replaced).not.toContain('panel=docs');

    replaced = null;
    sanitizeEmbedUrl(
      { href: 'http://localhost:5173/app/?panel=docs&project=demo-pedal', search: '?panel=docs&project=demo-pedal' },
      history,
    );
    expect(replaced).toBeNull();
  });
});

describe('embed chrome cleanup', () => {
  it('covers the PO-required hidden chrome and menu entries', () => {
    const selectors = EMBED_HIDDEN_SELECTORS.join('\n');
    for (const selector of [
      '#home',
      '.bar1 .name',
      '#proj-ctx',
      '#saved',
      '#docs-drawer',
      '#bench-panel',
      '#docs-btn',
      '#bench-btn',
      '[data-file="new"]',
      '[data-file="open"]',
      '[data-file="import-yaml"]',
      '[data-file="add"]',
      '[data-file="save"]',
      '[data-workspaces]',
      '[data-circuit-library]',
      'href*="github"',
    ]) {
      expect(selectors).toContain(selector);
    }
    expect(EMBED_KEPT_MENU_LABELS).toEqual(['Settings', 'Shortcuts']);
  });

  it('has embed.css rules for every hidden selector and keeps Settings/Shortcuts', () => {
    const css = read('src/embed/embed.css');
    for (const token of [
      'html.embed #home',
      'html.embed .bar1 .name',
      'html.embed #proj-ctx',
      'html.embed #saved',
      'html.embed #docs-drawer',
      'html.embed #bench-panel',
      'html.embed .bench-open',
      "html.embed #menu-main [data-file='new']",
      "html.embed #menu-main [data-file='open']",
      "html.embed #menu-main [data-file='import-yaml']",
      "html.embed #menu-main [data-file='add']",
      "html.embed #menu-main [data-file='save']",
      'html.embed #menu-main [data-workspaces]',
      'html.embed #menu-main [data-circuit-library]',
      "html.embed #menu-main a.mi[href*='github']",
    ]) {
      expect(css).toContain(token);
    }
    const cssRules = css.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(cssRules).not.toContain('#sub-keys');
    expect(cssRules).not.toContain('sliders');
    expect(cssRules).not.toContain('role="dialog"');
    const html = read('app/index.html');
    expect(html).toContain('>Settings<');
    expect(html).toContain('>Shortcuts<');
  });

  it('adds embed classes before first paint in app/index.html', () => {
    const html = read('app/index.html');
    const head = html.slice(0, html.indexOf('</head>'));
    expect(head).toContain("URLSearchParams(location.search).get('embed')");
    expect(head).toContain("classes.add('embed')");
    expect(head).toContain("embed === 'breadboard'");
    expect(head).toContain("embed === 'bench'");
    expect(head).toContain("classes.add('embed-breadboard')");
    expect(head).toContain("classes.add('embed-bench')");
  });

  it('starts the parts panel folded by default and always on embedded desk pages', () => {
    const html = read('app/index.html');
    const head = html.slice(0, html.indexOf('</head>'));
    expect(head).toContain("localStorage.getItem('breadboard-sim/panel') === 'open'");
    expect(head).toContain('if (!embed)');
    expect(head).toContain("classes.add('panel-closed')");
    expect(read('src/ui/ui.ts')).toContain("document.documentElement.classList.contains('embed')");
  });

  it('wires embed CSS, sanitize, overlay and bridge from main/boot', () => {
    const main = read('src/main.ts');
    expect(main).toContain("import './embed/embed.css'");
    expect(main).toContain('applyEmbedClasses()');
    expect(main).toContain('sanitizeEmbedUrl()');
    expect(main).toContain('guardEmbedFileShortcuts()');

    const boot = read('src/boot.ts');
    expect(boot).toContain('new DebugOverlay(');
    expect(boot).toContain('installDeskBridge(');
    expect(boot).toContain('cleanupEmbedChrome()');
    expect(boot).toContain('debugOverlay');
  });

  it('exposes window.hwbDesk and the same-origin postMessage bridge', () => {
    const bridge = read('src/embed/bridge.ts');
    for (const method of ['focus(', 'clear(', 'frame(', 'selectPart(', 'getState(', 'onSelection(']) {
      expect(bridge).toContain(method);
    }
    expect(bridge).toContain('window.hwbDesk = api');
    expect(bridge).toContain('event.origin !== location.origin');
    expect(bridge).toContain('event.source !== window.parent');
    expect(bridge).toContain('isWorkspaceToDeskMessage');
    expect(bridge).toContain("type: 'hwb:ready'");
    expect(bridge).toContain("type: 'hwb:selection'");
    expect(bridge).toContain("type: 'hwb:focus-applied'");
    expect(bridge).toContain("type: 'hwb:error'");
    expect(bridge).toContain('location.origin');
    expect(bridge).toContain('queuedFocus');
    expect(bridge).toContain('tools.onSelectionChange');
  });

  it('draws the debug overlay with real Three.js geometry and no DOM spot circles', () => {
    const overlay = read('src/view/debug-overlay.ts');
    expect(overlay).toContain('new THREE.BoxGeometry');
    expect(overlay).toContain('new THREE.RingGeometry');
    expect(overlay).toContain('new THREE.CylinderGeometry');
    expect(overlay).toContain('depthTest: false');
    expect(overlay).toContain('view.overlay.add');
    expect(overlay).toContain('dispose');
    expect(overlay).toContain('resolveProbePoint');
    expect(overlay).not.toContain('document.createElement');
    expect(overlay).not.toContain('desk-spot');
    expect(overlay).not.toContain('spot-ring');

    const html = read('app/index.html');
    expect(html).not.toContain('desk-spot');
    expect(html).not.toContain('spot-ring');
  });

  it('documents the bridge and embed contract for agents', () => {
    const docPath = 'docs/workbench/desk-bridge.md';
    expect(existsSync(new URL(`../${docPath}`, import.meta.url))).toBe(true);
    const doc = read(docPath);
    for (const term of [
      'embed=breadboard',
      'embed=bench',
      'window.hwbDesk',
      'hwb:focus',
      'hwb:ready',
      'hwb:selection',
      'hwb:focus-applied',
      'hwb:error',
      'DebugOverlay',
      'fullscreen',
      'Limitations',
    ]) {
      expect(doc).toContain(term);
    }
  });
});
