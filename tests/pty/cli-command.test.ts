// The `splitnest` command end to end below the window: the real .cmd/.ps1 in real Windows
// PowerShell, over the real named pipe, to a CliServer whose window is a stand-in.
import { execFile } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { installCommandScripts, type CommandDirs } from '../../src/main/command-scripts';
import { CliServer } from '../../src/main/cli-server';
import { CLI_PIPE_VAR, CLI_TOKEN_VAR, type CliAction } from '../../src/shared/cli';
import { buildShellEnv } from '../../src/pty-host/session-manager';
import { IS_WINDOWS, longTempDir, SYSTEM_ROOT } from './helpers';

const KEY = 'd'.repeat(64);
const ENDED = 'e'.repeat(64);

describe.skipIf(!IS_WINDOWS)('splitnest open, split and task (real PowerShell, real pipe)', () => {
  let base: string;
  let dirs: CommandDirs;
  let server: CliServer;
  let enabled = true;
  // What a terminal started while the command was on has in its environment.
  let pipe = '';
  const actions: CliAction[] = [];

  beforeAll(async () => {
    base = longTempDir('tw-cli-');
    mkdirSync(path.join(base, 'project one'), { recursive: true });
    dirs = await installCommandScripts(path.join(base, 'bin'), {
      mkdir: async (d) => {
        await fsp.mkdir(d, { recursive: true });
      },
      readText: (f) => fsp.readFile(f, 'utf8').catch(() => null),
      writeText: (f, t) => fsp.writeFile(f, t, 'utf8'),
    });
    server = new CliServer({
      enabled: () => enabled,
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
  });
  afterAll(() => {
    server?.stop();
    rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  /** The command as a SplitNest terminal runs it: through the .cmd, with this terminal's key. */
  const run = (args: string[], key: string | null = KEY, cwd = base) =>
    new Promise<{ code: number; out: string; err: string }>((resolve) => {
      const env: Record<string, string> = { ...buildShellEnv(process.env) };
      if (key) Object.assign(env, { [CLI_TOKEN_VAR]: key, [CLI_PIPE_VAR]: pipe });
      execFile(
        `${SYSTEM_ROOT}\\System32\\cmd.exe`,
        ['/d', '/s', '/c', `""${path.join(dirs.windows, 'splitnest.cmd')}" ${args.map((a) => `"${a}"`).join(' ')}"`],
        { cwd, env, windowsVerbatimArguments: true, timeout: 30_000 },
        (error, stdout, stderr) => resolve({ code: typeof error?.code === 'number' ? error.code : error ? -1 : 0, out: stdout.trim(), err: stderr.trim() }),
      );
    });

  it('split and task reach SplitNest with their options, and print its answer (exit 0)', async () => {
    const split = await run(['split', '--down', '--shell', 'wsl']);
    expect(split).toEqual({ code: 0, out: 'did split', err: '' });
    expect(actions.at(-1)).toMatchObject({ cmd: 'split', workspaceId: 'w1', paneId: 'p1', direction: 'down', shell: 'wsl' });
    const task = await run(['task', 'Fix', 'login', '--agent', 'codex']);
    expect(task.code).toBe(0);
    expect(actions.at(-1)).toMatchObject({ cmd: 'task', name: 'Fix login', agent: 'codex' });
  });

  it('open: a relative folder, with spaces, becomes its full path', async () => {
    const r = await run(['open', 'project one']);
    expect(r.code).toBe(0);
    expect(actions.at(-1)).toMatchObject({ cmd: 'open', path: path.join(base, 'project one'), name: 'project one' });
    expect((await run(['open', 'no such folder'])).code).toBe(2);
  });

  it('refused: an ended terminal’s key, no key at all, and when turned off (exit 1)', async () => {
    const before = actions.length;
    const ended = await run(['split'], ENDED);
    expect(ended.code).toBe(1);
    expect(ended.err).toContain('not one SplitNest is running');
    const none = await run(['split'], null);
    expect(none.code).toBe(1);
    expect(none.err).toContain('only in a terminal SplitNest started');
    enabled = false;
    const off = await run(['split']);
    enabled = true;
    expect(off.code).toBe(1);
    expect(off.err).toContain('turned off');
    expect(actions.length).toBe(before);
  });

  it('usage errors exit 2; help exits 0', async () => {
    expect((await run(['split', '--left'])).code).toBe(2);
    expect((await run(['task'])).code).toBe(2);
    expect((await run(['task', 'x', '--agent', 'copilot'])).code).toBe(2);
    expect((await run(['frobnicate'])).code).toBe(2);
    const help = await run(['help']);
    expect(help.code).toBe(0);
    expect(help.out).toContain('splitnest split [--right|--down]');
  });
});
