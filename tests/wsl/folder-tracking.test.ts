// Real WSL bash: folder reports and command starts (folder-tracking.ts). Bash runs with a temporary
// home holding the distribution's default .bashrc: nothing of the user's is read or written.
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runFile } from '../../src/main/exec';
import { newFolderToken } from '../../src/main/folder-tracking';
import { buildLaunch } from '../../src/main/shells';
import { discoverWsl } from '../../src/main/wsl';
import { folderEvents, Harness, IS_WINDOWS, waitFor } from '../pty/helpers';

const WSL_EXE = `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\wsl.exe`;
const discovery = IS_WINDOWS ? await discoverWsl(runFile, WSL_EXE, process.env) : null;
const distro = discovery?.distros.find((d) => d.isDefault)?.name ?? discovery?.distros[0]?.name;

describe.skipIf(!distro)(`folder tracking in WSL (${distro ?? 'none'})`, () => {
  const h = new Harness();
  const linux = (...args: string[]) => execFileSync(WSL_EXE, ['--distribution', distro!, '--exec', ...args], { encoding: 'utf8' }).trim();
  let home = '';

  beforeAll(() => {
    const made = linux('mktemp', '-d', '/tmp/tw-folder.XXXXXX');
    if (!/^\/tmp\/tw-folder\.\w+$/.test(made)) throw new Error(`unexpected temporary home: ${made}`);
    home = made;
    linux('sh', '-c', 'if [ -f /etc/skel/.bashrc ]; then cp /etc/skel/.bashrc "$1/.bashrc"; fi', 'sh', home);
  });
  afterAll(async () => {
    h.dispose();
    await waitFor(() => h.manager.size === 0, 15_000, 'sessions to end');
    if (home) linux('rm', '-r', '--', home);
  });

  const start = (id: string, ...bashArgs: string[]) => {
    const token = newFolderToken();
    const l = buildLaunch({
      profile: { id: `wsl:${distro}`, kind: 'wsl', label: distro!, distro },
      executable: WSL_EXE,
      workspaceRoot: 'C:\\',
      startIn: 'workspace-root',
      homeDir: 'C:\\',
      linuxPath: home,
      shortPrompt: true,
      folderToken: token,
    });
    const args = [...l.args, '--exec', 'env', `HOME=${home}`, `HISTFILE=${home}/history`, 'bash', ...bashArgs, '-i'];
    h.spawn(id, { file: l.file, args, cwd: l.cwd, env: l.env });
    const events = () => folderEvents(h.raw(id), token, 'wsl');
    return { events, last: () => events().at(-1) };
  };
  const run = (id: string, command: string) => h.manager.write(id, `${command}\r`);

  it('follows cd, names with spaces and unicode included, and keeps $?', async () => {
    const s = start('cd');
    await waitFor(() => s.last() === `cwd ${home}`, 30_000, 'the starting folder');
    run('cd', 'mkdir -p "a b;c é/x" && cd "a b;c é/x"');
    await waitFor(() => s.last() === `cwd ${home}/a b;c é/x`, 10_000, `the odd folder; events: ${s.events().join(' | ')}`);
    run('cd', '(exit 7)');
    await waitFor(() => s.events().filter((e) => e.startsWith('cwd')).length >= 3, 10_000, 'the prompt after a failure');
    run('cd', 'echo "STATUS=[$?]"');
    await h.waitForOutput('cd', 'STATUS=[7]');
    // A long folder: base64 output is not broken into lines.
    run('cd', `mkdir -p ~/${'l'.repeat(120)} && cd ~/${'l'.repeat(120)}`);
    await waitFor(() => s.last() === `cwd ${home}/${'l'.repeat(120)}`, 10_000, 'the long folder');
  });

  it('a command’s start is reported before its output, also typed ahead, with no stray characters', async () => {
    const s = start('run');
    await waitFor(() => s.last() === `cwd ${home}`, 30_000, 'the first prompt');
    run('run', 'sleep 1.5');
    await waitFor(() => s.last() === 'run', 10_000, 'sleep to start');
    run('run', 'echo SECOND-$((1+1)); sleep 2.5');
    await h.waitForOutput('run', 'SECOND-2');
    expect(s.events().slice(-3)).toEqual(['run', `cwd ${home}`, 'run']);
    expect(h.raw('run')).not.toMatch(/[\u0001\u0002]/);
    await waitFor(() => s.last() === `cwd ${home}`, 10_000, 'the next prompt');
  });

  it('a PROMPT_COMMAND set by the user wins: no reports after it, so the folder stays out of date', async () => {
    const s = start('own');
    await waitFor(() => s.last() === `cwd ${home}`, 30_000, 'the first prompt');
    run('own', "PROMPT_COMMAND='echo OWN-PROMPT'");
    await h.waitForOutput('own', /OWN-PROMPT\s*\r?\n[^\n]*\$ /);
    const before = s.events().filter((e) => e.startsWith('cwd')).length;
    run('own', 'cd /; echo MOVED-$((1+1))');
    await h.waitForOutput('own', 'MOVED-2');
    await new Promise((r) => setTimeout(r, 600));
    expect(s.events().filter((e) => e.startsWith('cwd')).length).toBe(before);
    expect(s.last()).toBe('run');
  });
});
