// The info bar's Git checks: which folders, when, only in trusted repositories, and in the sidebar's queue.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FOLDER_MIN_GAP_MS, FolderStatusService, type WatchedSession } from '../../src/main/folder-status';
import { GitStatusService } from '../../src/main/git-status';
import { applyFolderReport, gitFolder, parseFolderReport } from '../../src/shared/folder-report';
import type { GitStatus } from '../../src/shared/types';
import { shortFolder } from '../../src/renderer/features/terminal/info-bar';

const status = (branch: string): GitStatus => ({ branch, detached: null, initial: false, upstream: null, ahead: 0, behind: 0, changedFiles: 0, untracked: 0, changesNotChecked: false, added: 0, removed: 0 });

describe('folders Windows Git can check', () => {
  it('maps WSL drive folders, and nothing inside Linux, on the network or unusual', () => {
    expect(gitFolder('C:\\code', 'windows')).toBe('C:\\code');
    expect(gitFolder('/mnt/c/code/my app', 'wsl')).toBe('C:/code/my app');
    expect(gitFolder('/mnt/d', 'wsl')).toBe('D:/');
    for (const p of ['/home/me/app', '/', '/mnt', '/mnt/cc/x', '/mnt/C/x', '/mnt/wsl/x', '//server/x', '/mnt/c/a:b', '/mnt/c/a\\..\\b', '/mnt/c/a?']) expect(gitFolder(p, 'wsl'), p).toBeNull();
    for (const p of ['\\\\server\\share', '/mnt/c/code', 'code']) expect(gitFolder(p, 'windows'), p).toBeNull();
  });
});

describe('the Node version in a folder report', () => {
  const token = 'c3'.repeat(16);
  const body = (more: string) => `cwd;${token};${Buffer.from('C:\\a').toString('base64')}${more}`;

  it('only a plain version is accepted', () => {
    expect(parseFolderReport(body(';26.13.1'), token, 'windows')).toEqual({ type: 'cwd', path: 'C:\\a', node: '26.13.1' });
    expect(parseFolderReport(body(''), token, 'windows')).toMatchObject({ node: null });
    for (const bad of [';', ';v26.13.1', ';26.13', ';26.13.1-nightly', ';26.13.1;x', ';1.2.3.4', ';99999.1.1', ';<b>']) expect(parseFolderReport(body(bad), token, 'windows'), bad).toBeNull();
  });

  it('a new version at the same folder is shown', () => {
    const a = applyFolderReport(null, { type: 'cwd', path: 'C:\\a', node: '20.19.5' });
    expect(applyFolderReport(a, { type: 'cwd', path: 'C:\\a', node: '26.13.1' })).toEqual({ path: 'C:\\a', current: true, node: '26.13.1' });
  });
});

describe('when folders are checked', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const session = (sessionId: string, over: Partial<WatchedSession> = {}): WatchedSession => ({ sessionId, ownerId: 1, workspaceId: 'w1', side: 'windows', ...over });
  const setup = () => {
    const state: { enabled: boolean; alive: boolean; allowed: boolean; workspace: GitStatus | null } = { enabled: true, alive: true, allowed: true, workspace: status('workspace') };
    const asked: string[] = [];
    const checks: { folder: string; done(s: GitStatus | null): void }[] = [];
    const published: [string, string, string | null][] = [];
    const requested: string[] = [];
    const service = new FolderStatusService({
      enabled: () => state.enabled,
      allowed: async (root) => (asked.push(root), state.allowed),
      check: (folder) => new Promise((done) => checks.push({ folder, done })),
      workspaceRoot: (id) => (id === 'w1' ? 'C:\\Work' : null),
      requestWorkspace: (id) => requested.push(id),
      workspaceStatus: () => state.workspace,
      alive: () => state.alive,
      publish: (s, folder, st) => published.push([s.sessionId, folder, st?.branch ?? null]),
    });
    const finish = async (i: number, s: GitStatus | null) => {
      checks[i]!.done(s);
      await vi.advanceTimersByTimeAsync(0);
    };
    return { state, asked, checks, published, requested, service, finish };
  };

  it('checks at most once a second per terminal, with the newest folder, and drops a result for a folder it left', async () => {
    const t = setup();
    const s = session('s1');
    t.service.watch(s, 'C:\\a');
    await vi.advanceTimersByTimeAsync(0);
    expect(t.checks.map((c) => c.folder)).toEqual(['C:\\a']);
    t.service.watch(s, 'C:\\b');
    t.service.watch(s, 'C:\\c');
    await t.finish(0, status('a'));
    expect(t.published).toEqual([]);
    expect(t.checks).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(FOLDER_MIN_GAP_MS);
    expect(t.checks.map((c) => c.folder)).toEqual(['C:\\a', 'C:\\c']);
    await t.finish(1, status('c'));
    expect(t.published).toEqual([['s1', 'C:\\c', 'c']]);
  });

  it('the workspace folder uses the sidebar’s own check, asking for one only when it has no result', () => {
    const t = setup();
    t.service.watch(session('s1'), 'c:/work/');
    expect(t.checks).toHaveLength(0);
    expect(t.requested).toEqual([]);
    expect(t.published).toEqual([['s1', 'c:/work/', 'workspace']]);
    t.service.workspaceChecked('w1');
    t.service.workspaceChecked('other');
    expect(t.published).toHaveLength(2);
    expect(t.requested).toEqual([]); // no endless loop of checks
    t.state.workspace = null;
    t.service.watch(session('s1'), 'c:/work');
    expect(t.requested).toEqual(['w1']);
  });

  it('not for terminals off screen, ended ones, Linux-only folders, or with the setting off', async () => {
    const t = setup();
    t.service.watch(session('wsl', { side: 'wsl' }), '/home/me');
    expect(t.checks).toHaveLength(0);
    t.service.watch(session('s1'), 'C:\\a');
    await vi.advanceTimersByTimeAsync(0);
    t.service.watch(session('s1'), null);
    await t.finish(0, status('a'));
    expect(t.published).toEqual([]);
    t.state.enabled = false;
    t.service.watch(session('s2'), 'C:\\a');
    await vi.advanceTimersByTimeAsync(0);
    expect(t.checks).toHaveLength(1);
    t.state.enabled = true;
    t.state.alive = false;
    t.service.watch(session('s3'), 'C:\\a');
    await vi.advanceTimersByTimeAsync(0);
    expect(t.checks).toHaveLength(1);
    t.service.workspaceChecked('w1');
    expect(t.published).toEqual([]);
    t.service.dispose();
    expect(t.service.count).toBe(0);
    await vi.advanceTimersByTimeAsync(5000);
    expect(t.checks).toHaveLength(1);
  });

  it('no Git in a folder whose repository isn’t trusted (asked right before each check); a trust change checks again', async () => {
    const t = setup();
    t.state.allowed = false;
    t.service.watch(session('s1'), 'C:\\zip\\download');
    await vi.advanceTimersByTimeAsync(0);
    expect(t.asked).toEqual(['C:\\zip\\download']);
    expect(t.checks).toHaveLength(0);
    expect(t.published).toEqual([['s1', 'C:\\zip\\download', null]]);
    // Trusted now: shown on the next check.
    t.state.allowed = true;
    t.service.recheck();
    await vi.advanceTimersByTimeAsync(FOLDER_MIN_GAP_MS);
    expect(t.checks.map((c) => c.folder)).toEqual(['C:\\zip\\download']);
    await t.finish(0, status('main'));
    expect(t.published.at(-1)).toEqual(['s1', 'C:\\zip\\download', 'main']);
    // No longer trusted: the bar's Git item goes away, and Git doesn't run.
    t.state.allowed = false;
    t.service.recheck();
    await vi.advanceTimersByTimeAsync(FOLDER_MIN_GAP_MS);
    expect(t.checks).toHaveLength(1);
    expect(t.published.at(-1)).toEqual(['s1', 'C:\\zip\\download', null]);
  });
});

describe('one Git check at a time, workspaces first', () => {
  it('shares the workspaces’ queue and its protections, and ends waiting checks when disposed', async () => {
    const calls: { dir: string; allow: string | undefined }[] = [];
    let running = 0;
    let most = 0;
    const service = new GitStatusService({
      run: async (_git, args, options) => {
        running++;
        most = Math.max(most, running);
        await new Promise((r) => setTimeout(r, 5));
        running--;
        if (args.includes('config')) calls.push({ dir: args[args.indexOf('-C') + 1]!, allow: options.env?.GIT_ALLOW_PROTOCOL });
        return { code: 128, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), timedOut: false } as never;
      },
      findGit: async () => 'git.exe',
      workspaces: () => [{ id: 'w1', rootPath: 'C:\\w1' }],
      enabled: () => true,
      publish: () => undefined,
      env: {},
    });
    // The first one starts at once; of the two that then wait, the workspace goes first.
    const first = service.checkFolder('C:\\first');
    const folder = service.checkFolder('C:\\f');
    service.request('w1');
    expect(await first).toBeNull();
    expect(await folder).toBeNull();
    expect(await service.checkFolder('\\\\wsl$\\U\\x')).toBeNull();
    expect(calls.map((c) => c.dir)).toEqual(['C:\\first', 'C:\\w1', 'C:\\f']);
    for (const c of calls) expect(c.allow).toMatch(/^splitnest-off-/); // no transport, as for workspaces
    expect(most).toBe(1);
    const waiting = [service.checkFolder('C:\\x'), service.checkFolder('C:\\y')];
    service.dispose();
    expect(await Promise.all(waiting)).toEqual([null, null]);
  });
});

describe('the info bar’s folder text', () => {
  it('a long folder shows its last three parts; short ones and roots in full', () => {
    expect(shortFolder(String.raw`C:\Users\me\code\shop\src`)).toBe(String.raw`…\code\shop\src`);
    expect(shortFolder(String.raw`C:\code\shop`)).toBe(String.raw`C:\code\shop`);
    expect(shortFolder('C:\\')).toBe('C:\\');
    expect(shortFolder('/home/me/code/shop')).toBe('…/me/code/shop');
    expect(shortFolder('/mnt/c')).toBe('/mnt/c');
  });
});
