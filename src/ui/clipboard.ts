/** Copy text with the async clipboard API, falling back to a hidden textarea + execCommand. */
export async function copyToClipboard(text: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall through to the execCommand fallback.
    }
  }
  if (typeof document === 'undefined') {
    throw new Error('Clipboard unavailable — select the text manually');
  }
  const back = document.activeElement;
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.top = '-1000px';
  area.style.opacity = '0';
  document.body.appendChild(area);
  let copied = false;
  try {
    area.select();
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  } finally {
    area.remove();
    if (back instanceof HTMLElement) back.focus();
  }
  if (!copied) throw new Error('Copy blocked — select the text manually');
}
