// Sandboxed preload: exposes a small, typed API. Raw ipcRenderer, Node.js
// modules and generic channels are never exposed to the page.
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { IPC, type AppApi } from '../shared/ipc';
import type { AgentResume } from '../shared/agent-resume';
import type { AgentUsage } from '../shared/agent-usage';
import type { AgentId } from '../shared/agents';
import type { UpdateStatus } from '../shared/updates';
import type { NoticeTarget } from '../shared/notifications';
import type { FileChangedEvent, GitStatus, SessionEvent } from '../shared/types';
import type { TaskSummary } from '../shared/tasks';
import type { CliAction } from '../shared/cli';

const sessionListeners = new Set<(event: SessionEvent) => void>();
ipcRenderer.on(IPC.sessionEvent, (_event, payload: SessionEvent) => {
  for (const listener of sessionListeners) listener(payload);
});

const fileListeners = new Set<(event: FileChangedEvent) => void>();
ipcRenderer.on(IPC.fileChanged, (_event, payload: FileChangedEvent) => {
  for (const listener of fileListeners) listener(payload);
});

let saveAllHandler: (() => Promise<{ ok: boolean; failed: number }>) | null = null;
ipcRenderer.on(IPC.saveAllRequest, (_event, id: number) => {
  const run = saveAllHandler ? saveAllHandler() : Promise.resolve({ ok: false, failed: -1 });
  void run
    .catch(() => ({ ok: false, failed: -1 }))
    .then((result) => ipcRenderer.send(IPC.saveAllResult, id, { ok: result.ok === true, failed: Number(result.failed) || 0 }));
});

const agentListeners = new Set<(event: { sessionId: string; agent: AgentId | null }) => void>();
ipcRenderer.on(IPC.sessionAgent, (_event, payload: { sessionId: string; agent: AgentId | null }) => {
  for (const listener of agentListeners) listener(payload);
});

const gitCheckedListeners = new Set<(workspaceId: string) => void>();
ipcRenderer.on(IPC.gitChecked, (_event, workspaceId: string) => {
  for (const listener of gitCheckedListeners) listener(workspaceId);
});

const portListeners = new Set<(event: { sessionId: string; ports: number[] }) => void>();
ipcRenderer.on(IPC.sessionPorts, (_event, payload: { sessionId: string; ports: number[] }) => {
  for (const listener of portListeners) listener(payload);
});

const resumeListeners = new Set<(event: { sessionId: string; resume: AgentResume | null }) => void>();
ipcRenderer.on(IPC.sessionResume, (_event, payload: { sessionId: string; resume: AgentResume | null }) => {
  for (const listener of resumeListeners) listener(payload);
});

const usageListeners = new Set<(event: { sessionId: string; usage: AgentUsage | null }) => void>();
ipcRenderer.on(IPC.sessionUsage, (_event, payload: { sessionId: string; usage: AgentUsage | null }) => {
  for (const listener of usageListeners) listener(payload);
});

const updateListeners = new Set<(status: UpdateStatus) => void>();
ipcRenderer.on(IPC.updateChanged, (_event, status: UpdateStatus) => {
  for (const listener of updateListeners) listener(status);
});

const summaryListeners = new Set<(event: { workspaceId: string; summary: TaskSummary | null }) => void>();
ipcRenderer.on(IPC.taskSummary, (_event, payload: { workspaceId: string; summary: TaskSummary | null }) => {
  for (const listener of summaryListeners) listener(payload);
});

const gitListeners = new Set<(event: { workspaceId: string; status: GitStatus | null }) => void>();
ipcRenderer.on(IPC.gitStatus, (_event, payload: { workspaceId: string; status: GitStatus | null }) => {
  for (const listener of gitListeners) listener(payload);
});

const folderListeners = new Set<(event: { sessionId: string; folder: string; status: GitStatus | null }) => void>();
ipcRenderer.on(IPC.folderStatus, (_event, payload: { sessionId: string; folder: string; status: GitStatus | null }) => {
  for (const listener of folderListeners) listener(payload);
});

const cliListeners = new Set<(action: CliAction) => void>();
ipcRenderer.on(IPC.cliAction, (_event, payload: CliAction) => {
  for (const listener of cliListeners) listener(payload);
});

const trustListeners = new Set<() => void>();
ipcRenderer.on(IPC.trustChanged, () => {
  for (const listener of trustListeners) listener();
});

let windowFocused = true;
const focusListeners = new Set<(focused: boolean) => void>();
ipcRenderer.on(IPC.windowFocus, (_event, focused: unknown) => {
  windowFocused = focused === true;
  for (const listener of focusListeners) listener(windowFocused);
});

const activateListeners = new Set<(target: NoticeTarget) => void>();
ipcRenderer.on(IPC.notifyActivate, (_event, payload: NoticeTarget) => {
  for (const listener of activateListeners) listener(payload);
});

const quitListeners = new Set<(result: { ok: boolean; failed: number }) => void>();
ipcRenderer.on(IPC.quitAborted, (_event, payload: { ok: boolean; failed: number }) => {
  for (const listener of quitListeners) listener(payload);
});

// "10.0.26300" -> 26300 (getSystemVersion is available in sandboxed preloads).
const windowsBuild = process.platform === 'win32' ? Number(process.getSystemVersion().split('.')[2]) || 0 : 0;

const api: AppApi = {
  windowsBuild,
  loadState: () => ipcRenderer.invoke(IPC.loadState),
  saveState: (state) => ipcRenderer.invoke(IPC.saveState, state),
  pickFolder: () => ipcRenderer.invoke(IPC.pickFolder),
  checkFolder: (workspaceId) => ipcRenderer.invoke(IPC.checkFolder, workspaceId),
  listShells: (refresh) => ipcRenderer.invoke(IPC.listShells, refresh === true),
  createSession: (request) => ipcRenderer.invoke(IPC.createSession, request),
  closeSession: (sessionId) => ipcRenderer.invoke(IPC.closeSession, sessionId),
  writeSession: (sessionId, data) => ipcRenderer.send(IPC.sessionInput, sessionId, data),
  resizeSession: (sessionId, cols, rows) => ipcRenderer.send(IPC.sessionResize, sessionId, cols, rows),
  ackSession: (sessionId, chars) => ipcRenderer.send(IPC.sessionAck, sessionId, chars),
  onSessionEvent: (listener) => {
    sessionListeners.add(listener);
    return () => {
      sessionListeners.delete(listener);
    };
  },
  readClipboard: () => ipcRenderer.invoke(IPC.clipboardRead),
  writeClipboard: (text) => ipcRenderer.invoke(IPC.clipboardWrite, text),
  pasteImage: (profileId) => ipcRenderer.invoke(IPC.pasteImage, profileId),
  pasteFiles: (profileId, paths) => ipcRenderer.invoke(IPC.pasteFiles, profileId, paths),
  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
  openExternal: (url) => ipcRenderer.invoke(IPC.openExternal, url),
  getAppInfo: () => ipcRenderer.invoke(IPC.appInfo),
  revealStateFile: () => ipcRenderer.invoke(IPC.revealStateFile),
  listDirectory: (workspaceId, relativePath) => ipcRenderer.invoke(IPC.listDirectory, workspaceId, relativePath),
  revealPath: (workspaceId, relativePath) => ipcRenderer.invoke(IPC.revealPath, workspaceId, relativePath),
  readFile: (workspaceId, relativePath) => ipcRenderer.invoke(IPC.readFile, workspaceId, relativePath),
  statFile: (workspaceId, relativePath) => ipcRenderer.invoke(IPC.statFile, workspaceId, relativePath),
  writeFile: (request) => ipcRenderer.invoke(IPC.writeFile, request),
  setUnsavedEditors: (count) => ipcRenderer.send(IPC.unsavedEditors, count),
  watchFile: (workspaceId, relativePath, on) => ipcRenderer.send(IPC.watchFile, workspaceId, relativePath, on === true),
  onFileChanged: (listener) => {
    fileListeners.add(listener);
    return () => {
      fileListeners.delete(listener);
    };
  },
  onSaveAllRequest: (handler) => {
    saveAllHandler = handler;
  },
  onSessionResume: (listener) => {
    resumeListeners.add(listener);
    return () => {
      resumeListeners.delete(listener);
    };
  },
  onSessionAgent: (listener) => {
    agentListeners.add(listener);
    return () => {
      agentListeners.delete(listener);
    };
  },
  onSessionPorts: (listener) => {
    portListeners.add(listener);
    return () => {
      portListeners.delete(listener);
    };
  },
  onSessionUsage: (listener) => {
    usageListeners.add(listener);
    return () => {
      usageListeners.delete(listener);
    };
  },
  pokeAgentScan: (sessionId) => ipcRenderer.send(IPC.agentPoke, sessionId),
  setWindowTheme: (colors) => ipcRenderer.send(IPC.windowTheme, colors),
  refreshGit: (workspaceId) => ipcRenderer.send(IPC.gitRefresh, workspaceId),
  getGitStatuses: () => ipcRenderer.invoke(IPC.gitStatuses),
  previewTask: (workspaceId, name) => ipcRenderer.invoke(IPC.taskPreview, workspaceId, name),
  createTask: (workspaceId, name) => ipcRenderer.invoke(IPC.taskCreate, workspaceId, name),
  taskSetupCheck: (workspaceId) => ipcRenderer.invoke(IPC.taskSetupCheck, workspaceId),
  taskSetupRun: (workspaceId, key, include) => ipcRenderer.invoke(IPC.taskSetupRun, workspaceId, key, include),
  taskProgress: (workspaceId) => ipcRenderer.invoke(IPC.taskProgress, workspaceId),
  taskChanges: (workspaceId) => ipcRenderer.invoke(IPC.taskChanges, workspaceId),
  scStatus: (workspaceId) => ipcRenderer.invoke(IPC.scStatus, workspaceId),
  scDiff: (workspaceId, path, staged) => ipcRenderer.invoke(IPC.scDiff, workspaceId, path, staged),
  scStage: (workspaceId, paths) => ipcRenderer.invoke(IPC.scStage, workspaceId, paths),
  scUnstage: (workspaceId, paths) => ipcRenderer.invoke(IPC.scUnstage, workspaceId, paths),
  scDiscardPreview: (workspaceId, path) => ipcRenderer.invoke(IPC.scDiscardPreview, workspaceId, path),
  scDiscard: (workspaceId, path, key) => ipcRenderer.invoke(IPC.scDiscard, workspaceId, path, key),
  scCommit: (workspaceId, message, all) => ipcRenderer.invoke(IPC.scCommit, workspaceId, message, all),
  scPushTarget: (workspaceId) => ipcRenderer.invoke(IPC.scPushTarget, workspaceId),
  scPush: (workspaceId, setUpstream) => ipcRenderer.invoke(IPC.scPush, workspaceId, setUpstream),
  scPull: (workspaceId) => ipcRenderer.invoke(IPC.scPull, workspaceId),
  onGitChecked: (listener) => {
    gitCheckedListeners.add(listener);
    return () => {
      gitCheckedListeners.delete(listener);
    };
  },
  taskDiff: (workspaceId, path) => ipcRenderer.invoke(IPC.taskDiff, workspaceId, path),
  taskFinishCheck: (workspaceId) => ipcRenderer.invoke(IPC.taskFinishCheck, workspaceId),
  taskCommit: (workspaceId, message) => ipcRenderer.invoke(IPC.taskCommit, workspaceId, message),
  taskMerge: (workspaceId) => ipcRenderer.invoke(IPC.taskMerge, workspaceId),
  taskUpdate: (workspaceId) => ipcRenderer.invoke(IPC.taskUpdate, workspaceId),
  taskRemove: (workspaceId, deleteBranch) => ipcRenderer.invoke(IPC.taskRemove, workspaceId, deleteBranch),
  getTaskSummaries: () => ipcRenderer.invoke(IPC.taskSummaries),
  watchTask: (workspaceId) => ipcRenderer.send(IPC.taskWatch, workspaceId),
  watchFolder: (sessionId, folder) => ipcRenderer.send(IPC.folderWatch, sessionId, folder),
  onFolderStatus: (listener) => {
    folderListeners.add(listener);
    return () => {
      folderListeners.delete(listener);
    };
  },
  onTaskSummary: (listener) => {
    summaryListeners.add(listener);
    return () => summaryListeners.delete(listener);
  },
  taskDiscard: (workspaceId, confirmedKey) => ipcRenderer.invoke(IPC.taskDiscard, workspaceId, confirmedKey),
  getTrustStates: () => ipcRenderer.invoke(IPC.trustStates),
  setTrust: (workspaceId, decision) => ipcRenderer.invoke(IPC.trustSet, workspaceId, decision),
  getTrustEntries: () => ipcRenderer.invoke(IPC.trustEntries),
  forgetTrust: (folder) => ipcRenderer.invoke(IPC.trustForget, folder),
  onCliAction: (listener) => {
    cliListeners.add(listener);
    return () => {
      cliListeners.delete(listener);
    };
  },
  cliDone: (id, reply) => ipcRenderer.send(IPC.cliDone, id, reply),
  onTrustChanged: (listener) => {
    trustListeners.add(listener);
    return () => {
      trustListeners.delete(listener);
    };
  },
  onGitStatus: (listener) => {
    gitListeners.add(listener);
    return () => {
      gitListeners.delete(listener);
    };
  },
  onQuitAborted: (listener) => {
    quitListeners.add(listener);
    return () => {
      quitListeners.delete(listener);
    };
  },
  notifyAgent: (notice) => ipcRenderer.invoke(IPC.notifyAgent, notice),
  withdrawNotifications: (tabIds) => ipcRenderer.send(IPC.notifyWithdraw, tabIds ?? null),
  onNotificationActivate: (listener) => {
    activateListeners.add(listener);
    return () => {
      activateListeners.delete(listener);
    };
  },
  testNotification: () => ipcRenderer.invoke(IPC.notifyTest),
  updateStatus: () => ipcRenderer.invoke(IPC.updateStatus),
  onUpdateStatus: (listener) => {
    updateListeners.add(listener);
    return () => {
      updateListeners.delete(listener);
    };
  },
  setUpdatePrefs: (prefs) => ipcRenderer.send(IPC.updatePrefs, prefs),
  checkForUpdates: () => ipcRenderer.invoke(IPC.updateCheckNow),
  restartToUpdate: () => ipcRenderer.invoke(IPC.updateRestart),
  windowFocused: () => windowFocused,
  onWindowFocus: (listener) => {
    focusListeners.add(listener);
    return () => {
      focusListeners.delete(listener);
    };
  },
};

contextBridge.exposeInMainWorld('appApi', api);
