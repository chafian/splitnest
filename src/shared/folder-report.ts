// Folder reports from SplitNest's own shells (the shell side is in main/folder-tracking.ts):
//   OSC 7717 ; cwd ; <token> ; <base64 of the folder, UTF-8> [; <Node version>]
//                                                  at each prompt ('' : not a folder)
//   OSC 7717 ; run ; <token>                                   a command is starting
// A private code with a random token per session, so a remote host's output over SSH or a printed
// file can't name a folder. A local program could still learn the token, so a folder is only ever
// text to show: it is checked here, never run, logged or saved, and network paths are refused
// (just opening one can send the user's Windows sign-in to that server).

export const FOLDER_OSC = 7717;
/** 128 random bits in hex. */
const TOKEN = /^[0-9a-f]{32}$/;
const MAX_FOLDER = 4096;
/** Base64 of the longest folder (up to 3 bytes per UTF-16 unit, 4 characters per 3 bytes). */
const MAX_BASE64 = MAX_FOLDER * 4;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const NODE_VERSION = /^[0-9]{1,3}[.][0-9]{1,4}[.][0-9]{1,4}$/;
/** Control characters, and the invisible ones that reorder text (a folder could look like another). */
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028-\u202e\u2066-\u2069]/;

export const isFolderToken = (v: unknown): v is string => typeof v === 'string' && TOKEN.test(v);

export type ShellSide = 'windows' | 'wsl';

export type FolderReport =
  /** The shell's folder; null when it isn't one SplitNest can show (the registry, a network path). */
  { type: 'cwd'; path: string | null; node: string | null } | { type: 'run' };

/** A folder on this computer: `C:\…` from PowerShell, `/…` from WSL. Anything else is null. */
export function localFolder(path: string, side: ShellSide): string | null {
  if (!path || path.length > MAX_FOLDER || UNSAFE.test(path)) return null;
  if (side === 'wsl') return path.startsWith('/') && !path.startsWith('//') ? path : null;
  // A drive path with no further `:` (an alternate data stream) and none of Windows' forbidden
  // characters. Network (\\server), device (\\.\) and \\?\ paths have no drive letter in front.
  return /^[A-Za-z]:[\\/][^:*?"<>|]*$/.test(path) ? path : null;
}

/**
 * The same folder as Windows Git sees it, or null when it can't: WSL's `/mnt/c/code` is `C:\\code`;
 * other Linux folders live inside the distribution.
 */
export function gitFolder(path: string, side: ShellSide): string | null {
  const local = localFolder(path, side);
  if (local === null || side === 'windows') return local;
  const m = /^[/]mnt[/]([a-z])(?:[/](.*))?$/.exec(local);
  if (!m || m[2]?.includes(String.fromCharCode(92))) return null;
  return localFolder(m[1]!.toUpperCase() + ':/' + (m[2] ?? ''), 'windows');
}

/** A report with this session's token, or null for anything else (ignored). */
export function parseFolderReport(body: string, token: string | null, side: ShellSide): FolderReport | null {
  if (!isFolderToken(token) || body.length > MAX_BASE64 + 64) return null;
  if (body === `run;${token}`) return { type: 'run' };
  const start = `cwd;${token};`;
  if (!body.startsWith(start)) return null;
  const [encoded = '', node = null, ...more] = body.slice(start.length).split(';');
  if (!BASE64.test(encoded) || (node !== null && !NODE_VERSION.test(node)) || more.length > 0) return null;
  try {
    const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
    const path = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    return { type: 'cwd', path: localFolder(path, side), node };
  } catch {
    return null;
  }
}

/** Where a terminal's shell is, as far as its reports say. */
export interface ShellFolder {
  /** Null: somewhere that isn't a local folder. */
  path: string | null;
  /** False from Enter or a command's start until the next prompt: it may have changed. */
  current: boolean;
  /** The Node version `node` starts there (PowerShell, in a Node project), or null. */
  node: string | null;
}

/** The tab tooltip's line. A folder is called the shell's folder only while it is known to be. */
export function folderLine(folder: ShellFolder | null, startedIn: string): string {
  if (!folder) return `Started in: ${startedIn} (does not follow later cd commands)`;
  const at = folder.path ?? 'not a local folder';
  return folder.current ? `Folder: ${at}` : `Folder at the last prompt: ${at}`;
}

export function applyFolderReport(folder: ShellFolder | null, report: FolderReport): ShellFolder | null {
  if (report.type === 'cwd') {
    const { path, node } = report;
    return folder?.current && folder.path === path && folder.node === node ? folder : { path, current: true, node };
  }
  return folder?.current ? { ...folder, current: false } : folder;
}
