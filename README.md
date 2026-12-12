# SplitNest

**The Windows terminal workspace built for AI coding agents.**

![License: MIT](https://img.shields.io/badge/license-MIT-blue) ![Platform: Windows 11](https://img.shields.io/badge/platform-Windows%2011-0078D4) ![Built with Electron](https://img.shields.io/badge/built%20with-Electron-47848F)

Open your project folders as workspaces, run real **PowerShell** and **WSL** shells in resizable split panes, and switch between projects without stopping a single session. When Claude Code, Codex or Gemini CLI runs in a tab, SplitNest shows what it is doing, tells you when it needs you, and brings the conversation back after a restart.

**[⬇ Download for Windows (installer)](https://github.com/chafian/splitnest/releases/latest/download/SplitNest-win32-x64-Setup.exe)** · [Portable ZIP](https://github.com/chafian/splitnest/releases/latest/download/SplitNest-win32-x64-portable.zip) · [All releases](https://github.com/chafian/splitnest/releases) · [splitnest.dev](https://splitnest.dev)

> **Early release (v0.7).** Windows 11 x64. Free and open source (MIT). The installer is **not code signed yet**, so Windows SmartScreen may warn the first time you run it; see [Getting started](#getting-started) and the [code signing policy](CODE_SIGNING.md). Known limitations are listed in [Status and limitations](#status-and-limitations).

![SplitNest demo: a Claude Code tab turns to "Needs you", an in-app notice opens the tab where Codex finished, and the agent inbox lists every waiting agent](docs/readme/demo.gif)

<sub>Demo projects; agent output simulated for the recording. Full 37-second video with captions: <a href="https://splitnest.dev/#demo">splitnest.dev</a>.</sub>

![SplitNest with three workspaces, split panes, a Claude Code agent waiting for permission and a Codex agent working](docs/readme/hero.png)

## Why SplitNest

- **Parallel agents, each in its own worktree.** *New agent task* gives an agent its own Git worktree and branch, so several agents can work on one repository at once. Watch what each one changes in a Changes panel next to its terminal, then merge it back with *Finish*.
- **Agent-aware tabs.** Claude Code, Codex, Gemini CLI, GitHub Copilot CLI, Cursor Agent, Aider, OpenCode, Qwen Code and Amp get their logo and a live state on the tab: *Working*, *Needs you*, *Done* or *Error*.
- **Never miss a prompt.** In-app notices, Windows notifications and a taskbar flash tell you when an agent needs a permission, asks a question, finishes or fails.
- **One inbox for every agent.** A bell in the title bar lists every waiting agent across all workspaces; one shortcut jumps to the next.
- **See what each session costs.** Context use, tokens and the API-equivalent cost of every Claude Code, Codex and Gemini CLI session, right in the pane.
- **Pick up where you left off.** After a restart, terminals that ran Claude Code, Codex or Gemini CLI offer a **Resume** button for that conversation.
- **Know where each terminal is.** An info bar above every terminal shows its folder as you `cd`, the Git branch and changes there, and the Node version.
- **Projects, not windows.** Each folder is a workspace with its own layout. Background sessions keep running, and layouts and folders come back after a restart.
- **Source Control built in.** Stage, commit, push and pull from a panel next to the terminal, with each file's diff as a tab.
- **Dev servers one click away.** Ports your terminals listen on show on the workspace; click to open them in the browser.
- **Drive it from the command line.** `splitnest open`, `split` and `task` open a folder, split the pane or set up an agent task from any SplitNest terminal.
- **Screenshots straight into agents.** Paste an image into the terminal and Claude Code, Codex or Gemini CLI gets its path.
- **Everything beside the terminal.** File explorer, a built-in CodeMirror editor, per-workspace Git status, five themes and a command palette.
- **Private by design.** No telemetry, no terminal output or credentials saved, and agent text stays out of notifications unless you opt in.

## Agent-aware tabs

When an agent runs in a tab, the tab shows its logo instead of the status dot, its name and what it is doing. The sidebar sums it up per workspace ("1 agent needs you · 2 working"), and the window title carries a count so it shows in the taskbar.

SplitNest learns about agents three ways: the agent reports its own state (Program Status Protocol, OSC 7501), a hidden helper detects the agent process in PowerShell tabs, and bell or spinner fallbacks for agents that do not report. A reported state is shown solid; a guess is shown dashed with a "?" so you always know which is which. No agent settings or hooks are changed.

## Notifications

![An in-app notice: Claude Code finished, with a Show button](docs/readme/notification.png)

When an agent needs you, finishes or stops with an error, SplitNest tells you the way that fits: nothing for the tab you are looking at, an in-app notice with a **Show** button when another tab is in front, and a Windows notification when SplitNest is minimized or behind another program. For "needs you" the taskbar button also flashes. Clicking a notification shows that exact tab.

## Agent inbox

![The agent inbox listing three waiting agents across workspaces](docs/readme/agent-inbox.png)

The bell in the title bar (**Ctrl+Shift+A**) lists every agent waiting for you in all workspaces, most urgent first, with the time it has waited. **Ctrl+Shift+U** goes to the next waiting agent, wherever it is. Nothing is saved: the inbox shows what is waiting right now.

## Resume agent conversations

![A restored terminal: "Claude Code was running here" with a Resume Claude Code button](docs/readme/resume.png)

If Claude Code, Codex or Gemini CLI was running when SplitNest closed, that terminal says so after a restart and offers **Resume Claude Code** (or Codex, or Gemini CLI). The text above the button states exactly what will run, and nothing runs until you click. Only the conversation id, folder and an optional title are saved, never conversation text.

## Session usage and cost

A tab running Claude Code, Codex or Gemini CLI shows its session at the top right of the pane, for example `ctx 21% · 312K tokens · $0.30`: how full the model's context is, the tokens used so far, and what they would cost at the provider's public API prices. Click it for each model's tokens (input, cache reads and writes, output), the agent's working time and when the session started; the tab's and workspace's tooltips carry the totals. The cost is **API-equivalent**: it is not what a subscription (Claude Pro or Max, ChatGPT, Gemini) charges you. The numbers come from the agent's own session file on your PC; SplitNest keeps only numbers, model names and times from it and sends nothing anywhere. *Settings → Workspaces → Show agent session usage* and *Show API-equivalent cost* turn it off.

## Agent tasks

*New agent task* (the branch button on a workspace's row, or the command palette) creates a Git worktree next to the repository on a new branch `splitnest/<name>`, opens it as a workspace under the one it came from, and starts Claude Code, Codex or Gemini CLI there. Each agent works in its own folder and branch, so agents never edit the same files, and your own folder, branch and uncommitted changes stay as they are.

- **Changes panel** (**Ctrl+Shift+G**): docked next to the task's terminal, it lists what the task changed compared with where it left its branch (committed or not, new files included) and updates by itself while the agent works. Each file's changes open as a diff tab beside the terminal.
- **In the sidebar**, each task is one line with its `+added −removed`.
- **Finish** commits what is left, merges the task into the branch it came from (checked for conflicts first; a merge that stops is undone at once) and deletes the task's folder and branch. Conflicts are resolved inside the task with *Bring in latest*; *Discard* deletes a task after listing exactly what is lost.
- **WSL:** for a repository stored inside WSL, tasks use that distribution's own Git and run in WSL.
- **No repository yet?** *New agent task* is on every workspace. When a task can't start yet it is dimmed, and clicking it says why: the project isn't trusted yet, the folder isn't in a Git repository, or the repository has no commits. *Set up Git here* and *Make a first commit* show exactly what they would do before anything changes: the files in the first commit, the ones left out (names that look like keys or passwords, files over 10 MB, `node_modules`, `dist`, `build`, `.venv`, `__pycache__`; tick a file to include it), the `.gitignore` written when there is none, and your Git name and email. Then `git init` (for a new repository) and one commit, *Initial commit*: no remote is added and nothing is pushed. Not offered for your home folder, the top of a drive, Windows or program folders, network or WSL folders, or more than 5,000 files or 500 MB.

## Workspaces, splits and tabs

Each project folder is a workspace in the sidebar with its running-shell count. Split any pane left/right or top/bottom, give tabs names such as *Backend* or *Tests*, drag tabs between panes, maximise a pane, or hide both sidebars with focus mode. Short prompts keep long folder paths from wrapping (`PS car-rental>`) without ever rewriting terminal output.

**Info bar** (on by default; *Settings › Appearance › Show info bar*): a thin line above each terminal shows its folder, following `cd` in Windows PowerShell and WSL bash; the Git branch and changed lines there; and in a Node project in PowerShell, the Node version that `node` starts (read from `node.exe`'s file details, never run). Git runs for it only in the repository of a project you trust. From Enter until the next prompt it is dimmed, and the tab's tooltip says *Folder at the last prompt*. Your profile and `.bashrc` aren't changed.

## File explorer and editor

![The built-in editor next to a terminal](docs/readme/editor.png)

A file explorer with Material Icon Theme icons sits beside the terminals, with compact folders for deep trees. Click a file to open it in the built-in editor (CodeMirror 6): syntax highlighting for about two dozen languages, find/replace, explicit **Ctrl+S** saving, detection of changes made on disk, and a SHA-256 check before every save so nothing is overwritten silently.

## Git status and Source Control

Each workspace in a Git repository shows its branch and the lines added and removed since the last commit in the sidebar. Needs Git for Windows on PATH (repositories inside WSL use their own Git).

**Trusted projects:** the first time you open a folder in a Git repository, SplitNest asks whether you trust it, and it runs no Git there until you answer. *Don’t trust* keeps terminals, the explorer and the editor working, without Git status, Source Control or agent tasks; click *Restricted* on the workspace in the sidebar to change your answer. *Settings → Workspaces → Trusted projects* lists your decisions, and *Remove* means you’re asked again. Workspaces you had before 0.5.2 are trusted. A project’s own Git settings can make Git start programs, so only trust projects you know.

**Source Control** (**Ctrl+Shift+G**) is a panel next to the terminals: the branch with what is ahead and behind its upstream, the staged changes and the other changes, and each file's diff as a tab.
- **Stage, unstage and discard** per file or all at once. Discard asks first and is refused if the file changed since.
- **Commit** what is staged with **Ctrl+Enter** (or *Stage all and commit*). Your hooks run as in a terminal; a refusal shows Git's own message.
- **Push** to the upstream; a new branch asks where first and is then tracked. Never forced. **Pull** is fast-forward only: when both sides moved, it says so and never creates a merge.
- Sign-in is Git's own credential helper; SplitNest never reads or stores credentials.

## Ports

When a program in a workspace's terminals listens on a port (a dev server on 5173, an API on 3000), a chip such as `:5173` appears under the workspace in the sidebar: click it to open `http://localhost:5173` in your browser. Ports are found from the processes each terminal started, in PowerShell and WSL; the agent CLI's own ports are left out, and SplitNest never connects to them. *Settings → Workspaces → Show listening ports* turns it off.

## Screenshots and program notifications

- **Paste a screenshot into an agent:** with an image on the clipboard (Win+Shift+S), **Ctrl+V** in a terminal saves it as a PNG and types its path, so Claude Code, Codex or Gemini CLI attaches it. Files copied in Explorer, or dragged onto a terminal, paste as their paths (Linux paths in WSL). Pasted images stay on this PC and are deleted after a day and when SplitNest quits.
- **`splitnest notify "Tests passed"`** in a SplitNest terminal (PowerShell or WSL) raises a SplitNest notification for that tab, for example `npm test; splitnest notify "Tests done"`. Programs can do the same with the escape codes other terminals use (OSC 9, 777, 99), which Codex and Claude Code can send.

## The `splitnest` command

In any SplitNest terminal, PowerShell or WSL:

- **`splitnest open [folder]`** opens a folder as a workspace, or selects it if it is already open (this folder when you name none). A folder in a Git repository you haven't decided about still gets the trust question before Git runs there. Network folders are refused.
- **`splitnest split [--right|--down] [--shell SHELL]`** splits that terminal's pane (to the right by default) with the same shell, or the one you name, such as `powershell` or `wsl`.
- **`splitnest task NAME [--agent claude|codex|gemini|none]`** opens the *New agent task* dialog filled in. Nothing starts until you click *Create task*.

Agents and scripts in those terminals can use the command too, so it can't do more than this: it can't finish, merge or discard a task, read or type into terminals, or list your workspaces, and only a few requests a minute are accepted. Each terminal has its own key, valid only while that terminal runs, and requests go over a local pipe on your PC, never the network. On by default; *Settings → Workspaces → splitnest command* turns it off.

## Themes and command palette

![The Silver Light theme](docs/readme/light-theme.png)

Five themes: **Graphite** (default), **Silver Light**, **Midnight Blue**, **Ember** and **Lagoon**, or follow Windows light/dark automatically. *Settings › Appearance › Terminal background* adds *Dust*, a faint, still pattern over every terminal in the theme's own colour (off by default, hidden when Windows asks for more contrast). **Ctrl+Shift+P** opens a command palette for workspaces, shells, settings and agents.

![The command palette filtered to agent commands](docs/readme/palette.png)

The full feature reference is in the [user guide](docs/USER_GUIDE.md).

## Getting started

1. Download **[SplitNest-win32-x64-Setup.exe](https://github.com/chafian/splitnest/releases/latest/download/SplitNest-win32-x64-Setup.exe)** from the [latest release](https://github.com/chafian/splitnest/releases/latest) and run it. It installs for your Windows user only (no administrator rights) and adds SplitNest to the Start menu.
2. The installer is **not code signed yet**, so Windows SmartScreen may show "Windows protected your PC". If you downloaded it from this repository's releases, you can check the file first (below) and then choose **More info → Run anyway**. Do not turn off Windows security features to run it.
3. Click **Open folder…** and choose a project folder; a PowerShell terminal starts there. Run `claude`, `codex`, `gemini` or any other command-line agent in a tab.

The first time SplitNest starts, it explains its automatic update check and lets you turn it off before anything is sent ([privacy](#privacy)). Uninstall it from **Settings → Apps → Installed apps**; your saved workspaces are kept.

**Portable:** prefer not to install? Download [SplitNest-win32-x64-portable.zip](https://github.com/chafian/splitnest/releases/latest/download/SplitNest-win32-x64-portable.zip), extract it anywhere and run `splitnest.exe`. The portable version never checks for updates.

**Check your download:** every release lists SHA-256 hashes in `SHA256SUMS.txt` (`Get-FileHash .\SplitNest-win32-x64-Setup.exe -Algorithm SHA256` in PowerShell) and has a GitHub build provenance attestation (`gh attestation verify SplitNest-win32-x64-Setup.exe -R chafian/splitnest`). Releases are built only by GitHub Actions from a version tag; see the [code signing policy](CODE_SIGNING.md).

**Build from source:** see [Development](#development).

### Requirements

| | |
|---|---|
| OS | Windows 11 x64 (tested on build 26300). Windows 10 1809+ is likely to work but untested. |
| Shells | Windows PowerShell 5.1 (built in). PowerShell 7 (`pwsh.exe`) is used automatically when installed. |
| Git (optional) | Git for Windows (`git.exe` on PATH) for the sidebar's Git status. Without it the rest works and no Git status is shown. |
| WSL (optional) | An installed WSL distribution. The app never installs or configures WSL. To add it yourself, follow Microsoft's WSL documentation (for example `wsl --install` in an administrator terminal), then use **Settings → Refresh shell list**. |
| Development | Node.js 20.19+ (tested with 20.19.5) and npm. No compiler is needed: node-pty 1.1.0 ships N-API prebuilds. |

The app was previously called "Terminal Workspace"; on first start SplitNest copies saved workspaces from `%APPDATA%\Terminal Workspace\` (the old file is left untouched). The name is defined in [`src/shared/product.ts`](src/shared/product.ts) plus `productName` in `package.json`.

## Keyboard shortcuts

Also listed in the app (**Ctrl+Shift+/**). Plain Ctrl+letter keys always go to the shell.

| Action | Keys |
|---|---|
| Command palette | Ctrl+Shift+P |
| New workspace from folder | Ctrl+Shift+O |
| New terminal in the current pane | Ctrl+Shift+T |
| Next / previous terminal in the pane | Ctrl+Tab / Ctrl+Shift+Tab |
| Split left/right / split top/bottom | Ctrl+Shift+D / Ctrl+Shift+S |
| Close terminal (last one closes the pane) | Ctrl+Shift+W |
| Rename terminal (on a focused tab) | F2 |
| Find in terminal | Ctrl+Shift+F (Enter / Shift+Enter: next / previous, Esc: close) |
| Start / restart shell | Ctrl+Shift+R |
| Move focus between panes | Ctrl+Alt+Arrow keys |
| Next / previous workspace | Ctrl+Shift+PgDn / Ctrl+Shift+PgUp |
| Collapse / expand workspace sidebar | Ctrl+Shift+B |
| Show / hide file explorer | Ctrl+Shift+E |
| Show / hide the Changes panel (a task) or Source Control (any repository) | Ctrl+Shift+G |
| Focus terminals (hide / restore both sidebars) | Ctrl+Shift+Enter |
| Maximise pane / restore layout | Ctrl+Shift+M |
| Font size bigger / smaller / reset | Ctrl+= / Ctrl+− / Ctrl+0 |
| Agent inbox / next waiting agent | Ctrl+Shift+A / Ctrl+Shift+U |
| Settings | Ctrl+, |
| Keyboard shortcut list | Ctrl+Shift+/ |
| Copy | Ctrl+C **when text is selected** (otherwise Ctrl+C interrupts), or Ctrl+Shift+C |
| Paste | Ctrl+V or Ctrl+Shift+V; right-click pastes when nothing is selected, copies otherwise. An image (a screenshot) pastes as the path of a saved PNG, copied files as their paths |

App shortcuts are a fixed table (no user configuration yet). Notes on Ctrl+Shift+M and shortcut scope are in the [user guide](docs/USER_GUIDE.md#keyboard-shortcuts).

## Privacy

- **No telemetry.** SplitNest contains no analytics or telemetry. Links in terminal output open in your browser only on Ctrl+click, and only for `http`/`https`.
- **Update checks (since version 0.2.0).** The installed app checks for updates by default: it explains this when it first starts, before any check, and it can be turned off in Settings → About. The portable ZIP never checks. The check sends the app version, platform and architecture (plus what any HTTPS request reveals, such as your IP address) to GitHub only (this project's GitHub Releases). Details: [privacy policy](https://splitnest.dev/privacy/).
- **Saved** (`%APPDATA%\SplitNest\workspace-state.json`): workspace names and folders, pane layouts, each terminal's shell and optional custom name, the agent conversation running in it (agent, conversation id, folder, and optionally its title), and appearance settings.
- **Never saved:** terminal output, command history, environment variables, credentials, or the contents of files open in the editor (only their workspace-relative paths). The log records lifecycle events and errors only, never terminal input or output.
- **Agent text is off by default in notifications and the inbox.** A session title or message can contain your prompt, so it is shown only if you turn on *Include what the agent wrote*.
- **Resume titles are on by default.** The conversation title shown above the Resume button can contain words from your prompt; turn it off in Settings → Workspaces → *Show conversation titles for Resume* and the saved ones are removed.
- Agent process detection runs in the main process; command lines never leave it and are not logged.
- **Session usage** is read from the agents' own session files on your PC (the conversation Resume reopens). Only numbers, model names and times are taken from them; conversation text is never kept, saved, logged or sent, and prices ship with the app (no request).

Details on restoring, cleanup and troubleshooting are in the [user guide](docs/USER_GUIDE.md#saved-state-and-restoration).

## Status and limitations

SplitNest is an **early release (v0.7)**. It works for daily use, but it has been tested on few machines so far; please [report problems](https://github.com/chafian/splitnest/issues/new/choose).

- Windows 11 x64 only; builds are **unsigned** (Windows SmartScreen may warn; see the [code signing policy](CODE_SIGNING.md)). Since version 0.2.0 there is an installer with automatic updates; see [CHANGELOG.md](CHANGELOG.md).
- **Folder tracking** (the info bar and the tab tooltip following `cd`) works in Windows PowerShell and WSL bash. PowerShell 7 uses the same code but is untested, and if a prompt tool or your `.bashrc` replaces SplitNest's prompt code, the folder isn't followed.
- Full-screen programs work, but ConPTY repaints them itself, so their screens can leave frames in the scrollback.
- In WSL tabs, Resume reopens the exact conversation when the terminal started in the workspace folder; otherwise (a terminal started in the Linux home, or an agent known only from its own reports) it opens the agent's own conversation list.
- Agent tasks get WSL terminals only for repositories stored inside WSL; tasks of a repository on a Windows drive run in PowerShell (Git before 2.48 can't share one worktree between Windows and Linux Git).
- Display scaling, Windows 10 and PowerShell 7 are untested.
- Scrollback is per pane and lives only in memory.

The full list, with test results and measurements, is in [docs/TESTING.md](docs/TESTING.md#known-limitations-and-remaining-verification) and the [user guide](docs/USER_GUIDE.md#known-limitations).

## Development

Build from source (Node.js 20.19+ and npm; no compiler needed): `npm ci`, then `npm start` to run it or `npm run make` to build the installer and portable ZIP into `out/make/`.

```powershell
npm ci                 # install the pinned dependency set (package-lock.json)
npm start              # run in development (Vite dev server + Electron)
npm run lint
npm run typecheck
npm test               # unit + real PowerShell PTY + WSL tests (WSL tests skip if no distribution)
npm run test:unit      # pure logic only
npm run test:pty       # real ConPTY sessions with Windows PowerShell
npm run test:wsl       # requires an installed WSL distribution
npm run package        # -> out/SplitNest-win32-x64/
npm run verify:package # checks unpacked native files and runs the packaged headless self-test
npm run test:e2e       # drives the built app UI with Playwright (run `npm run package` first)
npm run smoke:packaged # launches the packaged exe, screenshot, startup time, memory, forced-kill cleanup
npm run make           # -> out/make/: installer (squirrel.windows) and portable ZIP (zip)
npm run licenses       # regenerate THIRD_PARTY_LICENSES.md
npm run icons          # re-copy the file-icon subset after editing src/renderer/features/explorer/icon-map.json
npm run ui-icons       # regenerate the UI icons (Tabler Icons subset) after editing scripts/ui-icons.mjs
```

Tests and the E2E script use temporary folders and a separate user-data folder, so they don't touch your saved workspaces. The README screenshots are regenerated by `scripts/readme-screenshots.mjs` (see the comment at its top); it works on invented demo projects only.

Documentation: [user guide](docs/USER_GUIDE.md) · [architecture](docs/ARCHITECTURE.md) (processes, IPC and security boundaries) · [testing](docs/TESTING.md) · [plan](docs/PLAN.md)

## Feedback and support

- **Found a bug?** [Report it](https://github.com/chafian/splitnest/issues/new?template=bug_report.yml) (please include your Windows version, shell and agent).
- **Missing something?** [Request a feature](https://github.com/chafian/splitnest/issues/new?template=feature_request.yml).
- **Questions, ideas or how you use it:** [Discussions](https://github.com/chafian/splitnest/discussions).
- **From the app:** Settings → About → Feedback (or *Report a bug* in the command palette) opens the same forms, with your version filled in.
- **Security issue?** Do not open a public issue; report it privately as described in [SECURITY.md](SECURITY.md).
- **Want to hear about new releases?** On GitHub choose **Watch → Custom → Releases**.

## Code signing policy

Windows releases are **not code signed yet**. The project has applied to the SignPath Foundation for free code signing for open-source projects; the application is pending review. How releases are built, who approves signing, what would be signed and how to verify a download: [code signing policy](CODE_SIGNING.md) (also on [splitnest.dev](https://splitnest.dev/code-signing/)). Security reports: [SECURITY.md](SECURITY.md).

## License

MIT, see [LICENSE](LICENSE). Third-party dependencies and their licenses are listed in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md). Agent logos come from [developer-icons](https://github.com/xandemon/developer-icons) (MIT) and are trademarks of their owners; UI icons are [Tabler Icons](https://github.com/tabler/tabler-icons) (MIT); file icons are [Material Icon Theme](https://github.com/material-extensions/vscode-material-icon-theme) (MIT).
