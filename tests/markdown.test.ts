import { describe, expect, it } from 'vitest';
import { renderMarkdownHtml } from '../src/ui/markdown.js';

describe('project docs markdown renderer', () => {
  it('renders headings, lists, code and emphasis safely', () => {
    const html = renderMarkdownHtml(
      '# Goals\n\n- **Warm** repeats\n- `PT2399` delay\n\n```ts\nconst x = 1 < 2;\n```\n\n[spec](spec/signal-chain.md)',
      { resolveLink: (href) => ({ href: `/content/${href}`, docPath: href }) },
    );
    expect(html).toContain('<h1 id="goals">Goals</h1>');
    expect(html).toContain('<strong>Warm</strong>');
    expect(html).toContain('<code>PT2399</code>');
    expect(html).toContain('<pre><code>');
    expect(html).toContain('const x = 1 &lt; 2;');
    expect(html).toContain('href="/content/spec/signal-chain.md"');
    expect(html).toContain('data-project-doc="spec/signal-chain.md"');
  });

  it('renders backslash-escaped punctuation literally', () => {
    const html = renderMarkdownHtml('\\*not italic\\* and `code *kept*`');
    expect(html).toContain('<p>*not italic* and <code>code *kept*</code></p>');
  });

  it('never renders dead or unsafe links', () => {
    const html = renderMarkdownHtml(
      '<script>alert(1)</script>\n<x> [bad](javascript:alert(1))\n[missing](spec/not-yet.md)',
      { resolveLink: () => null },
    );
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('href="javascript:');
    expect(html).not.toContain('href="#"');
    expect(html).not.toContain('href="spec/not-yet.md"');
    expect(html).toContain('md-missing');
  });

  it('only links in-page anchors that match a rendered heading', () => {
    const html = renderMarkdownHtml('# Goals\n\n[goals](#goals) [missing](#nope)');
    expect(html).toContain('id="goals"');
    expect(html).toContain('href="#goals"');
    expect(html).not.toContain('href="#nope"');
    expect(html).toContain('md-missing');
  });

  it('keeps external https links clickable', () => {
    const html = renderMarkdownHtml('[hardware-workbench](https://github.com/saint-james-fr/hardware-workbench)');
    expect(html).toContain('href="https://github.com/saint-james-fr/hardware-workbench"');
    expect(html).toContain('target="_blank"');
  });

  it('never lets an image or a link break out of an attribute', () => {
    const resolve = { resolveImage: (href: string) => `/content/${href}`, resolveLink: (href: string) => ({ href }) };
    const attacks = [
      '![[x](../assets/none.png)](https://x/onerror=window.PWN=1//)',
      '![[a](../assets/x.png)](https://x/onerror=globalThis.PWNED\\(1\\)//)',
      '[x](![a](https://x/onerror=alert//))',
      '![a](https://x/a.png) \uE0040\uE005 [b](\uE0040\uE005)',
    ];
    for (const attack of attacks) {
      // No tag may start inside an attribute value.
      expect(renderMarkdownHtml(attack, resolve), attack).not.toMatch(/="[^"<>]*</);
    }
  });

  it('keeps an image inside a link', () => {
    expect(
      renderMarkdownHtml('[![status](https://x/a.png)](https://x/build)', { resolveImage: (href) => href }),
    ).toMatch(/<a [^>]*href="https:\/\/x\/build"[^>]*><img src="https:\/\/x\/a\.png" alt="status"[^>]*><\/a>/);
  });
});
