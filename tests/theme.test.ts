import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { THEME_KEY, themeOf } from '../src/ui/theme';

const read = (rel: string): string => readFileSync(join(import.meta.dirname, '..', rel), 'utf8');
const darkBlock = /:root\[data-theme='dark'\] \{([\s\S]*?)\n\}/.exec(read('src/theme.css'))![1]!;
const tokens = (css: string): Record<string, string> =>
  Object.fromEntries([...css.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!]));

const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

describe('theme', () => {
  it('follows the stored choice, else the system', () => {
    expect(themeOf('light', true)).toBe('light');
    expect(themeOf('dark', false)).toBe('dark');
    expect(themeOf(null, true)).toBe('dark');
    expect(themeOf('blue', false)).toBe('light');
  });

  it('is set before the first paint on both pages', () => {
    for (const page of ['app/index.html', 'desk/index.html']) {
      expect(read(page)).toContain(`localStorage.getItem('${THEME_KEY}')`);
      expect(read(page)).toContain('document.documentElement.dataset.theme = theme');
    }
  });

  it('gives every colour token a dark value, with readable text', () => {
    const dark = tokens(darkBlock);
    for (const file of ['src/styles.css', 'src/workspace/workspace.css']) {
      const light = tokens(/:root \{([\s\S]*?)\n\}/.exec(read(file))![1]!);
      const colours = Object.keys(light).filter((name) => /#|rgba/.test(light[name]!) && name !== '--accent');
      expect(colours.filter((name) => !(name in dark))).toEqual([]);
    }
    for (const text of ['--ink', '--ink-2', '--ink-3', '--ok', '--warn', '--bad', '--info']) {
      for (const ground of ['--bar', '--card', '--raised']) {
        expect(contrast(dark[text]!, dark[ground]!), `${text} on ${ground}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    for (const tone of ['ok', 'warn', 'bad', 'info']) {
      expect(contrast(dark[`--${tone}`]!, dark[`--${tone}-bg`]!), tone).toBeGreaterThanOrEqual(4.5);
    }
  });
});
