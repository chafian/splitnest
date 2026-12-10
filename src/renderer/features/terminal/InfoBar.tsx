// The info bar above a terminal (Settings › Appearance › Show info bar): the shell's folder, its Git
// branch and changes, and the Node version there. It keeps one height while on, so prompts never
// resize the terminal.
//
// - The folder comes from the shell's own reports (shared/folder-report.ts). From Enter until the
//   next prompt it is dimmed: the command may have changed it. Without a report yet, the folder the
//   terminal started in is shown, dimmed, and the tooltip says so.
// - Git: main checks the folder of a terminal on screen at each prompt, only in a trusted project's
//   repository (main/folder-status.ts). A result for another folder is never shown.
// - Node: the version of the node.exe that `node` starts there, in a Node project (PowerShell only),
//   read from the file's details by the shell; node is never run.
import { useEffect, useState } from 'react';
import { api } from '../../api';
import { Icon } from '../../components/Icon';
import { folderLine } from '../../../shared/folder-report';
import type { GitStatus } from '../../../shared/types';
import { gitLabel } from '../workspaces/git-label';
import type { ControllerSnapshot } from './terminal-controller';
import { shortFolder } from './info-bar';

export function InfoBar({ snap, visible, startedIn }: { snap: ControllerSnapshot; visible: boolean; startedIn: string }) {
  const { sessionId, folder } = snap;
  const active = visible && snap.status === 'running' && !!sessionId;
  const [git, setGit] = useState<{ folder: string; status: GitStatus | null } | null>(null);

  useEffect(() => {
    if (!sessionId) return;
    return api.onFolderStatus((e) => {
      if (e.sessionId === sessionId) setGit({ folder: e.folder, status: e.status });
    });
  }, [sessionId]);

  // Watched while on screen: stopped when hidden or ended.
  useEffect(() => {
    if (!active || !sessionId) return;
    return () => api.watchFolder(sessionId, null);
  }, [active, sessionId]);
  // Each new prompt (a new report): checked again.
  useEffect(() => {
    if (active && sessionId && folder?.current && folder.path) api.watchFolder(sessionId, folder.path);
  }, [active, sessionId, folder]);

  const path = folder?.path ?? (folder ? null : startedIn);
  const dim = !folder || !folder.current;
  const status = git && folder?.path && git.folder === folder.path ? git.status : null;
  const label = status ? gitLabel(status) : null;

  return (
    <div className="infobar" data-testid="info-bar">
      {path !== null && (
        <span className={`infobar__item infobar__folder${dim ? ' infobar__item--dim' : ''}`} title={folderLine(folder, startedIn)} data-testid="info-bar-folder">
          <Icon name="folder" size={12} />
          <span className="infobar__text">{shortFolder(path)}</span>
        </span>
      )}
      {label && (
        <span className={`infobar__item${dim ? ' infobar__item--dim' : ''}`} title={label.tooltip} data-testid="info-bar-git">
          <Icon name="gitBranch" size={12} />
          <span className="infobar__text">{label.branch}</span>
          {label.lines && (
            <span className="infobar__lines">
              <span className="ws-item__git-added">{label.lines.added}</span> <span className="ws-item__git-removed">{label.lines.removed}</span>
            </span>
          )}
          {label.dot && <span className="infobar__dot" aria-hidden="true" />}
        </span>
      )}
      {folder?.node && (
        <span
          className={`infobar__item${dim ? ' infobar__item--dim' : ''}`}
          title={`Node.js ${folder.node}: the node that \`node\` starts in this folder (read from node.exe's file details; SplitNest doesn't run it)`}
          data-testid="info-bar-node"
        >
          <span className="infobar__tag">node</span>
          <span className="infobar__text">{folder.node}</span>
        </span>
      )}
    </div>
  );
}
