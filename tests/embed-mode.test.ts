import { describe, expect, it } from 'vitest';
import { embedClasses, embedModeOf, sanitizeEmbedUrl } from '../src/embed/mode';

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

  it('strips ?panel=locks only in embed mode', () => {
    let replaced: string | null = null;
    const history = {
      replaceState: (_data: unknown, _title: string, url: string | URL | null) => {
        replaced = String(url);
      },
    };
    sanitizeEmbedUrl(
      {
        href: 'http://localhost:5173/desk/?embed=bench&panel=locks&project=demo-pedal',
        search: '?embed=bench&panel=locks&project=demo-pedal',
      },
      history,
    );
    expect(replaced).not.toBeNull();
    expect(replaced).toContain('embed=bench');
    expect(replaced).toContain('project=demo-pedal');
    expect(replaced).not.toContain('panel=locks');

    replaced = null;
    sanitizeEmbedUrl(
      { href: 'http://localhost:5173/desk/?panel=locks&project=demo-pedal', search: '?panel=locks&project=demo-pedal' },
      history,
    );
    expect(replaced).toBeNull();
  });
});
