// Public facade for the workspace server module. Implementation is split by concern under
// src/harness/workspace/: common helpers, read models, settings/project lifecycle and UI commands.

export {
  WORKSPACE_NOTES_PATH,
  WorkspaceDataError,
  workspaceContentUrl,
  statWorkspaceContent,
  readWorkspaceContent,
  readDocLocks,
} from './workspace/common';
export {
  type OverviewOptions,
  readBomWorkspace,
  readWorkspaceOverview,
  readSpecWorkspace,
  readBenchWorkspace,
} from './workspace/read-model';
export {
  type WorkspaceSettingsOptions,
  type ScaffoldOptions,
  type DeleteWorkspaceProjectResult,
  workspaceSettingsPath,
  readWorkspaceSettings,
  writeWorkspaceSettings,
  workspaceProjectRoots,
  scaffoldWorkspaceProject,
  deleteWorkspaceProject,
} from './workspace/projects';
export {
  type WorkspaceWriteOptions,
  createWorkspaceBomRevision,
  createWorkspaceVariant,
  updateWorkspaceProjectConfig,
  exportWorkspaceBom,
  importWorkspaceBom,
  attachWorkspaceOrder,
  editSpecDoc,
  addDocComment,
  setDocLock,
  appendDecision,
  appendWorkspaceBenchEvent,
  saveWorkspaceAsset,
  readWorkspaceNotes,
  writeWorkspaceNotes,
  emitWorkspaceSchematic,
} from './workspace/commands';
