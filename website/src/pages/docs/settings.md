---
layout: ../../layouts/DocLayout.astro
title: "Settings and themes"
description: "How to open SplitNest settings, choose one of the five themes and set light, dark or match-system mode."
path: /docs/settings/
---

## Settings

Open Settings with the ⚙ at the bottom of the sidebar, **Ctrl+,**, or the palette. It opens as a page, not a dialog. A *Settings* row appears under the workspaces and the main area shows a section list (Appearance, Shells, Terminal, File explorer, Workspaces, About) with one row per setting.

- **Appearance:** five themes: **Graphite** (default), **Silver Light**, **Midnight Blue**, **Ember** and **Lagoon**. They change the whole app instantly: surfaces, text, buttons, focus, terminal colours, the editor's syntax colours and the window's title bar. *Settings › Appearance › Terminal background* adds *Dust*, a faint, still pattern over every terminal in the theme's own colour (off by default, hidden when Windows asks for more contrast). **Info bar** (on by default; *Settings › Appearance › Show info bar*): a thin line above each terminal shows its folder, following `cd` in Windows PowerShell and WSL bash; the Git branch and changed lines there; and in a Node project in PowerShell, the Node version that `node` starts (read from `node.exe`'s file details, never run). Git runs for it only in the repository of a project you trust. From Enter until the next prompt it is dimmed, and the tab's tooltip says *Folder at the last prompt*. Your profile and `.bashrc` aren't changed.
- **Mode:** *Dark* uses the chosen dark theme, *Light* uses Silver Light, and *Match system* follows Windows (Silver Light by day, your dark theme at night) and switches live when Windows does. *Reset to default* returns to Graphite. Terminals keep running behind it. Click a workspace to go back; the Settings row stays until you close it with its ✕ (or *Close settings* in the palette). New terminal, split and other workspace commands also go back to the workspace.

