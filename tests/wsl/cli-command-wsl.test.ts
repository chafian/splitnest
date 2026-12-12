// The `splitnest` command in WSL: the real sh script in the real distribution, through Windows
// interop and the real pipe, to a CliServer whose window is a stand-in. The key and pipe name
// travel through WSLENV as SplitNest's own WSL terminals pass them.
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runFile } from '../../src/main/exec';
import { installCommandScripts, type CommandDirs } from '../../src/main/command-scripts';
import { CliServer } from '../../src/main/cli-server';
import { discoverWsl } from '../../src/main/wsl';
import { CLI_PIPE_VAR, CLI_TOKEN_VAR, type CliAction } from '../../src/shared/cli';
import { buildShellEnv } from '../../src/pty-host/session-manager';
import { IS_WINDOWS, longTempDir } from '../pty/helpers';

const WSL_EXE = `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\wsl.exe`;
const discovery = IS_WINDOWS ? await discoverWsl(runFile, WSL_EXE, process.env) : null;
const distro = discovery?.distros.find((d) => d.isDefault)?.name ?? discovery?.distros[0]?.name;
const KEY = 'f'.repeat(64);

describe.skipIf(!distro)(`splitnest open, split and task in WSL (${distro ?? 'none'})`, () => {
  let base: string;
  let dirs: CommandDirs;
  let server: CliServer;
  let pipe = '';
  let script = '';
  let linuxTmp = '';
  const actions: CliAction[] = [];
  const linux = (...args: string[]) => execFileSync(WSL_EXE, ['--distribution', distro!, '--exec', ...args], { encoding: 'utf8' }).trim();

  beforeAll(async () => {
    base = longTempDir('tw-cli-wsl-');
    mkdirSync(path.join(base, 'win project'), { recursive: true });
    dirs = await installCommandScripts(path.join(base, 'bin'), {
      mkdir: async (d) => {
        await fsp.mkdir(d, { recursive: true });
      },
      readText: (f) => fsp.readFile(f, 'utf8').catch(() => null),
      writeText: (f, t) => fsp.writeFile(f, t, 'utf8'),
    });
    server = new CliServer({
      enabled: () => true,
      caller: (k) => (k === KEY ? { sessionId: 's1', ownerId: 1, workspaceId: 'w1', paneId: 'p1' } : null),
      isDirectory: async (p) => (await fsp.stat(p).catch(() => null))?.isDirectory() === true,
      allowFolder: () => undefined,
      perform: async (_o, a) => {
        actions.push(a);
        return { ok: true, message: `did ${a.cmd}` };
      },
      focusWindow: () => undefined,
      log: { info: () => undefined, warn: () => undefined },
    });
    await server.start();
    pipe = server.pipeName()!;
    script = linux('wslpath', '-u', path.join(dirs.wsl, 'splitnest'));
    const made = linux('mktemp', '-d', '/tmp/tw-cli.XXXXXX');
    if (!/^\/tmp\/tw-cli\.\w+$/.test(made)) throw new Error(`unexpected temporary folder: ${made}`);
    linuxTmp = made;
  });
  afterAll(() => {
    server?.stop();
    if (linuxTmp) linux('rm', '-r', '--', linuxTmp);
    rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  const run = (cwd: string, args: string[], withKey = true) =>
    new Promise<{ code: number; out: string; err: string }>((resolve) => {
      const env: Record<string, string> = { ...buildShellEnv(process.env) };
      if (withKey) Object.assign(env, { [CLI_TOKEN_VAR]: KEY, [CLI_PIPE_VAR]: pipe, WSLENV: `${CLI_TOKEN_VAR}:${CLI_PIPE_VAR}` });
      execFile(WSL_EXE, ['--distribution', distro!, '--cd', cwd, '--exec', 'sh', script, ...args], { env, timeout: 60_000 }, (error, stdout, stderr) =>
        resolve({ code: typeof error?.code === 'number' ? error.code : error ? -1 : 0, out: stdout.trim(), err: stderr.trim() }),
      );
    });

  it('split and task go through interop with this terminal’s key', async () => {
    const r = await run(linuxTmp, ['split', '--right']);
    expect(r).toMatchObject({ code: 0, out: 'did split' });
    expect(actions.at(-1)).toMatchObject({ cmd: 'split', paneId: 'p1', direction: 'right' });
    expect((await run(linuxTmp, ['task', 'Add', 'tests'])).code).toBe(0);
    expect(actions.at(-1)).toMatchObject({ cmd: 'task', name: 'Add tests', agent: null });
  });

  it('open: a Linux folder becomes its \\\\wsl path, a /mnt/c folder its drive path', async () => {
    expect((await run(linuxTmp, ['open'])).code).toBe(0);
    const opened = actions.at(-1);
    expect(opened?.cmd === 'open' && /^\\\\wsl(\$|\.localhost)\\/i.test(opened.path) && opened.path.endsWith(path.posix.basename(linuxTmp))).toBe(true);
    const winFolder = linux('wslpath', '-u', path.join(base, 'win project'));
    expect((await run(linuxTmp, ['open', winFolder])).code).toBe(0);
    expect(actions.at(-1)).toMatchObject({ cmd: 'open', path: path.join(base, 'win project') });
  });

  it('without the key: refused; notify still works without it', async () => {
    const before = actions.length;
    const r = await run(linuxTmp, ['split'], false);
    expect(r.code).toBe(1);
    expect(actions.length).toBe(before);
    expect((await run(linuxTmp, ['notify', 'hello'], false)).code).toBe(0);
  });
});
