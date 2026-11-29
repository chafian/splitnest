// Real PowerShell through the system ConPTY: folder reports and command starts (folder-tracking.ts).
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FOLDER_TOKEN_VAR, FOLDER_TRACKING_POWERSHELL, newFolderToken } from '../../src/main/folder-tracking';
import { buildLaunch, ISOLATE_HISTORY_POWERSHELL } from '../../src/main/shells';
import { folderEvents, Harness, IS_WINDOWS, longTempDir, waitFor, WINDOWS_POWERSHELL } from './helpers';

describe.skipIf(!IS_WINDOWS)('folder tracking (Windows PowerShell)', () => {
  let base: string;
  let odd: string;
  const h = new Harness();

  beforeAll(() => {
    base = longTempDir('tw-folder-');
    odd = path.join(base, "it's a;b [x] & ünï");
    mkdirSync(odd, { recursive: true });
  });
  afterAll(async () => {
    h.dispose();
    await waitFor(() => h.manager.size === 0, 15_000, 'sessions to end');
    rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  });

  const start = (id: string, options: { before?: string; shortPrompt?: boolean } = {}) => {
    const token = newFolderToken();
    const l = buildLaunch({
      profile: { id: 'windows-powershell', kind: 'windows-powershell', label: 'Windows PowerShell' },
      executable: WINDOWS_POWERSHELL,
      workspaceRoot: base,
      startIn: 'workspace-root',
      homeDir: process.env.USERPROFILE!,
      isolateHistory: true,
      shortPrompt: options.shortPrompt === true,
      folderToken: token,
    });
    // `before` stands in for the user's profile, which runs before SplitNest's command.
    const args = options.before ? [...l.args.slice(0, -1), `${options.before}; ${l.args.at(-1)}`] : l.args;
    h.spawn(id, { file: l.file, args: ['-NoProfile', ...args], cwd: l.cwd, env: l.env });
    return { events: () => folderEvents(h.raw(id), token, 'windows'), last: () => folderEvents(h.raw(id), token, 'windows').at(-1) };
  };
  const run = (id: string, command: string) => h.manager.write(id, `${command}\r`);

  it('reports the folder at each prompt, follows cd, and an empty one outside the file system', async () => {
    const s = start('cd', { shortPrompt: true });
    await waitFor(() => s.last() === `cwd ${base}`, 20_000, 'the starting folder');
    await h.waitForOutput('cd', `PS ${path.basename(base)}> `); // the short prompt is still there
    run('cd', `Set-Location -LiteralPath '${odd.replace(/'/g, "''")}'`);
    await waitFor(() => s.last() === `cwd ${odd}`, 10_000, `the odd folder; events: ${s.events().join(' | ')}`);
    run('cd', 'cd HKCU:\\');
    await waitFor(() => s.last() === 'cwd null', 10_000, 'the registry');
    run('cd', 'cd C:\\Windows');
    await waitFor(() => s.last() === 'cwd C:\\Windows', 10_000, 'C:\\Windows');
  });

  it('a command that starts is reported before its output, also one typed while another runs', async () => {
    const s = start('run');
    await waitFor(() => s.last() === `cwd ${base}`, 20_000, 'the first prompt');
    run('run', 'Start-Sleep -Milliseconds 1500; "FIRST-" + "DONE"');
    await waitFor(() => s.last() === 'run', 10_000, 'the first command to start');
    // Typed ahead: the prompt in between reports the folder, then this command's start.
    run('run', '"SECOND-" + "STARTED"; Start-Sleep -Milliseconds 2500');
    await h.waitForOutput('run', 'SECOND-STARTED');
    expect(s.events().slice(-3)).toEqual(['run', `cwd ${base}`, 'run']);
    const raw = h.raw('run');
    expect(raw.lastIndexOf(';run;')).toBeLessThan(raw.lastIndexOf('SECOND-STARTED'));
    await waitFor(() => s.last() === `cwd ${base}`, 10_000, 'the next prompt');
  });

  it('a custom prompt keeps $? and $LASTEXITCODE, strict mode included, and $Error stays clean', async () => {
    const s = start('custom', { before: 'Set-StrictMode -Version Latest; $global:LASTEXITCODE = 0; function global:prompt { "{$?/$global:LASTEXITCODE} MINE> " }' });
    await h.waitForOutput('custom', '{True/0} MINE> ');
    run('custom', 'cmd /c exit 7');
    await h.waitForOutput('custom', '{False/7} MINE> ');
    run('custom', '"ERRORS=[" + $Error.Count + "]"');
    await h.waitForOutput('custom', 'ERRORS=[0]');
    await h.waitForOutput('custom', '{True/7} MINE> ');
    expect(s.last()).toBe(`cwd ${base}`);
  });

  it('a prompt that returns nothing or several values shows what PowerShell would show', async () => {
    const nothing = start('nothing', { before: 'function global:prompt { }' });
    await waitFor(() => nothing.last() === `cwd ${base}`, 20_000, 'a report with no prompt text');
    await h.waitForOutput('nothing', /PS>/);
    start('several', { before: "function global:prompt { 'ONE> '; 'TWO> ' }" });
    await h.waitForOutput('several', 'TWO> ');
    expect(h.output('several')).not.toContain('ONE> ');
  });

  it('programs do not inherit the token, and a prompt set later just ends the reports', async () => {
    const s = start('env');
    await waitFor(() => s.last() === `cwd ${base}`, 20_000, 'the first prompt');
    run('env', `cmd /c "if defined ${FOLDER_TOKEN_VAR} (echo HAS-TOK^EN) else (echo NO-TOK^EN)"`);
    await h.waitForOutput('env', 'NO-TOKEN');
    expect(h.output('env')).not.toContain('HAS-TOKEN');
    run('env', "function prompt { 'LATER> ' }");
    await h.waitForOutput('env', 'LATER> ');
    const before = s.events().filter((e) => e.startsWith('cwd')).length;
    run('env', 'cd C:\\Windows; "MOVED-" + "ON"');
    await h.waitForOutput('env', 'MOVED-ON');
    await new Promise((r) => setTimeout(r, 800));
    expect(s.events().filter((e) => e.startsWith('cwd')).length).toBe(before);
    expect(s.last()).toBe('run'); // so the folder stays marked as out of date
  });

  it('does nothing without a token', async () => {
    h.spawn('none', { args: ['-NoLogo', '-NoProfile', '-NoExit', '-Command', `${ISOLATE_HISTORY_POWERSHELL}; ${FOLDER_TRACKING_POWERSHELL}`], cwd: base });
    await h.waitForOutput('none', `PS ${base}> `);
    expect(h.raw('none')).not.toContain(']7717;');
  });
});
