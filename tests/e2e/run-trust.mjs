// Project trust, end to end (dev build, temporary folders and profile only). A real repository is
// opened with the question turned on (TW_E2E_ASK_TRUST=1): SplitNest asks before running Git there,
// runs none while undecided or restricted, starts once trusted, lists the decision in Settings, and
// keeps it after a restart. A folder without a repository is never asked about.
// Usage: node tests/e2e/run-trust.mjs   (after `npm run package` or `npm run start` built .vite)
import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const root = path.resolve(here, '..', '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });

const work = mkdtempSync(path.join(tmpdir(), 'tw-truste2e-'));
const repo = path.join(work, 'trust-me');
const plain = path.join(work, 'no-repo');
mkdirSync(repo);
mkdirSync(plain);
git(repo, 'init', '-q', '-b', 'main');
writeFileSync(path.join(repo, 'a.txt'), 'one\n');
git(repo, 'add', '.');
git(repo, 'commit', '-q', '-m', 'first');
const userData = path.join(work, 'ud');
const trustFile = path.join(userData, 'trust.json');
const shots = path.join(work, 'shots');
mkdirSync(shots, { recursive: true });

const launch = async (picks) => {
  const app = await electron.launch({
    executablePath: require('electron'),
    args: ['.', `--tw-user-data=${userData}`],
    cwd: root,
    env: { ...process.env, TW_E2E: '1', TW_E2E_ASK_TRUST: '1', TW_E2E_PICK_FOLDER: picks },
  });
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1280, height: 820 }).catch(() => undefined);
  return { app, page };
};

let { app, page } = await launch([repo, plain].join('|'));
const results = [];
const step = async (name, fn) => {
  const t0 = Date.now();
  try {
    const info = await fn();
    results.push({ name, ok: true, ms: Date.now() - t0, ...(info ?? {}) });
    console.log(`  ✓ ${name}${info ? ` ${JSON.stringify(info)}` : ''}`);
  } catch (error) {
    results.push({ name, ok: false, error: String(error.message ?? error).slice(0, 500) });
    console.log(`  ✗ ${name}: ${String(error.message ?? error).slice(0, 500)}`);
    await page.screenshot({ path: path.join(shots, `trust-fail-${results.length}.png`) }).catch(() => undefined);
  }
};
const until = async (fn, what, timeout = 15_000) => {
  const t0 = Date.now();
  for (;;) {
    if (await fn()) return Date.now() - t0;
    if (Date.now() - t0 > timeout) throw new Error(`timed out: ${what}`);
    await sleep(100);
  }
};
const row = (name) => `.ws-item:has(.ws-item__label:text-is("${name}"))`;
const runs = () => app.evaluate(() => globalThis.__twGitRuns?.() ?? -1);
const chip = (name) => page.textContent(`${row(name)} [data-testid="ws-trust"]`, { timeout: 500 }).catch(() => null);
const branch = (name) => page.textContent(`${row(name)} .ws-item__git-branch`, { timeout: 500 }).catch(() => null);
const dialog = 'dialog[open][aria-label="Do you trust this project?"]';
const decisions = () => (existsSync(trustFile) ? JSON.parse(readFileSync(trustFile, 'utf8')).folders : null);

await step('opening a repository asks before any Git runs', async () => {
  await page.click('button:has-text("Open folder…")');
  await page.waitForSelector(dialog, { timeout: 15_000 });
  const detail = await page.textContent(`${dialog} .dialog__detail`);
  if (detail.trim() !== repo) throw new Error(`folder shown: ${detail}`);
  if ((await runs()) !== 0) throw new Error(`Git ran ${await runs()} times before the answer`);
  return { runs: await runs() };
});

await step('Don’t trust: restricted, no Git, no branch line, no Source Control or new task', async () => {
  await page.click(`${dialog} button:has-text("Don’t trust")`);
  await until(async () => (await chip('trust-me'))?.includes('Restricted'), 'Restricted chip');
  await page.waitForSelector('[data-pane-id][data-status="running"]');
  // Output in its terminal and selecting it again: still no Git.
  await page.click('.workspace:not([hidden]) .tabview:not([hidden]) .pane__terminal', { position: { x: 40, y: 20 } });
  await page.keyboard.type('echo hello');
  await page.keyboard.press('Enter');
  await page.click(`${row('trust-me')} .ws-item__main`);
  await sleep(5000);
  if ((await runs()) !== 0) throw new Error(`Git ran ${await runs()} times while restricted`);
  if (await branch('trust-me')) throw new Error('branch shown while restricted');
  if ((await page.getAttribute(`${row('trust-me')} button[aria-label^="New agent task"]`, 'data-blocked')) !== 'true') throw new Error('New task not dimmed while restricted');
  const d = decisions();
  if (!d || d.length !== 1 || d[0].decision !== 'restricted') throw new Error(`trust.json: ${JSON.stringify(d)}`);
});

await step('changing the answer to Trust starts the Git status', async () => {
  await page.click(`${row('trust-me')} [data-testid="ws-trust"]`);
  await page.waitForSelector(dialog);
  await page.click(`${dialog} button:text-is("Trust")`);
  const ms = await until(async () => (await branch('trust-me')) === 'main', 'branch shown after Trust');
  if (await chip('trust-me')) throw new Error('chip still shown');
  if ((await runs()) < 1) throw new Error('no Git check');
  if ((await page.getAttribute(`${row('trust-me')} button[aria-label^="New agent task"]`, 'data-blocked')) !== null) throw new Error('New task still dimmed after Trust');
  return { ms, runs: await runs() };
});

await step('a folder without a repository is never asked about', async () => {
  await page.click('button[aria-label="New workspace from folder…"]');
  await until(async () => !!(await page.$(row('no-repo'))), 'second workspace');
  await sleep(1500);
  if (await page.$(dialog)) throw new Error('asked for a folder without Git');
  if (await chip('no-repo')) throw new Error('chip on a folder without Git');
});

await step('Settings lists the decision; Remove makes it undecided again (asked, Git stops)', async () => {
  await page.keyboard.press('Control+Comma');
  await page.waitForSelector('.settings-view:not([hidden]) .settings-nav');
  await page.click('.settings-nav__item:has-text("Workspaces")');
  await page.waitForSelector('[data-testid="trust-list"]');
  const text = await page.textContent('[data-testid="trust-list"]');
  if (!text.includes(repo) || !text.includes('Trusted')) throw new Error(`list: ${text}`);
  await page.screenshot({ path: path.join(shots, 'trust-settings.png') });
  await page.locator('[data-testid="trust-list"]').getByRole('button', { name: `Remove the decision for ${repo}`, exact: true }).click();
  await until(async () => !(await page.$('[data-testid="trust-list"]')), 'list emptied');
  await page.click(`${row('trust-me')} .ws-item__main`);
  await until(async () => (await chip('trust-me'))?.includes('Trust this project?'), 'asked again');
  if (await branch('trust-me')) throw new Error('branch still shown');
  if ((decisions() ?? []).length !== 0) throw new Error(`trust.json: ${JSON.stringify(decisions())}`);
  // Asked once per session already: answered from the row.
  await page.click(`${row('trust-me')} [data-testid="ws-trust"]`);
  await page.waitForSelector(dialog);
  await page.click(`${dialog} button:has-text("Don’t trust")`);
  await until(async () => (await chip('trust-me'))?.includes('Restricted'), 'restricted again');
});

await step('after a restart the decision is kept (the workspace isn’t trusted by itself)', async () => {
  await app.close();
  ({ app, page } = await launch(''));
  await page.waitForSelector(row('trust-me'), { timeout: 20_000 });
  await until(async () => (await chip('trust-me'))?.includes('Restricted'), 'still restricted');
  await sleep(4000);
  if ((await runs()) !== 0) throw new Error(`Git ran ${await runs()} times after the restart`);
  if (await page.$(dialog)) throw new Error('asked again although decided');
});

await app.close();
const failed = results.filter((r) => !r.ok);
console.log(`RESULT: ${failed.length === 0 ? `all ${results.length} steps passed` : `${failed.length} of ${results.length} steps FAILED`}`);
if (failed.length === 0) rmSync(work, { recursive: true, force: true, maxRetries: 3 });
else console.log(`screenshots: ${shots}`);
process.exit(failed.length === 0 ? 0 : 1);
