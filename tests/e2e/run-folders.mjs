// Folder tracking, end to end: dev build with TW_E2E=1, temporary folders and profile only. Starts
// PowerShell; no agents, no SSH (a local script stands in for a remote host's output), and the
// clipboard isn't used.
// Usage: node tests/e2e/run-folders.mjs   (after `npm run package`, which builds .vite/build)
import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '..', '..');
const work = mkdtempSync(path.join(tmpdir(), 'tw-folders-'));
const proj = path.join(work, 'folders-ws');
const sub = path.join(proj, 'SUB-FOLDER-NAME');
const ud = path.join(work, 'ud');
for (const d of [sub, ud]) mkdirSync(d, { recursive: true });
// What a remote host or a printed file could send: folder reports without this session's token.
const forged = ['0'.repeat(32), 'f'.repeat(32), ''].map((t) => `\x1b]7717;cwd;${t};${Buffer.from('C:\\FORGED').toString('base64')}\x07`).join('');
writeFileSync(path.join(proj, 'remote.txt'), `${forged}\x1b]7;file://host/FORGED\x07\x1b]9;9;C:\\FORGED\x07REMOTE-PRINTED\r\n`);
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
const launch = () => electron.launch({ executablePath: require('electron'), args: ['.', `--tw-user-data=${ud}`], cwd: root, env });
const quit = async (app) => {
  await app.evaluate(() => {
    globalThis.__twQuitAsk = async () => 'discard';
  });
  await app.close();
};
const stateFile = () => {
  const name = readdirSync(ud).find((f) => /state.*\.json$/i.test(f) && 'settings' in JSON.parse(readFileSync(path.join(ud, f), 'utf8')));
  assert(name, `no state file in ${readdirSync(ud).join(', ')}`);
  return path.join(ud, name);
};

let app = null;
let page = null;
const tabId = () => page.getAttribute('[role="tab"][aria-selected="true"]', 'data-tab-id');
const folder = async () => page.evaluate((id) => window.__twTest.folder(id), await tabId());
const text = async () => (await page.evaluate((id) => window.__twTest.inspect(id, 400), await tabId()))?.text ?? '';
const tooltip = () => page.getAttribute('[role="tab"][aria-selected="true"]', 'title');
const type = async (s) => {
  await page.click('.tabview:not([hidden]) .pane__terminal', { position: { x: 300, y: 200 } });
  await page.keyboard.type(s);
  await page.keyboard.press('Enter');
};
const at = (p) => until(async () => {
  const f = await folder();
  return f?.current && f.path?.toLowerCase() === p.toLowerCase() && f;
}, `folder ${p}`).catch(async (e) => {
  throw new Error(`${e.message}; it is ${JSON.stringify(await folder())}`);
});
/** Runs `count` empty commands (Enter at the prompt) and returns the average time to the next prompt. */
const promptMs = async () => {
  await type('$sw = [Diagnostics.Stopwatch]::StartNew(); for ($i = 0; $i -lt 300; $i++) { $null = prompt }; "PROMPT-MS=" + [math]::Round($sw.Elapsed.TotalMilliseconds / 300, 3).ToString([cultureinfo]::InvariantCulture) + ";"');
  const m = await until(async () => /PROMPT-MS=(\d+(?:\.\d+)?);/.exec(await text()), 'prompt timing', 60_000);
  return Number(m[1]);
};

try {
  app = await launch();
  page = await app.firstWindow();
  await page.setViewportSize({ width: 1600, height: 900 }).catch(() => undefined);
  await page.click('button:has-text("Open folder…")');
  await page.waitForSelector('[data-pane-id][data-status="running"]');

  let start = '';
  await step('the folder is known at the first prompt, and the tab tooltip shows it', async () => {
    const f = await until(async () => ((await folder())?.current ? folder() : null), 'the first report');
    assert(f.path.endsWith('folders-ws'), JSON.stringify(f));
    start = f.path;
    assert((await tooltip()).includes(`Folder: ${start}`), await tooltip());
    assert(!(await tooltip()).includes('Started in'), await tooltip());
  });

  await step('it follows cd', async () => {
    await type('cd SUB-FOLDER-NAME');
    await at(path.join(start, 'SUB-FOLDER-NAME'));
    await until(async () => (await tooltip()).includes('SUB-FOLDER-NAME'), 'tooltip');
    await type('cd ..');
    await at(start);
  });

  await step('from Enter until the next prompt it is not called current', async () => {
    await type('Start-Sleep -Seconds 3');
    await until(async () => (await folder())?.current === false, 'out of date', 1500);
    assert((await tooltip()).includes('Folder at the last prompt:'), await tooltip());
    await at(start);
  });

  await step('a command typed while another runs: not current once it starts', async () => {
    await type('Start-Sleep -Seconds 2');
    await sleep(500);
    await type('"AHEAD-" + "RUNS"; Start-Sleep -Seconds 3');
    await until(async () => (await text()).includes('AHEAD-RUNS'), 'the second command');
    for (let i = 0; i < 10; i++) {
      assert((await folder()).current === false, 'called current while the second command runs');
      await sleep(150);
    }
    await at(start);
  });

  await step('fake reports (a remote host, a printed file) change nothing', async () => {
    await type('[Console]::Write([IO.File]::ReadAllText("$PWD\\remote.txt")); Start-Sleep -Seconds 2');
    await until(async () => (await text()).includes('REMOTE-PRINTED'), 'stand-in output');
    for (let i = 0; i < 6; i++) {
      const f = await folder();
      assert(f.path === start && f.current === false, JSON.stringify(f));
      await sleep(150);
    }
    await at(start);
    assert(!(await page.content()).includes('FORGED</') && !(await tooltip()).includes('FORGED'), 'the fake folder is shown');
  });

  await step('a nested shell: never called current inside it, and right again after it', async () => {
    await type('cmd /k "cd SUB-FOLDER-NAME & echo NESTED-READY"');
    await until(async () => /^NESTED-READY/m.test(await text()), 'nested cmd');
    await type('cd ..\\..');
    await sleep(800);
    assert((await folder()).current === false, JSON.stringify(await folder()));
    await type('exit');
    await at(start);
  });

  await step('the registry is not shown as a folder', async () => {
    await type('cd HKCU:\\');
    await until(async () => {
      const f = await folder();
      return f?.current && f.path === null;
    }, 'the registry');
    assert((await tooltip()).includes('Folder: not a local folder'), await tooltip());
    await type(`cd '${start}'`);
    await at(start);
  });

  let onMs = 0;
  await step('prompt time with tracking', async () => {
    onMs = await promptMs();
    return { ms: onMs };
  });

  await step('the shell ending clears it; a restarted shell reports again', async () => {
    await type('exit');
    await page.waitForSelector('.pane__exitbar');
    assert((await folder()) === null, JSON.stringify(await folder()));
    assert((await tooltip()).includes('Started in:'), await tooltip());
    await page.click('.pane__exitbar button:has-text("Restart")');
    await at(start);
  });

  await step('the folder and token are not logged or saved', async () => {
    await type('cd SUB-FOLDER-NAME');
    await at(path.join(start, 'SUB-FOLDER-NAME'));
    await sleep(1200);
    let checked = 0;
    const walk = (d) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(json|log|txt)$/i.test(e.name)) {
          checked++;
          const s = readFileSync(p, 'utf8');
          assert(!/SUB-FOLDER-NAME|folderToken|SPLITNEST_FOLDER_TOKEN/.test(s), `found in ${path.relative(ud, p)}`);
        }
      }
    };
    walk(ud);
    assert(checked > 0, 'no files checked');
    return { filesChecked: checked };
  });

  await step('setting off: a new shell gets no tracking code, and its tooltip says where it started', async () => {
    await quit(app);
    const f = stateFile();
    const state = JSON.parse(readFileSync(f, 'utf8'));
    assert(state.settings.showInfoBar === true, 'saved as on by default');
    state.settings.showInfoBar = false;
    writeFileSync(f, JSON.stringify(state));
    app = await launch();
    page = await app.firstWindow();
    await page.setViewportSize({ width: 1600, height: 900 }).catch(() => undefined);
    await page.click('.ready button:has-text("Start")');
    await page.waitForSelector('[data-pane-id][data-status="running"]');
    await until(async () => /PS folders-ws>/.test(await text()), 'the prompt');
    await type('"TRACKING=[" + [bool]$env:SPLITNEST_FOLDER_TOKEN + [bool](Get-Variable __SplitNest* -Scope Global) + "]"');
    await until(async () => (await text()).includes('TRACKING=[FalseFalse]'), 'no tracking in the shell');
    assert((await folder()) === null, JSON.stringify(await folder()));
    assert((await tooltip()).includes('Started in:'), await tooltip());
  });

  await step('prompt time: tracking adds little', async () => {
    const offMs = await promptMs();
    const added = Math.round((onMs - offMs) * 1000) / 1000;
    assert(onMs > 0 && added < 5, `adds ${added} ms`);
    return { onMs, offMs, addedMs: added };
  });
} catch (e) {
  results.push({ name: 'script error', ok: false });
  console.log(`  ✗ script error: ${e?.message ?? e}`);
} finally {
  if (app) await quit(app).catch(() => undefined);
  await sleep(1000);
  rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `RESULT: ${failed} of ${results.length} steps FAILED` : `RESULT: all ${results.length} steps passed`);
process.exit(failed ? 1 : 0);
