// Public facade for the workspace server module. Implementation is split by concern under
// src/harness/workspace/: common helpers, read models, settings/project lifecycle and UI commands.

export { WorkspaceDataError, statWorkspaceContent, readWorkspaceContent, readDocLocks } from './workspace/common';
export { readBomWorkspace, readWorkspaceOverview, readSpecWorkspace, readBenchWorkspace } from './workspace/read-model';
export {
  workspaceSettingsPath,
  readWorkspaceSettings,
  writeWorkspaceSettings,
  workspaceProjectRoots,
  scaffoldWorkspaceProject,
  deleteWorkspaceProject,
} from './workspace/projects';
export {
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
