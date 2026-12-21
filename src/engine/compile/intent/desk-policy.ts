import { isNetlistOnly, type NetlistDoc } from './parse-doc.js';
import {
  isBuildMedium,
  normalizeAssemblyConfig,
  resolveEffectiveBuildConfig,
  type ProjectBuildDefaults,
} from '../../../shared/build-config.js';

export type DeskMeta = {
  skip?: boolean;
  boards?: { id: string; type: string; x: number; z: number }[];
};

export type DeskLayoutMode = 'desk' | 'skip' | 'auto' | 'partial';

/** A human desk layout is pinned in the variant YAML (`meta.layout: desk`). */
export const isDeskPinned = (doc: NetlistDoc): boolean => doc.meta?.layout === 'desk';

const variantOverrides = (doc: NetlistDoc) => ({
  buildMedium: isBuildMedium(doc.meta?.build_medium) ? doc.meta.build_medium : null,
  layout: doc.meta?.layout,
  desk: doc.meta?.desk,
  assembly: normalizeAssemblyConfig(doc.meta?.assembly),
});

/**
 * EDA- or PCB-authoritative netlist: no bredbord auto-place, desk, or geometry LVS.
 * Explicit: `meta.layout: netlist` or `meta.desk: skip` (or `meta.desk.skip: true`).
 * Project defaults (build_medium/desk) can also mark it skipped; an explicit `meta.layout: desk`
 * or `meta.desk: auto` keeps the desk on.
 */
export const isDeskSkipped = (doc: NetlistDoc, project: ProjectBuildDefaults = {}): boolean =>
  resolveEffectiveBuildConfig(project, variantOverrides(doc)).deskSkipped;

export const deskLayoutMode = (doc: NetlistDoc, project: ProjectBuildDefaults = {}): DeskLayoutMode => {
  if (isDeskSkipped(doc, project)) return 'skip';
  if (isDeskPinned(doc)) return 'desk';
  if (isNetlistOnly(doc)) return 'auto';
  return 'partial';
};
