---
layout: ../../layouts/DocLayout.astro
title: "AI agents"
description: "Reference for agent-aware tabs, notifications, the agent inbox and resuming Claude Code, Codex and Gemini CLI conversations in SplitNest."
path: /docs/agents/
---

Everything SplitNest does for AI coding agents. The sections cover the tab states, notifications, the inbox and Resume.

## Agent-aware tabs

Supported agents: Claude Code, Codex, Gemini CLI, GitHub Copilot CLI, Cursor Agent, Aider, OpenCode, Qwen Code and Amp. When one runs in a tab, the tab shows its logo instead of the status dot, its name, and what it is doing.

- **States:** *Working* (mint, pulsing badge), *Needs you* (amber badge, pill and underline, e.g. waiting for a permission or an answer), *Done*, *Error*. Idle shows no pill. The sidebar sums it up per workspace ("1 agent needs you · 2 working"), and the window title gets a count, e.g. `(1) car-rental — SplitNest`, so it shows in the taskbar.
- **Reported vs. estimated:** a state the agent reported is shown solid. A guess (for agents that don't report) is shown dashed with a "?" (*Needs you?*, *Working?*), reads "may need you" in the sidebar, isn't counted in the window title, and the tooltip says what it is based on. Once an agent has reported, nothing about it is guessed any more for that run.
- **Seeing vs. answering:** opening or typing into a tab clears its *notification* (a bell) and a *Done*/*Error* you have now seen. It never clears what the agent is waiting for: *Needs permission* stays until the agent itself reports that it continues.
- **When the agent exits** (its process ends, the shell's prompt or title comes back, or the session ends), its logo, state and session title all go, so the next program in that terminal starts clean.
- **Session title:** if the agent reports one, the tab shows it (e.g. *Fix login redirect · Claude Code*); a name you gave the tab still wins. Details (agent, state, reason, message) are in the tooltip.
- **How it knows:**
  1. **Program Status Protocol (OSC 7501).** The agent reports its own state. SplitNest answers the protocol's feature query, which Claude Code waits for before reporting; Codex reports on its own. Checked with Claude Code 2.1.316 and Codex 0.166.0 by the project.
  2. **Process detection** (PowerShell and WSL tabs): a hidden helper looks for the agent's process under the tab's shell (in WSL, among the Linux processes started in that terminal), every 3 s while something changes, otherwise every 12 s. Command lines never leave the main process and are not logged.
  3. **Fallbacks** for an identified agent that doesn't report (shown as estimated, see above): a terminal bell means *Needs you?*; a spinner in the title or recent output means *Working?*. Output, bells or titles alone never make a program count as an agent.
- **WSL tabs:** Linux processes aren't visible to Windows, so each WSL terminal gets a marker variable (`SPLITNEST_TERMINAL`, a random value passed in through `WSLENV`) that everything started in it inherits, and one small `sh` in that distribution lists the processes carrying a marker (only your own processes, read from `/proc`; nothing is written there). The agent's own reports and Claude Code's exact title ("✳ Claude Code") count there too.
- **Limits:** Claude Code's first-run questions (e.g. "Claude in Chrome extension detected") are not reported by Claude, so they show as idle. No agent settings or hooks are changed. Logos come from [developer-icons](https://github.com/xandemon/developer-icons) (MIT); they are trademarks of their owners.

## Agent notifications

Settings → Notifications, on by default. When an agent *needs you* (permission, a question, sign-in, or anything else it waits for), *finishes*, or *stops with an error*.

- **Where:** nothing for the tab you are looking at. With SplitNest in front but another tab, workspace or Settings shown, a notice appears at the bottom right with a **Show** button. With SplitNest minimized or behind another program, a Windows notification appears; clicking it, also later from Notification Center, brings SplitNest back and shows that exact tab.
- **Taskbar:** for *needs you*, the taskbar button also flashes, and a small amber dot stays on it until you have seen the tab.
- **What it says:** SplitNest's own words, e.g. *Claude Code needs permission*, then the workspace and the name you gave the tab (*car-rental · Backend*), else the agent's name. The agent's session title and message can contain your prompt, so they are left out unless you turn on *Include what the agent wrote*.
- **When:** a notice goes away when the agent continues or you open the tab. *Finished* comes from the agent's own report (Claude Code and Codex both report it at the end of a turn) and is skipped if the agent starts working again within 1.5 s. Estimated states (a bell) don't notify unless you turn that on. More than three Windows notifications within 10 s become one summary. SplitNest removes its notifications from Notification Center when it quits.
- **Spoofing:** only agents SplitNest found running in the tab can raise a Windows notification (PowerShell tabs); a program that merely prints a status report naming an agent can't. WSL tabs can't be checked that way, so there the agent's report is enough.
- **Start menu:** Windows needs a Start menu entry to show an app's notifications, so the first notification adds *SplitNest* to the Start menu (it opens the copy of SplitNest that last showed a notification). Windows doesn't display the very notification that registers an app, so SplitNest shows that first one a second time 3 seconds later; you see it once, slightly late. *Send a test notification* in Settings shows whether Windows accepts them; if no banner appears, check Do Not Disturb and SplitNest's entry in Windows Settings → System → Notifications.

## Notifications from programs

Settings → Notifications → *Notifications sent by programs*, on by default. A program in a terminal can raise the same notifications with the escape codes other terminals use: OSC 9 (iTerm2: Codex, Claude Code's `iterm2` channel), OSC 777 (Ghostty, WezTerm) and OSC 99 (kitty). Windows Terminal's progress and folder codes (`9;4`, `9;9`) don't notify.

- **`splitnest notify`:** in SplitNest's PowerShell and WSL terminals, `splitnest notify "Tests passed"` (`--title` for a title) does the same, for example `npm test; splitnest notify "Tests done"`. It only writes the escape code to its own terminal: no socket, no network. Elsewhere (over SSH), `printf '\e]777;notify;Title;Body\a'` works too.
- **What it says:** *PowerShell sent a notification* (or the agent's name, if SplitNest confirmed it runs there), the workspace and the tab; the program's text only with *Include what the agent wrote*. One notification per tab per event, at most six a minute per tab.

## Paste screenshots

With an image on the clipboard (Win+Shift+S, *Copy image* in a browser), **Ctrl+V** or right-click in a terminal saves it as a PNG in SplitNest's own temp folder and types its path at the prompt (never Enter), so Claude Code, Codex or Gemini CLI attaches it. Files copied in Explorer paste as their paths, and files dragged onto a terminal type their paths. In WSL tabs the paths are Linux paths. Pasted images stay on this PC and are deleted after a day and when SplitNest quits. Text paste is unchanged.

## Agent inbox

The bell in the title bar, **Ctrl+Shift+A**. Every agent that is waiting for you, in all workspaces. The bell shows how many (amber when one needs you).

- **Listed:** an agent that *needs you* (permission, a question, sign-in), from the moment it waits until it continues or exits; opening its tab doesn't remove it, because it is still blocked. A *finished* turn or an *error*, until you look at that tab or the agent works again.
- **Order:** agents that need you first, then errors, then finished turns; within each, the one that has waited longest comes first. Each row shows the agent, what it needs, the workspace and tab, and how long it has waited.
- **Ctrl+Shift+U** goes to the next waiting agent, also from Settings or another workspace; pressing it again walks through all of them. Clicking a row does the same for that one. Both are in the command palette too, together with one entry per waiting agent.
- **Same rules as notifications:** the kinds you turned off in Settings → Notifications are not listed, and what the agent wrote appears only with *Include what the agent wrote*. Nothing is saved: the inbox is what is waiting right now, not a history.

## Agent tasks

*New agent task* (the branch button on a workspace's row in the sidebar, or the command palette) gives an agent its own Git worktree: a second folder of the same repository, next to it (`C:\code\app.worktrees\<name>`), on a new branch `splitnest/<name>` that starts at the current commit of the branch you are on. It opens as a workspace listed under the one it came from, and SplitNest can start Claude Code, Codex or Gemini CLI there. The dialog shows the branch, folder and starting commit before anything is created. Your folder, its branch and its uncommitted changes are not touched; files Git ignores (`node_modules`, `.env`) aren't in the new folder.

- **Sidebar:** each task is one line with `+added −removed`: the lines the task adds and removes compared with where it left its branch (committed and uncommitted, new files included; binary files count no lines; `≥` when some new files weren't counted).
- **Changes panel** (**Ctrl+Shift+G**, or the title-bar button): docked next to the task's terminal. It lists every changed file and updates by itself; while it is shown, SplitNest watches a task folder on a Windows drive, so edits show within seconds even while the agent keeps printing. Choosing a file opens its changes as a diff tab beside the terminal (Ctrl: in the current pane). Diff tabs aren't saved.
- **Finish:** *Commit all* stages and commits what is left (your Git name and email; hooks run). The merge into the starting branch happens in the folder where that branch is checked out, only when nothing is uncommitted there; it is checked for conflicts first (Git 2.38+) and undone at once if it stops. Then the terminals end and the task's folder and branch are deleted; files Git ignores in it are deleted too, and Finish lists them first.
- **Conflicts:** *Bring in latest <branch>* merges the starting branch into the task instead, so conflicts are resolved there by you or the agent. *Commit all* refuses files that still contain conflict markers.
- **Discard** deletes the task's folder and branch even if not merged, after listing what is lost; it refuses if anything changed since that list was shown.
- **WSL:** a repository stored inside WSL gets tasks made and finished by that distribution's own Git, in WSL terminals. A repository on a Windows drive gets PowerShell tasks (Git before 2.48 can't share a worktree between Windows and Linux Git).
- **No repository yet:** *New agent task* is on every workspace. When a task can't start yet it is dimmed, and clicking it says why: the project isn't trusted yet, the folder isn't in a Git repository, or the repository has no commits. *Set up Git here* and *Make a first commit* show exactly what they would do before anything changes: the files in the first commit, the ones left out (names that look like keys or passwords, files over 10 MB, `node_modules`, `dist`, `build`, `.venv`, `__pycache__`; tick a file to include it), the `.gitignore` written when there is none, and your Git name and email. Then `git init` (for a new repository) and one commit, *Initial commit*: no remote is added and nothing is pushed. Not offered for your home folder, the top of a drive, Windows or program folders, network or WSL folders, or more than 5,000 files or 500 MB.
- **From a terminal:** `splitnest task "Fix login" --agent claude` opens the *New agent task* dialog filled in; nothing starts until you click *Create task*. See [the splitnest command](/docs/workspaces/#the-splitnest-command).
- On by default; *Settings → Workspaces → Agent tasks* turns them off.

## Session usage and cost

Settings → Workspaces → *Show agent session usage* and *Show API-equivalent cost*, both on by default. A tab running Claude Code, Codex or Gemini CLI shows its session at the top right of the pane, for example `ctx 21% · 312K tokens · $0.30`.

- **Context:** the last request's size against the model's context window (the bar turns amber above 80%).
- **Tokens:** everything the session used. Click the readout for each model's input, cache reads, cache writes and output, and the replies counted; Claude Code's subagents are included.
- **Time:** when the session started, its last activity, and the agent's working time as it records it (Claude Code's turn times, Codex's task times; Gemini CLI records none).
- **API-equivalent cost:** the tokens at the provider's public API prices (Anthropic, OpenAI, Google), shipped with SplitNest and updated with releases, including long-prompt rates and dated price changes. It is **not** what a subscription such as Claude Pro or Max, ChatGPT or Gemini charges. A model without a known price shows *unknown*. Requests the agent doesn't save in its session file (such as summaries when it compacts) aren't counted.
- **Where it comes from:** the agent's own session file on your PC, for the conversation SplitNest finds for Resume (in WSL, from your Linux home through `\\wsl.localhost`). Only numbers, model names and times are taken from it; conversation text is never kept, saved, logged or sent. Only appended lines are read, so a long session costs nothing extra.
- **Also:** the tab's tooltip has the summary and the workspace's tooltip the total. When the agent exits, the last numbers stay, marked as ended, until a new shell starts in the tab.

## Resume agent conversations

Available for Claude Code, Codex and Gemini CLI. If an agent was running in a terminal when SplitNest closed, that terminal says so after a restart and offers **Resume Claude Code** (or Codex, or Gemini CLI) next to *Start PowerShell only*. The restore notice offers **Resume agents (N)**.

- **What it does:** starts a new PowerShell in the folder the agent ran in and types `claude --resume <id>`, `codex resume <id>` or `gemini --resume <id>` at the prompt, visibly. The text above the button says exactly that before you click. Nothing runs until you click.
- **Which conversation:** Claude Code's own record for the agent process in that tab, so two agents in one folder each get their own; it follows `/clear`. For Codex and Gemini CLI, the conversation started in that folder (or, for Gemini CLI, a project folder inside it) after the agent started, or the id the tab itself resumed. If SplitNest can't be sure, Resume opens the agent's own list of earlier conversations instead of guessing. Gemini CLI has no such list on its command line, so there Resume runs `gemini --resume`, its most recent conversation in that folder. (`/resume` inside Gemini CLI picks another.)
- **Saved:** the agent, the conversation id and the folder, with the tab; never conversation text. Also the conversation's title (Claude Code's own name for it, or the session title an agent reports), shown above the button. That is on by default (Settings → Workspaces → *Show conversation titles for Resume*); a title can contain words from your prompt, and turning the setting off removes the saved ones. It is kept through a quit or a crash of SplitNest and removed when the agent exits on its own, or when you start a plain shell in that terminal instead (*Start PowerShell only*, *Start all shells*, restart).
- **No setup:** no hooks or agent settings are installed or changed. If the agent doesn't start within 25 s, the terminal says so and stays usable.
- **Also:** the command palette has *Resume <agent> in this terminal* and *Resume agents in this workspace*. **Settings → Workspaces → Resume agents automatically when the app opens** (off by default) resumes them without a click, each workspace the first time it is shown. With *Start fresh shells automatically* on, a terminal where an agent was running still waits with its Resume button instead of starting a plain shell.
- **WSL tabs:** the conversation is found the same way, from the agent's files in your Linux home (read through `\\wsl.localhost`; Claude Code by its Linux process; nothing is written in the distribution), so Resume starts WSL in the agent's folder and types the same command there. A terminal started in the Linux home, or an agent known only from its own reports, gets the agent's own list (`claude --resume`, `codex resume`) or, for Gemini CLI, its most recent conversation there (`gemini --resume`).
- **Limits:**
  - The agents' session files are undocumented; if a future version changes them, Resume falls back to the agent's list.
  - Codex's `/new` is not followed: the saved conversation stays the one the tab started with.
  - If the agent ran in a folder outside the workspace folder, Resume is refused and the terminal offers a plain shell.

