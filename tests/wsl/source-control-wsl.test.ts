// Source Control's discard on a repository stored inside WSL, with the distribution's own Git
// (skipped without an installed distribution). Everything happens in a temporary folder under /tmp
// in Linux, which allows names that Windows can't show exactly.
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runFile } from '../../src/main/exec';
import { createWindowsGitRunner, createWslGitRunner } from '../../src/main/git-runner';
import { fileExists, findOnPath } from '../../src/main/shells';
import { SourceControlService } from '../../src/main/source-control';
import { discoverWsl } from '../../src/main/wsl';

const WSL_EXE = `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\wsl.exe`;
const discovery = process.platform === 'win32' ? await discoverWsl(runFile, WSL_EXE, process.env) : null;
const distro = discovery?.distros.find((d) => d.isDefault)?.name ?? discovery?.distros[0]?.name;
const lx = (...args: string[]) => execFileSync(WSL_EXE, ['--distribution', distro!, '--exec', ...args], { encoding: 'utf8' }).replace(/\0/g, '').trim();
const hasGit = (() => {
  try {
    return !!distro && /git version/.test(lx('git', '--version'));
  } catch {
    return false;
  }
})();
if (!hasGit) console.warn('[wsl] SKIPPED Source Control in WSL: no distribution with Git');

describe.skipIf(!hasGit)(`Source Control in WSL (${distro ?? 'none'})`, { timeout: 60_000 }, () => {
  let tmp = '';
  let repo = ''; // Linux path
  let root = ''; // Windows form: \\wsl.localhost\<distro>\tmp\…\app
  const sc = new SourceControlService({
    git: createWindowsGitRunner({ run: runFile, findGit: () => findOnPath('git.exe', process.env, fileExists), env: process.env, home: os.homedir() }),
    wslGit: (d, host) => createWslGitRunner({ run: runFile, wslExe: WSL_EXE, distro: d, host }),
  });
  const refused = { ok: false, error: { code: 'GIT_FAILED' } };
  const odd = ['what?', 'star*', 'dir?/f.txt'];

  beforeAll(() => {
    tmp = lx('mktemp', '-d', '/tmp/tw-wsl-sc-XXXXXX');
    if (!/^\/tmp\/tw-wsl-sc-[A-Za-z0-9]+$/.test(tmp)) throw new Error(`unexpected temp folder ${tmp}`);
    repo = `${tmp}/app`;
    root = `\\\\wsl.localhost\\${distro}${repo.replace(/\//g, '\\')}`;
    lx('mkdir', '-p', `${repo}/dir?`, `${repo}/linked`);
    for (const f of ['plain', 'linked/f.txt', ...odd]) lx('cp', '/etc/hostname', `${repo}/${f}`);
    lx('git', 'init', '-q', '-b', 'main', repo);
    lx('git', '-C', repo, 'config', 'user.name', 'Test');
    lx('git', '-C', repo, 'config', 'user.email', 'test@example.invalid');
    lx('git', '-C', repo, 'add', '.');
    lx('git', '-C', repo, 'commit', '-q', '-m', 'first');
  });
  afterAll(() => {
    if (tmp) lx('rm', '-rf', tmp);
  });

  it('restores a deleted file when nothing is in its place', async () => {
    lx('rm', `${repo}/plain`);
    const p = await sc.discardPreview(root, 'plain');
    expect((await sc.discard(root, 'plain', p.ok ? p.preview.key : '')).ok).toBe(true);
    expect(lx('cat', `${repo}/plain`)).toBe(lx('cat', '/etc/hostname'));
  });

  it('keeps a folder that replaced a file, also under names Windows can’t show', async () => {
    for (const file of ['plain', ...odd]) {
      lx('rm', `${repo}/${file}`);
      lx('mkdir', `${repo}/${file}`);
      lx('cp', '/etc/hostname', `${repo}/${file}/mine`);
      const p = await sc.discardPreview(root, file);
      const r = p.ok ? await sc.discard(root, file, p.preview.key) : p;
      expect(lx('find', `${repo}/${file}`, '-name', 'mine'), file).toBe(`${repo}/${file}/mine`);
      expect(p, file).toMatchObject(refused);
      expect(r, file).toMatchObject(refused);
    }
  });

  it('keeps a link that replaced a folder on the way', async () => {
    lx('mkdir', `${tmp}/elsewhere`);
    lx('rm', '-r', `${repo}/linked`);
    lx('ln', '-s', `${tmp}/elsewhere`, `${repo}/linked`);
    expect(await sc.discardPreview(root, 'linked/f.txt')).toMatchObject(refused);
    expect(lx('readlink', `${repo}/linked`)).toBe(`${tmp}/elsewhere`);
  });
});
