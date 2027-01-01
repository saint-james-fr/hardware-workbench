import { describe, expect, it } from 'vitest';
import { renderMarkdownHtml } from '../src/ui/markdown';
import { PROJECT_IMAGE_PATH_RE, renderProjectMarkdownHtml } from '../src/workspace/markdown-preview';
import { canonicalMarkdown } from '../src/workspace/markdown-editor';
import { isSupportedImageFile, markdownImageRef, relativeMarkdownAssetPath } from '../src/workspace/attachments';
import { buildBenchLogInput, buildDiagnosisPrompt, eventImagePaths } from '../src/workspace/pages/bench-model';
import type { WorkspaceApi } from '../src/workspace/types';

const fakeApi = (): WorkspaceApi =>
  ({
    contentUrl: (projectId: string, path: string) =>
      `/api/projects/${projectId}/content?path=${encodeURIComponent(path)}`,
  }) as unknown as WorkspaceApi;

describe('markdown image rendering', () => {
  it('renders resolved images safely and keeps unresolved images as missing text', () => {
    const html = renderMarkdownHtml('![scope trace](../assets/notes/a.png)\n\n![evil](javascript:alert(1))', {
      resolveImage: (href) =>
        href === '../assets/notes/a.png' ? '/api/projects/demo/content?path=assets%2Fnotes%2Fa.png' : null,
    });
    expect(html).toContain(
      '<img src="/api/projects/demo/content?path=assets%2Fnotes%2Fa.png" alt="scope trace" loading="lazy" decoding="async">',
    );
    expect(html).toContain('<span class="md-missing"');
    expect(html).not.toContain('<img src="javascript:');
    expect(html).toContain('alt="scope trace"');
  });

  it('escapes image alt text and refuses non-http/project-relative resolved URLs', () => {
    const html = renderMarkdownHtml('![a" onerror="x](assets/notes/x.png)', {
      resolveImage: () => 'javascript:alert(1)',
    });
    expect(html).not.toContain('<img');
    expect(html).toContain('md-missing');
  });

  it('resolves project markdown images relative to the doc and only allows asset raster paths', () => {
    const api = fakeApi();
    const notes = renderProjectMarkdownHtml('![scope](../assets/notes/7c1e9a4b2d10.png)\n\n![nope](../spec/goals.md)', {
      api,
      projectId: 'demo-pedal',
      docPath: 'notes/notes.md',
    });
    expect(notes).toContain('src="/api/projects/demo-pedal/content?path=assets%2Fnotes%2F7c1e9a4b2d10.png"');
    expect(notes).toContain('md-missing');
    expect(PROJECT_IMAGE_PATH_RE.test('assets/notes/a.webp')).toBe(true);
    expect(PROJECT_IMAGE_PATH_RE.test('assets/notes/a.svg')).toBe(false);
    expect(PROJECT_IMAGE_PATH_RE.test('spec/goals.md')).toBe(false);
  });
});

describe('rendered markdown editor round-trip', () => {
  it('keeps markdown structure and project-relative link/image paths', () => {
    const md = [
      '# Goals',
      '',
      'Keep **rendered** text, *italic*, `code`, [spec](../spec/goals.md) and ![shot](../assets/notes/a.png).',
      '',
      '- one',
      '- two',
      '',
      '1. first',
      '',
      '> quote',
      '',
      '```ts',
      'const x = 1;',
      '```',
      '',
      '---',
      '',
      '## Next',
      '',
      'Use ~~10k~~ 22k.',
      '',
      '##### Detail',
    ].join('\n');
    const out = canonicalMarkdown(md);
    expect(out).toContain('# Goals');
    expect(out).toContain('**rendered**');
    expect(out).toContain('*italic*');
    expect(out).toContain('`code`');
    expect(out).toContain('[spec](../spec/goals.md)');
    expect(out).toContain('![shot](../assets/notes/a.png)');
    expect(out).toContain('- one');
    expect(out).toContain('1. first');
    expect(out).toContain('> quote');
    expect(out).toContain('```ts\nconst x = 1;\n```');
    expect(out).toContain('---');
    expect(out).toContain('## Next');
    expect(out).toContain('~~10k~~');
    expect(out).toContain('##### Detail');
    expect(canonicalMarkdown(out)).toBe(out);
    expect(canonicalMarkdown('')).toBe('');
  });

  it('preserves YAML frontmatter, tables and task lists across a round-trip', () => {
    const md = [
      '---',
      'date: 2026-12-19',
      'topic: goals',
      'status: draft',
      '---',
      '',
      '# Goals & scope',
      '',
      '| Block | Notes |',
      '| --- | --- |',
      '| Input | jack |',
      '',
      '- [ ] todo',
      '- [x] done',
    ].join('\n');
    const out = canonicalMarkdown(md);
    expect(out.startsWith('---\ndate: 2026-12-19\ntopic: goals\nstatus: draft\n---\n')).toBe(true);
    expect(out).toContain('# Goals & scope');
    expect(out).toContain('| Block');
    expect(out).toContain('| Input');
    expect(out).toContain('- [ ] todo');
    expect(out).toContain('- [x] done');
    expect(out).not.toContain('&amp;');
    expect(canonicalMarkdown(out)).toBe(out);
  });
});

describe('attachment helpers', () => {
  it('computes project-relative markdown image paths from doc folders', () => {
    expect(relativeMarkdownAssetPath('notes/notes.md', 'assets/notes/abc.png')).toBe('../assets/notes/abc.png');
    expect(relativeMarkdownAssetPath('spec/goals.md', 'assets/notes/abc.png')).toBe('../assets/notes/abc.png');
    expect(relativeMarkdownAssetPath('README.md', 'assets/notes/abc.png')).toBe('assets/notes/abc.png');
    expect(relativeMarkdownAssetPath('spec/sub/doc.md', 'assets/notes/abc.png')).toBe('../../assets/notes/abc.png');
    expect(markdownImageRef('pasted image', '../assets/notes/abc.png')).toBe(
      '![pasted image](../assets/notes/abc.png)',
    );
    expect(markdownImageRef('a]b', '../assets/notes/a b.png')).toBe('![a b](../assets/notes/a%20b.png)');
  });

  it('accepts only supported raster image files up to the size cap', () => {
    expect(isSupportedImageFile({ type: 'image/png', size: 1024 })).toBe(true);
    expect(isSupportedImageFile({ type: 'image/jpeg', size: 10 * 1024 * 1024 })).toBe(true);
    expect(isSupportedImageFile({ type: 'image/svg+xml', size: 1024 })).toBe(false);
    expect(isSupportedImageFile({ type: 'image/png', size: 11 * 1024 * 1024 })).toBe(false);
    expect(isSupportedImageFile({ type: 'application/pdf', size: 1024 })).toBe(false);
  });
});

describe('bench image attachments', () => {
  it('includes image paths in bench log payloads and diagnosis prompts', () => {
    const input = buildBenchLogInput({
      scenarioId: 'j2',
      step: 2,
      result: 'fail',
      reading: 'OL',
      images: ['assets/notes/a.png', ' ', 'assets/notes/b.png'],
    });
    expect(input.images).toEqual(['assets/notes/a.png', 'assets/notes/b.png']);
    expect(eventImagePaths(['a.png', 1, ' ', 'b.png'])).toEqual(['a.png', 'b.png']);

    const prompt = buildDiagnosisPrompt({
      projectId: 'demo',
      step: { step: 2, title: 'Check J2' },
      reading: 'OL',
      images: ['assets/notes/a.png'],
    });
    expect(prompt).toContain('Photos: assets/notes/a.png');
  });
});
