import type { AgentResume } from './agent-resume';
import type { AgentUsage } from './agent-usage';
import type { AgentId } from './agents';
import type { UpdatePrefs, UpdateStatus } from './updates';
import type { BranchOutcome, TaskSummary, TaskChanges, TaskDiff, TaskFinishCheck, TaskMergeResult, TaskPreview, TaskProgress, TaskRecord, TaskResult, TaskUpdateResult } from './tasks';
import type { AgentNotice, NoticeDelivery, NoticeTarget } from './notifications';
import type { ScDiscardPreview, ScPushTarget, ScResult, ScStatus } from './source-control';
import type {
  AppInfo,
  CreateSessionRequest,
  CreateSessionResult,
  FileChangedEvent,
  GitStatus,
  ListDirectoryResult,
  ReadFileResult,
  StatFileResult,
  WriteFileRequest,
  WriteFileResult,
  LoadStateResult,
  PersistedState,
  Result,
  SessionEvent,
  ShellDiscovery,
  PasteResult,
} from './types';
import type { TrustDecision, TrustEntry, TrustState } from './trust';
import type { GitSetupCheck, GitSetupResult } from './git-setup';
import type { CliAction, CliReply } from './cli';

/** IPC channel names. Each one has a single, specific purpose. */
export const IPC = {
  loadState: 'tw:state:load',
  saveState: 'tw:state:save',
  pickFolder: 'tw:dialog:pick-folder',
  checkFolder: 'tw:folder:check',
  listShells: 'tw:shells:list',
  createSession: 'tw:session:create',
  closeSession: 'tw:session:close',
  sessionInput: 'tw:session:input',
  sessionResize: 'tw:session:resize',
  sessionAck: 'tw:session:ack',
  sessionEvent: 'tw:session:event',
  clipboardRead: 'tw:clipboard:read',
  clipboardWrite: 'tw:clipboard:write',
  pasteImage: 'tw:paste:image',
  pasteFiles: 'tw:paste:files',
  openExternal: 'tw:app:open-external',
  appInfo: 'tw:app:info',
  revealStateFile: 'tw:app:reveal-state-file',
  listDirectory: 'tw:fs:list-directory',
  revealPath: 'tw:fs:reveal-path',
  readFile: 'tw:fs:read-file',
  statFile: 'tw:fs:stat-file',
  writeFile: 'tw:fs:write-file',
  unsavedEditors: 'tw:editor:unsaved',
  watchFile: 'tw:fs:watch-file',
  fileChanged: 'tw:fs:file-changed',
  saveAllRequest: 'tw:app:save-all-request',
  saveAllResult: 'tw:app:save-all-result',
  quitAborted: 'tw:app:quit-aborted',
  sessionAgent: 'tw:session:agent',
  sessionPorts: 'tw:session:ports',
  sessionResume: 'tw:session:resume',
  sessionUsage: 'tw:session:usage',
  agentPoke: 'tw:session:agent-poke',
  windowTheme: 'tw:window:theme',
  gitRefresh: 'tw:git:refresh',
  gitStatuses: 'tw:git:statuses',
  gitStatus: 'tw:git:status',
  trustStates: 'tw:trust:states',
  trustSet: 'tw:trust:set',
  trustEntries: 'tw:trust:entries',
  trustForget: 'tw:trust:forget',
  trustChanged: 'tw:trust:changed',
  cliAction: 'tw:cli:action',
  cliDone: 'tw:cli:done',
  notifyAgent: 'tw:notify:agent',
  notifyWithdraw: 'tw:notify:withdraw',
  notifyActivate: 'tw:notify:activate',
  notifyTest: 'tw:notify:test',
  updateStatus: 'tw:update:status',
  updateChanged: 'tw:update:changed',
  updatePrefs: 'tw:update:prefs',
  updateCheckNow: 'tw:update:check',
  updateRestart: 'tw:update:restart',
  windowFocus: 'tw:window:focus',
  taskPreview: 'tw:task:preview',
  taskCreate: 'tw:task:create',
  taskSetupCheck: 'tw:task:setup-check',
  taskSetupRun: 'tw:task:setup-run',
  taskProgress: 'tw:task:progress',
  taskChanges: 'tw:task:changes',
  scStatus: 'tw:sc:status',
  scDiff: 'tw:sc:diff',
  scStage: 'tw:sc:stage',
  scUnstage: 'tw:sc:unstage',
  scDiscardPreview: 'tw:sc:discard-preview',
  scDiscard: 'tw:sc:discard',
  scCommit: 'tw:sc:commit',
  scPushTarget: 'tw:sc:push-target',
  scPush: 'tw:sc:push',
  scPull: 'tw:sc:pull',
  gitChecked: 'tw:git:checked',
  taskDiff: 'tw:task:diff',
  taskFinishCheck: 'tw:task:finish-check',
  taskCommit: 'tw:task:commit',
  taskMerge: 'tw:task:merge',
  taskUpdate: 'tw:task:update',
  taskRemove: 'tw:task:remove',
  taskDiscard: 'tw:task:discard',
  taskSummaries: 'tw:task:summaries',
  taskWatch: 'tw:task:watch',
  taskSummary: 'tw:task:summary',
  folderWatch: 'tw:folder:watch',
  folderStatus: 'tw:folder:status',
} as const;

export interface PickFolderResult {
  path: string;
  suggestedName: string;
}

/** The complete API the renderer can use, exposed as `window.appApi`. */
export interface AppApi {
  /** Windows build number (e.g. 26300), or 0 if unknown. xterm needs it to treat rows as ConPTY does. */
  readonly windowsBuild: number;
  loadState(): Promise<LoadStateResult>;
  saveState(state: PersistedState): Promise<Result<object>>;
  pickFolder(): Promise<PickFolderResult | null>;
  checkFolder(workspaceId: string): Promise<{ exists: boolean }>;
  listShells(refresh?: boolean): Promise<ShellDiscovery>;
  createSession(request: CreateSessionRequest): Promise<CreateSessionResult>;
  closeSession(sessionId: string): Promise<void>;
  writeSession(sessionId: string, data: string): void;
  resizeSession(sessionId: string, cols: number, rows: number): void;
  ackSession(sessionId: string, chars: number): void;
  onSessionEvent(listener: (event: SessionEvent) => void): () => void;
  readClipboard(): Promise<string>;
  writeClipboard(text: string): Promise<void>;
  /** Saves the clipboard's image as a PNG and returns its path as typed in that shell profile. */
  pasteImage(profileId: string): Promise<PasteResult>;
  /** Paths of dropped or pasted files as typed in that shell profile (Linux paths in WSL). */
  pasteFiles(profileId: string, paths: string[]): Promise<PasteResult>;
  /** The file system path of a dropped or pasted File, '' when it has none (a clipboard bitmap). */
  pathForFile(file: File): string;
  openExternal(url: string): Promise<boolean>;
  getAppInfo(): Promise<AppInfo>;
  revealStateFile(): Promise<void>;
  /** Lists a folder inside a workspace (`relativePath` uses `/`, '' = workspace root). */
  listDirectory(workspaceId: string, relativePath: string): Promise<ListDirectoryResult>;
  /** Shows a file or folder inside a workspace in Windows File Explorer. */
  revealPath(workspaceId: string, relativePath: string): Promise<boolean>;
  /** Reads an existing text file inside a workspace for the editor. */
  readFile(workspaceId: string, relativePath: string): Promise<ReadFileResult>;
  statFile(workspaceId: string, relativePath: string): Promise<StatFileResult>;
  /** Saves an existing file inside a workspace (explicit user save only). */
  writeFile(request: WriteFileRequest): Promise<WriteFileResult>;
  /** Tells main how many editor tabs have unsaved changes (for the quit confirmation). */
  setUnsavedEditors(count: number): void;
  /** Starts (`true`) or stops watching an open file for changes made outside the editor. */
  watchFile(workspaceId: string, relativePath: string, on: boolean): void;
  onFileChanged(listener: (event: FileChangedEvent) => void): () => void;
  /**
   * Main asks the page to save every dirty editor before quitting; the
   * handler's result is sent back. Only one handler is kept.
   */
  onSaveAllRequest(handler: () => Promise<{ ok: boolean; failed: number }>): void;
  /** Quitting was stopped because saving failed. */
  onQuitAborted(listener: (result: { ok: boolean; failed: number }) => void): () => void;
  /** Main detected (or lost) an AI agent CLI among a session's processes (PowerShell sessions only). */
  onSessionAgent(listener: (event: { sessionId: string; agent: AgentId | null }) => void): () => void;
  /** The localhost ports a terminal's programs listen on changed (sorted). */
  onSessionPorts(listener: (event: { sessionId: string; ports: number[] }) => void): () => void;
  /** The conversation the agent in a session runs (null: the agent exited), for resuming after a restart. */
  onSessionResume(listener: (event: { sessionId: string; resume: AgentResume | null }) => void): () => void;
  /** Tokens, context, time and cost of the agent conversation in a session (null: none to show). Validate before use. */
  onSessionUsage(listener: (event: { sessionId: string; usage: AgentUsage | null }) => void): () => void;
  /** Something changed in a session (e.g. its title); main looks for agent processes sooner. */
  pokeAgentScan(sessionId: string): void;
  /** Appearance: window background and title bar (native caption buttons) colours, `#rrggbb`. */
  setWindowTheme(colors: { background: string; titleBar: string; symbol: string }): void;
  /** The user is looking at this workspace (selected it, came back to the window): check Git now. */
  refreshGit(workspaceId: string): void;
  /** Git state of every workspace checked so far (workspaces without one are absent). */
  getGitStatuses(): Promise<Record<string, GitStatus>>;
  /** A workspace's Git state changed; `status` is null when it is not (or no longer) shown. */
  onGitStatus(listener: (event: { workspaceId: string; status: GitStatus | null }) => void): () => void;
  /** Project trust of every workspace: trusted, restricted, ask (undecided, with a repository) or none. */
  getTrustStates(): Promise<Record<string, TrustState>>;
  /** Records the user's answer for a workspace's project (null: forget it, so it is asked again). */
  setTrust(workspaceId: string, decision: TrustDecision | null): Promise<boolean>;
  /** Every recorded decision (Settings). */
  getTrustEntries(): Promise<TrustEntry[]>;
  /** Forgets the decision for this folder (Settings). */
  forgetTrust(folder: string): Promise<boolean>;
  /** A decision changed: ask for the states again. */
  onTrustChanged(listener: () => void): () => void;
  /** A `splitnest` command request from a terminal (open, split, task), checked by main. */
  onCliAction(listener: (action: CliAction) => void): () => void;
  /** The answer to a `splitnest` request, shown in the terminal that asked. */
  cliDone(id: string, reply: CliReply): void;
  /**
   * An agent event for a tab the user is not looking at, while SplitNest is in the background.
   * Main writes the notification text itself (see shared/notifications.ts); `in-app` means the
   * window is focused after all (or Windows notifications are off), so the page shows its notice.
   */
  notifyAgent(notice: AgentNotice): Promise<NoticeDelivery>;
  /** The user has seen these tabs (or their agents moved on): remove their notifications. No ids = all. */
  withdrawNotifications(tabIds?: string[]): void;
  /** A notification was clicked: show this tab (or Settings › Notifications for the test notification). */
  onNotificationActivate(listener: (target: NoticeTarget) => void): () => void;
  /** Settings › Notifications: sends a test Windows notification; resolves with what Windows reported. */
  testNotification(): Promise<{ ok: boolean; detail: string }>;
  /**
   * The window is in front and not minimized (main's view). The page's own `document.hasFocus()`
   * stays true while the window is minimized or another program is in front, so it can't be used.
   */
  windowFocused(): boolean;
  onWindowFocus(listener: (focused: boolean) => void): () => void;
  /** Automatic updates (installed app): the current state. */
  updateStatus(): Promise<UpdateStatus>;
  onUpdateStatus(listener: (status: UpdateStatus) => void): () => void;
  /** The page's update preferences (also saved in settings); main applies them at once. */
  setUpdatePrefs(prefs: UpdatePrefs): void;
  /** Settings › About "Check now": the user's explicit request. */
  checkForUpdates(): Promise<UpdateStatus>;
  /** "Restart now" for a downloaded update: runs the normal quit flow, then installs and restarts. */
  restartToUpdate(): Promise<boolean>;
  /** Agent tasks: what a task created from this workspace with this name would be (nothing is created). */
  previewTask(workspaceId: string, name: string): Promise<TaskResult<{ preview: TaskPreview }>>;
  /**
   * Creates the task's Git worktree and branch from this workspace. The page then adds the task's
   * workspace with this record; main accepts a saved task only if it created it.
   */
  createTask(workspaceId: string, name: string): Promise<TaskResult<{ task: TaskRecord }>>;
  /** New task on a workspace without a usable repository: why, and what "Set up Git here" would commit (nothing changes). */
  taskSetupCheck(workspaceId: string): Promise<GitSetupCheck>;
  /** Sets up what taskSetupCheck showed (its key); `include`: left-out files the user ticked. */
  taskSetupRun(workspaceId: string, key: string, include: string[]): Promise<GitSetupResult>;
  /** A task workspace's branch against its base branch (read-only Git). */
  taskProgress(workspaceId: string): Promise<TaskResult<{ progress: TaskProgress }>>;
  /** Review: the files a task changed against where it left its base branch (read-only Git). */
  taskChanges(workspaceId: string): Promise<TaskResult<{ changes: TaskChanges }>>;
  /** Source Control of a workspace's repository (main/source-control.ts). Paths as listed by scStatus. */
  scStatus(workspaceId: string): Promise<ScResult<{ status: ScStatus }>>;
  scDiff(workspaceId: string, path: string, staged: boolean): Promise<ScResult<{ diff: TaskDiff }>>;
  scStage(workspaceId: string, paths: string[] | 'all'): Promise<ScResult<{ status: ScStatus }>>;
  scUnstage(workspaceId: string, paths: string[] | 'all'): Promise<ScResult<{ status: ScStatus }>>;
  scDiscardPreview(workspaceId: string, path: string): Promise<ScResult<{ preview: ScDiscardPreview }>>;
  scDiscard(workspaceId: string, path: string, key: string): Promise<ScResult<{ status: ScStatus }>>;
  scCommit(workspaceId: string, message: string, all: boolean): Promise<ScResult<{ commit: string; status: ScStatus }>>;
  scPushTarget(workspaceId: string): Promise<ScResult<{ target: ScPushTarget }>>;
  scPush(workspaceId: string, setUpstream?: ScPushTarget): Promise<ScResult<{ status: ScStatus }>>;
  scPull(workspaceId: string): Promise<ScResult<{ status: ScStatus }>>;
  /** A Git status check of this workspace finished (the Source Control panel reads again). */
  onGitChecked(listener: (workspaceId: string) => void): () => void;
  /** Review: one of those files' diff (`path` as listed by taskChanges; anything else is refused). */
  taskDiff(workspaceId: string, path: string): Promise<TaskResult<{ diff: TaskDiff }>>;
  /** Finish: what merging and cleaning up would involve (read-only Git, plus main's count of running terminals). */
  taskFinishCheck(workspaceId: string): Promise<TaskResult<{ check: TaskFinishCheck }>>;
  /** Finish: stage everything in the task folder and commit it with this message. */
  taskCommit(workspaceId: string, message: string): Promise<TaskResult<{ commit: string }>>;
  /** Finish: merge the task branch into its base branch (undone at once if it stops with conflicts). */
  taskMerge(workspaceId: string): Promise<TaskResult<{ result: TaskMergeResult }>>;
  /** Finish: bring the base branch's newer commits into the task folder (conflicts stay there). */
  taskUpdate(workspaceId: string): Promise<TaskResult<{ result: TaskUpdateResult }>>;
  /** Finish: delete the task folder (refused with uncommitted files) and, if asked, its branch once merged. */
  taskRemove(workspaceId: string, deleteBranch: boolean): Promise<TaskResult<{ branch: BranchOutcome }>>;
  /** Finish: delete the task folder and branch whatever they contain; `confirmedKey` is the check's discardKey the user confirmed. */
  /**
   * Watch this task's folder while its Changes panel is on screen (null: stop). Changes there trigger
   * a Git status check (and so a new summary); Windows folders only.
   */
  watchTask(workspaceId: string | null): void;
  /**
   * The info bar: this terminal is on screen with its shell in `folder` (null: no longer shown).
   * Its Git state arrives through onFolderStatus (only in a trusted project's repository).
   */
  watchFolder(sessionId: string, folder: string | null): void;
  /** Git state of a watched terminal's folder; `folder` is the one it was asked for (null status: none to show). */
  onFolderStatus(listener: (event: { sessionId: string; folder: string; status: GitStatus | null }) => void): () => void;
  /** Every task's summary computed so far (sidebar rows); later changes arrive through onTaskSummary. */
  getTaskSummaries(): Promise<Record<string, TaskSummary>>;
  /** A task's summary changed (null: none to show). Follows the Git status checks of its workspace. */
  onTaskSummary(listener: (event: { workspaceId: string; summary: TaskSummary | null }) => void): () => void;
  taskDiscard(workspaceId: string, confirmedKey: string): Promise<TaskResult<{ branch: 'deleted' | 'kept' | 'missing' }>>;
}
