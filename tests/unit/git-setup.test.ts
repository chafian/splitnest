// "Set up Git here": which names look like secrets, the .gitignore it writes, which folders are
// refused, and why the New task button says it can't start yet.
import { describe, expect, it } from 'vitest';
import { looksSecret, setupGitignore } from '../../src/shared/git-setup';
import { setupLocationProblem } from '../../src/main/git-setup';
import { newTaskBlock, sizeText } from '../../src/renderer/features/tasks/task-text';
import type { GitStatus } from '../../src/shared/types';

describe('names that look like secrets', () => {
  it('keys, passwords and tokens, anywhere in the folder', () => {
    for (const p of ['.env', 'app/.env.local', '.env.production', 'certs/server.pem', 'my.key', 'a.PFX', 'id_rsa', '.ssh/id_ed25519.pub', 'credentials', 'credentials.json', 'secrets.yaml', 'secret.txt', '.npmrc', '_netrc', '.git-credentials', 'service-account-prod.json', 'db.kdbx'])
      expect(looksSecret(p), p).toBe(true);
  });
  it('not ordinary files, nor example env files', () => {
    for (const p of ['README.md', 'src/env.ts', '.env.example', '.env.sample', '.env.template', 'keyboard.ts', 'docs/secrets-guide.md', 'monkey.js', 'id_rsa_parser.py', 'credentials-form.tsx'])
      expect(looksSecret(p), p).toBe(false);
  });
});

describe('the .gitignore it writes', () => {
  it('the dependency and build folders, then each left-out file anchored and escaped', () => {
    const text = setupGitignore(['.env', 'certs/a[1].pem', '#notes.key', 'b!c.key']);
    expect(text).toContain('node_modules/\n');
    expect(text).toContain('__pycache__/\n');
    expect(text).toContain('/.env\n');
    expect(text).toContain('/certs/a\\[1\\].pem\n');
    expect(text).toContain('/\\#notes.key\n');
    expect(text).toContain('/b\\!c.key\n');
    expect(setupGitignore([])).not.toContain('Left out');
  });
});

describe('folders where Git isn’t set up', () => {
  const home = 'C:\\Users\\me';
  const system = ['C:\\Windows', 'C:\\Program Files', 'C:\\ProgramData'];
  it('home, drive tops, Windows and program folders, WSL and network shares', () => {
    expect(setupLocationProblem('C:\\Users\\ME\\', home, system)).toBe('HOME_FOLDER');
    expect(setupLocationProblem('D:\\', home, system)).toBe('DRIVE_ROOT');
    expect(setupLocationProblem('d:', home, system)).toBe('FOLDER_MISSING');
    expect(setupLocationProblem('C:\\Windows\\Temp\\x', home, system)).toBe('SYSTEM_FOLDER');
    expect(setupLocationProblem('C:\\Program Files\\App', home, system)).toBe('SYSTEM_FOLDER');
    expect(setupLocationProblem('\\\\wsl.localhost\\Ubuntu\\home\\me\\app', home, system)).toBe('WSL_FOLDER');
    expect(setupLocationProblem('\\\\server\\share\\app', home, system)).toBe('NETWORK_FOLDER');
  });
  it('a project folder anywhere else, inside the home folder too', () => {
    expect(setupLocationProblem('C:\\Users\\me\\code\\app', home, system)).toBeNull();
    expect(setupLocationProblem('D:\\work\\app', home, system)).toBeNull();
    expect(setupLocationProblem('C:\\Program Files Stuff\\app', home, system)).toBeNull();
  });
});

describe('why New task can’t start yet (the button stays, dimmed)', () => {
  const status = (over: Partial<GitStatus> = {}): GitStatus => ({ branch: 'main', detached: null, initial: false, upstream: null, ahead: 0, behind: 0, changedFiles: 0, untracked: 0, changesNotChecked: false, added: 0, removed: 0, ...over });
  it('trust first, then a repository, then a commit', () => {
    expect(newTaskBlock('ask', status(), 'C:\\a')).toMatch(/Trust/);
    expect(newTaskBlock('restricted', null, 'C:\\a')).toMatch(/Trust/);
    expect(newTaskBlock('none', null, 'C:\\a')).toMatch(/No Git repository/);
    expect(newTaskBlock('trusted', null, 'C:\\a')).toMatch(/No Git repository/);
    expect(newTaskBlock('trusted', status({ initial: true }), 'C:\\a')).toMatch(/no commits/);
    // Not a promise of a first commit: for the home folder the dialog refuses, and says why.
    expect(newTaskBlock('trusted', status({ initial: true }), 'C:\\a')).toMatch(/click to see the next step/);
    expect(newTaskBlock('trusted', status(), 'C:\\a')).toBeNull();
  });
  it('nothing to say inside WSL or when the sidebar doesn’t check Git (the dialog checks)', () => {
    expect(newTaskBlock('none', null, '\\\\wsl.localhost\\Ubuntu\\home\\me')).toBeNull();
    expect(newTaskBlock('trusted', undefined, 'C:\\a')).toBeNull();
  });
});

describe('sizes', () => {
  it('B, KB and MB', () => {
    expect(sizeText(12)).toBe('12 B');
    expect(sizeText(1536)).toBe('1.5 KB');
    expect(sizeText(200 * 1024)).toBe('200 KB');
    expect(sizeText(11 * 1024 * 1024)).toBe('11 MB');
  });
});
