// The info bar, end to end: dev build with TW_E2E=1, temporary folders and profile only. Starts
// PowerShell; no agents, and the clipboard isn't used. Git runs only in the trusted project's own
// repository: not in a repository nested inside it, nor in another one a terminal goes to.
// Usage: node tests/e2e/run-info-bar.mjs   (after `npm run package`, which builds .vite/build)
import { _electron as electron } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '..', '..');
const work = mkdtempSync(path.join(tmpdir(), 'tw-infobar-'));
const proj = path.join(work, 'shop');
const nested = path.join(proj, 'vendor', 'lib');
const other = path.join(work, 'download');
const ud = path.join(work, 'ud');
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
const repo = (dir, branch, file) => {
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', branch);
  writeFileSync(path.join(dir, file), 'one\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'first');
};
repo(proj, 'main', 'README.md');
mkdirSync(path.join(proj, 'src'));
writeFileSync(path.join(proj, 'package.json'), '{ "name": "shop" }\n');
repo(nested, 'nested-branch', 'lib.txt');
repo(other, 'planted', 'x.txt');
mkdirSync(ud);
const env = { ...process.env, TW_E2E: '1', TW_E2E_PICK_FOLDER: proj };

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
const assert = (ok, message) => {
  if (!ok) throw new Error(message);
};
const until = async (fn, what, timeout = 20_000) => {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > timeout) throw new Error(`timed out: ${what}`);
    await sleep(50);
  }
};

let app = null;
let page = null;
const bar = '.tabview:not([hidden]) [data-testid="info-bar"]';
const barText = (id) => page.textContent(`${bar} [data-testid="${id}"]`, { timeout: 500 }).catch(() => null);
const tabId = () => page.getAttribute('[role="tab"][aria-selected="true"]', 'data-tab-id');
const folder = async () => page.evaluate((id) => window.__twTest.folder(id), await tabId());
const type = async (s) => {
  await page.click('.tabview:not([hidden]) .pane__terminal', { position: { x: 300, y: 200 } });
  await page.keyboard.type(s);
  await page.keyboard.press('Enter');
};
const at = (p) => until(async () => {
  const f = await folder();
  return f?.current && f.path?.toLowerCase() === p.toLowerCase() && f;
}, `folder ${p}`);
/** No Git item for a while after the prompt in that folder. */
const noGit = async () => {
  for (let i = 0; i < 30; i++) {
    const t = await barText('info-bar-git');
    assert(t === null, `Git shown: ${t}`);
    await sleep(100);
  }
};

try {
  app = await electron.launch({ executablePath: require('electron'), args: ['.', `--tw-user-data=${ud}`], cwd: root, env });
  page = await app.firstWindow();
  await page.setViewportSize({ width: 1600, height: 900 }).catch(() => undefined);
  await page.click('button:has-text("Open folder…")');
  await page.waitForSelector('[data-pane-id][data-status="running"]');

  await step('the bar shows the folder and the branch of the trusted project, and stays one height', async () => {
    await at(proj);
    await until(async () => (await barText('info-bar-folder'))?.includes('shop'), 'folder in the bar');
    await until(async () => (await barText('info-bar-git'))?.includes('main'), 'branch main');
    const h = await page.$eval(bar, (e) => e.getBoundingClientRect().height);
    assert(h === 22, `height ${h}`);
  });

  await step('in a Node project, the Node version that `node` starts (read from node.exe, not run)', async () => {
    const want = process.version.slice(1);
    await until(async () => (await barText('info-bar-node'))?.includes(want), `node ${want}`);
    return { node: want };
  });

  await step('it follows cd into a subfolder, with the same repository’s branch; no Node outside the project file', async () => {
    await type('cd src');
    await at(path.join(proj, 'src'));
    await until(async () => (await barText('info-bar-folder'))?.includes('src'), 'folder src');
    await until(async () => (await barText('info-bar-git'))?.includes('main'), 'branch main in src');
    assert((await barText('info-bar-node')) === null, 'node shown without package.json');
  });

  await step('changed lines appear after the next prompt', async () => {
    appendFileSync(path.join(proj, 'README.md'), 'two\nthree\n');
    await type('');
    await until(async () => (await barText('info-bar-git'))?.replace(/\s+/g, ' ').includes('+2 −0'), '+2 −0');
    if (process.env.TW_INFOBAR_SHOTS) {
      await type(`cd "${proj}"`);
      await at(proj);
      await until(async () => (await barText('info-bar-node')) && (await barText('info-bar-git'))?.includes('+2'), 'everything shown');
      await page.screenshot({ path: path.join(process.env.TW_INFOBAR_SHOTS, 'info-bar.png') });
      await type('cd src');
      await at(path.join(proj, 'src'));
    }
  });

  await step('no Git in a repository nested inside the trusted project', async () => {
    await type(`cd "${nested}"`);
    await at(nested);
    await noGit();
  });

  await step('no Git in another repository the terminal goes to (not trusted)', async () => {
    await type(`cd "${other}"`);
    await at(other);
    await noGit();
  });

  await step('back in the project: shown again', async () => {
    await type(`cd "${proj}"`);
    await at(proj);
    await until(async () => (await barText('info-bar-git'))?.includes('main'), 'branch main again');
  });

  await step('trust removed, then Don’t trust: Git leaves the bar', async () => {
    await page.keyboard.press('Control+Comma');
    await page.click('.settings-nav__item:has-text("Workspaces")');
    await page.locator('[data-testid="trust-list"]').getByRole('button', { name: `Remove the decision for ${proj}`, exact: true }).click();
    // Asked again at once; the answer is no.
    const dialog = 'dialog[open][aria-label="Do you trust this project?"]';
    await page.click(`${dialog} button:has-text("Don’t trust")`);
    await page.waitForSelector(dialog, { state: 'detached' });
    await page.click('.ws-item__main');
    await until(async () => (await barText('info-bar-git')) === null, 'Git gone from the bar');
    await type('');
    await noGit();
    assert((await barText('info-bar-folder'))?.includes('shop'), 'folder still shown');
  });

  await step('setting off: no bar and no watch', async () => {
    await page.keyboard.press('Control+Comma');
    await page.click('.settings-nav__item:has-text("Appearance")');
    await page.click('.setting:has-text("Show info bar") [role="switch"]');
    await page.click('.ws-item__main');
    await until(async () => !(await page.$(bar)), 'bar removed');
    await until(async () => (await app.evaluate(() => globalThis.__twFolderWatches())) === 0, 'no folder watched');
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
