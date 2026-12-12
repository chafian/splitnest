// Main asks the window to do a `splitnest` request (cli-server.ts) and waits for its answer.
// Each action has a new random id; an answer for an id main didn't send, or that came too late,
// is ignored. Only a checked short message goes back to the terminal.
import { CLI_LIMITS, parseCliReply, type CliAction, type CliReply } from '../shared/cli';

export interface CliWindow {
  /** The window's webContents id (the owner of its terminals). */
  id: number;
  send(action: CliAction): void;
}

export class CliBridge {
  private readonly pending = new Map<string, { resolve(reply: CliReply | null): void; timer: NodeJS.Timeout }>();

  constructor(
    private readonly window: () => CliWindow | null,
    private readonly timeoutMs: number = CLI_LIMITS.actionTimeoutMs,
  ) {}

  perform(ownerId: number, action: CliAction): Promise<CliReply | null> {
    const win = this.window();
    if (!win || win.id !== ownerId) return Promise.resolve(null);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(action.id);
        resolve(null);
      }, this.timeoutMs);
      this.pending.set(action.id, { resolve, timer });
      win.send(action);
    });
  }

  /** The window's answer (IPC cliDone). */
  done(id: unknown, raw: unknown): void {
    if (typeof id !== 'string') return;
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    clearTimeout(p.timer);
    p.resolve(parseCliReply(raw) ?? { ok: false, message: 'SplitNest could not do that.' });
  }
}
