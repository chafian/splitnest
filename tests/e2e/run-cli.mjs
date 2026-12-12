// The `splitnest` command (open, split, task), end to end: dev build with TW_E2E=1, temporary
// folders and profile only, the trust question on (TW_E2E_ASK_TRUST=1). Commands are typed into
// a real PowerShell terminal. No agents start (the task dialog is cancelled) and the clipboard
// isn't used.
// Usage: node tests/e2e/run-cli.mjs   (after `npm run package`, which builds .vite/build)
import { _electron as electron } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import net from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '..', '..');
const work = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'tw-cli-e2e-')));
const shop = path.join(work, 'shop');
const other = path.join(work, 'downloaded');
const ud = path.join(work, 'ud');
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
const repo = (dir) => {
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(path.join(dir, 'README.md'), 'one\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'first');
};
repo(shop);
repo(other);
mkdirSync(ud);
const env = { ...process.env, TW_E2E: '1', TW_E2E_ASK_TRUST: '1', TW_E2E_PICK_FOLDER: shop };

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
    await sleep(100);
  }
};

let app = null;
let page = null;
const trustDialog = 'dialog[open][aria-label="Do you trust this project?"]';
const row = (name) => `.ws-item:has(.ws-item__label:text-is("${name}"))`;
const firstTab = () => page.getAttribute(`.workspace:not([hidden]) [role="tab"]`, 'data-tab-id');
const text = (tab) => page.evaluate((t) => window.__twTest.inspect(t, 80)?.text ?? '', tab);
const panes = () => page.$$eval('.workspace:not([hidden]) [data-pane-id]', (els) => els.length);
const type = async (tab, s) => {
  await page.click(`.tabview[data-tab-id="${tab}"] .pane__terminal`, { position: { x: 40, y: 20 } });
  await page.keyboard.type(s);
  await page.keyboard.press('Enter');
};
/** Runs a command and waits for the line it prints (the answer, or `exit N` after it). */
const cmd = async (tab, s) => {
  const marker = `END${Math.random().toString(36).slice(2, 8)}`;
  await type(tab, `${s}; "${marker}-$LASTEXITCODE"`);
  const out = await until(async () => {
    const t = await text(tab);
    const m = t.match(new RegExp(`${marker}-(\\d+)`));
    return m && { t, code: Number(m[1]) };
  }, `answer to ${s}`, 30_000);
  return out;
};

/** One request straight to the pipe, as the command sends it. */
const send = (pipe, request) =>
  new Promise((resolve, reject) => {
    const c = net.connect(`\\\\.\\pipe\\${pipe}`);
    let buf = '';
    c.setEncoding('utf8');
    c.on('connect', () => c.write(JSON.stringify(request) + '\n'));
    c.on('data', (d) => (buf += d));
    c.on('end', () => resolve(JSON.parse(buf)));
    c.on('error', reject);
  });

let tab = null;
try {
  app = await electron.launch({ executablePath: require('electron'), args: ['.', `--tw-user-data=${ud}`], cwd: root, env });
  page = await app.firstWindow();
  await page.setViewportSize({ width: 1500, height: 900 }).catch(() => undefined);
  await page.click('button:has-text("Open folder…")');
  await page.waitForSelector(trustDialog, { timeout: 15_000 });
  await page.click(`${trustDialog} button:text-is("Trust")`);
  await page.waitForSelector('[data-pane-id][data-status="running"]');
  tab = await firstTab();

  await step('splitnest split --down: this terminal’s pane is split, and the answer is printed (exit 0)', async () => {
    const before = await panes();
    const r = await cmd(tab, 'splitnest split --down');
    assert(r.code === 0, `exit ${r.code}: ${r.t.slice(-400)}`);
    assert(r.t.includes('new terminal below'), 'answer not printed');
    await until(async () => (await panes()) === before + 1, 'a new pane');
    await until(async () => (await page.$$('.workspace:not([hidden]) [data-pane-id][data-status="running"]')).length === before + 1, 'its shell running');
  });

  await step('splitnest task: the New agent task dialog opens filled in; nothing is created until Create', async () => {
    const r = await cmd(tab, 'splitnest task Fix login --agent codex');
    assert(r.code === 0, `exit ${r.code}`);
    await page.waitForSelector('[data-testid="task-name"]', { timeout: 10_000 });
    assert((await page.inputValue('[data-testid="task-name"]')) === 'Fix login', 'name not filled in');
    assert((await page.getAttribute('[data-testid="task-agent-codex"]', 'aria-checked')) === 'true', 'agent not chosen');
    await sleep(1500);
    assert(!existsSync(`${shop}.worktrees`), 'a task folder was made without Create');
    await page.keyboard.press('Escape');
    await page.waitForSelector('[data-testid="task-name"]', { state: 'detached' });
    assert(!existsSync(`${shop}.worktrees`), 'a task folder was made on cancel');
  });

  await step('a task request while another dialog is open is refused', async () => {
    // This terminal's key and pipe, read from its environment; sent from here while the palette
    // (a dialog) has the keyboard.
    const r0 = await cmd(tab, '"KEY=$env:SPLITNEST_CLI_TOKEN PIPE=$env:SPLITNEST_CLI_PIPE"');
    const m = r0.t.match(/KEY=([0-9a-f]{64}) PIPE=(splitnest-cli-[0-9a-f]+)/);
    assert(m, 'key and pipe not in the environment');
    await page.keyboard.press('Control+Shift+P');
    await page.waitForSelector('[role="option"]');
    const reply = await send(m[2], { v: 1, token: m[1], cmd: 'task', name: 'Other' });
    await page.keyboard.press('Escape');
    assert(reply.ok === false && /another dialog/.test(reply.message), JSON.stringify(reply));
    assert(!(await page.$('[data-testid="task-name"]')), 'task dialog opened');
  });

  await step('splitnest open: another repository opens as a workspace and is asked about, not trusted', async () => {
    const r = await cmd(tab, `splitnest open '${other}'`);
    assert(r.code === 0, `exit ${r.code}`);
    await page.waitForSelector(row('downloaded'), { timeout: 15_000 });
    await page.waitForSelector(trustDialog, { timeout: 15_000 }).catch(async (e) => {
      await page.screenshot({ path: path.join(process.env.TW_SHOTS ?? work, 'open-no-trust.png') });
      const chip = await page.textContent(`${row('downloaded')}`).catch(() => '?');
      const dialogs = await page.$$eval('dialog[open]', (d) => d.map((x) => x.getAttribute('aria-label')));
      throw new Error(`${e.message.split('\n')[0]} row=${chip} dialogs=${JSON.stringify(dialogs)} out=${r.t.slice(-300)}`);
    });
    const detail = (await page.textContent(`${trustDialog} .dialog__detail`)).trim();
    assert(detail === other, `asked about ${detail}`);
    await page.click(`${trustDialog} button:has-text("Don’t trust")`);
    await until(async () => (await page.textContent(`${row('downloaded')} [data-testid="ws-trust"]`, { timeout: 500 }).catch(() => ''))?.includes('Restricted'), 'restricted');
  });

  await step('splitnest open on a folder already open selects it', async () => {
    await page.click(`${row('shop')} .ws-item__main`);
    await until(async () => (await firstTab()) === tab, 'shop selected');
    const r = await cmd(tab, `splitnest open .`);
    assert(r.code === 0 && r.t.includes('already open'), r.t.slice(-300));
    assert((await page.$$('.sidebar__list .ws-item:not(.ws-item--page)')).length === 2, 'a duplicate workspace');
  });

  await step('a made-up key is refused (exit 1), and nothing changes', async () => {
    const before = await panes();
    const r = await cmd(tab, `$k = $env:SPLITNEST_CLI_TOKEN; $env:SPLITNEST_CLI_TOKEN = 'ab' * 32; splitnest split; $env:SPLITNEST_CLI_TOKEN = $k`);
    assert(r.code === 1, `exit ${r.code}`);
    assert(r.t.includes('not one SplitNest is running'), 'reason not printed');
    await sleep(1000);
    assert((await panes()) === before, 'split anyway');
  });

  await step('turned off in Settings: refused with the reason', async () => {
    await page.keyboard.press('Control+Comma');
    await page.click('.settings-nav__item:has-text("Workspaces")');
    const sw = page.locator('input[role="switch"][aria-label="splitnest command"]');
    await page.click('label.switch:has(input[aria-label="splitnest command"])');
    await until(async () => !(await sw.isChecked()), 'switched off');
    await sleep(1500); // saved to main
    await page.click(`${row('shop')} .ws-item__main`);
    const before = await panes();
    const r = await cmd(tab, 'splitnest split');
    assert(r.code === 1 && r.t.includes('turned off'), r.t.slice(-300));
    assert((await panes()) === before, 'split anyway');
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
