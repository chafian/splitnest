// Folder tracking, the shell side: makes SplitNest's own shells report their folder at each prompt
// and the start of each command, with the escape codes in shared/folder-report.ts.
//
// Both shells get constant text; the only value that differs is the session's random token, passed
// in an environment variable. No profile, .bashrc or other file is changed, and nothing is sent
// anywhere but the shell's own terminal.
import { randomBytes } from 'node:crypto';
import { FOLDER_OSC } from '../shared/folder-report';

export const FOLDER_TOKEN_VAR = 'SPLITNEST_FOLDER_TOKEN';

export const newFolderToken = (): string => randomBytes(16).toString('hex');

/**
 * PowerShell, run after the user's profile: wraps whatever prompt is there by then.
 *  - The token moves from the environment into a variable, so programs don't inherit it.
 *  - `$?` is read first and put back (a failed, ignored Write-Error sets it to false) right before
 *    the user's prompt, which may show it. $LASTEXITCODE isn't touched: no program runs here.
 *  - As PowerShell does, the last thing the prompt returns is used, and `PS>` when it's nothing.
 *  - Outside the file system (the registry, for example) an empty folder is reported.
 *  - In a folder with package.json or .nvmrc, the version of the node.exe that `node` would start
 *    is added. It is read from the file's details and only when they say Node.js (a version
 *    manager's stand-in doesn't): node is never run. When there is no node, the (slower) search is
 *    not repeated until PATH changes. Network folders are skipped.
 *  - A problem in the report itself never breaks the prompt.
 * PSReadLine's line reader is wrapped too: when it returns, the typed command is about to start.
 * A prompt that replaces this one later simply ends the folder reports.
 */
export const FOLDER_TRACKING_POWERSHELL =
  `if ($env:${FOLDER_TOKEN_VAR}) {` +
  ` $global:__SplitNestToken = $env:${FOLDER_TOKEN_VAR}; Remove-Item Env:${FOLDER_TOKEN_VAR};` +
  ' $global:__SplitNestPrompt = $function:global:prompt; $global:__SplitNestNoNode = $null;' +
  ' function global:prompt {' +
  ' $ok = $?; $report = "";' +
  ' try {' +
  ' $at = $ExecutionContext.SessionState.Path.CurrentLocation;' +
  " $dir = if ($at.Provider.Name -eq 'FileSystem') { $at.ProviderPath } else { '' };" +
  " $node = '';" +
  " if ($dir -match '^[A-Za-z]:' -and ([IO.File]::Exists([IO.Path]::Combine($dir, 'package.json')) -or [IO.File]::Exists([IO.Path]::Combine($dir, '.nvmrc')))) {" +
  ' if ($global:__SplitNestNoNode -cne $env:Path) {' +
  ' $found = @(Get-Command node -CommandType Application -ErrorAction Ignore);' +
  ' if ($found.Count -eq 0) { $global:__SplitNestNoNode = $env:Path } else {' +
  " $info = $found[0].FileVersionInfo;" +
  " if ([IO.Path]::GetFileName($found[0].Source) -eq 'node.exe' -and $info.ProductName -eq 'Node.js' -and $info.ProductVersion -match '^[0-9]+[.][0-9]+[.][0-9]+$') { $node = ';' + $info.ProductVersion }" +
  ' } } };' +
  ` $report = [char]27 + ']${FOLDER_OSC};cwd;' + $global:__SplitNestToken + ';' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($dir)) + $node + [char]7` +
  ' } catch { $report = "" };' +
  " if (-not $ok) { Write-Error 'x' -ErrorAction Ignore };" +
  ' $text = @(& $global:__SplitNestPrompt);' +
  " $last = if ($text.Count -gt 0) { [string]$text[$text.Count - 1] } else { '' };" +
  " if (-not $last) { $last = 'PS>' };" +
  ' $report + $last };' +
  ' if (Test-Path Function:\\PSConsoleHostReadLine) {' +
  ' $global:__SplitNestReadLine = $function:global:PSConsoleHostReadLine;' +
  ' function global:PSConsoleHostReadLine {' +
  ' & $global:__SplitNestReadLine;' +
  ` try { [Console]::Write([char]27 + ']${FOLDER_OSC};run;' + $global:__SplitNestToken + [char]7) } catch { } } } }`;

/**
 * WSL bash: PROMPT_COMMAND runs before each prompt, and PS0 (bash 4.4+) is printed as a command
 * starts. Both come from the environment, so a ~/.bashrc that sets its own wins, and shells other
 * than bash ignore them. `$?` is put back for a PROMPT_COMMAND that continues this one. The token
 * stays in the environment here: PROMPT_COMMAND and PS0 need it each time.
 */
export const FOLDER_TRACKING_BASH = {
  PROMPT_COMMAND:
    `__splitnest_status=$?; printf '\\033]${FOLDER_OSC};cwd;%s;%s\\007' "$${FOLDER_TOKEN_VAR}" "$(printf %s "$PWD" | base64 | tr -d '\\n')"; (exit $__splitnest_status)`,
  // No \[ \] here: those are for prompts being edited, and PS0 would print them as control characters.
  PS0: `\\e]${FOLDER_OSC};run;$${FOLDER_TOKEN_VAR}\\a`,
} as const;

/** The variables for a WSL session, and their names for WSLENV (`/u`: Windows to Linux only). */
export function wslFolderTracking(token: string): { vars: Record<string, string>; wslenv: string[] } {
  const vars = { ...FOLDER_TRACKING_BASH, [FOLDER_TOKEN_VAR]: token };
  return { vars, wslenv: Object.keys(vars).map((k) => `${k}/u`) };
}
