import { describe, expect, it } from 'vitest';
import { renderMarkdownHtml } from '../src/ui/markdown.js';

describe('project docs markdown renderer', () => {
  it('renders headings, lists, code and emphasis safely', () => {
    const html = renderMarkdownHtml(
      '# Goals\n\n- **Warm** repeats\n- `PT2399` delay\n\n```ts\nconst x = 1 < 2;\n```\n\n[spec](spec/signal-chain.md)',
    );
    expect(html).toContain('<h1>Goals</h1>');
    expect(html).toContain('<strong>Warm</strong>');
    expect(html).toContain('<code>PT2399</code>');
    expect(html).toContain('<pre><code>');
    expect(html).toContain('const x = 1 &lt; 2;');
    expect(html).toContain('href="spec/signal-chain.md"');
  });

  it('escapes raw HTML and blocks javascript links', () => {
    const html = renderMarkdownHtml('<script>alert(1)</script>\n<x> [bad](javascript:alert(1))');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('href="#"');
  });
});
