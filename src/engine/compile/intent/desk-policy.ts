import { isNetlistOnly, type NetlistDoc } from './parse-doc.js';

export type DeskMeta = {
  skip?: boolean;
  boards?: { id: string; type: string; x: number; z: number }[];
};

export type DeskLayoutMode = 'desk' | 'skip' | 'auto' | 'partial';

/** A human desk layout is pinned in the variant YAML (`meta.layout: desk`). */
export const isDeskPinned = (doc: NetlistDoc): boolean => doc.meta?.layout === 'desk';

/**
 * EDA- or PCB-authoritative netlist: no bredbord auto-place, desk, or geometry LVS.
 * Set `meta.layout: netlist` or `meta.desk: skip` (or `meta.desk.skip: true`).
 */
export const isDeskSkipped = (doc: NetlistDoc): boolean => {
  if (doc.meta?.layout === 'netlist') return true;
  const desk = doc.meta?.desk;
  if (desk === 'skip' || (typeof desk === 'object' && desk !== null && desk.skip === true)) return true;
  return false;
};

export const deskLayoutMode = (doc: NetlistDoc): DeskLayoutMode => {
  if (isDeskPinned(doc)) return 'desk';
  if (isDeskSkipped(doc)) return 'skip';
  if (isNetlistOnly(doc)) return 'auto';
  return 'partial';
};
