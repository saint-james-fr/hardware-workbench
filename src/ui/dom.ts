// Small DOM helpers shared by the panels.

/** The element matching `selector`; the page's markup (desk/index.html) always has it: tests/desk-markup.test.ts checks. */
export const $ = <T extends HTMLElement = HTMLElement>(selector: string): T => document.querySelector<T>(selector)!;

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

/**
 * An element with `text` in it, where a pin name's bar (Q\u03041, 1Q\u0304, written with a combining macron) is
 * drawn as a line over the whole name it covers (Q1, or just the Q of 1Q), not by the font, which puts
 * the macron over the wrong letter.
 */
export function barred<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text: string,
): HTMLElementTagNameMap[K] {
  const node = el(tag, className);
  setBarred(node, text);
  return node;
}

/** Sets `node`'s text as `barred` draws it. */
export function setBarred(node: HTMLElement, text: string): void {
  if (!text.includes('\u0304')) {
    node.textContent = text;
    return;
  }
  const parts: Node[] = [];
  let last = 0;
  for (const m of text.matchAll(/([A-Za-z])\u0304([A-Za-z0-9]*)/g)) {
    if (m.index > last) parts.push(document.createTextNode(text.slice(last, m.index)));
    parts.push(el('span', 'bar', m[1] + m[2]));
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(document.createTextNode(text.slice(last)));
  node.replaceChildren(...parts);
}

/** Sets an element's text only when it changes, so readings updated every frame don't touch the DOM. */
export function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

/** A number in upper-case hex, padded to `digits`. */
export const hexDigits = (n: number, digits: number): string => n.toString(16).toUpperCase().padStart(digits, '0');

export const capitalise = (s: string): string => s[0].toUpperCase() + s.slice(1);

/** Hands the browser a file to save. */
export function download(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = el('a');
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A file name made from what the user called something, or `fallback` if nothing usable is left. */
export const safeFileName = (name: string | undefined, fallback: string): string =>
  (name ?? fallback).replace(/[^\w\- ]+/g, '').trim() || fallback;

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** Words that name a Ctrl shortcut, with the keys a Mac has: Ctrl+Z → ⌘Z, Ctrl Y → ⇧⌘Z. */
export const keyText = (text: string, mac = MAC): string =>
  mac ? text.replace(/\bCtrl[+ ]Y\b/g, '⇧⌘Z').replace(/\bCtrl(?:[+ ](?=\S)|$)/g, '⌘') : text;

/** The shortcuts written in the page's markup, with the keys of this computer. */
export function paintKeys(): void {
  document.querySelectorAll<HTMLElement>('[data-key]').forEach((n) => (n.dataset.key = keyText(n.dataset.key!)));
  document.querySelectorAll<HTMLElement>('kbd, .keycap').forEach((n) => setText(n, keyText(n.textContent ?? '')));
}
