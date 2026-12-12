// New agent task where there is no repository yet, end to end (dev build with TW_E2E=1; temporary
// folders, profile, home folder and Git settings only: USERPROFILE and GIT_CONFIG_GLOBAL point into
// the temporary folder). No agents start and the clipboard isn't used.
// Usage: node tests/e2e/run-task-setup.mjs   (after `npm run package`, which builds .vite/build)
import { _electron as electron } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '..', '..');
const work = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'tw-setup-e2e-')));
const home = path.join(work, 'home');
const plain = path.join(home, 'code', 'my-project');
const fresh = path.join(home, 'code', 'fresh-repo');
const ud = path.join(work, 'ud');
const gitconfig = path.join(work, 'gitconfig');
writeFileSync(gitconfig, '[user]\n\tname = Test\n\temail = test@example.invalid\n[commit]\n\tgpgsign = false\n[core]\n\tautocrlf = false\n');
const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: gitEnv }).trim();
const put = (dir, files) => {
  for (const [name, content] of Object.entries(files)) {
    const f = path.join(dir, ...name.split('/'));
    mkdirSync(path.dirname(f), { recursive: true });
    writeFileSync(f, content);
  }
};
// A repository in the (temporary) home folder, as some people keep for their settings files.
mkdirSync(home, { recursive: true });
git(home, 'init', '-q');
put(plain, { 'README.md': '# project\n', 'src/app.js': 'console.log(1)\n', '.env': 'TOKEN=secret\n', 'node_modules/lib/index.js': 'x\n' });
put(fresh, { 'a.txt': 'a\n' });
git(fresh, 'init', '-q');
mkdirSync(ud);

const env = { ...gitEnv, TW_E2E: '1', TW_E2E_PICK_FOLDER: [plain, home, fresh].join('|'), USERPROFILE: home };

const results = [];
const step = async (name, fn) => {
  try {
    const detail = await fn();
    results.push({ name, ok: true });
    console.log(`  ✓ ${name}${detail ? ' ' + JSON.stringify(detail) : ''}`);
  } catch (error) {
    results.push({ name, ok: false });
    console.log(`  ✗ ${name}: ${error?.message ?? error}`);
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, what, timeout = 20_000) => {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > timeout) throw new Error(`timed out: ${what}`);
    await sleep(100);
  }
};
const assert = (ok, message) => {
  if (!ok) throw new Error(message);
};

let app = null;
let page = null;
const button = (name) => `[aria-label="New agent task from ${name}"]`;
// The row's buttons show on hover (or on the selected row).
const press = async (name) => {
  await page.hover(`.ws-item:has(.ws-item__label:text-is("${name}"))`);
  await page.click(button(name));
};
const blocked = (name) => page.getAttribute(button(name), 'data-blocked', { timeout: 2000 }).catch(() => 'missing');
const dialogOf = async () => {
  const box = await page.waitForSelector('[data-testid="setup-dialog"]:not([data-kind="checking"])', { timeout: 20_000 });
  return box.getAttribute('data-kind');
};
const text = (sel) => page.textContent(sel, { timeout: 2000 }).catch(() => null);
const openFolder = async (count) => {
  await page.click('button[aria-label^="New workspace from folder"]');
  await until(async () => (await page.$$('.sidebar__list .ws-item:not(.ws-item--page)')).length === count, `${count} workspaces`);
};

try {
  app = await electron.launch({ executablePath: require('electron'), args: ['.', `--tw-user-data=${ud}`], cwd: root, env });
  page = await app.firstWindow();
  await page.setViewportSize({ width: 1400, height: 900 }).catch(() => undefined);
  await page.click('button:has-text("Open folder…")');
  await page.waitForSelector('[data-pane-id][data-status="running"]');

  await step('a folder without a repository: New task is there, dimmed, and says why', async () => {
    await page.waitForSelector(button('my-project'), { state: 'attached', timeout: 15_000 });
    await until(async () => (await blocked('my-project')) === 'true', 'dimmed');
    const title = await page.getAttribute(button('my-project'), 'title');
    assert(title.includes('No Git repository'), title);
  });

  await step('clicking it shows what Set up Git here would commit; the .env file and node_modules are left out', async () => {
    await press('my-project');
    assert((await dialogOf()) === 'setup', 'not the setup dialog');
    assert(!(await page.$('[data-testid="task-name"]')), 'task dialog shown');
    assert((await text('[data-testid="setup-ignored-repo"]'))?.includes(home), 'home repository not mentioned');
    assert((await text('[data-testid="setup-left-out"]'))?.includes('.env'), '.env not left out');
    assert((await text('[data-testid="setup-left-out-folders"]'))?.includes('node_modules'), 'node_modules not left out');
    assert((await page.textContent('[data-testid="setup-gitignore"]')).includes('/.env'), '.gitignore without .env');
    const summary = await text('[data-testid="setup-summary"]');
    assert(summary?.startsWith('3 files'), `summary ${summary}`);
    assert(!existsSync(path.join(plain, '.git')), 'changed before confirming');
    return { summary };
  });

  await step('confirming makes the repository and first commit, then opens the New task dialog', async () => {
    await page.click('[data-testid="setup-run"]');
    await page.waitForSelector('[data-testid="task-name"]', { timeout: 20_000 });
    const files = git(plain, 'ls-tree', '-r', '--name-only', 'HEAD').split('\n').sort();
    assert(JSON.stringify(files) === JSON.stringify(['.gitignore', 'README.md', 'src/app.js']), `committed ${files}`);
    assert(git(plain, 'log', '-1', '--format=%s') === 'Initial commit', 'message');
    assert(git(plain, 'remote') === '', 'a remote was added');
    assert(readFileSync(path.join(plain, '.env'), 'utf8') === 'TOKEN=secret\n', '.env changed');
    await page.keyboard.press('Escape');
    await page.waitForSelector('[data-testid="task-name"]', { state: 'detached' });
    await until(async () => (await blocked('my-project')) === null, 'no longer dimmed');
  });

  await step('the home folder: refused, with the reason', async () => {
    await openFolder(2);
    await press('home');
    assert((await dialogOf()) === 'refused', 'not refused');
    const code = await page.getAttribute('[data-testid="setup-refused"]', 'data-code');
    assert(code === 'HOME_FOLDER', `code ${code}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('[data-testid="setup-dialog"]', { state: 'detached' });
    assert(git(home, 'rev-list', '--all') === '', 'a commit was made in the home folder');
  });

  await step('a repository without commits: Make a first commit, then the New task dialog', async () => {
    await openFolder(3);
    await until(async () => (await blocked('fresh-repo')) === 'true', 'dimmed');
    assert((await page.getAttribute(button('fresh-repo'), 'title')).includes('no commits'), 'reason');
    await press('fresh-repo');
    assert((await dialogOf()) === 'setup', 'not the setup dialog');
    assert((await page.textContent('[data-testid="setup-run"]')).includes('first commit'), 'button text');
    await page.click('[data-testid="setup-run"]');
    await page.waitForSelector('[data-testid="task-name"]', { timeout: 20_000 });
    assert(git(fresh, 'ls-tree', '-r', '--name-only', 'HEAD').split('\n').sort().join(',') === '.gitignore,a.txt', 'committed files');
    await page.keyboard.press('Escape');
  });
} catch (e) {
  results.push({ name: 'script error', ok: false });
  console.log(`  ✗ script error: ${e?.message ?? e}`);
} finally {
  if (app) {
    await app.evaluate(() => {
      globalThis.__twQuitAsk = async () => 'discard';
    }).catch(() => undefined);
    await app.close().catch(() => undefined);
  }
  await sleep(1000);
  rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `RESULT: ${failed} of ${results.length} steps FAILED` : `RESULT: all ${results.length} steps passed`);
process.exit(failed ? 1 : 0);
