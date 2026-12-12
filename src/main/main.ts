// Electron main process: window lifecycle, security policy, persistence,
// shell discovery and session authorization.
// First: Squirrel's install/update/uninstall launches do their job and exit before anything else runs.
import { INSTALLED_APP_ID, INSTALLED_TOAST_CLSID, updateExePath } from './squirrel';
import { app, autoUpdater, BrowserWindow, clipboard, dialog, Menu, nativeImage, Notification, session, shell, webContents } from 'electron';
import { appendFileSync, copyFileSync, existsSync, mkdirSync } from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { IPC } from '../shared/ipc';
import { PRODUCT } from '../shared/product';
import type { SessionEvent } from '../shared/types';
import { runFile } from './exec';
import { registerIpc, type IpcControl } from './ipc';
import { inTrustedRepository, TrustStore, trustFolderOf } from './trust';
import { FolderStatusService } from './folder-status';
import { createLaunchResolver, isDirectory, ShellCache } from './launch-resolver';
import { createLogger } from './logger';
import { PtyHostClient } from './pty-host-client';
import { runSelfTest } from './self-test';
import { OpenFileWatcher } from './file-watch';
import { AgentMonitor } from './agent-monitor';
import { AgentSessionTracker } from './agent-sessions';
import { AgentUsageService } from './agent-usage';
import { GitStatusService } from './git-status';
import { createWindowsGitRunner, createWslGitRunner } from './git-runner';
import { TaskService } from './task-service';
import { CliBridge } from './cli-bridge';
import { CliServer } from './cli-server';
import { GitSetupService } from './git-setup';
import { TaskSummaries } from './task-summaries';
import { TaskFolderWatcher } from './task-watch';
import { installCommandScripts, type CommandDirs } from './command-scripts';
import { SourceControlService } from './source-control';
import { createPasteService, MAX_PASTE_IMAGE_BYTES, PASTE_MAX_AGE_MS } from './paste';
import { NotificationService, notifyIdPrefix, showAgainOnceRegistered, type NativeNotification } from './notifications';
import { githubFeedUrl, Updater, type AutoUpdaterLike } from './updater';
import type { UpdatePrefs } from '../shared/updates';
import { findPaneOfTab } from '../shared/layout';
import { QuitCoordinator, quitDialogModel, type QuitChoice, type QuitPrompt, type SaveAllResult } from './quit-flow';
import { SessionBroker } from './session-broker';
import { fileExists, findOnPath } from './shells';
import { StateStore } from './state-store';

const startedAt = Date.now() - Math.round(performance.now());
/** Must match --titlebar-height in the renderer's tokens.css. */
const TITLE_BAR_HEIGHT = 40;

app.setName(PRODUCT.name);
// Installed with Squirrel: notifications must carry the App User Model ID and activator CLSID of
// the Start menu entry that squirrel.ts writes, or Windows treats them as another app's (and
// Electron would add a second entry).
if (process.platform === 'win32' && updateExePath(process.execPath)) {
  app.setAppUserModelId(INSTALLED_APP_ID);
  app.setToastActivatorCLSID(INSTALLED_TOAST_CLSID);
}
const userDataArg = process.argv.find((a) => a.startsWith('--tw-user-data='));
if (userDataArg) app.setPath('userData', path.resolve(userDataArg.slice('--tw-user-data='.length)));
const selfTestArg = process.argv.find((a) => a.startsWith('--self-test-output='));

if (!selfTestArg && !app.requestSingleInstanceLock()) {
  app.exit(0);
}

const log = createLogger(path.join(app.getPath('userData'), 'logs', PRODUCT.logFileName), !app.isPackaged);
const stateFile = path.join(app.getPath('userData'), PRODUCT.stateFileName);

// After a rename, copy saved workspaces from the previous app-data folder once.
// The old file is left untouched; nothing is copied if a state file already exists.
if (!userDataArg && !selfTestArg && !existsSync(stateFile)) {
  for (const legacy of PRODUCT.legacyNames) {
    const old = path.join(app.getPath('appData'), legacy, PRODUCT.stateFileName);
    if (!existsSync(old)) continue;
    try {
      mkdirSync(path.dirname(stateFile), { recursive: true });
      copyFileSync(old, stateFile);
      log.info(`copied saved workspaces from previous app name "${legacy}"`);
    } catch (error) {
      log.warn(`could not copy saved workspaces from "${legacy}": ${(error as Error).message}`);
    }
    break;
  }
}
const store = new StateStore(stateFile, log);
// Project trust: Git runs by itself only in folders the user trusts (see trust.ts).
const trust = new TrustStore(path.join(app.getPath('userData'), 'trust.json'));
const trustedWorkspace = (id: string) => {
  const w = store.getWorkspace(id);
  return !!w && trust.trusted(trustFolderOf(w));
};
const shells = new ShellCache({ env: process.env, exists: fileExists, run: runFile });
// Pasted images (see paste.ts). E2E runs use their own folder (development builds only).
const paste = createPasteService({
  dir: (!app.isPackaged && process.env.TW_E2E_PASTE_DIR) || path.join(app.getPath('temp'), PRODUCT.name, 'paste'),
  readImagePng: async () => {
    for (const item of await clipboard.read()) {
      if (!item.types.includes('image/png')) continue;
      const blob = await item.getType('image/png');
      if (blob.size > MAX_PASTE_IMAGE_BYTES) return 'too-large';
      return Buffer.from(await blob.arrayBuffer());
    }
    return null;
  },
  mkdir: async (dir) => {
    await fsp.mkdir(dir, { recursive: true });
  },
  writeFile: (file, data) => fsp.writeFile(file, data, { flag: 'wx' }),
  list: (dir) => fsp.readdir(dir).catch(() => []),
  mtimeMs: (file) => fsp.stat(file).then((s) => s.mtimeMs, () => null),
  remove: (file) => fsp.unlink(file),
  now: () => Date.now(),
  distroOf: async (profileId) => {
    const profile = (await shells.get()).discovery.profiles.find((p) => p.id === profileId);
    return !profile ? null : profile.kind === 'wsl' ? (profile.distro ?? null) : '';
  },
  run: runFile,
  wslExe: path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'wsl.exe'),
  env: process.env,
});
let pasteCleanupTimer: NodeJS.Timeout | null = null;
/** The `splitnest` command's folders once written (sessions started before that go without it). */
let commandDirs: CommandDirs | null = null;

const rendererIndex = path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`);
const devServerUrl = typeof MAIN_WINDOW_VITE_DEV_SERVER_URL === 'string' ? MAIN_WINDOW_VITE_DEV_SERVER_URL : '';

function isTrustedUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (devServerUrl) return parsed.origin === new URL(devServerUrl).origin;
    parsed.hash = '';
    parsed.search = '';
    return parsed.href === pathToFileURL(rendererIndex).href;
  } catch {
    return false;
  }
}

const nodePtyPath = app.isPackaged
  ? path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', 'node-pty')
  : path.join(app.getAppPath(), 'node_modules', 'node-pty');

let mainWindow: BrowserWindow | null = null;

const deliver = (ownerId: number, event: SessionEvent): boolean => {
  const target = webContents.fromId(ownerId);
  if (!target || target.isDestroyed()) return false;
  target.send(IPC.sessionEvent, event);
  return true;
};

// eslint-disable-next-line prefer-const -- assigned after the broker that it calls back into
let broker: SessionBroker;
const host = new PtyHostClient(
  path.join(__dirname, 'pty-host.js'),
  nodePtyPath,
  (event) => broker.handleHostEvent(event),
  (reason) => broker.handleHostExit(reason),
  log,
);
broker = new SessionBroker(
  host,
  createLaunchResolver({
    getWorkspace: (id) => store.getWorkspace(id),
    getShells: () => shells.get(),
    isDirectory,
    exists: fileExists,
    run: runFile,
    env: process.env,
    homeDir: os.homedir(),
    // Automated runs must not write test commands into the user's PowerShell history, nor
    // take its shared lock (they kill shells at the end). Never in packaged builds.
    isolatePowerShellHistory: !app.isPackaged && process.env.TW_E2E === '1',
    commandDirs: () => commandDirs,
  }),
  deliver,
  log,
  { onOutput: (workspaceId) => gitStatus.noteOutput(workspaceId), cliPipe: () => cliServer.pipeName() },
);

// The `splitnest` command's open, split and task (cli-server.ts): checked here, done by the window.
let ipcControl: IpcControl | null = null;
const cliBridge = new CliBridge(() => {
  const win = mainWindow;
  if (!win || win.isDestroyed()) return null;
  return { id: win.webContents.id, send: (action) => win.webContents.send(IPC.cliAction, action) };
});
const cliServer = new CliServer({
  enabled: () => store.state.settings.splitnestCommand,
  caller: (key) => broker.cliCaller(key),
  isDirectory,
  allowFolder: (folder) => ipcControl?.allowRoot(folder),
  perform: (ownerId, action) => cliBridge.perform(ownerId, action),
  focusWindow: () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  },
  log,
});

/** Editor tabs with unsaved changes, as last reported by the renderer. */
let unsavedEditors = 0;

const fileWatcher = new OpenFileWatcher(
  (t) => {
    const contents = webContents.fromId(t.ownerId);
    if (contents && !contents.isDestroyed()) contents.send(IPC.fileChanged, { workspaceId: t.workspaceId, path: t.relativePath });
  },
  { onError: (message) => log.warn(message) },
);

/** Reading the agents' session files: small reads from the start, folder listings, modification times. */
const agentFiles = {
  readText: async (file: string, maxBytes: number): Promise<string | null> => {
    try {
      const handle = await fsp.open(file, 'r');
      try {
        const buf = Buffer.alloc(maxBytes);
        const { bytesRead } = await handle.read(buf, 0, maxBytes, 0);
        return buf.subarray(0, bytesRead).toString('utf8');
      } finally {
        await handle.close();
      }
    } catch {
      return null;
    }
  },
  list: (dir: string): Promise<string[]> => fsp.readdir(dir).catch(() => []),
  mtimeMs: (file: string): Promise<number | null> =>
    fsp.stat(file).then(
      (st) => st.mtimeMs,
      () => null,
    ),
  now: () => Date.now(),
};

// Tokens, context, time and cost of each terminal's agent conversation, from the agents' own files.
const agentUsage = new AgentUsageService({
  list: agentFiles.list,
  readText: agentFiles.readText,
  now: agentFiles.now,
  stat: (file) =>
    fsp.stat(file).then(
      (st) => (st.isFile() ? { size: st.size, ino: Number(st.ino) } : null),
      () => null,
    ),
  read: async (file, position, length) => {
    try {
      const handle = await fsp.open(file, 'r');
      try {
        const buf = Buffer.alloc(length);
        const { bytesRead } = await handle.read(buf, 0, length, position);
        return buf.subarray(0, bytesRead);
      } finally {
        await handle.close();
      }
    } catch {
      return null;
    }
  },
  enabled: () => store.state.settings.showUsage !== false,
  report: (ownerId, sessionId, usage) => {
    const contents = webContents.fromId(ownerId);
    if (contents && !contents.isDestroyed()) contents.send(IPC.sessionUsage, { sessionId, usage });
  },
});

const agentMonitor = new AgentMonitor({
  sessions: () => broker.runningProcesses(),
  report: (ownerId, sessionId, agent) => {
    const contents = webContents.fromId(ownerId);
    if (contents && !contents.isDestroyed()) contents.send(IPC.sessionAgent, { sessionId, agent });
  },
  ports: {
    enabled: () => store.state.settings.showPorts !== false,
    report: (ownerId, sessionId, ports) => {
      const contents = webContents.fromId(ownerId);
      if (contents && !contents.isDestroyed()) contents.send(IPC.sessionPorts, { sessionId, ports });
    },
  },
  powershellPath: path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
  wslPath: path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'wsl.exe'),
  log: (message) => log.warn(message),
  usage: agentUsage,
  resume: {
    tracker: new AgentSessionTracker({
      // Development E2E runs point this at a temporary folder (never in packaged builds).
      home: (!app.isPackaged && process.env.TW_E2E === '1' && process.env.TW_E2E_AGENT_HOME) || os.homedir(),
      ...agentFiles,
    }),
    // WSL: the same files under the distribution's Linux home, read through \\wsl.localhost.
    // Development E2E runs may point it at a temporary folder inside the distribution (Windows form).
    wslTracker: (home) => new AgentSessionTracker({ home: (!app.isPackaged && process.env.TW_E2E === '1' && process.env.TW_E2E_WSL_AGENT_HOME) || home, ...agentFiles }),
    report: (ownerId, sessionId, resume) => {
      const contents = webContents.fromId(ownerId);
      if (contents && !contents.isDestroyed()) contents.send(IPC.sessionResume, { sessionId, resume });
    },
  },
});

// Branch and changed lines per workspace folder (read-only Git; see git-status.ts).
const gitStatus = new GitStatusService({
  run: runFile,
  findGit: () => findOnPath('git.exe', process.env, fileExists),
  workspaces: () => store.state.workspaces,
  enabled: () => store.state.settings.showGitStatus,
  allowed: trustedWorkspace,
  home: os.homedir(),
  publish: (workspaceId, status) => {
    const contents = mainWindow?.webContents;
    if (contents && !contents.isDestroyed()) contents.send(IPC.gitStatus, { workspaceId, status });
  },
  // Task workspaces: their summary follows each check (its own queue; see task-summaries.ts).
  afterCheck: (workspaceId) => {
    taskSummaries.request(workspaceId);
    folderStatus.workspaceChecked(workspaceId);
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.gitChecked, workspaceId);
  },
});
// Agent tasks: a Git worktree and branch per task (see task-service.ts).
const tasks = new TaskService({
  git: createWindowsGitRunner({ run: runFile, findGit: () => findOnPath('git.exe', process.env, fileExists), env: process.env, home: os.homedir() }),
  // Repositories stored inside WSL: that distribution's own Git (Windows Git can't share their worktrees).
  wslGit: (distro, host) => createWslGitRunner({ run: runFile, wslExe: path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'wsl.exe'), distro, host }),
  isDirectory,
});
// "Set up Git here" / "Make a first commit" for New task (see git-setup.ts). Windows folders only.
const gitSetup = new GitSetupService({
  git: createWindowsGitRunner({ run: runFile, findGit: () => findOnPath('git.exe', process.env, fileExists), env: process.env, home: os.homedir() }),
  home: os.homedir(),
  systemFolders: [process.env.SystemRoot, process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramData].filter((f): f is string => !!f),
  exists: async (p) => {
    try {
      await fsp.lstat(p);
      return true;
    } catch {
      return false;
    }
  },
  fileSize: async (p) => {
    try {
      const s = await fsp.lstat(p);
      return s.isFile() || s.isSymbolicLink() ? s.size : null;
    } catch {
      return null;
    }
  },
  writeNewFile: (p, text) => fsp.writeFile(p, text, { encoding: 'utf8', flag: 'wx' }),
  makeNewDir: (p) => fsp.mkdir(p),
  makeTempDir: () => fsp.mkdtemp(path.join(os.tmpdir(), 'splitnest-setup-')),
  remove: (p) => fsp.rm(p, { recursive: true, force: true, maxRetries: 3 }),
});
// The Source Control panel of normal workspaces: the same Gits (see source-control.ts).
const sourceControl = new SourceControlService({
  git: createWindowsGitRunner({ run: runFile, findGit: () => findOnPath('git.exe', process.env, fileExists), env: process.env, home: os.homedir() }),
  wslGit: (distro, host) => createWslGitRunner({ run: runFile, wslExe: path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'wsl.exe'), distro, host }),
});
// Sidebar numbers of agent tasks, computed after each Git status check of a task's workspace.
const taskSummaries = new TaskSummaries({
  summarize: async (task) => {
    if (!trust.trusted(task.repoRoot)) return null;
    const r = await tasks.summary(task);
    return r.ok ? r.summary : null;
  },
  workspaces: () => store.state.workspaces,
  enabled: () => store.state.settings.agentTasks && store.state.settings.showGitStatus,
  publish: (workspaceId, summary) => {
    const contents = mainWindow?.webContents;
    if (contents && !contents.isDestroyed()) contents.send(IPC.taskSummary, { workspaceId, summary });
  },
});
// The folder of the task whose Changes panel is on screen: changes there trigger a Git status check.
const taskWatcher: TaskFolderWatcher = new TaskFolderWatcher({
  changed: (workspaceId) => gitStatus.request(workspaceId),
  // Git runs only while the watched workspace's project is trusted (the watch stops when it isn't).
  ignored: async (folder): Promise<string[]> => {
    const id: string | null = taskWatcher.watching;
    return id && trustedWorkspace(id) ? tasks.ignoredEntries(folder) : [];
  },
});
// The info bar: Git state of the folders that terminals on screen are in (see folder-status.ts).
const folderStatus = new FolderStatusService({
  enabled: () => store.state.settings.showInfoBar && store.state.settings.showGitStatus,
  // Only in a trusted project's repository: the trusted folders, and the workspaces trusted through them (tasks).
  allowed: (root) =>
    inTrustedRepository(
      root,
      [...trust.entries().filter((e) => e.decision === 'trusted').map((e) => e.folder), ...store.state.workspaces.filter((w) => trust.trusted(trustFolderOf(w))).map((w) => w.rootPath)],
      os.homedir(),
    ),
  check: (folder) => gitStatus.checkFolder(folder),
  workspaceRoot: (id) => store.getWorkspace(id)?.rootPath ?? null,
  requestWorkspace: (id) => gitStatus.request(id),
  workspaceStatus: (id) => gitStatus.statusOf(id),
  alive: (s) => broker.running(s.ownerId, s.sessionId) !== null,
  publish: (s, folder, status) => {
    const contents = webContents.fromId(s.ownerId);
    if (contents && !contents.isDestroyed()) contents.send(IPC.folderStatus, { sessionId: s.sessionId, folder, status });
  },
});
// Development-only: E2E checks count Git checks (how often terminal output causes one).
if (!app.isPackaged && process.env.TW_E2E === '1') {
  (globalThis as Record<string, unknown>).__twGitRuns = () => gitStatus.runs;
  (globalThis as Record<string, unknown>).__twSummaryRuns = () => taskSummaries.runs;
  (globalThis as Record<string, unknown>).__twTaskWatches = () => taskWatcher.count;
  (globalThis as Record<string, unknown>).__twFolderWatches = () => folderStatus.count;
}

/** Save-all requests sent to the renderer, waiting for its answer. */
const pendingSaveAll = new Map<number, (result: SaveAllResult) => void>();
let saveAllSeq = 0;

function requestSaveAll(win: BrowserWindow, timeoutMs = 120_000): Promise<SaveAllResult> {
  return new Promise((resolve) => {
    const id = ++saveAllSeq;
    const timer = setTimeout(() => {
      pendingSaveAll.delete(id);
      resolve({ ok: false, failed: unsavedEditors });
    }, timeoutMs);
    pendingSaveAll.set(id, (result) => {
      clearTimeout(timer);
      pendingSaveAll.delete(id);
      resolve(result);
    });
    if (win.isDestroyed()) {
      pendingSaveAll.get(id)?.({ ok: false, failed: unsavedEditors });
      return;
    }
    win.webContents.send(IPC.saveAllRequest, id);
  });
}

const e2eMode = !app.isPackaged && process.env.TW_E2E === '1';

// Automatic updates (updater.ts). Only an installed, packaged Windows build checks; E2E runs can
// stand in a recording updater (TW_E2E_UPDATER=1) to test the notice and Settings without network.
const e2eUpdater = e2eMode && process.env.TW_E2E_UPDATER === '1';
function e2eAutoUpdater(): AutoUpdaterLike {
  const g = globalThis as unknown as { __twUpdater?: { calls: string[]; emit(event: string, error?: string): void } };
  const handlers = new Map<string, ((...a: unknown[]) => void)[]>();
  const rec = { calls: [] as string[], emit: (event: string, error?: string) => (handlers.get(event) ?? []).forEach((h) => h(error === undefined ? undefined : new Error(error))) };
  g.__twUpdater = rec;
  // Also written to a file in the profile, so a test can read it after SplitNest has quit.
  const record = (call: string) => {
    rec.calls.push(call);
    try {
      appendFileSync(path.join(app.getPath('userData'), 'e2e-updater.log'), `${call}\n`);
    } catch {
      /* best effort */
    }
  };
  return {
    setFeedURL: (o) => record(`feed ${o.url}`),
    checkForUpdates: () => record('check'),
    // Squirrel would install and start the new version; here the app just quits.
    quitAndInstall: () => {
      record('quitAndInstall');
      app.quit();
    },
    on: (event: string, listener: (...a: never[]) => void) => handlers.set(event, [...(handlers.get(event) ?? []), listener as (...a: unknown[]) => void]),
  };
}
/** Preferences the page sent this session (they reach the saved settings a moment later). */
let updatePrefsNow: UpdatePrefs | null = null;
const updater = new Updater({
  installed: e2eUpdater || (app.isPackaged && process.platform === 'win32' && updateExePath(process.execPath) !== null),
  version: app.getVersion(),
  feedUrl: githubFeedUrl(__SPLITNEST_UPDATE_REPO__) ?? '',
  autoUpdater: e2eUpdater ? e2eAutoUpdater() : (autoUpdater as unknown as AutoUpdaterLike),
  prefs: () => updatePrefsNow ?? { updateCheck: store.state.settings.updateCheck !== false, updateNoticeSeen: store.state.settings.updateNoticeSeen === true },
  onStatus: (status) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.updateChanged, status);
  },
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (h) => clearTimeout(h as NodeJS.Timeout),
  now: () => Date.now(),
  log: (m) => log.info(m),
});
/** "Restart now" was chosen: once the quit flow has run, install the update instead of just quitting. */
let restartForUpdate = false;

/** Taskbar overlay for "an agent needs you": a small amber dot (drawn here, no image file). */
function needsYouBadge(): Electron.NativeImage {
  const size = 16;
  const px = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2);
      const ring = d <= 7.5 ? 1 : 0; // dark outline for contrast on light taskbars
      const dot = Math.max(0, Math.min(1, 6.5 - d)); // anti-aliased edge
      const i = (y * size + x) * 4;
      const a = Math.max(dot, ring * 0.9);
      // BGRA, premultiplied: amber #f5a524 inside, #1a1a1a outline.
      const [r, g, b] = dot > 0 ? [0xf5, 0xa5, 0x24] : [0x1a, 0x1a, 0x1a];
      px[i] = Math.round(b * a);
      px[i + 1] = Math.round(g * a);
      px[i + 2] = Math.round(r * a);
      px[i + 3] = Math.round(255 * a);
    }
  }
  return nativeImage.createFromBitmap(px, { width: size, height: size });
}

/**
 * Development-only automation (unpackaged, TW_E2E=1): notifications are recorded in
 * `globalThis.__twNotices` instead of shown, so E2E runs never touch Windows' Notification
 * Center or the Start menu entry; `__twNoticeClick(i)` stands in for a click.
 */
function e2eNotification(o: { title: string; body: string; silent: boolean }): NativeNotification {
  const g = globalThis as unknown as { __twNotices?: { title: string; body: string; silent: boolean; shown: boolean; closed: boolean; click(): void }[]; __twNoticeClick?: (i: number) => void };
  const handlers = new Map<string, ((...args: unknown[]) => void)[]>();
  const rec = { ...o, shown: false, closed: false, click: () => (handlers.get('click') ?? []).forEach((h) => h()) };
  (g.__twNotices ??= []).push(rec);
  g.__twNoticeClick ??= (i: number) => g.__twNotices?.[i]?.click();
  return {
    show: () => {
      rec.shown = true;
      (handlers.get('show') ?? []).forEach((h) => h());
    },
    close: () => {
      rec.closed = true;
    },
    on: (event: string, listener: (...args: never[]) => void) => handlers.set(event, [...(handlers.get(event) ?? []), listener as (...args: unknown[]) => void]),
  };
}

// Windows doesn't display the notification that registers SplitNest (see showAgainOnceRegistered).
const windowsNotification = showAgainOnceRegistered({
  create: (o) => new Notification({ title: o.title, body: o.body, silent: o.silent, id: o.id, groupId: o.groupId }),
  // Electron's registration is a Start menu shortcut named after the app.
  registered: () => process.platform !== 'win32' || existsSync(path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', `${app.getName()}.lnk`)),
  now: () => Date.now(),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (h) => clearTimeout(h as NodeJS.Timeout),
});

const notifications = new NotificationService({
  create: (o) => (e2eMode ? e2eNotification(o) : windowsNotification(o)),
  supported: () => e2eMode || Notification.isSupported(),
  window: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
  settings: () => store.state.settings,
  names: (workspaceId, tabId) => {
    const ws = store.getWorkspace(workspaceId);
    const tab = ws ? findPaneOfTab(ws.layout, tabId)?.tabs.find((t) => t.id === tabId) : undefined;
    if (!ws || !tab) return null;
    return { workspace: ws.name, tab: 'name' in tab && typeof tab.name === 'string' ? tab.name : null };
  },
  activate: (target) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.notifyActivate, target);
  },
  badge: (() => {
    let shown = false;
    let image: Electron.NativeImage | null = null;
    return (on: boolean) => {
      if (on === shown || !mainWindow || mainWindow.isDestroyed()) return;
      shown = on;
      image ??= needsYouBadge();
      mainWindow.setOverlayIcon(on ? image : null, on ? 'An agent needs you' : '');
    };
  })(),
  now: () => Date.now(),
  log: (m) => log.warn(m),
  idPrefix: notifyIdPrefix(process.argv.find((a) => a.startsWith('--tw-notify-id='))?.slice('--tw-notify-id='.length)),
});

/** Development-only automation: E2E sets `globalThis.__twQuitAsk` instead of clicking a native dialog. */
function e2eQuitAsk(): ((p: QuitPrompt) => Promise<QuitChoice>) | null {
  if (!e2eMode) return null;
  const g = globalThis as unknown as { __twQuitAsk?: (p: QuitPrompt) => Promise<QuitChoice>; __twQuitPrompts?: QuitPrompt[] };
  if (!g.__twQuitAsk) return null;
  return (p) => {
    (g.__twQuitPrompts ??= []).push(p);
    return g.__twQuitAsk!(p);
  };
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 720,
    minHeight: 460,
    show: false,
    title: PRODUCT.name,
    backgroundColor: '#0c0c0e',
    autoHideMenuBar: true,
    // The app draws its own title bar; Windows still draws the native
    // minimize / maximize / close buttons (with snap layouts) on top of it.
    titleBarStyle: 'hidden',
    // Must match --bg-titlebar (Sidebar surface) in tokens.css.
    // 1 px shorter than the title bar: the overlay (Windows' own minimise/maximise/close buttons) would
    // otherwise cover the title bar's bottom border under the buttons.
    titleBarOverlay: { color: '#111113', symbolColor: '#b4b4be', height: TITLE_BAR_HEIGHT - 1 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      webSecurity: true,
      webviewTag: false,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });
  const ownerId = win.webContents.id;

  win.once('ready-to-show', () => {
    win.show();
    log.info(`window shown ${Date.now() - startedAt} ms after process start`);
  });

  // Sessions belong to a page instance: a reload or renderer crash ends them.
  win.webContents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) {
      broker.closeAllForOwner(ownerId);
      fileWatcher.unwatchOwner(ownerId);
      unsavedEditors = 0;
    }
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    log.error(`renderer gone: ${details.reason}`);
    broker.closeAllForOwner(ownerId);
    fileWatcher.unwatchOwner(ownerId);
  });
  win.webContents.on('destroyed', () => {
    broker.closeAllForOwner(ownerId);
    fileWatcher.unwatchOwner(ownerId);
  });

  if (!app.isPackaged) {
    win.webContents.on('before-input-event', (_event, input) => {
      if (input.type === 'keyDown' && input.key === 'F12') win.webContents.toggleDevTools();
    });
  }

  // Window close and app quit (before-quit closes the window) both go through here.
  const quit = new QuitCoordinator({
    liveSessions: () => broker.liveCount(ownerId),
    unsavedFiles: () => unsavedEditors,
    ask: async (prompt) => {
      const choice = await askQuit(prompt);
      if (choice === 'cancel') restartForUpdate = false;
      return choice;
    },
    saveAll: () => requestSaveAll(win),
    onSaveFailed: (result) => {
      restartForUpdate = false;
      onSaveFailed(result);
    },
    proceed: () => {
      if (!win.isDestroyed()) win.close();
    },
  });
  async function askQuit(prompt: QuitPrompt): Promise<QuitChoice> {
      const test = e2eQuitAsk();
      if (test) return test(prompt);
      const model = quitDialogModel(prompt);
      const { response } = await dialog.showMessageBox(win, {
        type: 'warning',
        title: PRODUCT.name,
        message: model.message,
        detail: model.detail,
        buttons: model.buttons,
        defaultId: model.buttons.length - 1,
        cancelId: model.buttons.length - 1,
        noLink: true,
      });
      return model.choices[response] ?? 'cancel';
  }
  function onSaveFailed(result: SaveAllResult): void {
    // The renderer already shows which file failed and why; the window stays open.
    log.warn(`quit cancelled: ${result.failed} file(s) not saved`);
    if (!win.isDestroyed()) win.webContents.send(IPC.quitAborted, result);
  }
  win.on('focus', () => notifications.windowFocused());
  // The page's own focus signals stay "focused" while the window is minimized or behind another
  // program, so main tells it (agent notifications depend on it).
  const sendFocus = () => {
    if (!win.isDestroyed()) win.webContents.send(IPC.windowFocus, win.isFocused() && win.isVisible() && !win.isMinimized());
  };
  for (const e of ['focus', 'blur', 'minimize', 'restore', 'show', 'hide'] as const) win.on(e as 'focus', sendFocus);
  win.webContents.on('did-finish-load', sendFocus);
  win.on('close', (event) => {
    if (!quit.requestClose()) event.preventDefault();
  });
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
    void shutdown();
  });

  if (devServerUrl) void win.loadURL(devServerUrl);
  else void win.loadFile(rendererIndex, e2eMode ? { search: 'e2e=1' } : undefined);
  return win;
}

let shuttingDown = false;
let readyToQuit = false;
async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info('shutting down');
  // Before the shells end: an agent ending because SplitNest quits must not clear what Resume reopens.
  agentMonitor.stop();
  agentUsage.stop();
  cliServer.stop();
  await broker.shutdown(3000);
  await store.flush();
  host.stop();
  fileWatcher.dispose();
  agentMonitor.stop();
  agentUsage.stop();
  gitStatus.dispose();
  taskSummaries.dispose();
  taskWatcher.dispose();
  folderStatus.dispose();
  notifications.dispose();
  updater.dispose();
  if (pasteCleanupTimer) clearInterval(pasteCleanupTimer);
  await paste.cleanup(0).catch(() => 0);
  readyToQuit = true;
  // "Restart now" on a downloaded update: Squirrel installs it and starts the new version.
  if (restartForUpdate && updater.installAndRestart()) return;
  app.quit();
}

function applySecurityPolicy(): void {
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-navigate', (event, url) => {
      if (!isTrustedUrl(url)) event.preventDefault();
    });
    contents.on('will-redirect', (event, url) => {
      if (!isTrustedUrl(url)) event.preventDefault();
    });
    contents.on('will-attach-webview', (event) => event.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  });
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.on('before-quit', (event) => {
  if (readyToQuit || selfTestArg) return;
  event.preventDefault();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
  else void shutdown();
});

app.on('window-all-closed', () => {
  void shutdown();
});

void app.whenReady().then(async () => {
  log.info(`${PRODUCT.name} ${app.getVersion()} starting (electron ${process.versions.electron}, packaged=${app.isPackaged})`);
  if (selfTestArg) {
    const code = await runSelfTest(selfTestArg.slice('--self-test-output='.length), nodePtyPath, path.join(__dirname, 'pty-host.js'), log);
    app.exit(code);
    return;
  }
  Menu.setApplicationMenu(null);
  applySecurityPolicy();
  ipcControl = registerIpc({
    getWindow: () => mainWindow,
    isTrustedUrl,
    store,
    shells,
    broker,
    log,
    isDirectory,
    setUnsavedEditors: (count) => {
      unsavedEditors = count;
    },
    fileWatcher,
    agentMonitor,
    gitStatus,
    tasks,
    gitSetup,
    cliBridge,
    taskSummaries,
    taskWatcher,
    folderStatus,
    notifications,
    paste,
    sourceControl,
    trust,
    home: os.homedir(),
    updates: {
      status: () => updater.status(),
      setPrefs: (prefs) => {
        updatePrefsNow = prefs;
        updater.evaluate();
      },
      checkNow: () => updater.checkNow(),
      stateLoaded: () => updater.evaluate(),
      restart: () => {
        if (!updater.readyToInstall || !mainWindow || mainWindow.isDestroyed()) return false;
        restartForUpdate = true;
        mainWindow.close(); // the normal quit flow: running shells and unsaved files are asked about
        return true;
      },
    },
    resolveSaveAll: (id, result) => pendingSaveAll.get(id)?.(result),
    appInfo: () => ({
      productName: PRODUCT.name,
      version: app.getVersion(),
      electron: process.versions.electron,
      stateFilePath: store.filePath,
      logFilePath: log.filePath,
      isPackaged: app.isPackaged,
    }),
    // E2E runs record the links instead of opening the browser (development builds only).
    openExternal: e2eMode
      ? async (url) => {
          const g = globalThis as Record<string, unknown>;
          g.__twOpened = [...((g.__twOpened as string[] | undefined) ?? []), url];
        }
      : (url) => shell.openExternal(url),
    e2ePickFolder: !app.isPackaged ? process.env.TW_E2E_PICK_FOLDER : undefined,
    e2eTrustPicked: !app.isPackaged && process.env.TW_E2E_ASK_TRUST !== '1',
  });
  host.start();
  agentMonitor.start();
  await installCommandScripts(path.join(app.getPath('userData'), 'bin'), {
    mkdir: async (dir) => {
      await fsp.mkdir(dir, { recursive: true });
    },
    readText: (file) => fsp.readFile(file, 'utf8').catch(() => null),
    writeText: (file, text) => fsp.writeFile(file, text, 'utf8'),
  }).then(
    (dirs) => {
      commandDirs = dirs;
    },
    (e: unknown) => log.warn(`the splitnest command could not be set up: ${(e as NodeJS.ErrnoException).code ?? 'error'}`),
  );
  await cliServer.start();
  void paste.cleanup(PASTE_MAX_AGE_MS).catch(() => 0);
  pasteCleanupTimer = setInterval(() => void paste.cleanup(PASTE_MAX_AGE_MS).catch(() => 0), 60 * 60 * 1000);
  pasteCleanupTimer.unref();
  void shells.get();
  mainWindow = createWindow();
  // Never makes a request by itself before the first-run notice was acknowledged (updater.ts).
  updater.evaluate();
  // A click on a notification whose object is gone (or that started SplitNest) still brings the window up.
  if (process.platform === 'win32') {
    Notification.handleActivation(() => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    });
  }
});
