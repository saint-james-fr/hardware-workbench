import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..');
const html = readFileSync(join(ROOT, 'desk/index.html'), 'utf8');

const sources = ['src/ui', 'src/app', 'src/embed', 'src/view']
  .flatMap((dir) => readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' }).map((file) => join(dir, file)))
  .filter((file) => file.endsWith('.ts'))
  .concat('src/main.ts', 'src/boot.ts', 'src/loading.ts')
  .map((file) => ({ file, text: readFileSync(join(ROOT, file), 'utf8') }));

describe('desk markup', () => {
  // `$()` asserts its element exists, so one stale selector stops the whole desk from starting.
  it('has every element the desk looks up with $()', () => {
    const missing: string[] = [];
    for (const { file, text } of sources) {
      for (const [, selector] of text.matchAll(
        /(?<![\w$])\$(?:<[^>]+>)?\(\s*['"`]([^$'"`]*(?:"[^"]*")?[^$'`]*)['"`]\s*\)/g,
      )) {
        for (const [, id] of selector!.matchAll(/#([\w-]+)/g)) {
          if (!html.includes(`id="${id}"`)) missing.push(`${file}: ${selector}`);
        }
        for (const [, name, value] of selector!.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)) {
          if (!html.includes(value === undefined ? name! : `${name}="${value}"`)) missing.push(`${file}: ${selector}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });
});
