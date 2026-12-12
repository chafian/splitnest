// "Set up Git here" and "Make a first commit" (agent tasks need a repository with a commit).
//
// check() only looks: which files the first commit would contain, which are left out (names that
// look like secrets, large files, dependency and build folders), the .gitignore it would write, and
// Git's name and email. run() does it only if the folder still looks exactly like that (the same
// key), with the files listed and nothing else: `git init` (a new repository only), the .gitignore
// (only when there is none), `git add` of exactly those paths, and `git commit`. No remote is added
// and nothing is pushed. Hooks and the user's own Git settings apply as for a commit typed in a
// terminal.
//
// Refused: folders inside WSL or on a network share, the home folder, a drive's top folder, Windows
// and program folders, and folders with too much to commit. A repository that is already there must
// be trusted (Git reads its settings); the folder of a new one is trusted once it is made.
// The listing uses Git itself (so .gitignore and the user's global excludes count as they will for
// `git add`); for a folder without a repository, with a temporary empty repository outside it.
import { createHash } from 'node:crypto';
import path from 'node:path';
import {
  GIT_SETUP_LIMITS,
  GIT_SETUP_MESSAGES,
  looksSecret,
  SETUP_COMMIT_MESSAGE,
  SETUP_IGNORED_FOLDERS,
  setupGitignore,
  type GitSetupCheck,
  type GitSetupErrorCode,
  type GitSetupMode,
  type GitSetupPreview,
  type GitSetupResult,
  type LeftOutFile,
  type SetupFile,
} from '../shared/git-setup';
import type { GitResult, GitRunner } from './git-runner';
import { isWslRoot } from './git-status';
import { folderKey, repositoryMarkerFolder } from './trust';

export interface GitSetupDeps {
  /** Windows' Git (folders inside WSL are refused). */
  git: GitRunner;
  home: string;
  /** Windows and program folders (SystemRoot, Program Files, ProgramData). */
  systemFolders: string[];
  exists(p: string): Promise<boolean>;
  /** A file's size (not following links); null: gone or not a file. */
  fileSize(p: string): Promise<number | null>;
  /** Writes a new file; fails if it exists. */
  writeNewFile(p: string, text: string): Promise<void>;
  /** Makes a new empty folder; fails if anything is already there. */
  makeNewDir(p: string): Promise<void>;
  /** A new empty folder outside the workspace (for the temporary repository), and its removal. */
  makeTempDir(): Promise<string>;
  /** Deletes a file, or a folder with everything in it. */
  remove(p: string): Promise<void>;
}

const fail = (code: GitSetupErrorCode) => ({ ok: false as const, error: { code, message: GIT_SETUP_MESSAGES[code] } });
const refused = (code: GitSetupErrorCode): GitSetupCheck => ({ kind: 'refused', error: fail(code).error });
const gitProblem = (r: GitResult | null): GitSetupErrorCode => (r === null ? 'GIT_NOT_FOUND' : r.timedOut ? 'TIMEOUT' : 'GIT_FAILED');
const split0 = (s: string) => s.split('\0').filter((x) => x.length > 0);
const excludes = SETUP_IGNORED_FOLDERS.map((f) => `--exclude=${f}/`);

/** Why Git can't be set up in this folder (null: it can), from its path alone. */
export function setupLocationProblem(folder: string, home: string, systemFolders: readonly string[]): GitSetupErrorCode | null {
  if (isWslRoot(folder)) return 'WSL_FOLDER';
  if (folder.startsWith('\\\\') || folder.startsWith('//')) return 'NETWORK_FOLDER';
  if (!/^[A-Za-z]:[\\/]/.test(folder)) return 'FOLDER_MISSING';
  const key = folderKey(folder);
  if (home && key === folderKey(home)) return 'HOME_FOLDER';
  if (/^[a-z]:\\$/.test(key)) return 'DRIVE_ROOT';
  for (const s of systemFolders) {
    const k = folderKey(s);
    if (s && (key === k || key.startsWith(k + '\\'))) return 'SYSTEM_FOLDER';
  }
  return null;
}

export class GitSetupService {
  constructor(private readonly deps: GitSetupDeps) {}

  /** What the New task button leads to: ready, trust first, refused, or a setup to confirm. */
  async check(root: string, trusted: boolean): Promise<GitSetupCheck> {
    const r = await this.inspect(root, trusted);
    return 'preview' in r ? { kind: 'setup', preview: r.preview } : r.check;
  }

  /** Sets up what check() showed with this key; `include` names left-out files the user ticked. */
  async run(root: string, trusted: boolean, key: unknown, include: unknown): Promise<GitSetupResult> {
    if (typeof key !== 'string' || !Array.isArray(include) || include.length > GIT_SETUP_LIMITS.maxFiles || !include.every((p) => typeof p === 'string')) return fail('CHANGED');
    const r = await this.inspect(root, trusted);
    if (!('preview' in r)) {
      if (r.check.kind === 'refused') return { ok: false, error: r.check.error };
      return fail(r.check.kind === 'untrusted' ? 'NOT_TRUSTED' : 'CHANGED');
    }
    const p = r.preview;
    if (p.key !== key) return fail('CHANGED');
    const ticked = new Set(include as string[]);
    if ([...ticked].some((f) => !p.leftOut.some((l) => l.path === f))) return fail('CHANGED');
    const git = this.deps.git;
    const folder = p.folder;

    let created = false;
    let wroteIgnore = false;
    let added: string[] = [];
    const undo = async () => {
      // Only what this run made: a new repository (with everything staged in it), else what it
      // staged, and the .gitignore it wrote.
      if (created) await this.deps.remove(path.win32.join(folder, '.git')).catch(() => undefined);
      else if (added.length > 0) {
        await git.run(folder, ['--literal-pathspecs', 'rm', '-q', '--cached', '--ignore-unmatch', '--pathspec-from-file=-', '--pathspec-file-nul'], { input: added.join('\0') + '\0' });
      }
      if (wroteIgnore) await this.deps.remove(path.win32.join(folder, '.gitignore')).catch(() => undefined);
    };
    if (p.mode === 'init') {
      // Claim .git first: if a repository (with its own hooks or settings) appeared since the check,
      // this fails instead of `git init` quietly reusing it, and add and commit running its hooks.
      try {
        await this.deps.makeNewDir(path.win32.join(folder, '.git'));
      } catch {
        return fail('CHANGED');
      }
      created = true;
      const init = await git.run(folder, ['init', '-q']);
      if (init === null || init.code !== 0) {
        await undo();
        return fail(gitProblem(init));
      }
    }
    if (p.gitignore !== null) {
      const text = setupGitignore(p.leftOut.filter((l) => !ticked.has(l.path)).map((l) => l.path));
      try {
        await this.deps.writeNewFile(path.win32.join(folder, '.gitignore'), text);
        wroteIgnore = true;
      } catch {
        await undo();
        return fail('CHANGED');
      }
    }
    const paths = [...r.untracked, ...ticked, ...(wroteIgnore ? ['.gitignore'] : [])];
    if (paths.length > 0) {
      added = paths;
      const add = await git.run(folder, ['--literal-pathspecs', 'add', '--pathspec-from-file=-', '--pathspec-file-nul'], { input: paths.join('\0') + '\0' });
      if (add === null || add.code !== 0) {
        await undo();
        return fail(add && !add.timedOut ? 'CHANGED' : gitProblem(add));
      }
    }
    const commit = await git.run(folder, ['commit', '-q', '-m', SETUP_COMMIT_MESSAGE], { timeoutMs: 120_000 });
    if (commit === null || commit.code !== 0) {
      await undo();
      return fail(gitProblem(commit));
    }
    return { ok: true };
  }

  private async inspect(root: string, trusted: boolean): Promise<{ check: GitSetupCheck } | { preview: GitSetupPreview; untracked: string[] }> {
    const { home } = this.deps;
    // The home folder or a drive's top without its own repository: refused before any search above it.
    const place = setupLocationProblem(root, home, this.deps.systemFolders);
    if ((place === 'HOME_FOLDER' || place === 'DRIVE_ROOT') && !(await this.deps.exists(path.win32.join(root, '.git')))) return { check: refused(place) };
    const marker = await repositoryMarkerFolder(root, home, this.deps.exists).catch(() => null);
    // A repository inside WSL: tasks work there as before (the task dialog explains anything else).
    if (isWslRoot(root)) return { check: marker ? (trusted ? { kind: 'ready' } : { kind: 'untrusted' }) : refused('WSL_FOLDER') };
    let mode: GitSetupMode;
    let folder: string;
    let ignoredRepository: string | null = null;
    if (marker) {
      if (!trusted) return { check: { kind: 'untrusted' } };
      const head = await this.deps.git.run(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
      if (head === null) return { check: refused('GIT_NOT_FOUND') };
      if (head.code === 0) return { check: { kind: 'ready' } };
      const top = await this.deps.git.run(root, ['rev-parse', '--show-toplevel']);
      // Not a usable repository (bare, broken): the task dialog says what Git says.
      if (top === null || top.code !== 0 || !top.stdout.trim()) return { check: { kind: 'ready' } };
      mode = 'commit';
      folder = this.deps.git.toWindows(top.stdout.trim());
    } else {
      mode = 'init';
      folder = path.win32.normalize(root);
      ignoredRepository = await this.repositoryAbove(folder);
    }
    const where = setupLocationProblem(folder, home, this.deps.systemFolders);
    if (where) return { check: refused(where) };
    if (!(await this.deps.exists(folder))) return { check: refused('FOLDER_MISSING') };

    const identity = await this.identity(folder);
    if ('code' in identity) return { check: refused(identity.code) };

    let temp: string | null = null;
    try {
      let gitArgs: string[] = [];
      if (mode === 'init') {
        temp = await this.deps.makeTempDir();
        const bare = await this.deps.git.run(temp, ['init', '-q', '--bare', temp]);
        if (bare === null || bare.code !== 0) return { check: refused(gitProblem(bare)) };
        gitArgs = ['--git-dir', temp, '--work-tree', folder];
      }
      const listed = await this.deps.git.run(folder, [...gitArgs, 'ls-files', '-z', '--others', '--exclude-standard', ...excludes]);
      if (listed === null || listed.code !== 0) return { check: refused(gitProblem(listed)) };
      if (listed.overflow) return { check: refused('TOO_MANY_FILES') };
      const untrackedAll = split0(listed.stdout);
      let staged: string[] = [];
      if (mode === 'commit') {
        const cached = await this.deps.git.run(folder, ['ls-files', '-z', '--cached']);
        if (cached === null || cached.code !== 0) return { check: refused(gitProblem(cached)) };
        if (cached.overflow) return { check: refused('TOO_MANY_FILES') };
        staged = split0(cached.stdout);
      }
      if (untrackedAll.length + staged.length > GIT_SETUP_LIMITS.maxFiles) return { check: refused('TOO_MANY_FILES') };
      const dirs = await this.deps.git.run(folder, [...gitArgs, 'ls-files', '-z', '--others', '--ignored', '--directory', ...excludes]);
      const leftOutFolders = dirs && dirs.code === 0 && !dirs.overflow ? split0(dirs.stdout).filter((d) => d.endsWith('/')).slice(0, 200) : [];

      const files: SetupFile[] = [];
      const leftOut: LeftOutFile[] = [];
      const untracked: string[] = [];
      let totalBytes = 0;
      for (const f of staged) {
        const size = (await this.deps.fileSize(path.win32.join(folder, f.replace(/\//g, '\\')))) ?? 0;
        files.push({ path: f, size });
        totalBytes += size;
      }
      for (const f of untrackedAll) {
        const size = await this.deps.fileSize(path.win32.join(folder, f.replace(/\//g, '\\')));
        if (size === null) continue;
        if (looksSecret(f)) leftOut.push({ path: f, size, reason: 'secret' });
        else if (size > GIT_SETUP_LIMITS.largeFileBytes) leftOut.push({ path: f, size, reason: 'large' });
        else {
          files.push({ path: f, size });
          untracked.push(f);
          totalBytes += size;
        }
      }
      if (totalBytes > GIT_SETUP_LIMITS.maxTotalBytes) return { check: refused('TOO_LARGE') };
      const hasIgnore = await this.deps.exists(path.win32.join(folder, '.gitignore'));
      const gitignore = hasIgnore ? null : setupGitignore(leftOut.map((l) => l.path));
      if (files.length === 0 && gitignore === null && leftOut.length === 0) return { check: refused('NOTHING_TO_COMMIT') };
      files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      const key = createHash('sha256')
        .update(JSON.stringify({ mode, folder: folderKey(folder), files, leftOut, staged, hasIgnore, identity }))
        .digest('hex');
      return { preview: { mode, folder, files, totalBytes, leftOut, leftOutFolders, gitignore, ignoredRepository, identity, key }, untracked };
    } finally {
      if (temp) await this.deps.remove(temp).catch(() => undefined);
    }
  }

  /** Git's user.name and user.email as a commit in this folder would use them. */
  private async identity(folder: string): Promise<{ name: string; email: string } | { code: GitSetupErrorCode }> {
    const name = await this.deps.git.run(folder, ['config', '--get', 'user.name']);
    const email = await this.deps.git.run(folder, ['config', '--get', 'user.email']);
    if (name === null || email === null) return { code: 'GIT_NOT_FOUND' };
    const n = name.code === 0 ? name.stdout.trim() : '';
    const e = email.code === 0 ? email.stdout.trim() : '';
    return n && e ? { name: n, email: e } : { code: 'NO_IDENTITY' };
  }

  /** A repository in the home folder or the drive's top folder above `folder`, which SplitNest ignores for it. */
  private async repositoryAbove(folder: string): Promise<string | null> {
    const key = folderKey(folder);
    const home = this.deps.home;
    if (home && key.startsWith(folderKey(home) + '\\') && (await this.deps.exists(path.win32.join(home, '.git')))) return home;
    const drive = path.win32.parse(folder).root;
    if (drive && (await this.deps.exists(path.win32.join(drive, '.git')))) return drive;
    return null;
  }
}
