// The `splitnest` command's requests (open, split, task), as they travel from a terminal to main
// over a local named pipe and from main to the window. See src/main/cli-server.ts.
//
// Anything running in a SplitNest terminal can send these (agents and project scripts included),
// so every action is harmless or waits for the user: `open` keeps the trust question, `task` only
// opens the New agent task dialog. Nothing here reads terminal output, types into a terminal, lists
// workspaces, or finishes, merges or discards a task.
import { isTaskAgent, type TaskAgent } from './tasks';

/** The terminal's key (one per terminal, random, never saved) and the pipe's name. */
export const CLI_TOKEN_VAR = 'SPLITNEST_CLI_TOKEN';
export const CLI_PIPE_VAR = 'SPLITNEST_CLI_PIPE';

export const CLI_LIMITS = {
  /** One request per connection, a single line of JSON. */
  maxRequestBytes: 16 * 1024,
  maxPathLength: 1024,
  maxNameLength: 200,
  maxShellLength: 100,
  /** How long a connection may take to send its request. */
  readTimeoutMs: 5_000,
  /** How long the window may take to answer. */
  actionTimeoutMs: 15_000,
} as const;

/** Requests per minute, across all terminals: a runaway script can't open hundreds of panes. */
export const CLI_RATE_PER_MINUTE = { open: 6, split: 12, task: 3 } as const;

export type CliSplitDirection = 'right' | 'down';

/** What a terminal asks for (validated by parseCliRequest). */
export type CliRequest =
  | { cmd: 'open'; path: string }
  | { cmd: 'split'; direction: CliSplitDirection; shell: string | null }
  | { cmd: 'task'; name: string; agent: TaskAgent | null };

/** What main asks the window to do: the request plus where it came from. */
export type CliAction =
  | { id: string; cmd: 'open'; path: string; name: string }
  /** `paneId`: the asking session's pane id, which is its terminal tab's id in the window. */
  | { id: string; cmd: 'split'; workspaceId: string; paneId: string; direction: CliSplitDirection; shell: string | null }
  | { id: string; cmd: 'task'; workspaceId: string; name: string; agent: TaskAgent | null };

/** The answer the terminal gets: printed, and `ok` decides the exit code (0 or 1). */
export interface CliReply {
  ok: boolean;
  message: string;
}

const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max && !/[\0\r\n]/.test(v);

/**
 * A request line, parsed and checked: the token and the command's fields, nothing else. Returns
 * null for anything malformed (unknown fields included).
 */
export function parseCliRequest(line: string): { token: string; request: CliRequest } | null {
  if (line.length > CLI_LIMITS.maxRequestBytes) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1 || !(typeof r.token === 'string' && /^[0-9a-f]{64}$/.test(r.token))) return null;
  const allowed = (keys: string[]) => Object.keys(r).every((k) => ['v', 'token', 'cmd', ...keys].includes(k));
  switch (r.cmd) {
    case 'open':
      if (!allowed(['path']) || !str(r.path, CLI_LIMITS.maxPathLength)) return null;
      return { token: r.token, request: { cmd: 'open', path: r.path } };
    case 'split': {
      if (!allowed(['direction', 'shell'])) return null;
      if (r.direction !== 'right' && r.direction !== 'down') return null;
      if (r.shell !== undefined && r.shell !== null && !(str(r.shell, CLI_LIMITS.maxShellLength) && /^[A-Za-z0-9:._ -]+$/.test(r.shell))) return null;
      return { token: r.token, request: { cmd: 'split', direction: r.direction, shell: typeof r.shell === 'string' ? r.shell : null } };
    }
    case 'task': {
      if (!allowed(['name', 'agent']) || !str(r.name, CLI_LIMITS.maxNameLength)) return null;
      if (r.agent !== undefined && r.agent !== null && r.agent !== 'none' && !isTaskAgent(r.agent)) return null;
      return { token: r.token, request: { cmd: 'task', name: r.name, agent: isTaskAgent(r.agent) ? r.agent : null } };
    }
    default:
      return null;
  }
}

/** A reply from the window, checked (main never forwards anything else to the terminal). */
export function parseCliReply(raw: unknown): CliReply | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.ok !== 'boolean' || typeof r.message !== 'string' || r.message.length > 500) return null;
  return { ok: r.ok, message: r.message };
}

/** Sliding one-minute windows per command. */
export class CliRateLimit {
  private readonly times = new Map<CliRequest['cmd'], number[]>();

  constructor(private readonly now: () => number = Date.now) {}

  /** True if this request may run now (and counts it). */
  take(cmd: CliRequest['cmd']): boolean {
    const t = this.now();
    const recent = (this.times.get(cmd) ?? []).filter((x) => t - x < 60_000);
    if (recent.length >= CLI_RATE_PER_MINUTE[cmd]) {
      this.times.set(cmd, recent);
      return false;
    }
    recent.push(t);
    this.times.set(cmd, recent);
    return true;
  }
}
