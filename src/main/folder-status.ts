// Git state of the folders that terminals on screen are in, for the info bar.
//
// The window says which terminals are on screen and where their shells are (shared/folder-report.ts).
// Main checks the folder again: the session must belong to that window, and the folder must be a
// local one. Git runs there only when the folder's nearest `.git` is the one of a project the user
// trusts (trust.ts inTrustedRepository), looked at again right before each check: any folder a
// terminal goes to could otherwise be checked, not only ones the user opened. The check is the
// sidebar's own (git-status.ts), with its protections, one at a time in the same queue.
// Nothing is logged or saved.
import type { GitStatus } from '../shared/types';
import { gitFolder, type ShellSide } from '../shared/folder-report';

/** Checks of one terminal's folder are at least this far apart (prompts can come quickly). */
export const FOLDER_MIN_GAP_MS = 1000;

export interface WatchedSession {
  sessionId: string;
  ownerId: number;
  workspaceId: string;
  side: ShellSide;
}

export interface FolderStatusDeps {
  enabled(): boolean;
  /** Git may run in this folder (its repository is trusted); asked right before each check. */
  allowed(root: string): Promise<boolean>;
  /** One check, in the same queue as the workspaces' (GitStatusService.checkFolder). */
  check(folder: string): Promise<GitStatus | null>;
  workspaceRoot(workspaceId: string): string | null;
  /** The workspace folder itself: its own check and result are used, not a second one. */
  requestWorkspace(workspaceId: string): void;
  workspaceStatus(workspaceId: string): GitStatus | null;
  /** The session is still running and belongs to that window. */
  alive(session: WatchedSession): boolean;
  /** `folder` is the text the window sent, so it can tell which folder this is for. */
  publish(session: WatchedSession, folder: string, status: GitStatus | null): void;
  now?: () => number;
}

interface Watch {
  session: WatchedSession;
  folder: string;
  /** The folder for Windows Git; null: not one it can check (a folder inside Linux). */
  root: string | null;
  lastRunAt: number;
  running: boolean;
  again: boolean;
  timer: NodeJS.Timeout | null;
}

const key = (folder: string) => folder.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();

export class FolderStatusService {
  private readonly watches = new Map<string, Watch>();
  private readonly now: () => number;

  constructor(private readonly deps: FolderStatusDeps) {
    this.now = deps.now ?? Date.now;
  }

  get count(): number {
    return this.watches.size;
  }

  /** This terminal is on screen in `folder`, or had a new prompt there. Null: no longer on screen. */
  watch(session: WatchedSession, folder: string | null): void {
    if (folder === null) return this.forget(session.sessionId);
    let w = this.watches.get(session.sessionId);
    if (!w) {
      w = { session, folder, root: null, lastRunAt: 0, running: false, again: false, timer: null };
      this.watches.set(session.sessionId, w);
    }
    w.folder = folder;
    w.root = gitFolder(folder, session.side);
    this.request(w);
  }

  /** The sidebar's check of a workspace finished: look again at its terminals on screen. */
  workspaceChecked(workspaceId: string): void {
    for (const w of [...this.watches.values()]) {
      if (w.session.workspaceId !== workspaceId) continue;
      if (this.isWorkspaceRoot(w)) this.publishWorkspace(w);
      else this.request(w);
    }
  }

  /** Trust decisions changed: check every folder on screen again (one no longer trusted shows nothing). */
  recheck(): void {
    for (const w of [...this.watches.values()]) this.request(w);
  }

  dispose(): void {
    for (const id of [...this.watches.keys()]) this.forget(id);
  }

  private forget(sessionId: string): void {
    const w = this.watches.get(sessionId);
    if (w?.timer) clearTimeout(w.timer);
    this.watches.delete(sessionId);
  }

  private isWorkspaceRoot(w: Watch): boolean {
    const root = this.deps.workspaceRoot(w.session.workspaceId);
    return !!root && !!w.root && key(root) === key(w.root);
  }

  private publishWorkspace(w: Watch): void {
    if (!this.deps.alive(w.session)) return this.forget(w.session.sessionId);
    if (this.deps.enabled()) this.deps.publish(w.session, w.folder, this.deps.workspaceStatus(w.session.workspaceId));
  }

  private request(w: Watch): void {
    if (!this.deps.enabled() || !w.root) return;
    if (this.isWorkspaceRoot(w)) {
      // The sidebar keeps it up to date (its checks follow the terminals' output); asked only when
      // it has no result yet, so the bar adds no checks of its own there.
      this.publishWorkspace(w);
      if (!this.deps.workspaceStatus(w.session.workspaceId)) this.deps.requestWorkspace(w.session.workspaceId);
      return;
    }
    if (w.running) {
      w.again = true;
      return;
    }
    if (w.timer) return; // that check will use the newest folder
    const wait = w.lastRunAt > 0 ? w.lastRunAt + FOLDER_MIN_GAP_MS - this.now() : 0;
    if (wait > 0) {
      w.timer = setTimeout(() => {
        w.timer = null;
        if (this.watches.get(w.session.sessionId) === w) this.request(w);
      }, wait);
      return;
    }
    void this.run(w);
  }

  private async run(w: Watch): Promise<void> {
    if (!this.deps.alive(w.session)) return this.forget(w.session.sessionId);
    const { folder, root } = w;
    if (!root) return;
    w.running = true;
    w.again = false;
    w.lastRunAt = this.now();
    const allowed = await this.deps.allowed(root).catch(() => false);
    const status = allowed && this.watches.get(w.session.sessionId) === w ? await this.deps.check(root).catch(() => null) : null;
    w.running = false;
    if (this.watches.get(w.session.sessionId) !== w) return;
    if (!this.deps.alive(w.session)) return this.forget(w.session.sessionId);
    // A result for a folder the shell has left meanwhile is dropped.
    if (this.deps.enabled() && w.folder === folder) this.deps.publish(w.session, folder, status);
    if (w.again) this.request(w);
  }
}
