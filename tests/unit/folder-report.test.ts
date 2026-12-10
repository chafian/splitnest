import { describe, expect, it } from 'vitest';
import { FOLDER_TOKEN_VAR, FOLDER_TRACKING_BASH, FOLDER_TRACKING_POWERSHELL, newFolderToken } from '../../src/main/folder-tracking';
import { buildLaunch, ISOLATE_HISTORY_POWERSHELL, SHORT_PROMPT_POWERSHELL } from '../../src/main/shells';
import { applyFolderReport, folderLine, isFolderToken, localFolder, parseFolderReport } from '../../src/shared/folder-report';
import { DEFAULT_SETTINGS } from '../../src/shared/types';
import { validateCreateSessionRequest, validateSettings } from '../../src/shared/validation';

const TOKEN = 'a1'.repeat(16);
const b64 = (s: string | Uint8Array) => Buffer.from(s as string).toString('base64');
const cwd = (folder: string, token = TOKEN) => `cwd;${token};${b64(folder)}`;

describe('folder reports', () => {
  it('reads a folder, an empty one and the start of a command', () => {
    expect(parseFolderReport(cwd("C:\\a b;c\\it's ünï ⚡"), TOKEN, 'windows')).toEqual({ type: 'cwd', path: "C:\\a b;c\\it's ünï ⚡", node: null });
    expect(parseFolderReport(cwd('/home/me/a b;c: "x"'), TOKEN, 'wsl')).toEqual({ type: 'cwd', path: '/home/me/a b;c: "x"', node: null });
    expect(parseFolderReport(cwd(''), TOKEN, 'windows')).toEqual({ type: 'cwd', path: null, node: null });
    expect(parseFolderReport(`run;${TOKEN}`, TOKEN, 'windows')).toEqual({ type: 'run' });
  });

  it('ignores reports without this session’s token, and all of them when tracking is off', () => {
    const other = 'b2'.repeat(16);
    for (const body of [cwd('C:\\x', other), `run;${other}`, cwd('C:\\x', ''), 'run;', 'run', `cwd;${b64('C:\\x')}`]) expect(parseFolderReport(body, TOKEN, 'windows'), body).toBeNull();
    for (const none of [null, '', 'short']) {
      expect(parseFolderReport(cwd('C:\\x', none ?? ''), none, 'windows')).toBeNull();
      expect(parseFolderReport(`run;${none ?? ''}`, none, 'windows')).toBeNull();
    }
  });

  it('ignores broken or oversized reports', () => {
    for (const bad of ['', 'nope', `cwd;${TOKEN}`, `cwd;${TOKEN};***`, `cwd;${TOKEN};QUJ`, `cwd;${TOKEN};${b64('C:\\x')};more`, `run;${TOKEN};more`, `CWD;${TOKEN};${b64('C:\\x')}`]) {
      expect(parseFolderReport(bad, TOKEN, 'windows'), bad).toBeNull();
    }
    // Not UTF-8.
    expect(parseFolderReport(`cwd;${TOKEN};${b64(new Uint8Array([0x43, 0x3a, 0x5c, 0xff]))}`, TOKEN, 'windows')).toBeNull();
    expect(parseFolderReport(cwd('C:\\' + 'x'.repeat(20_000)), TOKEN, 'windows')).toBeNull();
    // Short enough to read, too long for a folder: known not to be one.
    expect(parseFolderReport(cwd('C:\\' + 'x'.repeat(5000)), TOKEN, 'windows')).toEqual({ type: 'cwd', path: null, node: null });
  });

  it('never accepts network, device or relative paths, or hidden characters', () => {
    const windows = ['\\\\server\\share', '//server/share', '\\\\?\\C:\\x', '\\\\.\\pipe\\x', '\\\\wsl$\\Ubuntu', 'C:', 'C:x', 'x', '..', '/home', 'C:\\x:stream', 'C:\\a\nb', 'C:\\a\u001b[31m', 'C:\\a\u202egnp.exe', 'C:\\a\u2066b', 'C:\\a|b', 'HKCU:\\'];
    for (const p of windows) expect(localFolder(p, 'windows'), JSON.stringify(p)).toBeNull();
    for (const p of ['//server/share', 'home', '', 'C:\\x', '\\\\server\\share', '/a\u0007b', '/a\u202eb']) expect(localFolder(p, 'wsl'), JSON.stringify(p)).toBeNull();
    for (const p of ['C:\\', 'd:/code', 'C:\\Program Files (x86)\\a']) expect(localFolder(p, 'windows')).toBe(p);
    for (const p of ['/', '/mnt/c/code']) expect(localFolder(p, 'wsl')).toBe(p);
  });

  it('a folder is current only from a prompt until Enter or a command’s start', () => {
    const run = { type: 'run' } as const;
    const at = (path: string | null) => ({ type: 'cwd', path, node: null }) as const;
    expect(applyFolderReport(null, run)).toBeNull(); // nothing known yet
    const a = applyFolderReport(null, at('C:\\a'));
    expect(a).toEqual({ path: 'C:\\a', current: true, node: null });
    expect(applyFolderReport(a, at('C:\\a'))).toBe(a); // no needless update
    const left = applyFolderReport(a, run);
    expect(left).toEqual({ path: 'C:\\a', current: false, node: null });
    expect(applyFolderReport(left, run)).toBe(left);
    expect(applyFolderReport(left, at(null))).toEqual({ path: null, current: true, node: null });
  });

  it('the tooltip never calls an old folder the current one', () => {
    expect(folderLine(null, 'C:\\start')).toBe('Started in: C:\\start (does not follow later cd commands)');
    expect(folderLine({ path: 'C:\\a', current: true, node: null }, 'C:\\start')).toBe('Folder: C:\\a');
    expect(folderLine({ path: 'C:\\a', current: false, node: null }, 'C:\\start')).toBe('Folder at the last prompt: C:\\a');
    expect(folderLine({ path: null, current: true, node: null }, 'C:\\start')).toBe('Folder: not a local folder');
  });
});

describe('folder tracking: starting shells', () => {
  const base = { executable: 'x.exe', workspaceRoot: 'C:\\code', startIn: 'workspace-root' as const, homeDir: 'C:\\Users\\me' };
  const ps = { ...base, profile: { id: 'windows-powershell', kind: 'windows-powershell' as const, label: 'Windows PowerShell' } };
  const wsl = { ...base, linuxPath: '/mnt/c/code', profile: { id: 'wsl:U', kind: 'wsl' as const, label: 'U', distro: 'U' } };
  const token = newFolderToken();

  it('tokens are random and well formed', () => {
    expect(isFolderToken(token)).toBe(true);
    expect(newFolderToken()).not.toBe(token);
  });

  it('PowerShell: constant text that wraps the prompt last; the token only in the environment', () => {
    const l = buildLaunch({ ...ps, shortPrompt: true, isolateHistory: true, folderToken: token, path: { key: 'Path', value: 'C:\\bin' } });
    expect(l.args).toEqual(['-NoLogo', '-NoExit', '-Command', [ISOLATE_HISTORY_POWERSHELL, SHORT_PROMPT_POWERSHELL, FOLDER_TRACKING_POWERSHELL].join('; ')]);
    expect(l.args.join(' ')).not.toContain(token);
    expect(l.env).toEqual({ [FOLDER_TOKEN_VAR]: token, Path: 'C:\\bin' });
  });

  it('WSL: variables passed one way, together with the short prompt’s', () => {
    const l = buildLaunch({ ...wsl, shortPrompt: true, folderToken: token });
    expect(l.env).toEqual({ PROMPT_DIRTRIM: '1', ...FOLDER_TRACKING_BASH, [FOLDER_TOKEN_VAR]: token, WSLENV: `PROMPT_DIRTRIM/u:PROMPT_COMMAND/u:PS0/u:${FOLDER_TOKEN_VAR}/u` });
    expect(l.args.join(' ')).not.toContain(token);
    expect(FOLDER_TRACKING_BASH.PS0).toBe(`\\e]7717;run;$${FOLDER_TOKEN_VAR}\\a`);
  });

  it('off: exactly as before', () => {
    expect(buildLaunch(ps)).toEqual({ file: 'x.exe', args: ['-NoLogo'], cwd: 'C:\\code', cwdLabel: 'C:\\code' });
    expect(buildLaunch(wsl).env).toBeUndefined();
  });

  it('the setting is on by default; a request can only turn tracking on, not choose the token', () => {
    expect(DEFAULT_SETTINGS.showInfoBar).toBe(true);
    expect(validateSettings({}).showInfoBar).toBe(true);
    expect(validateSettings({ showInfoBar: false }).showInfoBar).toBe(false);
    const ok = { workspaceId: 'w1', paneId: 'p1', profileId: 'windows-powershell', startIn: 'home', cols: 80, rows: 24 };
    expect(validateCreateSessionRequest({ ...ok, trackFolder: true, folderToken: token })).toEqual({ ...ok, shortPrompt: false, trackFolder: true });
    expect(validateCreateSessionRequest({ ...ok, trackFolder: false })).not.toHaveProperty('trackFolder');
    expect(() => validateCreateSessionRequest({ ...ok, trackFolder: 'yes' })).toThrow();
  });
});
