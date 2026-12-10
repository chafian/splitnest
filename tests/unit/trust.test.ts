// Project trust (src/main/trust.ts): decisions kept per folder, the first start trusting the
// workspaces already listed, the .git search that never runs Git, and the sidebar's Git status
// running only for trusted workspaces.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RunResult, Runner } from '../../src/main/exec';
import { GitStatusService } from '../../src/main/git-status';
import { folderKey, hasRepositoryMarker, inTrustedRepository, trustFolderOf, TrustStore } from '../../src/main/trust';

const ok = (stdout: string, code = 0): RunResult => ({ code, stdout: Buffer.from(stdout), stderr: Buffer.alloc(0), timedOut: false, notFound: false });
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

/** A store over an in-memory file (undefined: no file; a function: reading fails with it). */
function memoryStore(initial: string | undefined | (() => never)) {
  const disk = { text: typeof initial === 'string' ? initial : undefined, writes: 0 };
  const store = new TrustStore('C:\\data\\trust.json', {
    readFile: async () => {
      if (typeof initial === 'function') initial();
      if (disk.text === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      return disk.text;
    },
    writeFile: async (_f, text) => {
      disk.text = text;
      disk.writes++;
    },
  });
  return { store, disk };
}

describe('folderKey', () => {
  it('ignores letter case, slashes and a trailing separator, but keeps a root', () => {
    expect(folderKey('C:\\Code\\App\\')).toBe('c:\\code\\app');
    expect(folderKey('c:/code/app')).toBe('c:\\code\\app');
    expect(folderKey('C:\\')).toBe('c:\\');
    expect(folderKey('\\\\wsl.localhost\\Ubuntu\\home\\me\\app')).toBe('\\\\wsl.localhost\\ubuntu\\home\\me\\app');
  });

  it('keeps letter case inside a WSL or network share (Linux folders are case-sensitive)', () => {
    expect(folderKey('\\\\WSL.localhost\\Ubuntu\\home\\me\\App\\')).toBe('\\\\wsl.localhost\\ubuntu\\home\\me\\App');
    expect(folderKey('\\\\wsl.localhost\\Ubuntu\\home\\me\\App')).not.toBe(folderKey('\\\\wsl.localhost\\Ubuntu\\home\\me\\app'));
  });

  it('a decision for one WSL folder doesn’t cover another that differs only in letter case', async () => {
    const { store } = memoryStore(JSON.stringify({ version: 1, folders: [] }));
    await store.load(() => []);
    await store.set('\\\\wsl.localhost\\Ubuntu\\home\\me\\app', 'trusted');
    expect(store.trusted('\\\\wsl.localhost\\ubuntu\\home\\me\\app')).toBe(true);
    expect(store.trusted('\\\\wsl.localhost\\Ubuntu\\home\\me\\APP')).toBe(false);
  });
});

describe('TrustStore', () => {
  it('the first start (no file yet) trusts the folders already listed, and writes them', async () => {
    const { store, disk } = memoryStore(undefined);
    await store.load(() => ['C:\\code\\one', 'C:\\code\\two']);
    expect(store.trusted('c:\\CODE\\one\\')).toBe(true);
    expect(store.trusted('C:\\code\\two')).toBe(true);
    expect(store.decision('C:\\code\\three')).toBeUndefined();
    expect(JSON.parse(disk.text!)).toEqual({
      version: 1,
      folders: [
        { folder: 'C:\\code\\one', decision: 'trusted' },
        { folder: 'C:\\code\\two', decision: 'trusted' },
      ],
    });
  });

  it('later starts read the file and never trust the listed folders by themselves', async () => {
    const { store } = memoryStore(JSON.stringify({ version: 1, folders: [{ folder: 'C:\\code\\one', decision: 'restricted' }] }));
    await store.load(() => ['C:\\code\\one', 'C:\\code\\new']);
    expect(store.decision('C:\\code\\one')).toBe('restricted');
    expect(store.decision('C:\\code\\new')).toBeUndefined();
  });

  it('a damaged or unreadable file trusts nothing (the user is asked again)', async () => {
    for (const initial of ['{not json', JSON.stringify({ version: 2, folders: [] }), () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); }]) {
      const { store } = memoryStore(initial as string);
      await store.load(() => ['C:\\code\\one']);
      expect(store.trusted('C:\\code\\one')).toBe(false);
    }
  });

  it('skips entries that are not absolute folders or known decisions', async () => {
    const { store } = memoryStore(
      JSON.stringify({
        version: 1,
        folders: [
          { folder: 'relative\\app', decision: 'trusted' },
          { folder: 'C:\\code\\odd', decision: 'yes' },
          { folder: 'C:\\code\\good', decision: 'trusted' },
          'nonsense',
        ],
      }),
    );
    await store.load(() => []);
    expect(store.entries()).toEqual([{ folder: 'C:\\code\\good', decision: 'trusted' }]);
  });

  it('records, changes and forgets decisions, and saves each change', async () => {
    const { store, disk } = memoryStore(JSON.stringify({ version: 1, folders: [] }));
    await store.load(() => []);
    await store.set('C:\\code\\app', 'trusted');
    await store.set('c:\\CODE\\app', 'restricted');
    expect(store.entries()).toEqual([{ folder: 'c:\\CODE\\app', decision: 'restricted' }]);
    await store.set('C:\\code\\app', null);
    expect(store.decision('C:\\code\\app')).toBeUndefined();
    await store.set('relative', 'trusted');
    expect(store.entries()).toEqual([]);
    expect(disk.writes).toBe(3);
  });

  it('a task follows its repository, not its own folder', () => {
    expect(trustFolderOf({ rootPath: 'C:\\code\\app' })).toBe('C:\\code\\app');
    expect(trustFolderOf({ rootPath: 'C:\\code\\app.worktrees\\fix', task: { repoRoot: 'C:\\code\\app' } })).toBe('C:\\code\\app');
  });
});

describe('hasRepositoryMarker', () => {
  const fs = (paths: string[]) => {
    const asked: string[] = [];
    const set = new Set(paths.map((p) => p.toLowerCase()));
    return { asked, exists: async (p: string) => (asked.push(p), set.has(p.toLowerCase())) };
  };

  it('finds .git in the folder or a parent', async () => {
    expect(await hasRepositoryMarker('C:\\code\\app', '', fs(['C:\\code\\app\\.git']).exists)).toBe(true);
    expect(await hasRepositoryMarker('C:\\code\\app\\src\\ui', '', fs(['C:\\code\\app\\.git']).exists)).toBe(true);
    expect(await hasRepositoryMarker('C:\\code\\app', '', fs([]).exists)).toBe(false);
  });

  it('doesn’t look in the home folder or a drive root from below them (as Git doesn’t here)', async () => {
    const home = 'C:\\Users\\me';
    const f = fs(['C:\\Users\\me\\.git', 'C:\\.git']);
    expect(await hasRepositoryMarker('C:\\Users\\me\\code\\app', home, f.exists)).toBe(false);
    expect(f.asked).toEqual(['C:\\Users\\me\\code\\app\\.git', 'C:\\Users\\me\\code\\.git']);
    expect(await hasRepositoryMarker('D:\\work\\app', home, fs(['D:\\.git']).exists)).toBe(false);
    // The home folder itself, or a drive root itself, as the workspace: looked at.
    expect(await hasRepositoryMarker(home, home, fs(['C:\\Users\\me\\.git']).exists)).toBe(true);
    expect(await hasRepositoryMarker('D:\\', home, fs(['D:\\.git']).exists)).toBe(true);
  });

  it('works on folders inside WSL', async () => {
    const root = '\\\\wsl.localhost\\Ubuntu\\home\\me\\app';
    expect(await hasRepositoryMarker(`${root}\\src`, 'C:\\Users\\me', fs([`${root}\\.git`]).exists)).toBe(true);
  });
});

describe('inTrustedRepository (the info bar: a folder a terminal went to)', () => {
  const home = 'C:\\Users\\me';
  const disk = new Set(['C:\\code\\app\\.git', 'C:\\code\\app\\vendor\\lib\\.git', 'C:\\code\\other\\.git', 'C:\\code\\app.worktrees\\fix\\.git'].map((p) => p.toLowerCase()));
  const exists = async (p: string) => disk.has(p.toLowerCase());
  /** No links: every folder's real path is its own. */
  const same = async (p: string) => p;
  /** Stand-in links: the text before each arrow leads to the folder after it. */
  const linked = (links: Record<string, string>) => async (p: string) => {
    for (const [from, to] of Object.entries(links)) {
      if (p.toLowerCase() === from.toLowerCase() || p.toLowerCase().startsWith(from.toLowerCase() + '\\')) return to + p.slice(from.length);
    }
    return p;
  };

  it('no Git through a junction or link: Git would follow it to another repository', async () => {
    const real = linked({ 'C:\\code\\app\\shortcut': 'C:\\code\\other' });
    expect(await inTrustedRepository('C:\\code\\app\\shortcut', ['C:\\code\\app'], home, exists, real)).toBe(false);
    expect(await inTrustedRepository('C:\\code\\app\\shortcut\\src', ['C:\\code\\app'], home, exists, real)).toBe(false);
    expect(await inTrustedRepository('C:\\code\\app\\src', ['C:\\code\\app'], home, exists, real)).toBe(true);
    // A folder whose real path can't be read: no Git.
    expect(await inTrustedRepository('C:\\code\\app', ['C:\\code\\app'], home, exists, async () => Promise.reject(new Error('gone')))).toBe(false);
  });

  it('with a real junction on disk (temporary folders): Windows’ own real path is used', async () => {
    // Its real path: a temporary folder can be named with a short (8.3) name, as on CI (RUNNER~1).
    const work = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'tw-trust-')));
    try {
      const app = path.join(work, 'app');
      const other = path.join(work, 'other');
      mkdirSync(path.join(app, '.git'), { recursive: true });
      mkdirSync(path.join(other, '.git'), { recursive: true });
      symlinkSync(other, path.join(app, 'shortcut'), 'junction');
      // No home limit here: the temporary folder is inside the user's home.
      expect(await inTrustedRepository(app, [app], '')).toBe(true);
      expect(await inTrustedRepository(path.join(app, 'shortcut'), [app], '')).toBe(false);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('a trusted folder that is itself a link trusts the repository it leads to, not the one around its text', async () => {
    const real = linked({ 'C:\\code\\app\\mirror': 'C:\\code\\other' });
    expect(await inTrustedRepository('C:\\code\\other', ['C:\\code\\app\\mirror'], home, exists, real)).toBe(true);
    expect(await inTrustedRepository('C:\\code\\app', ['C:\\code\\app\\mirror'], home, exists, real)).toBe(false);
  });

  it('a folder anywhere in a trusted repository, also when the trusted folder is a subfolder of it', async () => {
    expect(await inTrustedRepository('C:\\code\\app\\src\\ui', ['C:\\code\\app'], home, exists, same)).toBe(true);
    expect(await inTrustedRepository('C:\\CODE\\app', ['c:\\code\\app\\docs'], home, exists, same)).toBe(true);
    expect(await inTrustedRepository('C:\\code\\app.worktrees\\fix\\src', ['C:\\code\\app.worktrees\\fix'], home, exists, same)).toBe(true);
  });

  it('not another repository: an untrusted one, one nested inside a trusted project, or none at all', async () => {
    expect(await inTrustedRepository('C:\\code\\other', ['C:\\code\\app'], home, exists, same)).toBe(false);
    expect(await inTrustedRepository('C:\\code\\app\\vendor\\lib\\src', ['C:\\code\\app'], home, exists, same)).toBe(false);
    expect(await inTrustedRepository('C:\\code\\plain', ['C:\\code\\app'], home, exists, same)).toBe(false);
    expect(await inTrustedRepository('C:\\code\\app', [], home, exists, same)).toBe(false);
    // A trusted folder that isn't in a repository trusts nothing.
    expect(await inTrustedRepository('C:\\code\\plain', ['C:\\code\\plain'], home, exists, same)).toBe(false);
  });
});

describe('Git status runs only for trusted workspaces', () => {
  it('no Git at all for an undecided or restricted workspace; checks start once it is trusted, and stop when it isn’t', async () => {
    const ran: string[] = [];
    const published: { id: string; status: unknown }[] = [];
    const allowed = new Set<string>(['w1']);
    const run: Runner = async (_file, args) => {
      ran.push(args[args.indexOf('-C') + 1]!);
      if (args.includes('config')) return ok('', 1);
      return ok('# branch.oid abc\0# branch.head main\0');
    };
    const service = new GitStatusService({
      run,
      findGit: async () => 'C:\\Git\\cmd\\git.exe',
      workspaces: () => [
        { id: 'w1', rootPath: 'C:\\one' },
        { id: 'w2', rootPath: 'C:\\two' },
      ],
      enabled: () => true,
      allowed: (id) => allowed.has(id),
      publish: (id, status) => published.push({ id, status }),
      env: {},
    });
    service.sync();
    service.request('w2');
    service.noteOutput('w2');
    await flush();
    await new Promise((r) => setTimeout(r, 50));
    await flush();
    expect(ran.length).toBeGreaterThan(0);
    expect(ran.every((cwd) => cwd === 'C:\\one')).toBe(true);
    expect(published.map((p) => p.id)).toEqual(['w1']);

    allowed.add('w2');
    service.sync();
    await flush();
    await new Promise((r) => setTimeout(r, 50));
    await flush();
    expect(ran).toContain('C:\\two');

    allowed.delete('w1');
    const before = ran.length;
    service.sync();
    service.request('w1');
    await flush();
    expect(published.at(-1)).toEqual({ id: 'w1', status: null });
    expect(ran.slice(before)).not.toContain('C:\\one');
    service.dispose();
  });
});
