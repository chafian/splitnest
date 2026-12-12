# Changelog

All notable changes to SplitNest. Release notes on GitHub are taken from the section for each version.

## 0.7.0 (2026-12-12)

Open a folder, split a terminal and start an agent task from the command line, with the `splitnest` command in every SplitNest terminal.

- **`splitnest` command: open, split and task** (on by default; Settings › Workspaces › *splitnest command*): in a SplitNest terminal, `splitnest open [folder]` opens a folder as a workspace (or selects it), `splitnest split [--right|--down] [--shell SHELL]` splits that terminal's pane, and `splitnest task NAME [--agent claude|codex|gemini|none]` opens the New agent task dialog filled in: nothing starts until you click *Create task*. Works in PowerShell and in WSL (through Windows interop). Agents and scripts in those terminals can use it too, so it can't do more: it can't finish, merge or discard a task, read or type into terminals, or list your workspaces; a folder it opens is still asked about before Git runs there; network folders are refused, and a script can't open more than a few panes or dialogs a minute. Each terminal has its own key, valid only while that terminal runs, sent over a local pipe that changes every time SplitNest starts; text a terminal prints can't trigger it.
- **Fixed**: the *New agent task* tooltip on a repository without commits no longer promises a first commit where SplitNest doesn't make one (your home folder): it says to click for the next step.

## 0.6.0 (2026-12-12)

An info bar above each terminal that follows `cd`, an optional terminal background, and New agent task on every workspace, with *Set up Git here* for folders that aren't in a repository yet.

- **Info bar** (on by default; Settings › Appearance › *Show info bar*): a thin line above each terminal shows its folder, following `cd`; the Git branch and changed lines there; and in a Node project in PowerShell, the Node version that `node` starts (read from `node.exe`'s file details: SplitNest never runs it). Git runs for it only in the repository of a project you trust: not in another repository a terminal goes to, nor in one nested inside your project. The bar keeps one height, so prompts never resize the terminal; from Enter until the next prompt it is dimmed.
- **Folder tracking**: a terminal's tab tooltip follows `cd` in Windows PowerShell and WSL bash (PowerShell 7 uses the same code but has not been tested). From Enter until the next prompt it says *Folder at the last prompt*, so an old folder is never called the current one. Your profile and `.bashrc` aren't changed, custom prompts keep working, and the folder isn't logged or saved by this. If a prompt tool or `.bashrc` replaces SplitNest's prompt code, the folder isn't followed.
- **Terminal background** (Settings › Appearance, off by default): *Dust* adds a faint, still pattern over every terminal in the theme's own colour. It applies at once to open terminals, ignores the mouse, stays faint enough to keep text readable in every theme, and is hidden when Windows asks for more contrast.
- **New agent task is easier to find, and Set up Git here**: the task button is now on every workspace (dimmed when a task can't start yet), and clicking it says why: the project isn't trusted yet, the folder isn't in a Git repository (a repository in your home folder or at the top of a drive isn't used for the folders below it), or the repository has no commits. *Set up Git here* and *Make a first commit* show exactly what they would do before anything changes: the files in the first commit, the ones left out (names that look like keys or passwords, files over 10 MB, `node_modules`, `dist`, `build`, `.venv`, `__pycache__`; tick a file to include it), the `.gitignore` written when there is none, and your Git name and email. Then `git init` (for a new repository), and one commit, *Initial commit*: no remote is added and nothing is pushed. Not offered for your home folder, the top of a drive, Windows or program folders, network or WSL folders, or more than 5,000 files or 500 MB. The folder is trusted once you set it up.
- **API prices updated** (as of 2026-12-12) for the session cost: GPT-5.6 Sol now costs more ($5 input, $30 output per million tokens), and GPT-6.3 Astra and Gemini 4 Neon are added.
- **Fixed**: a new agent task's Changes panel now shows new files by itself, without Refresh, and no longer briefly says *That workspace no longer exists* as the task opens.

## 0.5.2 (2026-12-09)

More protection for projects you don't trust: SplitNest asks before running Git in a new project, and discarding an agent task is safer. Please update.

- **Trust question for projects**: the first time you open a folder in a Git repository, SplitNest asks whether you trust it, and it doesn't run Git there until you answer: no sidebar Git status, Source Control or agent tasks. *Don’t trust* keeps the folder working in terminals, the explorer and the editor, with no Git. The sidebar shows *Trust this project?* or *Restricted* on the workspace; click it to change your answer. *Settings › Workspaces › Trusted projects* lists your decisions, and *Remove* means you'll be asked again. Workspaces you already had when you update are trusted, so nothing changes for them. Agent tasks follow their repository's decision.
- **Safer task discard**: Discard in Finish is refused when a file it lists was edited after you looked (not only when files or commits were added), and a commit the agent makes at the last moment keeps the task's branch instead of being deleted with it. Stopping the agent before discarding is still the safe habit.
- **Still be careful**: a project you trust can still make Git start programs, and these fixes don't cover every risk. Only trust projects you know, and don't open projects from people you don't trust, such as a downloaded ZIP that contains a `.git` folder.

## 0.5.1 (2026-12-02)

Security fixes for opening projects you don't trust. Please update.

- **Safer Git checks**: more protection when SplitNest checks a project with Git: in the sidebar, Source Control and agent tasks, in Windows and WSL. Keep Git up to date too: some of the protection needs Git 2.38 or newer.
- **Safer discard**: Source Control doesn't discard a file if it can't check the file's current content, and doesn't restore a deleted file over something that is there now.
- **Still be careful**: don't open projects from people you don't trust, such as a downloaded ZIP that contains a `.git` folder. These fixes don't cover every risk, and more protection is planned.

## 0.5.0 (2026-11-18)

See what each agent session costs: context, tokens, working time and API-equivalent cost for Claude Code, Codex and Gemini CLI, right in the pane.

- **Agent session usage**: a tab where Claude Code, Codex or Gemini CLI runs shows its session in the pane header with the agent's icon: context use, tokens and API-equivalent cost (`ctx 21% · 312K tokens · $0.30`); click it for each model's tokens (input, cache reads and writes, output), the context against the model's window, when the session started, the agent's working time (Claude Code, Codex), and what the cost means. The tab's and the workspace's tooltips carry the totals. The numbers come from the agent's own session file on this PC, for the conversation SplitNest already finds for Resume; SplitNest keeps only numbers, model names and times from it, never the conversation, and sends nothing anywhere. The cost uses the providers' public API prices shipped with SplitNest (Anthropic, OpenAI, Google; as of 2026-11-18): it is what the tokens would cost on the API, not what a subscription charges, and a model without a known price shows "unknown". When the agent exits, its last numbers stay, marked as ended. *Settings → Workspaces → Show agent session usage* and *Show API-equivalent cost* (both on by default) turn them off.

## 0.4.0 (2026-11-15)

Source Control for every repository, plus three things that make SplitNest a better home for agents: ports per workspace, screenshots pasted into agents, and notifications from any program.

- **Source Control for any workspace in a Git repository**: the docked panel (**Ctrl+Shift+G**) on a normal workspace shows the branch with what is ahead and behind its upstream, the staged changes and the other changes (new files and conflicts included), each file's diff as a tab, and buttons to stage, unstage and discard. Commit what is staged with **Ctrl+Enter** (or *Stage all and commit*); your hooks run as in a terminal, and a refusal shows Git's own message. **Push** (a branch without an upstream asks where first, then tracks it; never forced) and **Pull** (fast-forward only: when both sides moved it stops and says so, and never creates a merge). Discard asks first and is refused if the file changed since. Sign-in is Git's own credential helper; SplitNest never reads or stores credentials. Repositories inside WSL use their own Git. Agent tasks keep their Changes panel and Finish.
- **Ports per workspace**: when a program in a workspace's terminals listens on a port (a dev server on 5173, an API on 3000), the port appears as a chip under the workspace in the sidebar; click it to open `http://localhost:<port>` in your browser. The terminal's tooltip lists its ports, and the command palette can open or copy each one. Ports are found from the processes each terminal started, in PowerShell and in WSL (where WSL forwards them to Windows); the agent CLI's own ports (such as Claude Code's IDE connection) are left out. SplitNest never connects to them. *Settings → Workspaces → Show listening ports* turns it off.
- **Paste screenshots into agents**: with an image on the clipboard (Win+Shift+S, *Copy image* in a browser), **Ctrl+V** or right-click in a terminal saves it as a PNG and types its path at the prompt, so Claude Code, Codex or Gemini CLI attaches it. Files copied in Explorer paste as their paths, and files dragged onto a terminal type their paths too. In WSL tabs the paths are Linux paths (from the distribution's `wslpath`). Pasted images stay on this PC, in SplitNest's own temp folder, and are deleted after a day and when SplitNest quits. Text paste is unchanged.
- **Notifications from any program, and `splitnest notify`**: a program in a terminal can raise SplitNest's notifications (in-app notice, Windows notification, taskbar flash, inbox) with the escape codes other terminals use: OSC 9 (iTerm2: Codex, Claude Code's `iterm2` channel), OSC 777 (Ghostty, WezTerm) and OSC 99 (kitty). Windows Terminal's progress and folder codes (`9;4`, `9;9`) don't notify. In SplitNest's PowerShell and WSL terminals, `splitnest notify "Tests passed"` (with `--title` for a title) does the same, for example `npm test; splitnest notify "Tests done"`. A notice reads "PowerShell sent a notification" and names the workspace and tab; the program's text is included only with *Include what the agent wrote* on. One notification per tab per event (an agent that sends OSC 9 as it finishes notifies once), at most six a minute per tab. *Settings → Notifications → Notifications sent by programs* turns them off.

## 0.3.0 (2026-11-14)

Agent tasks: run several agents on one repository at once, each in its own Git worktree, and review and merge their work from SplitNest.

- **New agent task** (the branch button on a repository's row, or the command palette) creates a Git worktree next to the repository on a new branch `splitnest/<name>`, opens it as a workspace under the one it came from, and starts Claude Code, Codex or Gemini CLI there. Each agent works in its own folder and branch, so agents don't change each other's files, and your own folder, branch and uncommitted changes are left alone.
- **Changes panel** (**Ctrl+Shift+G**): docked next to the task's terminals, it lists the files the task changed compared with where it left its branch (committed or not, new files included) and updates by itself while the agent works. Each file's changes open as a **diff tab** beside the terminal.
- **In the sidebar**, each task is one line with its `+added −removed`; the tooltip has its branch, commits and what isn't committed yet.
- **Finish** commits what is left, merges the task into the branch it came from (checked for conflicts first, and undone at once if a merge stops) and deletes its folder and branch. Conflicts are resolved inside the task with *Bring in latest <branch>*. *Discard* deletes a task after listing exactly what is lost.
- **WSL**: for a repository stored inside WSL, tasks use that distribution's own Git and run in WSL. Tasks of a repository on a Windows drive run in PowerShell.
- Agent tasks are on by default; *Settings → Workspaces → Agent tasks* turns them off.
- **Look and feel**: dropdowns in SplitNest's own style (keyboard as before), text fields show focus with a quiet 1 px gray border instead of a blue ring, and the title bar's bottom border now runs under the window buttons.

## 0.2.2 (2026-11-13)

Exact Resume in WSL tabs, a welcome guide on the first screen, and release notes before you restart for an update.

- **Exact Resume in WSL tabs**: SplitNest now finds which Claude Code, Codex or Gemini CLI conversation runs in a WSL terminal (from the agent's files in your Linux home, read through `\\wsl.localhost`; Claude Code by its Linux process), so after a restart Resume starts WSL in the agent's folder and reopens that conversation, instead of opening the agent's list. Nothing is written in the distribution.
- **Welcome guide**: the first screen now explains workspaces, split panes and agents (tab state and the inbox) in three short cards, with their shortcuts.
- **Release notes before you restart**: the *Update ready* notice has a *Release notes* button that opens the latest release on GitHub in your browser, so you can see what changed before restarting.

## 0.2.1 (2026-11-13)

Feedback links, a What's new notice after updates, Resume for Gemini CLI, and agent detection in WSL tabs.

- **Feedback links**: Settings → About → Feedback, and the command palette (*Report a bug*, *Suggest a feature*, *Questions and ideas*), open the GitHub issue forms and Discussions in your browser. The bug form arrives with your SplitNest version filled in; nothing is sent until you submit it.
- **What's new after an update**: the first time a newer version starts, a notice names it and offers its release notes on GitHub (opened in your browser only if you click). It appears once per version and never on a first install. Settings → About also links to the current version's release notes.
- **Resume Gemini CLI conversations**: after a restart, a terminal where Gemini CLI was running offers *Resume Gemini CLI*, which types `gemini --resume <id>` in that folder, like Claude Code and Codex. SplitNest reads only the first line of Gemini CLI's session file and its project list, never conversation text. When the exact conversation isn't known, Resume runs `gemini --resume` (its most recent conversation in that folder).
- **Agents in WSL tabs are found like in PowerShell tabs**: SplitNest now sees the Linux processes started in its WSL terminals, so agents that don't report their state themselves get their logo and state there too, and their end is noticed. It works with a marker variable each WSL terminal passes in and one small helper per distribution in use that reads only `/proc`; nothing is installed or written in the distribution.

## 0.2.0 (2026-11-12)

First public release with an installer.

- **Windows installer** (`SplitNest-win32-x64-Setup.exe`): installs for your Windows user without administrator rights, adds SplitNest to the Start menu and to Windows' installed apps, and uninstalls from Settings → Apps. Your settings and workspaces are kept on uninstall. A portable ZIP is still available.
- **Automatic updates**: SplitNest checks this project's GitHub Releases for new versions, downloads them in the background and installs them when it restarts. It explains this the first time it starts, before any request, and can be turned off in Settings → About. See the [privacy policy](https://splitnest.dev/privacy/).
- **Agent inbox**: the bell in the title bar lists every agent waiting for you (Ctrl+Shift+A); Ctrl+Shift+U goes to the next one.
- **Resume agent conversations**: after a restart, terminals where Claude Code or Codex was running offer to reopen that conversation.
- **Agent notifications**: in-app notices, Windows notifications and taskbar signals when an agent needs you, finishes or fails.
- Consistent "SplitNest" product and company information on every program file.
