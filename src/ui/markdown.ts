// Tiny, safe markdown renderer for project docs (spec notes, checklists, audit summaries).
// Escapes all HTML first; supports headings, lists, blockquotes, fenced code, inline code,
// bold, images (via resolveImage), and http(s) / project-relative links. Relative links are only rendered as anchors when
// the target exists in the project index; missing targets stay plain text instead of dead links.
// No HTML pass-through, no raw attributes from content.

export type MarkdownLinkTarget = { href: string; docPath?: string };
export type MarkdownRenderOptions = {
  /** Resolve a relative link to a URL (optionally a project doc path), or null when it is missing. */
  resolveLink?: (href: string) => MarkdownLinkTarget | string | null;
  /** Resolve a markdown image href (`![alt](href)`) to a safe URL, or null when missing/not allowed. */
  resolveImage?: (href: string) => string | null;
};

const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const unescapeHtml = (s: string): string =>
  s.replace(
    /&(?:amp|lt|gt|quot|#39);/g,
    (m) => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" })[m]!,
  );

const slugify = (raw: string): string =>
  raw
    .toLowerCase()
    .replace(/[`*_]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const linkHtml = (
  label: string,
  rawHref: string,
  options: MarkdownRenderOptions,
  anchors: ReadonlySet<string>,
): string => {
  const href = unescapeHtml(rawHref);
  if (/^(https?:|mailto:)/i.test(href)) {
    return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  }
  if (href.startsWith('#')) {
    const anchor = href.slice(1);
    if (!anchor || !anchors.has(anchor)) {
      return `<span class="md-missing" title="Missing section: ${escapeHtml(href)}">${label}</span>`;
    }
    return `<a href="${escapeHtml(href)}">${label}</a>`;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')) {
    return `<span class="md-missing" title="Unsupported link">${label}</span>`;
  }
  const resolved = options.resolveLink?.(href) ?? null;
  if (resolved === null) {
    return `<span class="md-missing" title="Missing or not created yet: ${escapeHtml(href)}">${label}</span>`;
  }
  const target = typeof resolved === 'string' ? { href: resolved } : resolved;
  const docAttr = target.docPath !== undefined ? ` data-project-doc="${escapeHtml(target.docPath)}"` : '';
  const tab = /^https?:/i.test(target.href) ? ' target="_blank" rel="noopener noreferrer"' : '';
  return `<a href="${escapeHtml(target.href)}"${docAttr}${tab}>${label}</a>`;
};

const imageHtml = (alt: string, rawHref: string, options: MarkdownRenderOptions): string => {
  const href = unescapeHtml(rawHref);
  const cleanAlt = unescapeHtml(alt);
  if (options.resolveImage) {
    const resolved = options.resolveImage(href);
    if (resolved && /^(?:\/|https?:\/\/)/i.test(resolved)) {
      return `<img src="${escapeHtml(resolved)}" alt="${escapeHtml(cleanAlt)}" loading="lazy" decoding="async">`;
    }
  }
  return `<span class="md-missing" title="Missing image: ${escapeHtml(href)}">${escapeHtml(cleanAlt || 'image')}</span>`;
};

const inline = (text: string, options: MarkdownRenderOptions, anchors: ReadonlySet<string>): string => {
  // Protect code spans and backslash-escaped punctuation before formatting replacement. The marks that hold their
  // places are private-use characters: the document itself may not bring its own.
  const codeSpans: string[] = [];
  let working = text.replace(/[\uE000-\uE005]/g, '').replace(/`([^`]+)`/g, (_m, code: string) => {
    codeSpans.push(`<code>${escapeHtml(code)}</code>`);
    return `\uE000${codeSpans.length - 1}\uE001`;
  });
  const escapes: string[] = [];
  working = working.replace(/\\([\\`*_[\]()#+\-.!~<>|])/g, (_m, ch: string) => {
    escapes.push(ch);
    return `\uE002${escapes.length - 1}\uE003`;
  });
  let out = escapeHtml(working);
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  // The link pass must never see the HTML of an image: a `[` of its alt text would pair with a later `](`, and the
  // quotes of the new tag would end the alt attribute. An image mark is not a link target either.
  const images: string[] = [];
  out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, alt: string, href: string) => {
    images.push(imageHtml(alt, href, options));
    return `\uE004${images.length - 1}\uE005`;
  });
  out = out.replace(/\[([^\]]+)\]\(([^)\s\uE004]+)\)/g, (_m, label: string, href: string) =>
    linkHtml(label, href, options, anchors),
  );
  out = out.replace(/\uE004(\d+)\uE005/g, (_m, index: string) => images[Number(index)] ?? '');
  out = out.replace(/\uE000(\d+)\uE001/g, (_m, index: string) => codeSpans[Number(index)] ?? '');
  out = out.replace(/\uE002(\d+)\uE003/g, (_m, index: string) => escapeHtml(escapes[Number(index)] ?? ''));
  return out;
};

export const renderMarkdownHtml = (markdown: string, options: MarkdownRenderOptions = {}): string => {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  // Heading anchors let in-page links resolve only to sections that exist.
  const anchors = new Set<string>();
  let scanningCode = false;
  for (const line of lines) {
    if (/^```/.test(line)) {
      scanningCode = !scanningCode;
      continue;
    }
    if (scanningCode) continue;
    const h = /^#{1,4}\s+(.*)$/.exec(line);
    if (!h) continue;
    const slug = slugify(h[1]!);
    if (slug) anchors.add(slug);
  }
  const out: string[] = [];
  let inCode = false;
  let list: 'ul' | 'ol' | null = null;
  let para: string[] = [];

  const flushPara = (): void => {
    if (!para.length) return;
    out.push(`<p>${inline(para.join(' '), options, anchors)}</p>`);
    para = [];
  };
  const closeList = (): void => {
    if (list) {
      out.push(`</${list}>`);
      list = null;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^```/.test(line)) {
      if (inCode) {
        out.push('</code></pre>');
        inCode = false;
      } else {
        flushPara();
        closeList();
        out.push('<pre><code>');
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      out.push(escapeHtml(line) + '\n');
      continue;
    }
    if (!line.trim()) {
      flushPara();
      closeList();
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      flushPara();
      closeList();
      const level = h[1]!.length;
      const id = slugify(h[2]!);
      const idAttr = id ? ` id="${escapeHtml(id)}"` : '';
      out.push(`<h${level}${idAttr}>${inline(h[2]!, options, anchors)}</h${level}>`);
      continue;
    }
    if (/^\s*---+\s*$/.test(line)) {
      flushPara();
      closeList();
      out.push('<hr>');
      continue;
    }
    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) {
      flushPara();
      closeList();
      out.push(`<blockquote>${inline(quote[1]!, options, anchors)}</blockquote>`);
      continue;
    }
    const ul = /^\s*[-*]\s+(.*)$/.exec(line);
    const ol = /^\s*\d+\.\s+(.*)$/.exec(line);
    if (ul || ol) {
      flushPara();
      const want = ul ? 'ul' : 'ol';
      if (list !== want) {
        closeList();
        list = want;
        out.push(`<${want}>`);
      }
      out.push(`<li>${inline((ul ?? ol)![1]!, options, anchors)}</li>`);
      continue;
    }
    if (list) {
      // Continuation line inside a list item.
      out.push(`<p class="md-cont">${inline(line.trim(), options, anchors)}</p>`);
      continue;
    }
    para.push(line.trim());
  }
  if (inCode) out.push('</code></pre>');
  flushPara();
  closeList();
  return out.join('\n');
};
