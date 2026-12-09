---
layout: ../../layouts/DocLayout.astro
title: "How to resume a Codex session"
description: "Resume a Codex CLI conversation: codex resume opens a picker, --last continues the most recent session, and a session id or name reopens one directly. Where Codex stores sessions on Windows."
path: /guides/resume-codex-session/
---

Codex saves every interactive session, so you can pick up a conversation after closing the terminal. Run one of these in a terminal:

| Command | What it does |
| --- | --- |
| `codex resume` | Opens a picker with the sessions started in the current folder |
| `codex resume --last` | Continues the most recent session, without the picker |
| `codex resume --all` | Opens the picker with sessions from every folder, with a folder column |
| `codex resume <id or name>` | Reopens that session directly (a session id, or the session's name) |

## Pick a session from the list

`codex resume` lists earlier sessions started in the folder you are in. Choose one and the conversation continues where it stopped, with its history.

If the list is empty, you are probably in a different folder from the one where the session ran. Either `cd` to that folder first, or run `codex resume --all` to see every session with its folder.

## Continue the last session

`codex resume --last` skips the list and reopens the most recent session. It is the quickest way back after closing a terminal by accident.

## Resume a specific session

Pass a session id (a UUID) or a session name: `codex resume <id or name>`. If the value parses as a UUID, it is treated as an id.

You can add the usual `codex` options after `resume`, such as the model, sandbox and approval settings or `-c key=value` overrides, to change them for the resumed session.

## Sessions from codex exec

The picker and `--last` show interactive sessions only. To include sessions started with `codex exec` (scripts, CI), add `--include-non-interactive`. Inside a script, `codex exec resume --last` continues the most recent session non-interactively.

## When the folder differs

If you resume from a different folder than the session's own, Codex asks which folder to use. The session's folder is the default: Enter or Esc keeps it.

## Where Codex stores sessions

Each session is one `.jsonl` file under the Codex home folder:

- `~/.codex/sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl`
- On Windows that is `%USERPROFILE%\.codex\sessions\…`
- If the `CODEX_HOME` environment variable is set, sessions are under `$CODEX_HOME/sessions` instead.

Archived sessions are in `archived_sessions` next to it.

## Resume after a restart, per terminal

When several Codex sessions run in different terminals, finding the right one again after a reboot means checking the list for each folder. [SplitNest](/) remembers which Codex conversation ran in which terminal and shows a **Resume Codex** button there after a restart. It types `codex resume <id>` in the right folder, visibly, and only when you click. It saves the id and folder, never the conversation. See [Resume conversations](/features/resume-conversations/).

Related: [How to resume a Claude Code session](/guides/resume-claude-code-session/).
