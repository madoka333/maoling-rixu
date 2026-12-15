import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { startRixuServer } from '../../scripts/serve.mjs';
import { buildSeed } from './fixtures.mjs';
import { languages } from '../../web/src/i18n/language.js';
import { tr, setLanguage } from '../../web/src/i18n/index.js';

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ||
  (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined), headless: true });
const { server, port } = await startRixuServer(0);
const origin = 'http://127.0.0.1:' + port;
try {
  for (const width of [320, 390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 760 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      errors.push('External request');
      return route.abort();
    });
    const seed = buildSeed({ withData: true, provider: false });
    seed.plans[0].title = '新建计划';
    seed.memos[0].body = '保存 <b>记录</b> {1}';
    seed.settings.palette = 'sky';
    await page.addInitScript(state => {
      if (!localStorage.getItem('maolingrixu.state.v1')) localStorage.setItem('maolingrixu.state.v1', JSON.stringify(state));
      window.RixuNative = { setLanguage: value => { window.localLanguage = value; } };
    }, seed);
    const picker = page.locator('#display-language');
    const visit = async route => {
      await page.goto(origin + '/#/' + route);
      await page.locator('main[data-route="' + route + '"]').waitFor();
    };
    for (const code of ['de', 'ja', 'en', 'fr', 'zh-CN']) {
      setLanguage(code);
      await visit('settings');
      assert.deepEqual(await picker.locator('option').allTextContents(), Object.values(languages));
      await page.locator('#reminder-lead').fill('27');
      await page.locator('#reminder-enabled').check();
      await page.locator('[data-draft="model"]').fill('local-draft');
      await picker.focus();
      await picker.selectOption(code);
      assert.equal(await page.locator('html').getAttribute('lang'), code);
      assert.equal(await page.evaluate(() => window.localLanguage), code);
      assert.equal(await page.evaluate(() => document.activeElement.id), 'display-language');
      assert.equal(await page.locator('#reminder-lead').inputValue(), '27');
      assert.ok(await page.locator('#reminder-enabled').isChecked());
      assert.equal(await page.locator('[data-draft="model"]').inputValue(), 'local-draft');
      assert.equal(await page.locator('h1').first().textContent(), tr('偏好设置'));
      await page.reload();
      await picker.waitFor();
      assert.equal(await picker.inputValue(), code);
      assert.equal(await page.title(), tr('猫铃日序 · 计划与备忘'));
      assert.equal(await page.locator('html').getAttribute('data-palette'), 'sky');
      for (const route of ['settings','today','plans','memos','more','goals','ai','ledger','rewards','steps','routines','wish-stats','important-days']) {
        await visit(route);
        if (route === 'more') assert.ok((await page.locator('main').textContent()).includes(tr('目标推进')));
        if (route === 'plans') assert.ok((await page.locator('main').textContent()).includes(seed.plans[0].title));
        if (route === 'memos') assert.ok((await page.locator('main').textContent()).includes(seed.memos[0].body));
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), [width, code, route].join(' '));
        assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.nav-label, .rail-link, .rail-settings, .life-steps-head-title')]
          .filter(el => el.offsetWidth && el.scrollWidth > el.clientWidth + 2).map(el => el.textContent)), []);
      }
      const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('maolingrixu.state.v1')));
      assert.equal(stored.memos[0].body, seed.memos[0].body);
      assert.equal(stored.plans[0].title, seed.plans[0].title);
      assert.equal(stored.settings.model, seed.settings.model);
      assert.deepEqual(errors, []);
    }
    await page.close();
  }
  console.log('PASS five offline languages, local content, drafts, restart and navigation at three widths');
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
