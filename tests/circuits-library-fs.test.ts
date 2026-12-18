import { describe, expect, it } from 'vitest';
import {
  listCircuitLibrary,
  normalizeCircuitQueryPath,
  resolveCircuitLibraryPath,
} from '../scripts/circuits-library-fs.js';

describe('circuits library fs', () => {
  const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');

  it('lists only curated library manifest entries', () => {
    const paths = listCircuitLibrary(root).map((i) => i.path);
    expect(paths).toEqual([
      'public/circuits/pico-blink.breadboard.json',
      'circuits/breadboard-debug.yaml',
      'circuits/clocker/clocker-breadboard-2x830.yaml',
      'circuits/clocker/clocker-perma-full-2x.yaml',
      'circuits/clocker/clocker-breadboard-3x30.yaml',
      'circuits/clocker/clocker-perfboard-card-a.yaml',
      'circuits/clocker/clocker-perfboard-card-b.yaml',
      'circuits/tape-echo/prototype-v1.yaml',
    ]);
  });

  it('resolves repo-relative paths safely', () => {
    const abs = resolveCircuitLibraryPath(root, 'circuits/breadboard-debug.yaml');
    expect(abs.endsWith('circuits/breadboard-debug.yaml')).toBe(true);
    expect(() => resolveCircuitLibraryPath(root, '../package.json')).toThrow();
  });

  it('normalizes circuit query slugs', () => {
    expect(normalizeCircuitQueryPath('clocker/clocker-breadboard-2x830')).toBe(
      'circuits/clocker/clocker-breadboard-2x830.yaml',
    );
  });
});
