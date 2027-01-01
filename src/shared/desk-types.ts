// Desk persistence contract shared by the dev server (src/harness/desk-state.ts,
// scripts/vite-desk-api.ts) and the desk (src/app/desk-sync.ts). See docs/conventions/workspace-files.md.

import type { CircuitDoc } from '../engine/circuit';
import type { ProjectBuildDefaults } from './build-config';

/** Who made a version: the desk (`human`), an agent that said so, a direct file edit, a restore. */
export type DeskAuthor = 'human' | 'agent' | 'external' | 'restore';

export type DeskSidecar = {
  version: 1;
  /** sha256 of the YAML text this desk document was saved with. */
  yamlHash: string;
  savedAt: string;
  /** The YAML's part refs at that time: tells desk-only parts from parts a later edit removed. */
  yamlParts?: string[];
  doc: CircuitDoc;
};

export type DeskVersion = {
  id: string;
  ts: string;
  author: DeskAuthor;
  yamlHash: string;
  /** null when the desk sidecar didn't exist (or was stale) at that version. */
  sidecarHash: string | null;
  summary: string;
  /** A name the human gave this version; named versions are never coalesced. */
  label?: string;
  /** What an agent said it did (`hwb desk commit --message`). */
  message?: string;
  restoredFrom?: string;
  /** The open desk that saved it: quick saves fold into one version only when they are its own. */
  clientId?: string;
};

export type DeskState = {
  variant: string;
  /** Project-relative YAML path. */
  yamlPath: string;
  yaml: string;
  yamlHash: string;
  /** The sidecar when it matches the YAML on disk; otherwise null (the desk recompiles + overlays). */
  sidecar: DeskSidecar | null;
  /** The sidecar even when stale, for carrying desk details over by stable keys. */
  staleSidecar: DeskSidecar | null;
  /** The YAML text a stale sidecar was saved with, when History still has it. */
  staleYaml: string | null;
  /** The project's build defaults (`hwb.yaml`): they decide whether the variant has a desk at all. */
  build: ProjectBuildDefaults;
  head: DeskVersion | null;
};

export type DeskSaveResult = { yamlHash: string; version: DeskVersion };

export type DeskVersionContent = { version: DeskVersion; yaml: string; doc: CircuitDoc | null };

/** Server-sent event on `/api/desk/:project/:variant/events`. */
export type DeskEvent = {
  type: 'changed';
  yamlHash: string;
  version: DeskVersion | null;
  /** The desk tab that made the change (it ignores its own echo). */
  clientId?: string;
};

export const DESK_TOKEN_HEADER = 'X-HWB-Desk-Token';
export const DESK_TOKEN_META = 'hwb-desk-token';
