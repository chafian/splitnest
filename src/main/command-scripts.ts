// The `splitnest` command in SplitNest's terminals:
//  - `splitnest notify [--title TITLE] MESSAGE` only writes a notification escape code (OSC 99,
//    base64 so any text survives code pages and `;`) to its own terminal, so SplitNest knows which
//    tab sent it: no socket, no network.
//  - `splitnest open`, `split` and `task` send one request over SplitNest's local pipe, with this
//    terminal's own key (both in its environment; see cli-server.ts), and print the answer. Exit
//    code 0 when done, 1 when SplitNest refused or isn't there, 2 for a usage error.
// Main writes the scripts into the user-data folder at start and appends their folder to the PATH
// of the shells it starts: `windows\splitnest.cmd` for PowerShell, `wsl\splitnest` (sh) for WSL,
// which appends the Windows PATH inside Linux. The .ps1 lives in `windows\lib`, off the PATH, so
// PowerShell never picks it (and its execution policy) over the .cmd. In WSL, open/split/task run
// the same .ps1 through Windows interop (the key and pipe name pass through WSLENV); a folder is
// turned into its Windows path first.
import path from 'node:path';

const USAGE = [
  'usage: splitnest notify [--title TITLE] MESSAGE',
  '       splitnest open [FOLDER]',
  '       splitnest split [--right|--down] [--shell SHELL]',
  '       splitnest task NAME [--agent claude|codex|gemini|none]',
];

export const SPLITNEST_CMD = ['@echo off', 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%~dp0lib\\splitnest.ps1" %*', 'exit /b %ERRORLEVEL%', ''].join('\r\n');

// PowerShell 5.1 and 7. No `${` or backtick in here (template literal); text printed is ASCII.
export const SPLITNEST_PS1 = String.raw`# SplitNest: the splitnest command (splitnest help)
$a = @($args)
$usage = '${USAGE.join("' + [char]10 + '")}'
function Fail($m) { [Console]::Error.WriteLine($m); exit 2 }
function Notify {
  $title = ''; $words = @()
  for ($i = 1; $i -lt $a.Count; $i++) {
    if ($a[$i] -eq '--title' -and $i + 1 -lt $a.Count) { $title = [string]$a[$i + 1]; $i++ } else { $words += [string]$a[$i] }
  }
  $body = $words -join ' '
  if (-not $title -and -not $body) { Fail $usage }
  $e = [char]27; $bel = [char]7
  function Part($p, $text, $more) {
    $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($text))
    $d = if ($more) { ':d=0' } else { '' }
    [Console]::Out.Write($e + ']99;i=splitnest' + $d + ':p=' + $p + ':e=1;' + $b64 + $bel)
  }
  if ($title) { Part 'title' $title ([bool]$body) }
  if ($body) { Part 'body' $body $false }
  exit 0
}
function Send($req) {
  $pipe = $env:SPLITNEST_CLI_PIPE; $key = $env:SPLITNEST_CLI_TOKEN
  if (-not $pipe -or -not $key) { [Console]::Error.WriteLine('splitnest: this works only in a terminal SplitNest started, with the splitnest command on (Settings > Workspaces).'); exit 1 }
  $req['v'] = 1; $req['token'] = $key
  $json = ConvertTo-Json -InputObject $req -Compress
  $c = New-Object System.IO.Pipes.NamedPipeClientStream('.', $pipe, [System.IO.Pipes.PipeDirection]::InOut)
  try { $c.Connect(3000) } catch { [Console]::Error.WriteLine('splitnest: SplitNest is not answering.'); exit 1 }
  $line = $null
  try {
    $bytes = [Text.Encoding]::UTF8.GetBytes($json + [char]10)
    $c.Write($bytes, 0, $bytes.Length); $c.Flush()
    $r = New-Object System.IO.StreamReader($c, (New-Object System.Text.UTF8Encoding($false)))
    $line = $r.ReadLine()
  } catch { } finally { $c.Dispose() }
  if (-not $line) { [Console]::Error.WriteLine('splitnest: SplitNest did not answer.'); exit 1 }
  $reply = ConvertFrom-Json $line
  if ($reply.ok -eq $true) { [Console]::Out.WriteLine([string]$reply.message); exit 0 }
  [Console]::Error.WriteLine('splitnest: ' + [string]$reply.message); exit 1
}
$cmd = if ($a.Count -gt 0) { [string]$a[0] } else { '' }
switch -CaseSensitive ($cmd) {
  'notify' { Notify }
  'open' {
    if ($a.Count -gt 2) { Fail $usage }
    $p = if ($a.Count -eq 2) { [string]$a[1] } else { '.' }
    try { $full = (Resolve-Path -LiteralPath $p -ErrorAction Stop).ProviderPath } catch { Fail ('splitnest: no such folder: ' + $p) }
    if (-not (Test-Path -LiteralPath $full -PathType Container)) { Fail ('splitnest: not a folder: ' + $p) }
    Send @{ cmd = 'open'; path = [string]$full }
  }
  'split' {
    $dir = 'right'; $shell = $null
    for ($i = 1; $i -lt $a.Count; $i++) {
      $x = [string]$a[$i]
      if ($x -eq '--right') { $dir = 'right' } elseif ($x -eq '--down') { $dir = 'down' }
      elseif ($x -eq '--shell' -and $i + 1 -lt $a.Count) { $shell = [string]$a[$i + 1]; $i++ }
      else { Fail $usage }
    }
    Send @{ cmd = 'split'; direction = $dir; shell = $shell }
  }
  'task' {
    $agent = $null; $words = @()
    for ($i = 1; $i -lt $a.Count; $i++) {
      $x = [string]$a[$i]
      if ($x -eq '--agent' -and $i + 1 -lt $a.Count) { $agent = [string]$a[$i + 1]; $i++ } else { $words += $x }
    }
    $name = ($words -join ' ').Trim()
    if (-not $name) { Fail $usage }
    if ($agent -and @('claude', 'codex', 'gemini', 'none') -notcontains $agent) { Fail 'splitnest: --agent is claude, codex, gemini or none' }
    Send @{ cmd = 'task'; name = $name; agent = $agent }
  }
  { $_ -eq 'help' -or $_ -eq '--help' -or $_ -eq '-h' } { [Console]::Out.WriteLine($usage); exit 0 }
  default { Fail $usage }
}
`
  .split('\n')
  .join('\r\n');

// POSIX sh. No `${` or backtick in here (template literal).
export const SPLITNEST_SH = String.raw`#!/bin/sh
# SplitNest: the splitnest command (splitnest help)
usage() { printf '%s\n' '${USAGE.join("' '")}' >&2; exit 2; }
notify() {
  title=
  if [ "$1" = --title ] && [ $# -ge 2 ]; then title=$2; shift 2; fi
  body=$*
  [ -n "$title$body" ] || usage
  b64() { printf %s "$1" | base64 | tr -d "\n"; }
  out() {
    if [ -n "$title" ] && [ -n "$body" ]; then printf '\033]99;i=splitnest:d=0:p=title:e=1;%s\007' "$(b64 "$title")"
    elif [ -n "$title" ]; then printf '\033]99;i=splitnest:p=title:e=1;%s\007' "$(b64 "$title")"; fi
    if [ -n "$body" ]; then printf '\033]99;i=splitnest:p=body:e=1;%s\007' "$(b64 "$body")"; fi
  }
  # The terminal itself, even when output is piped or redirected.
  # In a subshell: dash exits the whole script when a redirect on ':' fails (no terminal).
  if ( : >/dev/tty ) 2>/dev/null; then out >/dev/tty; else out; fi
}
# open, split and task: the Windows side of the command, through interop.
windows() {
  ps1=$(wslpath -w "$(dirname "$0")/../windows/lib/splitnest.ps1" 2>/dev/null) || { echo 'splitnest: the Windows side of the command was not found' >&2; exit 1; }
  command -v powershell.exe >/dev/null 2>&1 || { echo 'splitnest: needs Windows interop (powershell.exe) in this distribution' >&2; exit 1; }
  exec powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$ps1" "$@"
}
case "$1" in
  notify) shift; notify "$@" ;;
  open)
    [ $# -le 2 ] || usage
    dir=$2; [ -n "$dir" ] || dir=.
    [ -d "$dir" ] || { echo "splitnest: no such folder: $dir" >&2; exit 2; }
    win=$(cd "$dir" && wslpath -w "$(pwd -P)") || { echo "splitnest: this folder has no Windows path: $dir" >&2; exit 1; }
    windows open "$win" ;;
  split|task|help|--help|-h) windows "$@" ;;
  *) usage ;;
esac
`;

export interface CommandDirs {
  /** On the PATH of PowerShell sessions. */
  windows: string;
  /** On the (Windows) PATH of WSL sessions, which WSL appends inside Linux. */
  wsl: string;
}

export interface ScriptFs {
  mkdir(dir: string): Promise<void>;
  readText(file: string): Promise<string | null>;
  writeText(file: string, text: string): Promise<void>;
}

/** Writes the scripts under `root` (only those that differ) and returns the folders to put on PATH. */
export async function installCommandScripts(root: string, fs: ScriptFs): Promise<CommandDirs> {
  const dirs: CommandDirs = { windows: path.win32.join(root, 'windows'), wsl: path.win32.join(root, 'wsl') };
  const files: [string, string][] = [
    [path.win32.join(dirs.windows, 'splitnest.cmd'), SPLITNEST_CMD],
    [path.win32.join(dirs.windows, 'lib', 'splitnest.ps1'), SPLITNEST_PS1],
    [path.win32.join(dirs.wsl, 'splitnest'), SPLITNEST_SH],
  ];
  for (const [file, text] of files) {
    if ((await fs.readText(file)) === text) continue;
    await fs.mkdir(path.win32.dirname(file));
    await fs.writeText(file, text);
  }
  return dirs;
}

/** A PATH value with `dir` appended (after the user's own folders, so nothing of theirs is shadowed). */
export function pathWith(env: NodeJS.ProcessEnv, dir: string): { key: string; value: string } {
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'Path';
  const current = env[key] ?? '';
  const parts = current.split(';').filter(Boolean);
  if (!parts.some((p) => p.toLowerCase() === dir.toLowerCase())) parts.push(dir);
  return { key, value: parts.join(';') };
}
