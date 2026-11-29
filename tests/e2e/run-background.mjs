// Terminal background (Settings › Appearance › Terminal background), end to end: dev build with
// TW_E2E=1, temporary folders and profile only. Starts PowerShell; no agents.
// Usage: node tests/e2e/run-background.mjs   (after `npm run package`, which builds .vite/build)
//        TW_BACKGROUND_SHOTS=<folder> also saves screenshots.
import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '..', '..');
const work = mkdtempSync(path.join(tmpdir(), 'tw-background-'));
const proj = path.join(work, 'dust-ws');
const ud = path.join(work, 'ud');
const shots = process.env.TW_BACKGROUND_SHOTS;
for (const d of [proj, ud, ...(shots ? [shots] : [])]) mkdirSync(d, { recursive: true });
writeFileSync(path.join(proj, 'README.md'), '# background\n');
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
const until = async (fn, what, timeout = 30_000) => {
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
const launch = () => electron.launch({ executablePath: require('electron'), args: ['.', `--tw-user-data=${ud}`], cwd: root, env });
const quit = async (app) => {
  await app.evaluate(() => {
    globalThis.__twQuitAsk = async () => 'discard';
  });
  await app.close();
};

let app = null;
try {
  app = await launch();
  let page = await app.firstWindow();
  await page.setViewportSize({ width: 1600, height: 950 }).catch(() => undefined);
  await page.click('button:has-text("Open folder…")');
  await page.waitForSelector('[data-pane-id][data-status="running"]');
  await sleep(2500);

  const tabId = () => page.getAttribute('[role="tab"][aria-selected="true"]', 'data-tab-id');
  const layer = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('.tabview:not([hidden]) .pane__terminal')].map((el) => {
        const s = getComputedStyle(el, '::after');
        return { on: s.content !== 'none' && s.display !== 'none', pointer: s.pointerEvents, image: s.backgroundImage, size: `${s.width} ${s.height}` };
      }),
    );
  const openAppearance = async () => {
    await page.keyboard.press('Control+Comma');
    await page.click('.settings-nav__item:has-text("Appearance")');
    await page.waitForSelector('[role="radiogroup"][aria-label="Terminal background"]');
  };
  const back = async () => {
    await page.click('.ws-item__main');
    await page.waitForSelector('.settings-nav', { state: 'hidden' });
  };
  const setBackground = async (label) => {
    await openAppearance();
    const radio = page.locator('[role="radiogroup"][aria-label="Terminal background"] [role="radio"]', { hasText: label });
    await radio.click();
    await until(async () => (await radio.getAttribute('aria-checked')) === 'true', `${label} selected`, 5000);
    if (shots && label === 'Dust') await page.screenshot({ path: path.join(shots, 'settings.png') });
    await back();
  };
  const setTheme = async (id) => {
    await openAppearance();
    await page.click(`[data-theme-id="${id}"]`);
    await back();
    await sleep(400);
  };
  const feed = async (data) => page.evaluate(([id, d]) => window.__twTest.feed(id, d), [await tabId(), data]);
  const text = async () => (await page.evaluate((id) => window.__twTest.inspect(id, 400), await tabId()))?.text ?? '';
  const type = async (s) => {
    await page.click('.tabview:not([hidden]) .pane__terminal', { position: { x: 300, y: 200 } });
    await page.keyboard.type(s);
    await page.keyboard.press('Enter');
  };
  const geometry = async () => page.evaluate((id) => JSON.stringify(window.__twTest.geometry(id)), await tabId());

  await step('off by default: nothing is drawn over the terminal', async () => {
    const l = await layer();
    assert(l.length === 1 && !l[0].on, JSON.stringify(l));
    assert((await page.evaluate(() => document.documentElement.style.getPropertyValue('--terminal-overlay'))) === '', 'overlay variable set');
  });

  // Drawing speed: the same output fed to the terminal, with every frame timed.
  const measure = async () => {
    const id = await tabId();
    return page.evaluate(async (tab) => {
      const chunk = Array.from({ length: 60 }, (_, i) => `\x1b[3${1 + (i % 7)}m line ${i} ${'the quick brown fox 0123456789 '.repeat(3)}\x1b[0m`).join('\r\n') + '\r\n';
      const gaps = [];
      let last = performance.now();
      await new Promise((done) => {
        let frames = 0;
        const tick = (now) => {
          gaps.push(now - last);
          last = now;
          window.__twTest.feed(tab, chunk);
          if (++frames < 240) requestAnimationFrame(tick);
          else done();
        };
        requestAnimationFrame(tick);
      });
      const s = gaps.slice(10).sort((a, b) => a - b);
      return { mean: s.reduce((a, b) => a + b, 0) / s.length, p95: s[Math.floor(s.length * 0.95)], max: s.at(-1) };
    }, id);
  };
  const round = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v * 10) / 10]));
  // Alternating off/on runs, so warm-up and other load on the machine affect both alike.
  const speed = { off: [], on: [] };

  let sizeOff = '';
  await step('turning it on changes an open terminal at once, without changing its size', async () => {
    sizeOff = await geometry();
    await setBackground('Dust');
    const [l] = await layer();
    assert(l.on && l.pointer === 'none' && l.image.includes('data:image/svg+xml'), JSON.stringify({ ...l, image: l.image.slice(0, 80) }));
    assert((await geometry()) === sizeOff, `${sizeOff} → ${await geometry()}`);
    return { layer: l.size };
  });

  await step('the picture is really drawn (the content policy allows it)', async () => {
    const blocked = await page.evaluate(async () => {
      const value = document.documentElement.style.getPropertyValue('--terminal-overlay');
      const img = new Image();
      img.src = /^url\("([^"]+)"\)/.exec(value)[1];
      await img.decode();
      return img.naturalWidth;
    });
    assert(blocked === 1600, `picture width ${blocked}`);
    // Pixels: an empty part of the terminal differs between on and off.
    const clip = await page.locator('.tabview:not([hidden]) .pane__terminal').boundingBox();
    const area = { x: clip.x + 20, y: clip.y + clip.height / 2, width: clip.width - 60, height: clip.height / 2 - 20 };
    const on = await page.screenshot({ clip: area });
    await setBackground('Off');
    const off = await page.screenshot({ clip: area });
    await setBackground('Dust');
    assert(!on.equals(off), 'no visible difference');
    return { onBytes: on.length, offBytes: off.length };
  });

  await step('typing, clicking and selecting text go through it', async () => {
    await type('Write-Output ("DUST" + "-TYPED")');
    await until(async () => (await text()).includes('DUST-TYPED'), 'typed command ran');
    const hit = await page.evaluate(() => {
      const r = document.querySelector('.tabview:not([hidden]) .pane__terminal').getBoundingClientRect();
      return !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.xterm');
    });
    assert(hit, 'the point under the mouse is not the terminal');
    const box = await page.locator('.tabview:not([hidden]) .xterm-screen').boundingBox();
    // The highlight is what is checked: copying would replace the clipboard of whoever runs this.
    const row = { x: box.x, y: box.y, width: 280, height: 16 };
    const before = await page.screenshot({ clip: row });
    await page.mouse.move(box.x + 4, box.y + 8);
    await page.mouse.down();
    await page.mouse.move(box.x + 260, box.y + 8, { steps: 6 });
    await page.mouse.up();
    await sleep(300);
    assert(!before.equals(await page.screenshot({ clip: row })), 'no selection shown');
    await page.mouse.click(box.x + 300, box.y + 200);
  });

  await step('drawing speed: no noticeable change', async () => {
    for (let i = 0; i < 4; i++) {
      for (const kind of i % 2 ? ['on', 'off'] : ['off', 'on']) {
        await setBackground(kind === 'on' ? 'Dust' : 'Off');
        await sleep(400);
        speed[kind].push(await measure());
      }
    }
    await setBackground('Dust');
    // The middle of the runs (mean of the two middle values) for each number.
    const mid = (runs, k) => {
      const v = runs.map((r) => r[k]).sort((a, b) => a - b);
      return (v[1] + v[2]) / 2;
    };
    const of = (runs) => ({ mean: mid(runs, 'mean'), p95: mid(runs, 'p95'), max: mid(runs, 'max') });
    const off = of(speed.off);
    const on = of(speed.on);
    const detail = { offMs: round(off), onMs: round(on) };
    assert(on.mean <= off.mean * 1.15 + 0.5, `mean frame time ${JSON.stringify(detail)}`);
    assert(on.p95 <= off.p95 * 1.25 + 1, `p95 frame time ${JSON.stringify(detail)}`);
    return detail;
  });

  await step('every theme: its own colour, terminals and settings readable', async () => {
    const images = new Set();
    await feed('\x1b[2J\x1b[H');
    const sample =
      ['PS dust-ws> git status', 'On branch \x1b[32mmain\x1b[0m', '  \x1b[31mmodified:   src/app.ts\x1b[0m', '  \x1b[33mwarning: line endings\x1b[0m', '  \x1b[34mblue\x1b[0m \x1b[35mmagenta\x1b[0m \x1b[36mcyan\x1b[0m \x1b[37mwhite\x1b[0m \x1b[90mdim\x1b[0m', 'PS dust-ws> '].join('\r\n');
    await feed(sample);
    for (const id of ['graphite', 'midnight', 'ember', 'lagoon', 'light']) {
      await setTheme(id);
      const [l] = await layer();
      assert(l.on, `${id}: not drawn`);
      images.add(l.image);
      if (shots) await page.screenshot({ path: path.join(shots, `dust-${id}.png`) });
    }
    assert(images.size === 5, `${images.size} different pictures`);
    await setTheme('graphite');
    if (shots) {
      await setBackground('Off');
      await page.screenshot({ path: path.join(shots, 'off-graphite.png') });
      await setBackground('Dust');
    }
  });

  await step('a split shows it in both panes, and messages stay above it', async () => {
    await page.keyboard.press('Control+Shift+D');
    await until(async () => (await layer()).length === 2, 'two panes', 10_000).catch(async () => {
      throw new Error(`panes: ${(await layer()).length}`);
    });
    assert((await layer()).every((l) => l.on), 'missing in a pane');
    await page.waitForFunction(() => document.querySelectorAll('[data-pane-id][data-status="running"]').length === 2);
    await sleep(1500);
    await page.keyboard.type('exit');
    await page.keyboard.press('Enter');
    const bar = await page.waitForSelector('.pane__exitbar');
    const top = await bar.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const bars = getComputedStyle(el).zIndex;
      const layerZ = getComputedStyle(el.parentElement.querySelector('.pane__terminal'), '::after').zIndex;
      return { hit: el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)), bars: Number(bars), layerZ: Number(layerZ) };
    });
    assert(top.hit && top.bars > top.layerZ, JSON.stringify(top));
    if (shots) await page.screenshot({ path: path.join(shots, 'split.png') });
  });

  await step('more contrast or forced colours: hidden', async () => {
    await page.emulateMedia({ contrast: 'more' });
    assert((await layer()).every((l) => !l.on), 'drawn with more contrast');
    await page.emulateMedia({ contrast: null, forcedColors: 'active' });
    assert((await layer()).every((l) => !l.on), 'drawn with forced colours');
    await page.emulateMedia({ contrast: null, forcedColors: null });
    assert((await layer()).every((l) => l.on), 'not back');
  });

  await step('the setting is kept after a restart', async () => {
    await sleep(800);
    await quit(app);
    app = await launch();
    page = await app.firstWindow();
    await page.waitForSelector('.ws-item__main');
    await until(() => page.evaluate(() => document.documentElement.dataset.terminalBackground === 'dust'), 'background on after restart', 10_000);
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
