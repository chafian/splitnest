// Project trust: SplitNest runs Git by itself (sidebar status, Source Control, agent tasks) only in
// folders the user said they trust. A repository's own settings can make Git start programs, so a
// project from someone else (a downloaded ZIP with its .git folder) must not get Git run on it just
// because it was opened. Terminals, files and the editor work either way: what the user runs in a
// terminal is their own choice.
//
// Decisions are kept per folder in trust.json next to the state file, owned by main: the page asks
// main to change one, and never saves them itself. A folder with no decision is "undecided": no Git
// runs there, and the page asks when the folder (or a parent) has a .git entry. Finding that entry
// never runs Git: it only looks at the file system, with the same limits Git's own search has here
// (it doesn't go up into the user's home folder or a drive root).
//
// When trust.json doesn't exist yet (the first start of a version with this feature), the folders
// of the workspaces already in the list are trusted: Git has already run in them.
import { lstat, mkdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { TrustDecision, TrustEntry } from '../shared/trust';

export type { TrustDecision, TrustEntry, TrustState } from '../shared/trust';

/** The folder a workspace's trust is decided for: an agent task follows its repository. */
export function trustFolderOf(w: { rootPath: string; task?: { repoRoot: string } }): string {
  return w.task ? w.task.repoRoot : w.rootPath;
}

const MAX_ENTRIES = 2000;

/** The folder as a key: Windows form, no trailing separator (except a root), letter case ignored. */
export function folderKey(p: string): string {
  let n = path.win32.normalize(p.replace(/\//g, '\\'));
  while (n.length > 3 && n.endsWith('\\') && path.win32.parse(n).root !== n) n = n.slice(0, -1);
  // Windows drives ignore letter case; a network or WSL share ignores it only in its server and share
  // names (\\wsl.localhost\Ubuntu): the folders inside can be case-sensitive (Linux), so they keep it.
  const root = path.win32.parse(n).root;
  if (!root.startsWith('\\\\')) return n.toLowerCase();
  return root.toLowerCase() + n.slice(root.length);
}

interface TrustFile {
  version: 1;
  folders: TrustEntry[];
}

function parseTrustFile(raw: unknown): TrustEntry[] | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<TrustFile>;
  if (r.version !== 1 || !Array.isArray(r.folders)) return null;
  const out: TrustEntry[] = [];
  for (const e of r.folders.slice(0, MAX_ENTRIES)) {
    if (!e || typeof e !== 'object') continue;
    const { folder, decision } = e as Partial<TrustEntry>;
    if (typeof folder !== 'string' || folder.length === 0 || folder.length > 4096 || !path.win32.isAbsolute(folder)) continue;
    if (decision !== 'trusted' && decision !== 'restricted') continue;
    out.push({ folder, decision });
  }
  return out;
}

export interface TrustStoreDeps {
  readFile?: (file: string) => Promise<string>;
  writeFile?: (file: string, text: string) => Promise<void>;
}

export class TrustStore {
  private readonly folders = new Map<string, TrustEntry>();
  private loaded = false;
  private saving: Promise<void> = Promise.resolve();

  constructor(
    private readonly file: string,
    private readonly deps: TrustStoreDeps = {},
  ) {}

  /**
   * Reads trust.json once. Missing: the given folders (the workspaces already in the list) are
   * trusted and the file is written. Unreadable or damaged: nothing is trusted (the user is asked
   * again), and the file is replaced at the next change.
   */
  async load(existingFolders: () => string[]): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    let text: string | null = null;
    try {
      text = await (this.deps.readFile ?? ((f) => readFile(f, 'utf8')))(this.file);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return;
    }
    if (text === null) {
      for (const f of existingFolders()) this.put(f, 'trusted');
      await this.save();
      return;
    }
    let raw: unknown = null;
    try {
      raw = JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch {
      return;
    }
    for (const e of parseTrustFile(raw) ?? []) this.put(e.folder, e.decision);
  }

  /** The decision for exactly this folder (undefined: none). */
  decision(folder: string): TrustDecision | undefined {
    return this.folders.get(folderKey(folder))?.decision;
  }

  trusted(folder: string): boolean {
    return this.decision(folder) === 'trusted';
  }

  /** Every decision, in the order they were made. */
  entries(): TrustEntry[] {
    return [...this.folders.values()];
  }

  /** Records a decision (null: forget it, so the user is asked again). */
  async set(folder: string, decision: TrustDecision | null): Promise<void> {
    if (!path.win32.isAbsolute(folder)) return;
    if (decision === null) this.folders.delete(folderKey(folder));
    else this.put(folder, decision);
    await this.save();
  }

  private put(folder: string, decision: TrustDecision): void {
    const key = folderKey(folder);
    this.folders.delete(key);
    this.folders.set(key, { folder, decision });
    while (this.folders.size > MAX_ENTRIES) this.folders.delete(this.folders.keys().next().value!);
  }

  /** Writes the file (one write at a time, through a temporary file). */
  private save(): Promise<void> {
    const text = JSON.stringify({ version: 1, folders: this.entries() } satisfies TrustFile, null, 2) + '\n';
    const write =
      this.deps.writeFile ??
      (async (f: string, t: string) => {
        await mkdir(path.dirname(f), { recursive: true });
        const tmp = `${f}.tmp`;
        await writeFile(tmp, t, 'utf8');
        await rename(tmp, f);
      });
    this.saving = this.saving.then(() => write(this.file, text)).catch(() => undefined);
    return this.saving;
  }
}

/**
 * Whether Git could find a repository for this folder: a .git entry (folder or file) in it or in a
 * parent, without going up into the user's home folder or a drive root (as GIT_CEILING_DIRECTORIES
 * does for SplitNest's checks). Only looks at the file system; never runs Git.
 */
export async function hasRepositoryMarker(folder: string, home: string, exists: (p: string) => Promise<boolean> = defaultExists): Promise<boolean> {
  return (await repositoryMarkerFolder(folder, home, exists)) !== null;
}

/** The folder whose `.git` (folder or file) is the nearest one at or above `folder`, searched as above; null: none. */
export async function repositoryMarkerFolder(folder: string, home: string, exists: (p: string) => Promise<boolean> = defaultExists): Promise<string | null> {
  const stop = home ? folderKey(home) : '';
  let dir = path.win32.normalize(folder);
  for (let i = 0; i < 64; i++) {
    if (await exists(path.win32.join(dir, '.git'))) return dir;
    const parent = path.win32.dirname(dir);
    if (parent === dir || path.win32.dirname(parent) === parent || folderKey(parent) === stop) return null;
    dir = parent;
  }
  return null;
}

/**
 * Whether Git may run in `folder`, a folder a terminal went to (the info bar): only when its nearest
 * `.git` is the one of a trusted folder. A repository inside a trusted project (a clone in a
 * subfolder, an unpacked download with its own `.git`) is a different one, and isn't trusted by that.
 *
 * The search above reads the folder's text, while Git first follows junctions and links: through a
 * junction inside a trusted project, Git would find the repository at its target. So a folder whose
 * real path (links followed) isn't its own text gets no Git, and each trusted folder's repository is
 * found from its real path.
 */
export async function inTrustedRepository(
  folder: string,
  trustedFolders: readonly string[],
  home: string,
  exists: (p: string) => Promise<boolean> = defaultExists,
  realPath: (p: string) => Promise<string> = defaultRealPath,
): Promise<boolean> {
  const real = await realPath(folder).catch(() => null);
  if (real === null || folderKey(real) !== folderKey(folder)) return false;
  const marker = await repositoryMarkerFolder(folder, home, exists);
  if (marker === null) return false;
  for (const t of trustedFolders) {
    const trustedReal = await realPath(t).catch(() => null);
    const own = trustedReal === null ? null : await repositoryMarkerFolder(trustedReal, home, exists);
    if (own !== null && folderKey(own) === folderKey(marker)) return true;
  }
  return false;
}

/** Links and junctions followed, by Windows itself (fs/promises' realpath is the native one). */
async function defaultRealPath(p: string): Promise<string> {
  return realpath(p);
}

async function defaultExists(p: string): Promise<boolean> {
  try {
    await lstat(p);
    return true;
  } catch {
    return false;
  }
}
