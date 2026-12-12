// The `splitnest` command's way into the app: `splitnest open`, `split` and `task`.
//
// A named pipe with a new random name each time SplitNest starts, local to this PC. Each terminal
// SplitNest starts gets its own random key and the pipe's name in its environment (session-broker
// .ts); a request without the key of a terminal that is still running is refused, so main always
// knows which terminal asked. One request per connection: a single line of JSON (size and time
// limited), answered with one line. Main checks it, then asks the window to do it (cli-actions in
// the renderer) and passes back only a short message.
//
// Not escape codes: what a terminal prints is untrusted (a file you `cat`, a project's output), so
// printed text can never trigger these. The key is never saved or logged; the log says only which
// command ran and whether it worked.
import net from 'node:net';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { CLI_LIMITS, CliRateLimit, parseCliRequest, type CliAction, type CliReply, type CliRequest } from '../shared/cli';
import type { CliCaller } from './session-broker';
import { isWslRoot } from './git-status';
import { LIMITS } from '../shared/types';
import { isAbsoluteWindowsPath } from '../shared/validation';

export interface CliServerDeps {
  /** The setting (Settings › Workspaces); off: every request is refused. */
  enabled(): boolean;
  caller(key: string): CliCaller | null;
  /** A folder that exists (not a file). */
  isDirectory(p: string): Promise<boolean>;
  /** A folder `open` checked: the window may now save it as a workspace (as one chosen in the picker). */
  allowFolder(folder: string): void;
  /** Asks the window (the caller's owner) to do it; resolves with its answer, or null. */
  perform(ownerId: number, action: CliAction): Promise<CliReply | null>;
  /** Brings the window forward (a dialog opened for the user). */
  focusWindow(): void;
  log: { info(message: string): void; warn(message: string): void };
  now?: () => number;
}

export const newPipeName = (): string => `splitnest-cli-${randomBytes(16).toString('hex')}`;
const pipePath = (name: string) => `\\\\.\\pipe\\${name}`;

/** A folder `splitnest open` may open: a local drive or a WSL folder, never a network share. */
export function openablePath(p: string): string | null {
  // Also what a saved workspace must be (validation.ts isAbsoluteWindowsPath): no control characters.
  if (!path.win32.isAbsolute(p) || p.length > CLI_LIMITS.maxPathLength || /[\u0000-\u001f\u007f]/.test(p)) return null;
  const n = path.win32.normalize(p);
  if (!isAbsoluteWindowsPath(n)) return null;
  if (n.startsWith('\\\\')) return isWslRoot(n) ? n.replace(/\\+$/, '') : null;
  if (!/^[A-Za-z]:\\/.test(n)) return null;
  return n.length > 3 ? n.replace(/\\+$/, '') : n;
}

export class CliServer {
  private server: net.Server | null = null;
  private name: string | null = null;
  private readonly rate: CliRateLimit;

  constructor(private readonly deps: CliServerDeps) {
    this.rate = new CliRateLimit(deps.now);
  }

  /** The pipe's name while listening (new terminals get it), else null. */
  pipeName(): string | null {
    return this.server && this.deps.enabled() ? this.name : null;
  }

  async start(): Promise<void> {
    if (this.server) return;
    for (let attempt = 0; attempt < 3; attempt++) {
      const name = newPipeName();
      const server = net.createServer({ allowHalfOpen: false }, (socket) => this.serve(socket));
      server.maxConnections = 8;
      const ok = await new Promise<boolean>((resolve) => {
        server.once('error', () => resolve(false));
        server.listen(pipePath(name), () => resolve(true));
      });
      if (ok) {
        server.on('error', (e) => this.deps.log.warn(`splitnest command pipe: ${e.message}`));
        this.server = server;
        this.name = name;
        return;
      }
      server.close();
    }
    this.deps.log.warn('splitnest command: the pipe could not be opened');
  }

  stop(): void {
    this.server?.close();
    this.server = null;
    this.name = null;
  }

  private serve(socket: net.Socket): void {
    let buffer = '';
    let done = false;
    let taken = false; // the one request line was read
    const finish = (reply: CliReply) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.end(JSON.stringify(reply) + '\n');
    };
    const timer = setTimeout(() => {
      done = true;
      socket.destroy();
    }, CLI_LIMITS.readTimeoutMs);
    socket.setEncoding('utf8');
    socket.on('error', () => undefined);
    socket.on('data', (chunk: string) => {
      if (done || taken) return;
      buffer += chunk;
      const nl = buffer.indexOf('\n');
      if (nl < 0) {
        if (buffer.length > CLI_LIMITS.maxRequestBytes) {
          done = true;
          clearTimeout(timer);
          socket.destroy();
        }
        return;
      }
      const line = buffer.slice(0, nl).replace(/\r$/, '');
      // One request per connection: anything sent after the line is ignored, never buffered or run.
      taken = true;
      buffer = '';
      clearTimeout(timer);
      void this.handle(line).then(finish, () => finish({ ok: false, message: 'SplitNest could not do that.' }));
    });
  }

  /** One request line: who sent it, whether it's allowed, then the window does it. */
  async handle(line: string): Promise<CliReply> {
    if (!this.deps.enabled()) return { ok: false, message: 'The splitnest command is turned off in SplitNest (Settings > Workspaces).' };
    const parsed = parseCliRequest(line);
    if (!parsed) return { ok: false, message: 'SplitNest did not understand that request.' };
    const caller = this.deps.caller(parsed.token);
    if (!caller) return { ok: false, message: 'This terminal is not one SplitNest is running now. Use the command in a SplitNest terminal.' };
    const { request } = parsed;
    if (!this.rate.take(request.cmd)) return { ok: false, message: `Too many 'splitnest ${request.cmd}' requests in the last minute. Try again shortly.` };
    const action = await this.action(request, caller);
    if ('message' in action) return action;
    const reply = await this.deps.perform(caller.ownerId, action);
    if (request.cmd === 'task' && reply?.ok) this.deps.focusWindow();
    this.deps.log.info(`splitnest ${request.cmd}: ${reply?.ok ? 'done' : 'refused'}`);
    return reply ?? { ok: false, message: 'SplitNest did not answer in time.' };
  }

  private async action(request: CliRequest, caller: CliCaller): Promise<CliAction | CliReply> {
    const id = randomUUID();
    switch (request.cmd) {
      case 'open': {
        const folder = openablePath(request.path);
        if (!folder) return { ok: false, message: 'Only a folder on this PC or in WSL can be opened (not a network share).' };
        if (!(await this.deps.isDirectory(folder))) return { ok: false, message: 'That folder does not exist.' };
        this.deps.allowFolder(folder);
        // As the folder picker names it (ipc.ts), so the workspace can be saved.
        const name = (path.win32.basename(folder) || folder).slice(0, LIMITS.maxNameLength);
        return { id, cmd: 'open', path: folder, name };
      }
      case 'split':
        return { id, cmd: 'split', workspaceId: caller.workspaceId, paneId: caller.paneId, direction: request.direction, shell: request.shell };
      case 'task':
        return { id, cmd: 'task', workspaceId: caller.workspaceId, name: request.name, agent: request.agent };
    }
  }
}
