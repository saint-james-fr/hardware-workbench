// Shape of a linked hardware project as `/api/projects` serves it: built by
// src/harness/project-registry.ts, read by the desk and the workspace.

import type { AssemblyConfig, BuildConfigSource, BuildMedium, DeskMode } from './build-config';

export type ProjectVariant = {
  id: string;
  name: string;
  /** Project-relative netlist path, e.g. `circuits/prototype-v1.yaml` */
  path: string;
  kind: 'netlist';
  /** Bredbord desk expectation for this variant (`skip` = PCB/EDA-authoritative netlist). */
  deskLayoutMode: 'desk' | 'skip' | 'auto' | 'partial';
  /** Effective build medium (variant override or project default). */
  buildMedium: BuildMedium | null;
  buildMediumSource: 'variant' | 'project' | 'unset';
  /** Effective desk mode source. */
  deskSource: BuildConfigSource;
  /** Effective SMD assembly strategy. */
  assembly: AssemblyConfig;
  assemblySource: 'variant' | 'project' | 'unset';
  /** Matching mirror in the visualizer repo, when present. */
  mirrorPath: string | null;
};

export type ProjectDocEntry = {
  path: string;
  label: string;
  group:
    | 'spec'
    | 'notes'
    | 'bom'
    | 'locks'
    | 'events'
    | 'decisions'
    | 'reports'
    | 'datasheets'
    | 'orders'
    | 'eda'
    | 'circuits'
    | 'visualization'
    | 'mechanical';
  kind: 'markdown' | 'yaml' | 'json' | 'jsonl' | 'pdf' | 'csv' | 'text' | 'image' | 'video';
  bytes: number;
};

export type ProjectLock = {
  path: string;
  ref: string;
  mpn: string;
  package: string | null;
  status: 'draft' | 'locked' | 'stale';
  /** Effective status after checking sidecar/PDF hashes. */
  effectiveStatus: 'draft' | 'locked' | 'stale';
  staleReason: string | null;
  pinout: Record<string, string>;
  evidence: Record<string, unknown>[];
  locked_by: string | null;
  locked_at: string | null;
  pinout_sha256: string | null;
  evidence_sha256: string | null;
  note: string | null;
};

export type NeedsYouItem = {
  id: string;
  kind: 'lock' | 'open_question' | 'order_mapping' | 'finding';
  title: string;
  detail: string;
  target?: string;
};

export type ProjectSummary = {
  id: string;
  name: string;
  dir: string;
  mode: string | null;
  buildMedium: BuildMedium | null;
  deskMode: DeskMode | null;
  assembly: AssemblyConfig;
  adapters: { schematic: string | null; pcb: string | null };
  circuitsDir: string;
  variants: ProjectVariant[];
  bomRevision: string | null;
  locks: ProjectLock[];
  needsYou: NeedsYouItem[];
};

export type ProjectDetail = ProjectSummary & {
  docs: ProjectDocEntry[];
  edaManifest: Record<string, unknown> | null;
};

/** One entry of the built-in circuit library. */
export type CircuitLibraryItem = {
  /** Repo-relative, e.g. `circuits/clocker/foo.yaml` */
  path: string;
  name: string;
  kind: 'netlist' | 'desk';
};
