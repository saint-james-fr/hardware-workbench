// Pasted / dropped image helpers for the workspace: upload to assets/notes/ through the
// token-protected API and (for markdown editors) insert a relative markdown image reference.

import type { WorkspaceAsset } from '../shared/workspace-types';
import type { ToastTone, WorkspaceApi } from './types';

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const ACCEPTED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;
export const ACCEPTED_IMAGE_ACCEPT = ACCEPTED_IMAGE_TYPES.join(',');

export function isSupportedImageFile(file: Pick<File, 'type' | 'size'>): boolean {
  if (!file || typeof file.type !== 'string' || !file.type.startsWith('image/')) return false;
  if (!(ACCEPTED_IMAGE_TYPES as readonly string[]).includes(file.type)) return false;
  return typeof file.size !== 'number' || file.size <= MAX_IMAGE_BYTES;
}

/** First image file from a paste event's clipboard data, if any. */
export function clipboardImageFile(event: Pick<ClipboardEvent, 'clipboardData'>): File | null {
  const data = event.clipboardData;
  if (!data) return null;
  const items = data.items ? Array.from(data.items) : [];
  for (const item of items) {
    if (item.kind === 'file' && item.type && item.type.startsWith('image/')) {
      return item.getAsFile ? item.getAsFile() : null;
    }
  }
  const files = data.files ? Array.from(data.files) : [];
  return files.find((file) => file.type && file.type.startsWith('image/')) ?? null;
}

/** First image file from a drop event's dataTransfer, if any. */
export function droppedImageFile(event: Pick<DragEvent, 'dataTransfer'>): File | null {
  const data = event.dataTransfer;
  if (!data || !data.files) return null;
  return Array.from(data.files).find((file) => file.type && file.type.startsWith('image/')) ?? null;
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read the image file'));
    reader.readAsDataURL(file);
  });
}

/** Compute a POSIX relative path from a markdown doc's folder to a project-relative asset. */
export function relativeMarkdownAssetPath(docPath: string, assetPath: string): string {
  const docParts = docPath.replace(/\\/g, '/').split('/').slice(0, -1).filter(Boolean);
  const assetParts = assetPath.replace(/\\/g, '/').split('/').filter(Boolean);
  let common = 0;
  while (common < docParts.length && common < assetParts.length && docParts[common] === assetParts[common]) {
    common += 1;
  }
  const up = docParts.slice(common).map(() => '..');
  return [...up, ...assetParts.slice(common)].join('/');
}

export function markdownImageRef(alt: string, href: string): string {
  const cleanAlt = (alt || 'image').replace(/[\][\r\n]/g, ' ').trim() || 'image';
  const cleanHref = href.replace(/[\s()]/g, encodeURIComponent);
  return `![${cleanAlt}](${cleanHref})`;
}

/** Insert text at the textarea selection (optionally on its own markdown block), then notify input listeners. */
export function insertTextIntoTextarea(
  textarea: HTMLTextAreaElement,
  text: string,
  opts: { block?: boolean } = {},
): void {
  const value = textarea.value;
  const focused = typeof document !== 'undefined' && document.activeElement === textarea;
  let start = typeof textarea.selectionStart === 'number' ? textarea.selectionStart : value.length;
  let end = typeof textarea.selectionEnd === 'number' ? textarea.selectionEnd : value.length;
  // Attach-button clicks blur the editor; a never-focused editor reports caret 0. Append at the end
  // in that case instead of inserting before the document title.
  if (!focused && start === 0 && end === 0 && value.length > 0) {
    start = value.length;
    end = value.length;
  }
  const before = value.slice(0, start);
  const after = value.slice(end);
  let prefix = '';
  let suffix = '';
  if (opts.block) {
    if (before.length > 0) prefix = before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    if (after.length > 0 && !after.startsWith('\n')) suffix = '\n';
  }
  const inserted = `${prefix}${text}${suffix}`;
  textarea.value = `${before}${inserted}${after}`;
  const cursor = before.length + inserted.length;
  try {
    textarea.selectionStart = cursor;
    textarea.selectionEnd = cursor;
  } catch {
    /* ignore */
  }
  textarea.focus();
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
}

export type ImageToast = (message: string, tone?: ToastTone) => void;

export async function uploadImageFile(api: WorkspaceApi, projectId: string, file: File): Promise<WorkspaceAsset> {
  if (!file.type || !file.type.startsWith('image/')) {
    throw new Error('Only image files can be pasted or attached');
  }
  if (!isSupportedImageFile(file)) {
    if (file.size > MAX_IMAGE_BYTES) throw new Error('Image is larger than the 10 MB limit');
    throw new Error('Only PNG, JPEG, WebP or GIF images can be attached');
  }
  const dataUrl = await fileToDataUrl(file);
  return api.uploadAsset(projectId, { dataUrl });
}

function reportUploadError(error: unknown, toast: ImageToast): void {
  toast(error instanceof Error ? error.message : String(error), 'bad');
}

/** Open the OS file picker for one supported image. */
export function pickImage(api: WorkspaceApi, projectId: string, toast: ImageToast): Promise<WorkspaceAsset | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = ACCEPTED_IMAGE_ACCEPT;
    input.hidden = true;
    document.body.appendChild(input);
    input.addEventListener('change', () => {
      const file = input.files?.[0] ?? null;
      input.remove();
      if (!file) {
        resolve(null);
        return;
      }
      uploadImageFile(api, projectId, file)
        .then((asset) => resolve(asset))
        .catch((error) => {
          reportUploadError(error, toast);
          resolve(null);
        });
    });
    input.addEventListener('cancel', () => {
      input.remove();
      resolve(null);
    });
    input.click();
  });
}

/**
 * Wire a text input/textarea/drop zone so pasted or dropped images upload and arrive via onAsset.
 * Non-image clipboard content is left to the browser. Returns a cleanup function.
 */
export function bindImageAttach(options: {
  target: HTMLElement;
  api: WorkspaceApi;
  projectId: string;
  toast: ImageToast;
  onAsset: (asset: WorkspaceAsset) => void;
}): () => void {
  const { target, api, projectId, toast, onAsset } = options;
  let dragging = false;
  async function handleFile(file: File): Promise<void> {
    try {
      const asset = await uploadImageFile(api, projectId, file);
      onAsset(asset);
    } catch (error) {
      reportUploadError(error, toast);
    }
  }
  const onPaste = (event: ClipboardEvent): void => {
    const file = clipboardImageFile(event);
    if (!file) return;
    event.preventDefault();
    void handleFile(file);
  };
  const onDragOver = (event: DragEvent): void => {
    const items = event.dataTransfer?.items;
    const hasFiles = items ? Array.from(items).some((item) => item.kind === 'file') : false;
    if (!hasFiles && !(event.dataTransfer?.files?.length ?? 0)) return;
    event.preventDefault();
    if (!dragging) {
      dragging = true;
      target.classList.add('is-drop-target');
    }
  };
  const onDragLeave = (): void => {
    dragging = false;
    target.classList.remove('is-drop-target');
  };
  const onDrop = (event: DragEvent): void => {
    dragging = false;
    target.classList.remove('is-drop-target');
    const file = droppedImageFile(event);
    if (!file) return;
    event.preventDefault();
    void handleFile(file);
  };
  target.addEventListener('paste', onPaste as EventListener);
  target.addEventListener('dragover', onDragOver as EventListener);
  target.addEventListener('dragleave', onDragLeave);
  target.addEventListener('drop', onDrop as EventListener);
  return () => {
    target.removeEventListener('paste', onPaste as EventListener);
    target.removeEventListener('dragover', onDragOver as EventListener);
    target.removeEventListener('dragleave', onDragLeave);
    target.removeEventListener('drop', onDrop as EventListener);
  };
}

/** Bind paste/drop/attach button into a markdown textarea, inserting relative image links. */
export function bindImageMarkdownTextarea(options: {
  textarea: HTMLTextAreaElement;
  docPath: string;
  api: WorkspaceApi;
  projectId: string;
  toast: ImageToast;
  onUploaded?: (asset: WorkspaceAsset) => void;
}): { insertFile: (file: File) => Promise<void>; dispose: () => void } {
  const { textarea, docPath, api, projectId, toast, onUploaded } = options;
  const insertAsset = (asset: WorkspaceAsset): void => {
    const rel = relativeMarkdownAssetPath(docPath, asset.path);
    insertTextIntoTextarea(textarea, markdownImageRef('pasted image', rel), { block: true });
    onUploaded?.(asset);
    toast(`Image saved to ${asset.path}`, 'ok');
  };
  async function insertFile(file: File): Promise<void> {
    try {
      const asset = await uploadImageFile(api, projectId, file);
      insertAsset(asset);
    } catch (error) {
      reportUploadError(error, toast);
    }
  }
  const dispose = bindImageAttach({
    target: textarea,
    api,
    projectId,
    toast,
    onAsset: insertAsset,
  });
  return { insertFile, dispose };
}
