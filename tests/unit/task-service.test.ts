// TaskService with a scripted Git: failures real Git rarely produces (a failed or timed-out
// `worktree add`, Git not installed), older Git's output, and the order operations run in.
import { describe, expect, it } from 'vitest';
import type { GitResult, GitRunner } from '../../src/main/git-runner';
import { MERGE_PROGRAM_KEYS } from '../../src/main/git-status';
import { statusPaths, TaskService } from '../../src/main/task-service';
import { fromGitPath } from '../../src/main/git-worktree';

const BASE = 'a'.repeat(40);
const ok = (stdout = ''): GitResult => ({ code: 0, stdout, stderr: '', timedOut: false });
const err = (code = 128, stderr = ''): GitResult => ({ code, stdout: '', stderr, timedOut: false });

type Handler = (cwd: string, args: string[]) => GitResult | null | Promise<GitResult | null>;

function fakeGit(handler: Handler, version: [number, number, number] | null = [2, 39, 0]) {
  const calls: { cwd: string; args: string[] }[] = [];
  const git: GitRunner = {
    side: 'windows',
    toGit: (p) => p,
    toWindows: fromGitPath,
    version: async () => version,
    run: async (cwd, args) => {
      calls.push({ cwd, args });
      return handler(cwd, args);
    },
    runMany: async (cwd, commands) => {
      const out: GitResult[] = [];
      for (const args of commands) {
        calls.push({ cwd, args });
        const r = await handler(cwd, args);
        if (r === null) return null;
        out.push(r);
      }
      return out;
    },
  };
  return { git, calls };
}

/** A repository at C:\fake\app on main, with only the main worktree; `add` decides how worktree add goes. */
function repoGit(add: Handler, nul = true): Handler {
  const list = nul ? ['worktree C:/fake/app', `HEAD ${BASE}`, 'branch refs/heads/main', '', ''].join('\0') : ['worktree C:/fake/app', `HEAD ${BASE}`, 'branch refs/heads/main', '', ''].join('\n');
  return (cwd, args) => {
    const a = args.join(' ');
    if (a === 'rev-parse --show-prefix') return ok('\n');
    if (a.startsWith('worktree list')) return ok(list);
    if (a === 'symbolic-ref --quiet HEAD') return ok('refs/heads/main\n');
    if (a === 'rev-parse --verify --quiet HEAD^{commit}') return ok(`${BASE}\n`);
    if (a.startsWith('for-each-ref')) return ok('refs/heads/main\n');
    if (a.startsWith('worktree add')) return add(cwd, args);
    if (a.startsWith('update-ref')) return ok();
    return err();
  };
}

const isDirectory = async (p: string) => /^C:\\fake\\app$/i.test(p);

describe('TaskService (scripted Git)', () => {
  it('creates with structured arguments: branch, folder next to the repository, base commit', async () => {
    const { git, calls } = fakeGit(repoGit(() => ok()));
    await new TaskService({ git, isDirectory }).create('C:\\fake\\app', 'Fix it');
    const add = calls.find((c) => c.args[0] === 'worktree' && c.args[1] === 'add')!;
    expect(add).toEqual({ cwd: 'C:\\fake\\app', args: ['worktree', 'add', '-b', 'splitnest/fix-it', 'C:\\fake\\app.worktrees\\fix-it', BASE] });
  });

  it('a failed worktree add deletes the new branch only while it is still the base commit', async () => {
    const { git, calls } = fakeGit(repoGit(() => err(128, 'fatal: something')));
    const r = await new TaskService({ git, isDirectory }).create('C:\\fake\\app', 'Fix it');
    expect(r).toMatchObject({ ok: false, error: { code: 'GIT_FAILED' } });
    expect(calls.at(-1)!.args).toEqual(['update-ref', '-d', 'refs/heads/splitnest/fix-it', BASE]);
    // No Git output in the message.
    if (!r.ok) expect(r.error.message).not.toMatch(/fatal|something|fix-it|fake/);
  });

  it('a timed-out worktree add says so', async () => {
    const { git } = fakeGit(repoGit(() => ({ code: null, stdout: '', stderr: '', timedOut: true })));
    expect(await new TaskService({ git, isDirectory }).create('C:\\fake\\app', 'x')).toMatchObject({ ok: false, error: { code: 'TIMEOUT' } });
  });

  it('Git not installed', async () => {
    const { git } = fakeGit(() => null, null);
    expect(await new TaskService({ git, isDirectory }).create('C:\\fake\\app', 'x')).toMatchObject({ ok: false, error: { code: 'GIT_NOT_FOUND' } });
    expect(await new TaskService({ git, isDirectory }).preview('C:\\fake\\app', 'x')).toMatchObject({ ok: false, error: { code: 'GIT_NOT_FOUND' } });
  });

  it('an invalid name is refused before Git runs', async () => {
    const { git, calls } = fakeGit(repoGit(() => ok()));
    const s = new TaskService({ git, isDirectory });
    for (const name of ['', '   ', 'a\nb', 'x'.repeat(81), 42, null, { name: 'x' }]) expect(await s.create('C:\\fake\\app', name)).toMatchObject({ ok: false, error: { code: 'INVALID_NAME' } });
    expect(calls).toEqual([]);
  });

  it('Git before 2.36 lists worktrees without -z, and the lines are read the same way', async () => {
    const { git, calls } = fakeGit(repoGit(() => ok(), false), [2, 34, 1]);
    const r = await new TaskService({ git, isDirectory }).preview('C:\\fake\\app', 'x');
    expect(r).toMatchObject({ ok: true, preview: { repoRoot: 'C:\\fake\\app', baseBranch: 'main', branch: 'splitnest/x' } });
    expect(calls.filter((c) => c.args[0] === 'worktree').every((c) => !c.args.includes('-z'))).toBe(true);
  });

  it('operations on one repository wait for each other; another repository doesn’t wait', async () => {
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const handler: Handler = async (cwd, args) => {
      if (args[0] === 'worktree' && args[1] === 'add') {
        order.push(`start ${args[4]}`);
        if (String(args[4]).includes('first')) await gate;
        order.push(`end ${args[4]}`);
        return ok();
      }
      const base = repoGit(() => ok())(cwd, args);
      if (cwd.toLowerCase().startsWith('c:\\other') && args[0] === 'worktree' && args[1] === 'list') return ok(['worktree C:/other/lib', `HEAD ${BASE}`, 'branch refs/heads/main', '', ''].join('\0'));
      return base;
    };
    const { git } = fakeGit(handler);
    const s = new TaskService({ git, isDirectory: async (p) => /^C:\\(fake\\app|other\\lib)$/i.test(p) });
    const first = s.create('C:\\fake\\app', 'first');
    await new Promise((r) => setTimeout(r, 20));
    const second = s.create('C:\\FAKE\\APP', 'second'); // same repository, other spelling
    const other = s.create('C:\\other\\lib', 'other');
    await other;
    expect(order).toEqual(['start C:\\fake\\app.worktrees\\first', 'start C:\\other\\lib.worktrees\\other', 'end C:\\other\\lib.worktrees\\other']);
    release();
    await Promise.all([first, second]);
    expect(order.slice(3)).toEqual(['end C:\\fake\\app.worktrees\\first', 'start C:\\fake\\app.worktrees\\second', 'end C:\\fake\\app.worktrees\\second']);
  });

  it('a failure in one operation doesn’t block the next on the same repository', async () => {
    let n = 0;
    const { git } = fakeGit(repoGit(() => (n++ === 0 ? err() : ok())));
    const s = new TaskService({ git, isDirectory });
    const [a, b] = await Promise.all([s.create('C:\\fake\\app', 'a'), s.create('C:\\fake\\app', 'b')]);
    expect(a.ok).toBe(false);
    expect(b.ok).toBe(false); // the scripted list never shows the new worktree, so it isn't confirmed…
    if (!b.ok) expect(b.error.code).toBe('GIT_FAILED'); // …but it ran.
    expect(n).toBe(2);
  });
});

describe('settings are checked in the folder where Git runs', () => {
  const REPO = 'C:\\fake\\app';
  const TASK = 'C:\\fake\\app.worktrees\\t';
  const task = { repoRoot: REPO, subPath: '', baseBranch: 'main', baseCommit: BASE, branch: 'splitnest/t', worktreePath: TASK, taskRoot: TASK };
  const list = ['worktree C:/fake/app', `HEAD ${BASE}`, 'branch refs/heads/main', '', 'worktree C:/fake/app.worktrees/t', `HEAD ${BASE}`, 'branch refs/heads/splitnest/t', '', ''].join('\0');
  const none = err(1);
  const cutOff: GitResult = { ...ok(), overflow: true };
  const late: GitResult = { ...ok(), timedOut: true };
  const isConfig = (args: string[], section: string) => args.includes('--get-regexp') && args.at(-1)!.startsWith(section === 'merge' ? '^(merge' : '^filter');

  /** One commit to merge, everything clean; `answer` decides what the settings checks say. */
  function finishing(answer: (cwd: string, section: 'filter' | 'merge') => GitResult | null) {
    return fakeGit((cwd, args) => {
      const a = args.join(' ');
      if (isConfig(args, 'filter')) return answer(cwd, 'filter');
      if (isConfig(args, 'merge')) return answer(cwd, 'merge');
      if (a.includes('worktree list')) return ok(list);
      if (a.includes('--git-path')) return ok('');
      if (a.includes('rev-parse --verify')) return ok(`${BASE}\n`);
      if (a.includes('merge-base')) return ok(`${BASE}\n`);
      if (a.includes('rev-list --left-right')) return ok('0\t1\n');
      if (a.includes('rev-list --count')) return ok('1\n');
      return ok();
    });
  }
  const service = (git: GitRunner) => new TaskService({ git, isDirectory: async () => true });
  const statusIn = (calls: { cwd: string; args: string[] }[], cwd: string) => calls.filter((c) => c.cwd === cwd && c.args.includes('status'));

  it('Finish previews the merge when no setting names a merge program, or only the user’s own do', async () => {
    for (const merge of [none, ok('global\0merge.mine.driver\nx\0')]) {
      const { git, calls } = finishing((_cwd, section) => (section === 'merge' ? merge : none));
      expect(await service(git).finishCheck(task)).toMatchObject({ ok: true, check: { preview: 'clean', mergeFolderDirty: false } });
      const at = (f: (args: string[]) => boolean) => calls.findIndex((c) => c.cwd === REPO && f(c.args));
      const checked = at((args) => isConfig(args, 'merge'));
      expect(checked).toBeGreaterThanOrEqual(0);
      expect(checked).toBeLessThan(at((args) => args.includes('merge-tree')));
      expect(calls.find((c) => c.args.includes('merge-tree'))!.args.slice(0, 4)).toEqual(['--no-optional-locks', '-c', 'merge.renormalize=false', 'merge-tree']);
      expect(statusIn(calls, REPO)).toHaveLength(1);
    }
  });

  it('the preview’s check covers merge programs and every kind of filter, nothing else', () => {
    const keys = new RegExp(MERGE_PROGRAM_KEYS);
    for (const k of ['merge.x.driver', 'merge.a.b.driver', 'filter.x.clean', 'filter.x.smudge', 'filter.x.process']) expect(keys.test(k), k).toBe(true);
    for (const k of ['merge.x.name', 'merge.conflictstyle', 'merge.renormalize', 'filter.x.required', 'remerge.x.driver']) expect(keys.test(k), k).toBe(false);
  });

  it('Finish skips the preview when the repository names a merge program or that can’t be checked', async () => {
    for (const merge of [ok('local\0merge.x.driver\nx\0'), ok('worktree\0merge.x.driver\nx\0'), ok('local\0filter.x.smudge\nx\0'), err(128), cutOff, late, null]) {
      const { git, calls } = finishing((cwd, section) => (section === 'merge' && cwd === REPO ? merge : none));
      expect(await service(git).finishCheck(task)).toMatchObject({ ok: true, check: { preview: 'unknown', conflicts: [], commitsToMerge: 1 } });
      expect(calls.some((c) => c.args.includes('merge-tree'))).toBe(false);
    }
  });

  it('Finish and merge don’t compare files in the base folder when its own filters aren’t ruled out', async () => {
    for (const [filter, code] of [
      [ok('worktree\0filter.x.clean\nx\0'), 'CHANGES_NOT_CHECKED'],
      [err(128), 'GIT_FAILED'],
      [cutOff, 'GIT_FAILED'],
      [late, 'GIT_FAILED'],
      [null, 'GIT_FAILED'],
    ] as const) {
      const { git, calls } = finishing((cwd, section) => (section === 'filter' && cwd === REPO ? filter : none));
      expect(await service(git).finishCheck(task)).toMatchObject({ ok: false, error: { code } });
      expect(await service(git).merge(task)).toMatchObject({ ok: false, error: { code } });
      expect(statusIn(calls, REPO)).toEqual([]);
      expect(calls.some((c) => c.args[0] === 'merge' || c.args.includes('merge-tree'))).toBe(false);
    }
  });

  it('the summary compares nothing after a cut-off or late settings check', async () => {
    for (const [filter, code] of [[cutOff, 'GIT_FAILED'], [late, 'TIMEOUT']] as const) {
      const { git, calls } = finishing(() => filter);
      expect(await service(git).summary(task)).toMatchObject({ ok: false, error: { code } });
      expect(calls.some((c) => c.args.includes('status') || c.args.includes('diff'))).toBe(false);
    }
    const { git, calls } = finishing(() => none);
    expect((await service(git).summary(task)).ok).toBe(true);
    expect(statusIn(calls, TASK)).toHaveLength(1);
  });
});

describe('Commit all fails closed', () => {
  const task = {
    repoRoot: 'C:\\fake\\app',
    subPath: '',
    baseBranch: 'main',
    baseCommit: BASE,
    branch: 'splitnest/t',
    worktreePath: 'C:\\fake\\app.worktrees\\t',
    taskRoot: 'C:\\fake\\app.worktrees\\t',
  };
  const list = ['worktree C:/fake/app', `HEAD ${BASE}`, 'branch refs/heads/main', '', 'worktree C:/fake/app.worktrees/t', `HEAD ${BASE}`, 'branch refs/heads/splitnest/t', '', ''].join('\0');

  it('when Git can’t list the unresolved files, nothing is staged or committed', async () => {
    const { git, calls } = fakeGit((_cwd, args) => {
      if (args[0] === 'worktree' && args[1] === 'list') return ok(list);
      if (args.includes('--diff-filter=U')) return err(128, 'fatal: something');
      return ok();
    });
    const s = new TaskService({ git, isDirectory: async () => true });
    expect(await s.commitAll(task, 'message')).toMatchObject({ ok: false, error: { code: 'GIT_FAILED' } });
    expect(calls.some((c) => c.args.includes('add') || c.args.includes('commit'))).toBe(false);
  });

  it('Bring in the base: when Git can’t tell whether conflicts are left, the task folder is left as it is (no abort)', async () => {
    const { git, calls } = fakeGit((_cwd, args) => {
      const a = args.join(' ');
      if (args[0] === 'worktree' && args[1] === 'list') return ok(list);
      if (a.includes('rev-parse --git-path')) return ok(''); // nothing in progress before
      if (a.includes('status --porcelain=v2')) return ok(''); // clean
      if (a.includes('rev-parse --verify --quiet refs/heads/')) return ok(`${BASE}\n`);
      if (args[0] === 'merge' && args[1] === '--no-edit') return err(1, 'CONFLICT');
      if (args.includes('--diff-filter=U')) return err(128, 'fatal');
      return ok();
    });
    const s = new TaskService({ git, isDirectory: async () => true });
    expect(await s.updateFromBase(task)).toMatchObject({ ok: false, error: { code: 'GIT_FAILED' } });
    expect(calls.some((c) => c.args.includes('--abort'))).toBe(false);
  });

  it('when Git lists an unresolved path that can’t be checked safely, nothing is committed', async () => {
    const { git, calls } = fakeGit((_cwd, args) => {
      if (args[0] === 'worktree' && args[1] === 'list') return ok(list);
      if (args.includes('--diff-filter=U')) return ok('../outside.txt\0');
      return ok();
    });
    const s = new TaskService({ git, isDirectory: async () => true });
    expect(await s.commitAll(task, 'message')).toMatchObject({ ok: false, error: { code: 'GIT_FAILED' } });
    expect(calls.some((c) => c.args.includes('commit'))).toBe(false);
  });
});

describe('statusPaths', () => {
  it('lists changed, renamed, unmerged and untracked paths, spaces included', () => {
    const out = [
      '1 .M N... 100644 100644 100644 aaa bbb my file.txt',
      '2 R. N... 100644 100644 100644 aaa bbb R100 new name.txt',
      'old name.txt',
      'u UU N... 100644 100644 100644 100644 aaa bbb ccc both.txt',
      '? dir/new file.md',
      '! ignored.log',
      '',
    ].join('\0');
    expect(statusPaths(out)).toEqual(['my file.txt', 'new name.txt', 'both.txt', 'dir/new file.md']);
    expect(statusPaths('')).toEqual([]);
  });
});
