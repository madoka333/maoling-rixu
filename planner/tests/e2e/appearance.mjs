import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { buildSeed } from './fixtures.mjs';
import { startRixuServer } from '../../scripts/serve.mjs';
import { palettes } from '../../web/src/domain/palettes.js';

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ||
  (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined), headless: true });
const { server, port } = await startRixuServer(0);
try {
  for (const width of [320, 390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 720 }, colorScheme: 'light' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      window.RixuNative = { setChrome: (dark, color) => { window.chromeColor = [dark, color]; } };
    });
    await page.goto('http://127.0.0.1:' + port + '/#/settings');
    const choice = id => page.locator('.palette-choice input[value="' + id + '"]');
    const mode = id => page.locator('[data-action="set-theme"][data-value="' + id + '"]');
    const appearance = () => page.evaluate(() => {
      const root = document.documentElement;
      const styles = getComputedStyle(root);
      const colors = ['canvas', 'action-color', 'hero-start', 'hero-end'].map(key => styles.getPropertyValue('--' + key).trim());
      return [root.dataset.palette, root.dataset.theme, ...colors,
        document.querySelector('meta[name="theme-color"]').content, ...window.chromeColor];
    });
    const verifySamples = async tone => {
      const samples = await page.locator('.palette-stripe').evaluateAll(nodes => nodes.map(node => {
        const style = getComputedStyle(node);
        return ['hero-start', 'hero-end', 'action-color'].map(key => style.getPropertyValue('--' + key).trim());
      }));
      assert.deepEqual(samples, palettes.map(p => [p[tone]['hero-start'], p[tone]['hero-end'], p[tone]['action-color']]));
    };
    await page.locator('#reminder-lead').fill('18');
    for (const tone of ['light', 'dark']) {
      await mode(tone).click();
      for (const palette of palettes) {
        await choice(palette.id).check();
        const colors = palette[tone];
        const { canvas } = colors;
        assert.deepEqual(await appearance(), [palette.id, tone, canvas, colors['action-color'],
          colors['hero-start'], colors['hero-end'], canvas, tone === 'dark', canvas]);
        await verifySamples(tone);
        assert.equal(await page.locator('#reminder-lead').inputValue(), '18');
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
    }
    await mode('system').click();
    await choice('sky').focus();
    await page.keyboard.press('ArrowRight');
    assert.ok(await choice('sakura').isChecked());
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
    assert.ok(await choice('sakura').evaluate(r => document.activeElement === r));
    await verifySamples('dark');
    await page.reload();
    assert.deepEqual((await appearance()).slice(0, 2), ['sakura', 'dark']);
    await page.evaluate(() => { Storage.prototype.setItem = () => { throw Error('full'); }; });
    await choice('sky').click();
    assert.ok(await choice('sakura').isChecked());
    assert.equal((await appearance())[0], 'sakura');
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log('PASS palettes: 36 mode/width combinations, previews, keyboard, reload, drafts and failed saves');

  // Test first paint in isolation. The main app must not be able to hide an
  // incorrect system bar color by fixing it immediately after load.
  const boot = await browser.newPage({ colorScheme: 'dark' });
  await boot.route('**/app.js', route => route.fulfill({ contentType: 'text/javascript', body: '' }));
  const home = 'http://127.0.0.1:' + port + '/#/today';
  await boot.goto(home);
  for (const palette of palettes) {
    for (const theme of ['light', 'system']) {
      const tone = theme === 'system' ? 'dark' : theme;
      await boot.evaluate(settings => localStorage.setItem('maolingrixu.state.v1', JSON.stringify({ settings })),
        { palette: palette.id, theme, language: 'fr' });
      await boot.reload();
      assert.deepEqual(await boot.evaluate(() => {
        const root = document.documentElement;
        return [root.dataset.palette, root.dataset.theme, root.lang, document.querySelector('meta[name="theme-color"]').content,
          getComputedStyle(root).getPropertyValue('--canvas').trim()];
      }), [palette.id, tone, 'fr', palette[tone].canvas, palette[tone].canvas]);
    }
  }
  await boot.evaluate(() => localStorage.setItem('maolingrixu.state.v1', '{'));
  await boot.reload();
  assert.equal(await boot.locator('html').getAttribute('data-palette'), 'sea');
  assert.equal(await boot.locator('html').getAttribute('data-theme'), 'dark');
  await boot.close();
  console.log('PASS first paint: 12 palette and mode pairs, local language and invalid storage');

  const mobile = await browser.newPage({ viewport: { width: 320, height: 720 }, hasTouch: true, timezoneId: 'UTC' });
  await mobile.clock.setFixedTime(new Date('2026-01-20T09:00:00Z'));
  const seed = buildSeed({ theme: 'dark' });
  seed.plans = [{ ...seed.plans[0], date: '2026-01-20', start: '09:30' }];
  await mobile.addInitScript(state => localStorage.setItem('maolingrixu.state.v1', JSON.stringify(state)), seed);
  await mobile.goto(home);
  for (const [route, selector] of [['today', '.tl-check'], ['plans', '.plan-check']]) {
    await mobile.evaluate(page => { location.hash = '#/' + page; }, route);
    const check = mobile.locator(selector).first();
    await check.waitFor({ state: 'visible' });
    const box = await check.boundingBox();
    assert.ok(box.width >= 48 && box.height >= 48);
    if (route === 'today') {
      const detail = await mobile.locator('.tl-meta').first().boundingBox();
      assert.ok(box.y + box.height <= detail.y, 'completion target must not cover timeline details');
    }
    // Tap outside the small visible ring but still inside its touch target.
    const wasDone = await check.evaluate(node => node.classList.contains('done'));
    await check.tap({ position: { x: 6, y: 24 } });
    await mobile.waitForFunction(([query, done]) => {
      const node = document.querySelector(query);
      return node && node.classList.contains('done') !== done;
    }, [selector, wasDone], { timeout: 4000 });
  }
  console.log('PASS completion controls: both 48px touch targets work beyond their visible markers');

  await mobile.goto('http://127.0.0.1:' + port + '/#/settings');
  await mobile.locator('#reminder-lead').waitFor();
  for (const [width, inset] of [[320, 10], [390, 34], [768, 54]]) {
    await mobile.setViewportSize({ width, height: 640 });
    const layout = await mobile.evaluate(gap => {
      if (gap > 10) document.documentElement.style.setProperty('--nav-gap', gap + 'px');
      const nav = document.querySelector('.bottom-nav');
      const bar = nav.querySelector('.bottom-nav-inner').getBoundingClientRect();
      const main = document.querySelector('main');
      window.scrollTo(0, document.documentElement.scrollHeight);
      const last = main.getBoundingClientRect().bottom - parseFloat(getComputedStyle(main).paddingBottom);
      return {
        gap: innerHeight - bar.bottom,
        covered: [1, innerWidth / 2, innerWidth - 1].every(x => nav.contains(document.elementFromPoint(x, innerHeight - 1))),
        reachable: last < bar.top,
        clear: document.querySelector('#toast-root').getBoundingClientRect().bottom < bar.top
      };
    }, inset);
    assert.deepEqual(layout, { gap: inset, covered: true, reachable: true, clear: true });
  }
  await mobile.locator('.bottom-nav [href="#/memos"]').tap();
  await mobile.locator('main[data-route="memos"]').waitFor();
  await mobile.close();
  console.log('PASS mobile navigation: safe area covers underlying controls and leaves the last row and toasts reachable');
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
