import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = (rel: string): string => readFileSync(join(process.cwd(), rel), 'utf8');

describe('BOM thumbnail hover preview', () => {
  it('wires a larger fixed preview tooltip into BOM table thumbnails', () => {
    const bom = src('src/workspace/pages/bom.ts');
    expect(bom).toContain('attachBomThumbPreview(thumbAnchor, previewData)');
    expect(bom).toContain("role: 'tooltip'");
    expect(bom).toContain('bom-thumb-preview');
    expect(bom).toContain("anchor.addEventListener('pointerenter'");
    expect(bom).toContain("anchor.addEventListener('pointerleave'");
    expect(bom).toContain("anchor.addEventListener('focus'");
    expect(bom).toContain("anchor.addEventListener('blur'");
    expect(bom).toContain("event.key === 'Escape'");
    expect(bom).toContain('positionThumbPreview');
    expect(bom).toContain('dismissThumbPreview()');

    const css = src('src/workspace/workspace.css');
    expect(css).toContain('.bom-thumb-preview');
    expect(css).toMatch(/\.bom-thumb-preview\s*\{[^}]*position:\s*fixed/s);
    expect(css).toContain('object-fit: contain');
    expect(css).toContain('pointer-events: none');
  });
});

describe('BOM MPN copy button', () => {
  it('renders a copy icon next to the trimmed MPN in BOM item rows', () => {
    const bom = src('src/workspace/pages/bom.ts');
    expect(bom).toContain("icon('copy')");
    expect(bom).toContain("'data-testid': 'bom-copy-mpn'");
    expect(bom).toContain('const mpn = item.mpn.trim();');
    expect(bom).toContain('void copyWithToast(ctx, mpn,');
    expect(bom).toContain('event.stopPropagation()');

    const ui = src('src/workspace/ui.ts');
    expect(ui).toContain('copy:');

    const css = src('src/workspace/workspace.css');
    expect(css).toContain('.bom-mpn-wrap');
    expect(css).toContain('flex-direction: row');
    expect(css).toContain('.bom-copy-btn');
  });
});
