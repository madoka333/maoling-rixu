import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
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
    await page.locator('#reminder-lead').fill('18');
    for (const tone of ['light', 'dark']) {
      await mode(tone).click();
      for (const palette of palettes) {
        await choice(palette.id).check();
        const colors = palette[tone];
        const { canvas } = colors;
        assert.deepEqual(await appearance(), [palette.id, tone, canvas, colors['action-color'],
          colors['hero-start'], colors['hero-end'], canvas, tone === 'dark', canvas]);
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
    await page.reload();
    assert.deepEqual((await appearance()).slice(0, 2), ['sakura', 'dark']);
    await page.evaluate(() => { Storage.prototype.setItem = () => { throw Error('full'); }; });
    await choice('sky').click();
    assert.ok(await choice('sakura').isChecked());
    assert.equal((await appearance())[0], 'sakura');
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log('PASS palettes: 36 mode/width combinations, keyboard, reload, drafts and failed saves');
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
