---
layout: ../../layouts/DocLayout.astro
title: "How to resume a Claude Code session"
description: "Resume a Claude Code conversation: claude --continue reopens the last one, claude --resume opens a session picker or takes a name or id, and /resume switches from inside a session."
path: /guides/resume-claude-code-session/
---

Claude Code saves each session to a local transcript as you work, so you can return to it after closing the terminal or running `/clear`. Run one of these:

| Command | What it does |
| --- | --- |
| `claude --continue` | Reopens the most recent session in the current folder |
| `claude --resume` | Opens the session picker |
| `claude --resume <name>` | Resumes the session with that name |
| `claude --resume <session-id>` | Resumes the session with that id |
| `/resume` | Switches to another session from inside Claude Code (alias: `/continue`) |

## Continue the last conversation

`claude --continue` reopens the most recent session **in the folder you are in**. If it opens the wrong one, or none, `cd` to the project folder where the conversation ran and try again.

## Choose from the picker

`claude --resume` opens a list of earlier sessions. Pick one to continue it with its full history. The picker also includes sessions that added this folder with `/add-dir`.

## Resume by name or id

`claude --resume auth-refactor` resumes a named session directly. With a session id, Claude Code searches the current project and its git worktrees, then every other project on your machine (older versions, before 2.1.223, searched only the current project).

You can also pass the absolute path of a session's `.jsonl` transcript file instead of an id. `-r` is the short form of `--resume`.

If no stored session matches, Claude Code says `No conversation found with session ID: <session-id>`.

## Switch from inside a session

Type `/resume` in a running session to open the picker, or `/resume <name or id>` to jump straight to one.

## Where Claude Code stores sessions

Each session is one transcript file: `~/.claude/projects/<project>/<session-id>.jsonl`, where `<project>` is the working folder's path with every non-alphanumeric character replaced by `-`. On Windows that is under `%USERPROFILE%\.claude\projects\`.

Old transcripts are cleaned up automatically after a while, so a very old session may no longer be in the picker.

## Resume after a restart, per terminal

With several Claude Code sessions in several terminals, `--continue` only knows the latest one per folder, and two agents in one folder can't both be "the latest". [SplitNest](/) remembers which conversation ran in which terminal, including after `/clear`, and shows a **Resume Claude Code** button there after a restart. It types `claude --resume <id>` in the right folder, visibly, and only when you click. It saves the id and folder, never the conversation. See [Resume conversations](/features/resume-conversations/).

Related: [How to resume a Codex session](/guides/resume-codex-session/).
