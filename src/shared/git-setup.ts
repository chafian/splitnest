// "Set up Git here" and "Make a first commit": what an agent task needs (a repository with a commit)
// for a workspace that doesn't have it. Main looks first and shows exactly what it would do; nothing
// changes until the user confirms (src/main/git-setup.ts).

export const GIT_SETUP_LIMITS = {
  /** More files than this to commit: refused (set it up by hand). */
  maxFiles: 5000,
  /** More than this in total: refused. */
  maxTotalBytes: 500 * 1024 * 1024,
  /** A single file larger than this is left out unless the user includes it. */
  largeFileBytes: 10 * 1024 * 1024,
} as const;

/** Folders that are left out (and put in a new .gitignore): dependencies and build output. */
export const SETUP_IGNORED_FOLDERS = ['node_modules', 'dist', 'build', '.venv', '__pycache__'] as const;

export const SETUP_COMMIT_MESSAGE = 'Initial commit';

export type GitSetupMode = 'init' | 'commit';

export interface SetupFile {
  /** Relative to the repository's top folder, `/`-separated (as Git prints it). */
  path: string;
  size: number;
}

export interface LeftOutFile extends SetupFile {
  /** `secret`: its name looks like keys or passwords; `large`: over GIT_SETUP_LIMITS.largeFileBytes. */
  reason: 'secret' | 'large';
}

export interface GitSetupPreview {
  mode: GitSetupMode;
  /** The folder the repository is (or will be) in: the workspace folder, or its repository's top. */
  folder: string;
  /** Committed as shown (files already staged included). */
  files: SetupFile[];
  totalBytes: number;
  /** Left out unless the user ticks them. */
  leftOut: LeftOutFile[];
  /** Folders left out (see SETUP_IGNORED_FOLDERS), `/`-separated with a trailing `/`. */
  leftOutFolders: string[];
  /** The .gitignore written and committed (null: the folder already has one, which is kept). */
  gitignore: string | null;
  /** A repository in the home folder or a drive root that SplitNest doesn't use for folders below it. */
  ignoredRepository: string | null;
  /** Git's name and email for the commit. */
  identity: { name: string; email: string };
  /** What the user saw; the run is refused if the folder changed since. */
  key: string;
}

export type GitSetupErrorCode =
  | 'DISABLED'
  | 'WORKSPACE_NOT_FOUND'
  | 'GIT_NOT_FOUND'
  | 'WSL_FOLDER'
  | 'NETWORK_FOLDER'
  | 'HOME_FOLDER'
  | 'DRIVE_ROOT'
  | 'SYSTEM_FOLDER'
  | 'FOLDER_MISSING'
  | 'TOO_MANY_FILES'
  | 'TOO_LARGE'
  | 'NOTHING_TO_COMMIT'
  | 'NO_IDENTITY'
  | 'NOT_TRUSTED'
  | 'CHANGED'
  | 'TIMEOUT'
  | 'GIT_FAILED';

export interface GitSetupError {
  code: GitSetupErrorCode;
  message: string;
}

/** What the New task button leads to for a workspace. */
export type GitSetupCheck =
  | { kind: 'ready' }
  | { kind: 'untrusted' }
  | { kind: 'refused'; error: GitSetupError }
  | { kind: 'setup'; preview: GitSetupPreview };

export type GitSetupResult = { ok: true } | { ok: false; error: GitSetupError };

export const GIT_SETUP_MESSAGES: Record<GitSetupErrorCode, string> = {
  DISABLED: 'Agent tasks are turned off (Settings › Workspaces).',
  WORKSPACE_NOT_FOUND: 'That workspace no longer exists.',
  GIT_NOT_FOUND: 'Git isn’t installed (or isn’t on PATH). Install Git for Windows, then try again.',
  WSL_FOLDER: 'This folder is inside WSL. SplitNest doesn’t set up Git there yet: run `git init` and make a first commit in a WSL terminal.',
  NETWORK_FOLDER: 'This folder is on a network share. SplitNest doesn’t set up Git there: do it by hand if you want a repository there.',
  HOME_FOLDER: 'This is your home folder. SplitNest doesn’t make a repository of it (every project below it would be in it): open a project folder instead.',
  DRIVE_ROOT: 'This is the top of a drive. SplitNest doesn’t make a repository there: open a project folder instead.',
  SYSTEM_FOLDER: 'This is a Windows or program folder. SplitNest doesn’t make a repository there.',
  FOLDER_MISSING: 'The workspace folder can’t be found.',
  TOO_MANY_FILES: `This folder has more than ${GIT_SETUP_LIMITS.maxFiles} files to commit. Set up Git by hand, so you can choose what goes in.`,
  TOO_LARGE: 'This folder has more than 500 MB to commit. Set up Git by hand, so you can choose what goes in.',
  NOTHING_TO_COMMIT: 'There is nothing to commit here yet. Add a file (for example a README), then try again.',
  NO_IDENTITY: 'Git doesn’t know your name and email yet, which every commit records. Set them in a terminal, then try again:',
  NOT_TRUSTED: 'You haven’t said you trust this project, so SplitNest doesn’t run Git in it.',
  CHANGED: 'Files changed since this was shown. Nothing was committed; look at it again.',
  TIMEOUT: 'Git took too long and was stopped.',
  GIT_FAILED: 'Git couldn’t complete it. Nothing was committed.',
};

/** The two commands NO_IDENTITY asks for. */
export const IDENTITY_COMMANDS = ['git config --global user.name "Your Name"', 'git config --global user.email "you@example.com"'];

/** File names that look like keys, passwords or tokens (matched on the name, case ignored). */
const SECRET_NAMES: RegExp[] = [
  /^\.env$/,
  /^\.env\.(?!example$|sample$|template$|dist$)[^/]+$/,
  /\.(pem|key|pfx|p12|jks|keystore|kdbx|ppk|asc|gpg)$/,
  /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/,
  /^credentials(\.[^/]*)?$/,
  /^secrets?(\.[^/]*)?$/,
  /^\.(npmrc|pypirc|netrc|git-credentials)$/,
  /^_netrc$/,
  /^service[-_]?account.*\.json$/,
];

/** Whether a file's name looks like it holds a secret. */
export function looksSecret(path: string): boolean {
  const name = (path.split('/').pop() ?? '').toLowerCase();
  return SECRET_NAMES.some((r) => r.test(name));
}

/** The .gitignore written when the folder has none: the left-out folders, then left-out files. */
export function setupGitignore(leftOutFiles: readonly string[]): string {
  const lines = ['# Written by SplitNest when it set up Git here. Edit as you like.', '', '# Dependencies and build output', ...SETUP_IGNORED_FOLDERS.map((f) => `${f}/`)];
  if (leftOutFiles.length > 0) {
    lines.push('', '# Left out of the first commit (they look like secrets, or are large)');
    // Anchored at the top, with Git's special characters escaped, so each line means exactly that file.
    for (const f of leftOutFiles) lines.push('/' + f.replace(/([\\*?[\]!#])/g, '\\$1').replace(/^ | $/g, '\\ '));
  }
  return lines.join('\n') + '\n';
}
