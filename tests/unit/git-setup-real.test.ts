// "Set up Git here" against real Git in temporary folders (skipped when git.exe is not on PATH).
// Git's global settings come from a temporary file, never the user's own, and the home folder is a
// temporary one.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { runFile } from '../../src/main/exec';
import { createWindowsGitRunner } from '../../src/main/git-runner';
import { GitSetupService } from '../../src/main/git-setup';
import { fileExists, findOnPath } from '../../src/main/shells';
import type { GitSetupPreview } from '../../src/shared/git-setup';

const git = await findOnPath('git.exe', process.env, fileExists);
const work = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'tw-setup-')));
// The home folder for these tests: the search for a repository stops there, as it does at the real
// one (which may itself hold a repository above the temporary folder).
const home = work;
afterAll(() => rmSync(work, { recursive: true, force: true, maxRetries: 5 }));

/** A Git whose global settings are this file (name, email, no signing). */
function settings(text: string): string {
  const file = path.join(work, `gitconfig-${Math.random().toString(36).slice(2)}`);
  writeFileSync(file, text);
  return file;
}
const IDENTITY = '[user]\n\tname = Test\n\temail = test@example.invalid\n[commit]\n\tgpgsign = false\n[core]\n\tautocrlf = false\n';

function service(globalConfig = settings(IDENTITY), homeFolder = home, makeNewDir = (p: string) => fsp.mkdir(p)) {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: globalConfig, GIT_CONFIG_NOSYSTEM: '1' };
  return new GitSetupService({
    git: createWindowsGitRunner({ run: runFile, findGit: async () => git, env, home: homeFolder }),
    home: homeFolder,
    systemFolders: [],
    exists: async (p) => fsp.lstat(p).then(() => true, () => false),
    fileSize: async (p) => fsp.lstat(p).then((s) => (s.isFile() ? s.size : null), () => null),
    writeNewFile: (p, text) => fsp.writeFile(p, text, { flag: 'wx' }),
    makeNewDir,
    makeTempDir: () => fsp.mkdtemp(path.join(work, 'tmp-')),
    remove: (p) => fsp.rm(p, { recursive: true, force: true }),
  });
}

let n = 0;
function folder(files: Record<string, string | Buffer>): string {
  const dir = path.join(work, `p${n++}`, 'my app');
  for (const [name, content] of Object.entries(files)) {
    const f = path.join(dir, ...name.split('/'));
    mkdirSync(path.dirname(f), { recursive: true });
    writeFileSync(f, content);
  }
  mkdirSync(dir, { recursive: true });
  return dir;
}
const g = (cwd: string, ...args: string[]) =>
  execFileSync(git!, ['-C', cwd, ...args], { encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: settings(IDENTITY) } }).trim();
const committed = (dir: string) => g(dir, 'ls-tree', '-r', '--name-only', 'HEAD').split('\n').sort();

async function preview(s: GitSetupService, dir: string, trusted = false): Promise<GitSetupPreview> {
  const c = await s.check(dir, trusted);
  if (c.kind !== 'setup') throw new Error(`expected a setup, got ${JSON.stringify(c)}`);
  return c.preview;
}

describe.skipIf(!git)('Set up Git here (real Git)', () => {
  it('shows exactly what goes in, leaves out secrets, large files and dependency folders, and commits only that', async () => {
    const s = service();
    const dir = folder({
      'README.md': '# app\n',
      'src/app.js': 'console.log(1)\n',
      '.env': 'TOKEN=x\n',
      'certs/server.pem': 'key\n',
      'node_modules/lib/index.js': 'x\n',
      'big.bin': Buffer.alloc(11 * 1024 * 1024),
    });
    const p = await preview(s, dir);
    expect(p.mode).toBe('init');
    expect(p.files.map((f) => f.path)).toEqual(['README.md', 'src/app.js']);
    expect(p.leftOut.map((l) => [l.path, l.reason]).sort()).toEqual([['.env', 'secret'], ['big.bin', 'large'], ['certs/server.pem', 'secret']]);
    expect(p.leftOutFolders).toContain('node_modules/');
    expect(p.gitignore).toContain('/.env\n');
    expect(p.identity).toEqual({ name: 'Test', email: 'test@example.invalid' });
    expect(existsSync(path.join(dir, '.git'))).toBe(false); // looking changes nothing

    // The user ticks the large file only.
    expect(await s.run(dir, false, p.key, ['big.bin'])).toEqual({ ok: true });
    expect(committed(dir)).toEqual(['.gitignore', 'README.md', 'big.bin', 'src/app.js']);
    expect(g(dir, 'log', '-1', '--format=%s')).toBe('Initial commit');
    expect(g(dir, 'remote')).toBe('');
    const ignore = readFileSync(path.join(dir, '.gitignore'), 'utf8');
    expect(ignore).toContain('/.env\n');
    expect(ignore).toContain('/certs/server.pem\n');
    expect(ignore).not.toContain('big.bin');
    expect(g(dir, 'status', '--porcelain')).toBe('');
    // Now a task can start.
    expect(await s.check(dir, true)).toEqual({ kind: 'ready' });
  });

  it('a folder that changed since it was shown: nothing is done', async () => {
    const s = service();
    const dir = folder({ 'a.txt': 'a\n' });
    const p = await preview(s, dir);
    writeFileSync(path.join(dir, 'b.txt'), 'new\n');
    expect(await s.run(dir, false, p.key, [])).toMatchObject({ ok: false, error: { code: 'CHANGED' } });
    expect(existsSync(path.join(dir, '.git'))).toBe(false);
    expect(existsSync(path.join(dir, '.gitignore'))).toBe(false);
    // A ticked file that wasn't left out is refused too.
    const again = await preview(s, dir);
    expect(await s.run(dir, false, again.key, ['a.txt'])).toMatchObject({ ok: false, error: { code: 'CHANGED' } });
  });

  it('a repository that appears between the check and Set up (with a hook): refused, its hook never runs, left as it was', async () => {
    const dir = folder({ 'a.txt': 'a\n' });
    const marker = path.join(dir, 'hook-ran');
    const s = service(settings(IDENTITY), home, async (p) => {
      // Someone else makes .git first, with a pre-commit hook.
      g(dir, 'init', '-q');
      writeFileSync(path.join(dir, '.git', 'hooks', 'pre-commit'), `#!/bin/sh\ntouch "${marker.replace(/\\/g, '/')}"\n`);
      await fsp.mkdir(p);
    });
    const p = await preview(s, dir);
    expect(await s.run(dir, false, p.key, [])).toMatchObject({ ok: false, error: { code: 'CHANGED' } });
    expect(existsSync(marker)).toBe(false);
    expect(existsSync(path.join(dir, '.git', 'hooks', 'pre-commit'))).toBe(true);
    expect(existsSync(path.join(dir, '.gitignore'))).toBe(false);
  });

  it('a commit that fails (a hook refuses) leaves no repository and no .gitignore behind', async () => {
    const hooks = path.join(work, 'hooks');
    mkdirSync(hooks, { recursive: true });
    writeFileSync(path.join(hooks, 'pre-commit'), '#!/bin/sh\nexit 1\n');
    const s = service(settings(IDENTITY + `[core]\n\thooksPath = ${hooks.replace(/\\/g, '/')}\n`));
    const dir = folder({ 'a.txt': 'a\n' });
    const p = await preview(s, dir);
    expect(await s.run(dir, false, p.key, [])).toMatchObject({ ok: false, error: { code: 'GIT_FAILED' } });
    expect(existsSync(path.join(dir, '.git'))).toBe(false);
    expect(existsSync(path.join(dir, '.gitignore'))).toBe(false);
    expect(readFileSync(path.join(dir, 'a.txt'), 'utf8')).toBe('a\n');
  });

  it('no name and email in Git: refused, with the commands to set them', async () => {
    const s = service(settings(''));
    const c = await s.check(folder({ 'a.txt': 'a\n' }), false);
    expect(c).toMatchObject({ kind: 'refused', error: { code: 'NO_IDENTITY' } });
  });

  it('the home folder is refused; a folder below it with a repository in the home folder says so', async () => {
    const s = service();
    expect(await s.check(home, false)).toMatchObject({ kind: 'refused', error: { code: 'HOME_FOLDER' } });
    const homeRepo = path.join(work, 'home2');
    mkdirSync(path.join(homeRepo, 'code', 'app'), { recursive: true });
    writeFileSync(path.join(homeRepo, 'code', 'app', 'a.txt'), 'a\n');
    g(homeRepo, 'init', '-q');
    const s2 = service(undefined, homeRepo);
    const p = await preview(s2, path.join(homeRepo, 'code', 'app'));
    expect(p.mode).toBe('init');
    expect(p.ignoredRepository).toBe(homeRepo);
    expect(p.files.map((f) => f.path)).toEqual(['a.txt']);
  });

  it('a repository without commits: untrusted asks for trust first; trusted makes the first commit, keeping its own .gitignore', async () => {
    const s = service();
    const dir = folder({ '.gitignore': 'logs/\n', 'a.txt': 'a\n', 'logs/x.log': 'x\n', '.env': 'x\n' });
    g(dir, 'init', '-q');
    g(dir, 'add', 'a.txt'); // already staged by the user
    expect(await s.check(dir, false)).toEqual({ kind: 'untrusted' });
    const p = await preview(s, path.join(dir), true);
    expect(p.mode).toBe('commit');
    expect(p.gitignore).toBeNull();
    expect(p.files.map((f) => f.path)).toEqual(['.gitignore', 'a.txt']);
    expect(p.leftOut.map((l) => l.path)).toEqual(['.env']);
    expect(await s.run(dir, true, p.key, [])).toEqual({ ok: true });
    expect(committed(dir)).toEqual(['.gitignore', 'a.txt']);
    expect(readFileSync(path.join(dir, '.gitignore'), 'utf8')).toBe('logs/\n');
    // Untrusted at the time of the run: refused, nothing changes.
    const other = folder({ 'b.txt': 'b\n' });
    g(other, 'init', '-q');
    const q = await preview(s, other, true);
    expect(await s.run(other, false, q.key, [])).toMatchObject({ ok: false, error: { code: 'NOT_TRUSTED' } });
  });

  it('a repository with a commit is ready; nothing to commit is refused', async () => {
    const s = service();
    const dir = folder({ 'a.txt': 'a\n' });
    const p = await preview(s, dir);
    await s.run(dir, false, p.key, []);
    expect(await s.check(path.join(dir), true)).toEqual({ kind: 'ready' });
    const empty = folder({});
    g(empty, 'init', '-q');
    writeFileSync(path.join(empty, '.gitignore'), '*\n');
    expect(await s.check(empty, true)).toMatchObject({ kind: 'refused', error: { code: 'NOTHING_TO_COMMIT' } });
  });
});
