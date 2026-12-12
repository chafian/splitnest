// New task on a workspace that can't start one yet: says why, and for a folder without a repository
// (or a repository without commits) shows exactly what "Set up Git here" / "Make a first commit"
// would do. Main looks and does it (src/main/git-setup.ts); nothing changes until the user confirms.
import { useEffect, useState } from 'react';
import { Dialog } from '../../components/Dialog';
import { api } from '../../api';
import { GIT_SETUP_LIMITS, IDENTITY_COMMANDS, SETUP_COMMIT_MESSAGE, setupGitignore, type GitSetupCheck, type GitSetupError } from '../../../shared/git-setup';
import type { Workspace } from '../../../shared/types';
import { sizeText } from './task-text';

interface Props {
  workspace: Workspace | null;
  /** Ready for a task (now, or once set up): the New task dialog takes over. */
  onReady(workspaceId: string): void;
  /** The project isn't trusted: the trust question takes over. */
  onTrust(workspaceId: string): void;
  onClose(): void;
}

const SHOWN_FILES = 200;

export function TaskSetupDialog(props: Props) {
  const { workspace } = props;
  const id = workspace?.id ?? null;
  const [check, setCheck] = useState<GitSetupCheck | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<GitSetupError | null>(null);
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (!id) return;
    let alive = true;
    setCheck(null);
    setTicked(new Set());
    setProblem(null);
    void api.taskSetupCheck(id).then((c) => {
      if (!alive) return;
      if (c.kind === 'ready') props.onReady(id);
      else setCheck(c);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per workspace (and per "Look again")
  }, [id, round]);

  const preview = check?.kind === 'setup' ? check.preview : null;
  const run = async () => {
    if (!id || !preview || busy) return;
    setBusy(true);
    setProblem(null);
    const r = await api.taskSetupRun(id, preview.key, [...ticked]);
    setBusy(false);
    if (r.ok) props.onReady(id);
    else setProblem(r.error);
  };
  const toggle = (path: string) =>
    setTicked((old) => {
      const next = new Set(old);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const title = preview?.mode === 'commit' ? 'Make a first commit' : preview ? 'Set up Git here' : 'New agent task';
  const included = preview ? preview.files.length + ticked.size + (preview.gitignore !== null ? 1 : 0) : 0;
  const includedBytes = preview ? preview.totalBytes + preview.leftOut.filter((l) => ticked.has(l.path)).reduce((n, l) => n + l.size, 0) : 0;
  const gitignore = preview?.gitignore !== null && preview ? setupGitignore(preview.leftOut.filter((l) => !ticked.has(l.path)).map((l) => l.path)) : null;

  if (!workspace) return null;
  return (
    <Dialog
      title={title}
      open={!!workspace}
      onClose={() => !busy && props.onClose()}
      width={600}
      className="task-dialog setup-dialog"
      footer={
        <>
          <button type="button" className="button" onClick={props.onClose} disabled={busy}>
            {preview ? 'Cancel' : 'Close'}
          </button>
          {check?.kind === 'untrusted' && id && (
            <button type="button" className="button button--primary" data-testid="setup-trust" onClick={() => props.onTrust(id)}>
              Trust…
            </button>
          )}
          {problem?.code === 'CHANGED' && (
            <button type="button" className="button" onClick={() => setRound((n) => n + 1)} disabled={busy}>
              Look again
            </button>
          )}
          {preview && (
            <button type="button" className="button button--primary" data-testid="setup-run" onClick={() => void run()} disabled={busy || problem?.code === 'CHANGED'}>
              {busy ? 'Working…' : preview.mode === 'commit' ? 'Make the first commit' : 'Set up Git and commit'}
            </button>
          )}
        </>
      }
    >
      <div data-testid="setup-dialog" data-kind={check?.kind ?? 'checking'}>
        {!check && <p className="settings__hint">Checking this folder…</p>}

        {check?.kind === 'untrusted' && (
          <p className="task-dialog__intro" data-testid="setup-reason">
            You haven’t said you trust this project, so SplitNest doesn’t run Git in it, and agent tasks need Git. Trust it only if you know where it comes from.
          </p>
        )}

        {check?.kind === 'refused' && (
          <>
            <p className="task-dialog__intro">An agent task needs a Git repository with at least one commit: each task gets its own branch and folder.</p>
            <p className="task-dialog__error" data-testid="setup-refused" data-code={check.error.code}>
              {check.error.message}
            </p>
            {check.error.code === 'NO_IDENTITY' && <IdentityCommands />}
          </>
        )}

        {preview && (
          <>
            <p className="task-dialog__intro" data-testid="setup-reason">
              {preview.mode === 'commit'
                ? 'An agent task starts from a commit, and this repository has none yet. SplitNest can make the first one with the files below.'
                : 'An agent task needs a Git repository: each task gets its own branch and folder. This folder isn’t in one yet. SplitNest can make one here and commit the files below.'}
            </p>
            {preview.ignoredRepository && (
              <p className="settings__hint" data-testid="setup-ignored-repo">
                There is a repository in <code>{preview.ignoredRepository}</code>, but SplitNest doesn’t use a repository in your home folder or at the top of a drive
                for the folders below it. This makes a separate repository for this folder only.
              </p>
            )}
            <dl className="task-dialog__facts">
              <dt>Folder</dt>
              <dd>
                <code>{preview.folder}</code>
              </dd>
              <dt>Does</dt>
              <dd>
                {preview.mode === 'init' && (
                  <>
                    <code>git init</code>,{' '}
                  </>
                )}
                {gitignore !== null && 'writes .gitignore, '}
                adds the files below, and commits them as “{SETUP_COMMIT_MESSAGE}”. No remote, nothing is pushed.
              </dd>
              <dt>Author</dt>
              <dd>
                {preview.identity.name} &lt;{preview.identity.email}&gt;
              </dd>
              <dt>Commit</dt>
              <dd data-testid="setup-summary">
                {included} {included === 1 ? 'file' : 'files'}, {sizeText(includedBytes)}
              </dd>
            </dl>

            <details className="setup-dialog__files">
              <summary>Files in the commit</summary>
              <ul data-testid="setup-files">
                {preview.files.slice(0, SHOWN_FILES).map((f) => (
                  <li key={f.path}>
                    <code>{f.path}</code> <span className="setup-dialog__size">{sizeText(f.size)}</span>
                  </li>
                ))}
                {gitignore !== null && (
                  <li>
                    <code>.gitignore</code> <span className="setup-dialog__size">new</span>
                  </li>
                )}
                {preview.files.length > SHOWN_FILES && <li className="settings__hint">and {preview.files.length - SHOWN_FILES} more</li>}
              </ul>
            </details>

            {preview.leftOut.length > 0 && (
              <div className="setup-dialog__left-out" data-testid="setup-left-out">
                <p className="task-dialog__note">Left out, unless you tick them:</p>
                <ul>
                  {preview.leftOut.slice(0, SHOWN_FILES).map((l) => (
                    <li key={l.path}>
                      <label>
                        <input type="checkbox" checked={ticked.has(l.path)} onChange={() => toggle(l.path)} data-testid="setup-include" data-path={l.path} /> <code>{l.path}</code>{' '}
                        <span className="setup-dialog__size">
                          {l.reason === 'secret' ? 'looks like keys or passwords' : `${sizeText(l.size)}, over ${sizeText(GIT_SETUP_LIMITS.largeFileBytes)}`}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {preview.leftOutFolders.length > 0 && (
              <p className="settings__hint" data-testid="setup-left-out-folders">
                Folders left out (dependencies and build output): {preview.leftOutFolders.map((f) => f.replace(/\/$/, '')).join(', ')}.
              </p>
            )}
            {gitignore !== null && (
              <details className="setup-dialog__files">
                <summary>The new .gitignore</summary>
                <pre data-testid="setup-gitignore">{gitignore}</pre>
              </details>
            )}
            {problem && (
              <p className="task-dialog__error" data-testid="setup-problem" data-code={problem.code}>
                {problem.message}
              </p>
            )}
            {problem?.code === 'NO_IDENTITY' && <IdentityCommands />}
          </>
        )}
      </div>
    </Dialog>
  );
}

function IdentityCommands() {
  return (
    <pre className="setup-dialog__commands" data-testid="setup-identity">
      {IDENTITY_COMMANDS.join('\n')}
    </pre>
  );
}
