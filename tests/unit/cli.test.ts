// The `splitnest` command's open, split and task: request checks, keys per terminal, limits and
// the window round trip (the real command over the real pipe: tests/pty/cli-command.test.ts).
import net from 'node:net';
import { describe, expect, it } from 'vitest';
import { CLI_PIPE_VAR, CLI_TOKEN_VAR, CliRateLimit, parseCliReply, parseCliRequest, type CliAction } from '../../src/shared/cli';
import { CliServer, openablePath, type CliServerDeps } from '../../src/main/cli-server';
import { CliBridge } from '../../src/main/cli-bridge';
import { SessionBroker, type HostTransport } from '../../src/main/session-broker';
import { buildShellEnv, mergeSessionEnv } from '../../src/pty-host/session-manager';
import type { HostRequest } from '../../src/shared/pty-protocol';

const KEY = 'a'.repeat(64);
const line = (o: object) => JSON.stringify({ v: 1, token: KEY, ...o });

describe('splitnest requests', () => {
  it('accepts exactly the three commands with their fields', () => {
    expect(parseCliRequest(line({ cmd: 'open', path: 'C:\\code\\app' }))).toEqual({ token: KEY, request: { cmd: 'open', path: 'C:\\code\\app' } });
    expect(parseCliRequest(line({ cmd: 'split', direction: 'down', shell: null }))).toEqual({ token: KEY, request: { cmd: 'split', direction: 'down', shell: null } });
    expect(parseCliRequest(line({ cmd: 'split', direction: 'right', shell: 'wsl:Ubuntu-22.04' }))?.request).toEqual({ cmd: 'split', direction: 'right', shell: 'wsl:Ubuntu-22.04' });
    expect(parseCliRequest(line({ cmd: 'task', name: 'Fix login', agent: 'codex' }))?.request).toEqual({ cmd: 'task', name: 'Fix login', agent: 'codex' });
    expect(parseCliRequest(line({ cmd: 'task', name: 'Fix login', agent: 'none' }))?.request).toEqual({ cmd: 'task', name: 'Fix login', agent: null });
  });

  it('refuses anything else', () => {
    const bad = [
      'not json',
      '[]',
      JSON.stringify({ v: 2, token: KEY, cmd: 'open', path: 'C:\\' }),
      JSON.stringify({ v: 1, token: 'short', cmd: 'open', path: 'C:\\' }),
      line({ cmd: 'finish' }),
      line({ cmd: 'type', text: 'rm -rf /' }),
      line({ cmd: 'open', path: 'C:\\', extra: 1 }),
      line({ cmd: 'open', path: '' }),
      line({ cmd: 'open', path: 'C:\\a\nb' }),
      line({ cmd: 'split', direction: 'left' }),
      line({ cmd: 'split', direction: 'right', shell: 'pwsh; calc' }),
      line({ cmd: 'task', name: 'x', agent: 'copilot' }),
      line({ cmd: 'task', name: 'x'.repeat(201) }),
      line({ cmd: 'open', path: 'C:\\' + 'x'.repeat(20_000) }),
    ];
    for (const b of bad) expect(parseCliRequest(b), b.slice(0, 80)).toBeNull();
  });

  it('only passes a well-formed short reply from the window', () => {
    expect(parseCliReply({ ok: true, message: 'Opened' })).toEqual({ ok: true, message: 'Opened' });
    expect(parseCliReply({ ok: 'yes', message: 'x' })).toBeNull();
    expect(parseCliReply({ ok: true, message: 'x'.repeat(501) })).toBeNull();
  });

  it('limits each command per minute', () => {
    let t = 0;
    const r = new CliRateLimit(() => t);
    for (let i = 0; i < 3; i++) expect(r.take('task')).toBe(true);
    expect(r.take('task')).toBe(false);
    expect(r.take('split')).toBe(true);
    t = 60_001;
    expect(r.take('task')).toBe(true);
  });

  it('opens folders on this PC or in WSL, never a network share', () => {
    expect(openablePath('C:\\code\\app\\')).toBe('C:\\code\\app');
    expect(openablePath('D:\\')).toBe('D:\\');
    expect(openablePath('\\\\wsl.localhost\\Ubuntu\\home\\me')).toBe('\\\\wsl.localhost\\Ubuntu\\home\\me');
    expect(openablePath('\\\\wsl$\\Ubuntu\\srv')).toBe('\\\\wsl$\\Ubuntu\\srv');
    expect(openablePath('\\\\server\\share\\app')).toBeNull();
    expect(openablePath('\\\\?\\C:\\code')).toBeNull();
    expect(openablePath('relative\\path')).toBeNull();
    // Never one a saved workspace couldn't have (it would stop the window's state from saving).
    expect(openablePath('C:\\code\\a\nb')).toBeNull();
    expect(openablePath('C:\\code\\a\u007fb')).toBeNull();
  });
});

describe('CliServer', () => {
  const caller = { sessionId: 's1', ownerId: 7, workspaceId: 'w1', paneId: 'p1' };
  const setup = (over: Partial<CliServerDeps> = {}) => {
    const actions: CliAction[] = [];
    const allowed: string[] = [];
    const logs: string[] = [];
    let focused = 0;
    const server = new CliServer({
      enabled: () => true,
      caller: (k) => (k === KEY ? caller : null),
      isDirectory: async (p) => p === 'C:\\code\\app',
      allowFolder: (f) => allowed.push(f),
      perform: async (_owner, a) => {
        actions.push(a);
        return { ok: true, message: 'done' };
      },
      focusWindow: () => focused++,
      log: { info: (m) => logs.push(m), warn: (m) => logs.push(m) },
      ...over,
    });
    return { server, actions, allowed, logs, focused: () => focused };
  };

  it('acts for the terminal that asked: split is its pane, task its workspace', async () => {
    const { server, actions, allowed, focused } = setup();
    expect(await server.handle(line({ cmd: 'split', direction: 'down' }))).toEqual({ ok: true, message: 'done' });
    expect(actions[0]).toMatchObject({ cmd: 'split', workspaceId: 'w1', paneId: 'p1', direction: 'down', shell: null });
    await server.handle(line({ cmd: 'task', name: 'Fix login', agent: 'claude' }));
    expect(actions[1]).toMatchObject({ cmd: 'task', workspaceId: 'w1', name: 'Fix login', agent: 'claude' });
    expect(focused()).toBe(1); // the dialog is for the user
    await server.handle(line({ cmd: 'open', path: 'C:\\code\\app\\' }));
    expect(actions[2]).toMatchObject({ cmd: 'open', path: 'C:\\code\\app', name: 'app' });
    expect(allowed).toEqual(['C:\\code\\app']); // only the checked folder may be saved
    expect(new Set(actions.map((a) => a.id)).size).toBe(3);
  });

  it('names an opened folder as the picker does: at most 120 characters', async () => {
    const long = `C:\\${'x'.repeat(300)}`;
    const { server, actions } = setup({ isDirectory: async (p) => p === long });
    expect((await server.handle(line({ cmd: 'open', path: long }))).ok).toBe(true);
    expect(actions[0]?.cmd === 'open' && actions[0].name.length).toBe(120);
  });

  it.skipIf(process.platform !== 'win32')('one request per connection: lines after the first are never run', async () => {
    const { server, actions } = setup();
    await server.start();
    try {
      const reply = await new Promise<string>((resolve, reject) => {
        const c = net.connect(`\\\\.\\pipe\\${server.pipeName()}`);
        let buf = '';
        c.setEncoding('utf8');
        c.on('connect', () => c.write(`${line({ cmd: 'split', direction: 'down' })}\n${line({ cmd: 'split', direction: 'right' })}\n${'y'.repeat(64 * 1024)}`));
        c.on('data', (d) => (buf += d));
        c.on('close', () => resolve(buf));
        c.on('error', reject);
      });
      expect(JSON.parse(reply)).toEqual({ ok: true, message: 'done' });
      expect(actions).toHaveLength(1);
      expect(actions[0]).toMatchObject({ direction: 'down' });
    } finally {
      server.stop();
    }
  });

  it('refuses an unknown or ended terminal, when off, and folders that are missing or on a share', async () => {
    const { server, actions, allowed, logs } = setup();
    expect(await server.handle(JSON.stringify({ v: 1, token: 'b'.repeat(64), cmd: 'split', direction: 'right' }))).toMatchObject({ ok: false });
    expect(await server.handle(line({ cmd: 'open', path: 'C:\\missing' }))).toMatchObject({ ok: false, message: 'That folder does not exist.' });
    expect(await server.handle(line({ cmd: 'open', path: '\\\\server\\share' }))).toMatchObject({ ok: false });
    expect(actions).toHaveLength(0);
    expect(allowed).toHaveLength(0);
    const off = setup({ enabled: () => false });
    expect(await off.server.handle(line({ cmd: 'split', direction: 'right' }))).toMatchObject({ ok: false });
    expect(off.actions).toHaveLength(0);
    // The key is never logged.
    expect(logs.join('\n')).not.toContain(KEY);
  });

  it('stops a runaway script', async () => {
    const { server, actions } = setup();
    const replies = [];
    for (let i = 0; i < 15; i++) replies.push(await server.handle(line({ cmd: 'split', direction: 'right' })));
    expect(actions).toHaveLength(12);
    expect(replies.at(-1)).toMatchObject({ ok: false });
  });

  it('says so when the window does not answer', async () => {
    const { server } = setup({ perform: async () => null });
    expect(await server.handle(line({ cmd: 'split', direction: 'right' }))).toMatchObject({ ok: false, message: 'SplitNest did not answer in time.' });
  });
});

describe('CliBridge', () => {
  it('passes the window its action and the terminal its answer; ignores unknown or late answers', async () => {
    const sent: CliAction[] = [];
    const bridge = new CliBridge(() => ({ id: 7, send: (a) => sent.push(a) }), 50);
    const action: CliAction = { id: 'x1', cmd: 'split', workspaceId: 'w', paneId: 'p', direction: 'right', shell: null };
    const pending = bridge.perform(7, action);
    bridge.done('other', { ok: true, message: 'no' });
    bridge.done('x1', { ok: true, message: 'Split' });
    expect(await pending).toEqual({ ok: true, message: 'Split' });
    expect(sent).toEqual([action]);
    expect(await bridge.perform(8, { ...action, id: 'x2' })).toBeNull(); // another owner
    const late = bridge.perform(7, { ...action, id: 'x3' });
    expect(await late).toBeNull();
    bridge.done('x3', { ok: true, message: 'late' });
  });
});

describe('keys per terminal', () => {
  const setup = (pipe: string | null) => {
    const sent: HostRequest[] = [];
    // eslint-disable-next-line prefer-const -- referenced by the transport before assignment
    let broker: SessionBroker;
    let n = 0;
    const transport: HostTransport = {
      send(req) {
        sent.push(req);
        if (req.type === 'spawn') queueMicrotask(() => broker.handleHostEvent({ type: 'spawned', sessionId: req.spec.sessionId, pid: 1000, repaintsOnResize: true }));
      },
    };
    broker = new SessionBroker(
      transport,
      async () => ({ ok: true, launch: { file: 'C:\\pwsh.exe', args: [], cwd: 'C:\\code', cwdLabel: 'C:\\code' }, profileLabel: 'PowerShell' }),
      () => true,
      { info: () => undefined, warn: () => undefined },
      { idFactory: () => `session-${++n}`, cliPipe: () => pipe },
    );
    const spawns = () => sent.filter((r): r is Extract<HostRequest, { type: 'spawn' }> => r.type === 'spawn');
    const envOf = (i: number): Record<string, string> => spawns()[i]?.spec.env ?? {};
    return { broker, envOf };
  };
  const request = (paneId: string, profileId = 'pwsh') => ({ workspaceId: 'w1', paneId, profileId, startIn: 'workspace-root', cols: 80, rows: 24 });

  it('each terminal gets its own key, valid only while it runs', async () => {
    const { broker, envOf } = setup('splitnest-cli-test');
    const a = await broker.create(1, request('p1'));
    const b = await broker.create(1, request('p2'));
    if (!a.ok || !b.ok) throw new Error('create failed');
    const ka = envOf(0)[CLI_TOKEN_VAR]!;
    const kb = envOf(1)[CLI_TOKEN_VAR]!;
    expect(ka).toMatch(/^[0-9a-f]{64}$/);
    expect(kb).not.toBe(ka);
    expect(envOf(0)[CLI_PIPE_VAR]).toBe('splitnest-cli-test');
    expect(broker.cliCaller(ka)).toEqual({ sessionId: a.sessionId, ownerId: 1, workspaceId: 'w1', paneId: 'p1' });
    expect(broker.cliCaller(kb)?.paneId).toBe('p2');
    expect(broker.cliCaller('c'.repeat(64))).toBeNull();
    broker.handleHostEvent({ type: 'exit', sessionId: a.sessionId, exitCode: 0 });
    expect(broker.cliCaller(ka)).toBeNull();
  });

  it('WSL terminals pass the key and pipe into Linux and back out (no WSLENV flag)', async () => {
    const { broker, envOf } = setup('splitnest-cli-test');
    await broker.create(1, request('p1', 'wsl:Ubuntu'));
    const wslenv = envOf(0).WSLENV!.split(':');
    expect(wslenv).toContain(CLI_TOKEN_VAR);
    expect(wslenv).toContain(CLI_PIPE_VAR);
    expect(wslenv).toContain('SPLITNEST_TERMINAL/u');
  });

  it('no key when the command is off', async () => {
    const { broker, envOf } = setup(null);
    await broker.create(1, request('p1'));
    expect(envOf(0)[CLI_TOKEN_VAR]).toBeUndefined();
    expect(envOf(0)[CLI_PIPE_VAR]).toBeUndefined();
  });

  it('a key inherited from another SplitNest never reaches this one’s shells', () => {
    const base = buildShellEnv({ PATH: 'C:\\Windows', [CLI_TOKEN_VAR]: KEY, [CLI_PIPE_VAR]: 'splitnest-cli-other', splitnest_cli_token: KEY });
    expect(Object.keys(base).map((k) => k.toUpperCase())).not.toContain(CLI_TOKEN_VAR);
    expect(Object.keys(base).map((k) => k.toUpperCase())).not.toContain(CLI_PIPE_VAR);
    expect(mergeSessionEnv(base, undefined)[CLI_TOKEN_VAR]).toBeUndefined();
  });
});
