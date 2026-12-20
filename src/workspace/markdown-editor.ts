// Rendered markdown editor for project markdown files (spec docs, notes notebook).
// Markdown stays the storage format; the editing surface renders it as rich text and
// serializes edits back to markdown so agents still read and write plain .md files.

import { Editor, mergeAttributes } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import Placeholder from '@tiptap/extension-placeholder';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import { Markdown, MarkdownManager } from '@tiptap/markdown';
import type { WorkspaceAsset } from '../shared/workspace-types';
import { resolveProjectDocTarget } from '../shared/project-links';
import { PROJECT_IMAGE_PATH_RE } from './markdown-preview';
import { bindImageAttach, relativeMarkdownAssetPath, type ImageToast } from './attachments';
import type { WorkspaceApi } from './types';
import { el } from './ui';

export type MarkdownEditorOptions = {
  initialMarkdown: string;
  api: WorkspaceApi;
  projectId: string;
  docPath: string;
  toast: ImageToast;
  placeholder?: string;
  ariaLabel?: string;
  testId?: string;
  readonly?: boolean;
  compact?: boolean;
  className?: string;
  onChange?: (markdown: string) => void;
  onSaveShortcut?: () => void;
};

export type MarkdownEditorHandle = {
  /** The wrapper element (toolbar + rendered editing surface). */
  element: HTMLElement;
  getMarkdown(): string;
  setMarkdown(markdown: string): void;
  insertAsset(asset: WorkspaceAsset): void;
  focus(): void;
  dispose(): void;
};

const starterKitOptions = {
  heading: { levels: [1, 2, 3, 4] as Array<1 | 2 | 3 | 4> },
  link: {
    openOnClick: false,
    autolink: true,
    markdownLinks: true,
    linkOnPaste: true,
    HTMLAttributes: { target: null, rel: null },
  },
  underline: false as const,
  strike: false as const,
};

/**
 * Split YAML frontmatter (`---` block at the very start) away from the markdown body.
 * Frontmatter is metadata, not rendered markdown; the editor keeps it verbatim in its own
 * panel and only hands the body to the rich-text surface.
 */
function splitFrontmatter(markdown: string): { frontmatter: string | null; body: string } {
  const normalized = markdown.replace(/\r\n?/g, '\n');
  const match = /^---\n[\s\S]*?\n---(?:\n|$)/.exec(normalized);
  if (!match) return { frontmatter: null, body: normalized };
  const frontmatter = match[0].replace(/\n$/, '');
  return { frontmatter, body: normalized.slice(match[0].length) };
}

function combineFrontmatter(frontmatter: string | null, body: string): string {
  if (frontmatter === null) return body;
  const clean = frontmatter.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  if (!body) return clean;
  return `${clean}\n${body}`;
}

/** Tiptap encodes `&`, `<`, `>` as HTML entities for round-tripping; keep plain markdown readable. */
function decodeEntitiesOutsideCode(markdown: string): string {
  const decode = (text: string): string => text.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  const parts = markdown.split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)/g);
  return parts.map((part, index) => (index % 2 === 1 ? part : decode(part))).join('');
}

function markdownExtensions() {
  return [StarterKit.configure(starterKitOptions), TableKit, TaskList, TaskItem.configure({ nested: true })];
}

/**
 * Normalize a markdown string through the same schema the rendered editor uses.
 * Used to compare against a saved document without treating round-trip formatting
 * differences (for example a trailing newline) as user edits.
 */
export function canonicalMarkdown(markdown: string): string {
  const { frontmatter, body } = splitFrontmatter(markdown);
  const manager = new MarkdownManager({
    extensions: [...markdownExtensions(), Image],
  });
  const out = decodeEntitiesOutsideCode(manager.serialize(manager.parse(body)));
  return combineFrontmatter(frontmatter, out);
}

type ToolbarButton = {
  label: string;
  title: string;
  testId?: string;
  run: () => void;
  isActive?: () => boolean;
  isEnabled?: () => boolean;
};

function createToolbarButton(editor: Editor, spec: ToolbarButton): HTMLButtonElement {
  const button = el('button', {
    type: 'button',
    class: 'md-tool-btn',
    title: spec.title,
    'aria-label': spec.title,
    ...(spec.testId ? { 'data-testid': spec.testId } : {}),
  }) as HTMLButtonElement;
  button.textContent = spec.label;
  // Keep the editor selection/caret while clicking toolbar buttons.
  button.addEventListener('mousedown', (event) => event.preventDefault());
  button.addEventListener('click', (event) => {
    event.preventDefault();
    if (button.disabled) return;
    spec.run();
  });
  (button as HTMLButtonElement & { syncToolbar?: () => void }).syncToolbar = () => {
    const active = spec.isActive?.() === true;
    button.classList.toggle('on', active);
    button.setAttribute('aria-pressed', String(active));
    button.disabled = spec.isEnabled ? !spec.isEnabled() : !editor.isEditable;
  };
  return button;
}

function promptLink(editor: Editor): void {
  const existing = editor.getAttributes('link').href as string | undefined;
  if (editor.state.selection.empty && !existing) {
    const start = editor.state.selection.from;
    const text = window.prompt('Link text', '');
    if (text === null) return;
    if (!text.trim()) return;
    const href = window.prompt('Link URL', '');
    if (href === null || !href.trim()) return;
    editor
      .chain()
      .focus()
      .insertContentAt(
        { from: start, to: start },
        { type: 'text', text: text.trim(), marks: [{ type: 'link', attrs: { href: href.trim() } }] },
      )
      .run();
    return;
  }
  const href = window.prompt('Link URL', existing ?? '');
  if (href === null) return;
  const clean = href.trim();
  if (!clean) {
    editor.chain().focus().extendMarkRange('link').unsetLink().run();
    return;
  }
  editor.chain().focus().extendMarkRange('link').setLink({ href: clean }).run();
}

export function createMarkdownEditor(options: MarkdownEditorOptions): MarkdownEditorHandle {
  const {
    initialMarkdown,
    api,
    projectId,
    docPath,
    toast,
    readonly = false,
    compact = false,
    className = '',
    onChange,
    onSaveShortcut,
  } = options;

  const resolveImageSrc = (raw: string): string => {
    if (!raw) return raw;
    const target = resolveProjectDocTarget(docPath, raw);
    if (!target || !PROJECT_IMAGE_PATH_RE.test(target)) return raw;
    return api.contentUrl(projectId, target);
  };

  // Keep project-relative markdown paths as node attrs (what gets serialized) while
  // rendering the resolved content URL in the DOM.
  const ProjectImage = Image.extend({
    parseHTML() {
      return [
        {
          tag: 'img[src]',
          getAttrs: (dom) => {
            const raw = dom.getAttribute('data-md-src') || dom.getAttribute('src') || '';
            if (!raw || raw.startsWith('data:')) return false;
            return {
              src: raw,
              alt: dom.getAttribute('alt'),
              title: dom.getAttribute('title'),
            };
          },
        },
      ];
    },
    renderHTML({ HTMLAttributes }) {
      const raw = typeof HTMLAttributes.src === 'string' ? HTMLAttributes.src : '';
      return [
        'img',
        mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, {
          src: resolveImageSrc(raw),
          'data-md-src': raw,
        }),
      ];
    },
  }).configure({ inline: false });

  let { frontmatter: frontmatterValue, body: initialBody } = splitFrontmatter(initialMarkdown);

  const root = el('div', {
    class: `md-editor${compact ? ' md-editor--compact' : ''}${readonly ? ' is-readonly' : ''}${
      className ? ` ${className}` : ''
    }`,
  });
  const surface = el('div', { class: 'md-editor-surface' });
  const toolbar = el('div', {
    class: 'md-editor-toolbar',
    role: 'toolbar',
    'aria-label': 'Formatting',
  });

  let editor!: Editor;
  let disposeImageAttach: (() => void) | null = null;
  let disposed = false;

  let hasHadFocus = false;
  const insertAsset = (asset: WorkspaceAsset): void => {
    if (readonly || disposed) return;
    const rel = relativeMarkdownAssetPath(docPath, asset.path);
    const chain = hasHadFocus ? editor.chain().focus() : editor.chain().focus('end');
    chain.setImage({ src: rel, alt: 'pasted image' }).run();
    toast(`Image saved to ${asset.path}`, 'ok');
  };

  let frontmatterInput: HTMLTextAreaElement | null = null;
  const frontmatterPanel = el('details', {
    class: 'md-frontmatter',
    ...(readonly ? { open: true } : {}),
  });
  if (frontmatterValue !== null) {
    const summary = el('summary', {}, 'Frontmatter (YAML)');
    frontmatterInput = el('textarea', {
      class: 'md-frontmatter-input',
      rows: String(Math.min(Math.max(frontmatterValue.split('\n').length, 3), 12)),
      'aria-label': 'Frontmatter YAML',
      spellcheck: 'false',
      readonly,
      ...(options.testId ? { 'data-testid': `${options.testId}-frontmatter` } : {}),
    }) as HTMLTextAreaElement;
    frontmatterInput.value = frontmatterValue;
    frontmatterInput.addEventListener('input', () => {
      if (readonly || !frontmatterInput) return;
      frontmatterValue = frontmatterInput.value;
      onChange?.(currentMarkdown());
    });
    frontmatterPanel.append(summary, frontmatterInput);
    root.appendChild(frontmatterPanel);
  }

  let ready = false;
  const toolButtons: HTMLButtonElement[] = [];
  const syncToolbar = (): void => {
    if (!ready) return;
    for (const button of toolButtons) {
      (button as HTMLButtonElement & { syncToolbar?: () => void }).syncToolbar?.();
    }
  };
  const currentMarkdown = (): string => {
    const body = decodeEntitiesOutsideCode(editor.getMarkdown());
    return combineFrontmatter(frontmatterValue, body);
  };

  editor = new Editor({
    element: surface,
    extensions: [
      ...markdownExtensions(),
      Markdown.configure({ indentation: { style: 'space', size: 2 } }),
      ProjectImage,
      Placeholder.configure({ placeholder: options.placeholder ?? 'Write markdown…' }),
    ],
    content: initialBody,
    contentType: 'markdown',
    editable: !readonly,
    editorProps: {
      attributes: {
        class: 'md md-editor-content',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': options.ariaLabel ?? 'Markdown editor',
        ...(readonly ? { 'aria-readonly': 'true' } : {}),
        ...(options.testId ? { 'data-testid': options.testId } : {}),
        spellcheck: 'true',
      },
    },
    onUpdate: () => {
      if (ready) onChange?.(currentMarkdown());
    },
    onTransaction: () => {
      syncToolbar();
    },
    onFocus: () => {
      hasHadFocus = true;
    },
  });
  ready = true;

  if (!readonly) {
    const buttons: ToolbarButton[] = [
      {
        label: 'B',
        title: 'Bold',
        testId: 'md-tool-bold',
        run: () => editor.chain().focus().toggleBold().run(),
        isActive: () => editor.isActive('bold'),
      },
      {
        label: 'I',
        title: 'Italic',
        testId: 'md-tool-italic',
        run: () => editor.chain().focus().toggleItalic().run(),
        isActive: () => editor.isActive('italic'),
      },
      {
        label: '</>',
        title: 'Inline code',
        testId: 'md-tool-code',
        run: () => editor.chain().focus().toggleCode().run(),
        isActive: () => editor.isActive('code'),
      },
      {
        label: 'H1',
        title: 'Heading 1',
        testId: 'md-tool-h1',
        run: () => editor.chain().focus().toggleHeading({ level: 1 }).run(),
        isActive: () => editor.isActive('heading', { level: 1 }),
      },
      {
        label: 'H2',
        title: 'Heading 2',
        testId: 'md-tool-h2',
        run: () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
        isActive: () => editor.isActive('heading', { level: 2 }),
      },
      {
        label: 'H3',
        title: 'Heading 3',
        testId: 'md-tool-h3',
        run: () => editor.chain().focus().toggleHeading({ level: 3 }).run(),
        isActive: () => editor.isActive('heading', { level: 3 }),
      },
      {
        label: '• List',
        title: 'Bullet list',
        testId: 'md-tool-bullet-list',
        run: () => editor.chain().focus().toggleBulletList().run(),
        isActive: () => editor.isActive('bulletList'),
      },
      {
        label: '1. List',
        title: 'Numbered list',
        testId: 'md-tool-ordered-list',
        run: () => editor.chain().focus().toggleOrderedList().run(),
        isActive: () => editor.isActive('orderedList'),
      },
      {
        label: 'Quote',
        title: 'Blockquote',
        testId: 'md-tool-quote',
        run: () => editor.chain().focus().toggleBlockquote().run(),
        isActive: () => editor.isActive('blockquote'),
      },
      {
        label: 'Code block',
        title: 'Code block',
        testId: 'md-tool-code-block',
        run: () => editor.chain().focus().toggleCodeBlock().run(),
        isActive: () => editor.isActive('codeBlock'),
      },
      {
        label: 'Link',
        title: 'Link',
        testId: 'md-tool-link',
        run: () => promptLink(editor),
        isActive: () => editor.isActive('link'),
      },
      {
        label: 'Rule',
        title: 'Horizontal rule',
        testId: 'md-tool-hr',
        run: () => editor.chain().focus().setHorizontalRule().run(),
      },
    ];
    const divider = el('span', { class: 'md-tool-divider', 'aria-hidden': 'true' });
    for (const spec of buttons) {
      const button = createToolbarButton(editor, spec);
      toolButtons.push(button);
      toolbar.appendChild(button);
    }
    toolbar.appendChild(divider);
    const undo = el(
      'button',
      {
        type: 'button',
        class: 'md-tool-btn',
        title: 'Undo',
        'aria-label': 'Undo',
        'data-testid': 'md-tool-undo',
      },
      'Undo',
    ) as HTMLButtonElement;
    undo.addEventListener('mousedown', (event) => event.preventDefault());
    undo.addEventListener('click', (event) => {
      event.preventDefault();
      editor.chain().focus().undo().run();
    });
    toolButtons.push(undo);
    (undo as HTMLButtonElement & { syncToolbar?: () => void }).syncToolbar = () => {
      undo.disabled = !editor.can().undo();
    };
    const redo = el(
      'button',
      {
        type: 'button',
        class: 'md-tool-btn',
        title: 'Redo',
        'aria-label': 'Redo',
        'data-testid': 'md-tool-redo',
      },
      'Redo',
    ) as HTMLButtonElement;
    redo.addEventListener('mousedown', (event) => event.preventDefault());
    redo.addEventListener('click', (event) => {
      event.preventDefault();
      editor.chain().focus().redo().run();
    });
    (redo as HTMLButtonElement & { syncToolbar?: () => void }).syncToolbar = () => {
      redo.disabled = !editor.can().redo();
    };
    toolButtons.push(redo);
    toolbar.append(undo, redo);
    root.append(toolbar);
  }

  root.appendChild(surface);
  if (!readonly) syncToolbar();

  const onKeyDown = (event: KeyboardEvent): void => {
    if (!root.contains(event.target as Node)) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's' && onSaveShortcut) {
      event.preventDefault();
      onSaveShortcut();
    }
  };
  root.addEventListener('keydown', onKeyDown);

  // Cmd/Ctrl+click follows links without leaving the rendered editing surface.
  const onSurfaceClick = (event: MouseEvent): void => {
    if (!(event.metaKey || event.ctrlKey)) return;
    const anchor = (event.target as HTMLElement | null)?.closest?.('a');
    if (!anchor) return;
    event.preventDefault();
    const href = anchor.getAttribute('href') ?? '';
    const target = resolveProjectDocTarget(docPath, href);
    if (target && /^(?:spec|notes|reports|bom|decisions|events|datasheets|orders|eda|circuits)\//.test(target)) {
      window.open(api.contentUrl(projectId, target), '_blank', 'noopener');
    } else if (/^https?:/i.test(href)) {
      window.open(href, '_blank', 'noopener');
    }
  };
  surface.addEventListener('click', onSurfaceClick);

  if (!readonly) {
    disposeImageAttach = bindImageAttach({
      target: editor.view.dom,
      api,
      projectId,
      toast,
      onAsset: insertAsset,
    });
  }

  return {
    element: root,
    getMarkdown: () => currentMarkdown(),
    setMarkdown: (markdown: string) => {
      if (disposed) return;
      const parsed = splitFrontmatter(markdown);
      frontmatterValue = parsed.frontmatter;
      if (frontmatterInput) frontmatterInput.value = frontmatterValue ?? '';
      editor.commands.setContent(parsed.body, { contentType: 'markdown', emitUpdate: false });
      if (!readonly) syncToolbar();
    },
    insertAsset,
    focus: () => {
      if (!disposed) editor.commands.focus();
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      root.removeEventListener('keydown', onKeyDown);
      surface.removeEventListener('click', onSurfaceClick);
      try {
        disposeImageAttach?.();
      } catch {
        /* ignore */
      }
      editor.destroy();
    },
  };
}
