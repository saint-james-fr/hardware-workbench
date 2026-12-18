// Compact BOM grouping: merge line items that describe the same component
// (same MPN/description/footprint/etc.) regardless of reference designator,
// summing quantities and collecting the merged refs. Expanded mode keeps one
// row per reference.

import type { BomItem } from '../shared/workspace-types';

export type BomViewMode = 'compact' | 'expanded';

export type BomItemGroup = {
  /** Representative item (first line in the group) supplying display fields. */
  item: BomItem;
  /** All reference designators merged into this group, in first-seen order. */
  refs: string[];
  /** Number of BOM lines merged into this group. */
  lineCount: number;
  /** Summed quantity, or joined text when a line has a non-numeric quantity. */
  qty: number | string;
};

const text = (value: unknown): string => (value === null || value === undefined ? '' : String(value).trim());

/** Identity key: every displayed component field except ref and qty. */
function groupKey(item: BomItem): string {
  return [
    text(item.mpn),
    text(item.description),
    text(item.footprint),
    text(item.grade),
    text(item.note),
    text(item.kind),
    text(item.needed_qty),
    text(item.order_qty),
    text(item.pack_size),
    text(item.used_by),
    text(item.for_ref),
    text(item.included_on),
    text(item.imageUrl),
    text(item.imageAlt),
    text(item.datasheetUrl),
    text(item.datasheetLabel),
    text(item.sourceUrl),
    text(item.sourceLabel),
    text(item.searchUrl),
  ]
    .map((part) => part.toLowerCase())
    .join('\u0000');
}

function formatQty(value: number): string {
  const rounded = Number.isInteger(value) ? value : Number(value.toFixed(6));
  return String(rounded);
}

/** Sum quantities across a group's lines; non-numeric quantities are kept readable. */
export function sumQty(items: readonly BomItem[]): number | string {
  let total = 0;
  let numericCount = 0;
  const otherValues: string[] = [];
  for (const item of items) {
    const raw = item.qty;
    const asText = typeof raw === 'number' ? formatQty(raw) : text(raw);
    if (!asText) continue;
    const numeric = typeof raw === 'number' ? raw : Number(asText);
    if (Number.isFinite(numeric)) {
      total += numeric;
      numericCount += 1;
    } else if (!otherValues.includes(asText)) {
      otherValues.push(asText);
    }
  }
  if (otherValues.length === 0) {
    if (numericCount === 0) return '';
    return Number.isInteger(total) ? total : Number(total.toFixed(6));
  }
  const prefix = numericCount > 0 ? [formatQty(total)] : [];
  return [...prefix, ...otherValues].join(' + ');
}

export function groupBomItems(items: readonly BomItem[]): BomItemGroup[] {
  const byKey = new Map<string, BomItem[]>();
  for (const item of items) {
    const key = groupKey(item);
    const existing = byKey.get(key);
    if (existing) existing.push(item);
    else byKey.set(key, [item]);
  }
  return [...byKey.values()].map((groupItems) => {
    const refs: string[] = [];
    for (const item of groupItems) {
      const ref = text(item.ref);
      if (ref && !refs.includes(ref)) refs.push(ref);
    }
    return {
      item: groupItems[0]!,
      refs,
      lineCount: groupItems.length,
      qty: sumQty(groupItems),
    };
  });
}
