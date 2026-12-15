import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { startRixuServer } from '../../scripts/serve.mjs';

const { server, port } = await startRixuServer(0);
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined), headless: true });
const evidence = new URL('../../evidence/v1-4-4/ledger/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
await mkdir(evidence, { recursive: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
const action = name => page.locator('button[data-action="' + name + '"]').first().click();
const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('maolingrixu.state.v1')));
const gone = () => page.locator('.sheet').waitFor({ state: 'detached' });
try {
  await page.goto('http://127.0.0.1:' + port + '/#/more');
  await page.getByRole('link', { name: '记账', exact: false }).click();
  await action('ledger-accounts');
  await page.locator('[name="name"]').fill('银行卡');
  await page.locator('[form="ledger-account-form"]').click(); await gone();
  await action('ledger-accounts');
  await action('ledger-edit-account');
  assert.equal(await page.locator('[name="name"]').inputValue(), '银行卡');
  await page.locator('[name="name"]').fill('中国银行卡');
  await page.locator('[form="ledger-account-form"]').click(); await gone();
  assert.equal((await read()).ledger.accounts.length, 1);
  assert.equal((await read()).ledger.accounts[0].name, '中国银行卡');
  await action('ledger-new-entry');
  await page.locator('[name="title"]').fill('美团汉堡');
  await page.locator('[name="amount"]').fill('5.35');
  await page.locator('[form="ledger-entry-form"]').click(); await gone();
  assert.equal((await read()).ledger.entries[0].amountCents, 535);
  await action('ledger-edit-entry');
  await page.locator('[name="amount"]').fill('6.35');
  await page.locator('[form="ledger-entry-form"]').click(); await gone();
  assert.equal((await read()).ledger.entries[0].amountCents, 635);
  await page.reload(); await page.locator('main[data-route="ledger"]').waitFor();
  assert.match(await page.locator('main').innerText(), /6\.35/);
  console.log('PASS 账本：账户、记账、编辑与刷新恢复');

  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('maolingrixu.state.v1'));
    s.settings.apiBaseUrl = 'https://planner.invalid/vision/v1'; s.settings.model = 'mock-vision';
    localStorage.setItem('maolingrixu.state.v1', JSON.stringify(s));
  });
  await page.reload();
  let requests = 0;
  await page.route('**/vision/v1/chat/completions', async route => {
    requests++;
    const data = route.request().postDataJSON();
    assert.equal(data.messages[1].content.filter(c => c.type === 'image_url').length, 1);
    assert.equal(JSON.stringify(data).includes('美团汉堡'), false);
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ candidates: [{ title: '识别咖啡', type: 'expense', amountCents: 1234, currency: 'CNY', date: '2026-10-23', time: '12:30:00', accountHint: '银行卡', toAccountHint: null, category: '餐饮', note: null, imageIndex: 0 }], warnings: [] }) } }] }) });
  });
  await action('ledger-import');
  await page.locator('[name="images"]').setInputFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64') });
  await page.locator('[data-form="ledger-images"] [type="submit"]').click();
  await page.waitForFunction(() => !!document.querySelector('.sheet img'));
  assert.equal(requests, 0);
  await action('ledger-start-recognition');
  await page.locator('#ledger-batch-form').waitFor();
  assert.equal((await read()).ledger.entries.length, 1);
  const account = (await read()).ledger.accounts[0].id;
  await page.locator('[name="candidates.0.accountId"]').selectOption(account);
  await page.locator('[name="candidates.0.amount"]').fill('13.34');
  await page.locator('[form="ledger-batch-form"]').click(); await gone();
  assert.equal((await read()).ledger.entries.find(e => e.title === '识别咖啡').amountCents, 1334);
  assert.equal(requests, 1);
  console.log('PASS 图片：本机准备、明确识别、候选编辑确认后入账（模拟模型）');

  await page.goto('http://127.0.0.1:' + port + '/#/plans');
  await action('new-plan');
  await page.locator('#plan-title').fill('每天英语两小时');
  await page.locator('button[data-plan-type="ai"]').click();
  await page.locator('[data-ai-kind="daily"]').click();
  await page.locator('[data-daily-duration="120"]').click();
  await page.locator('[form="plan-form"]').click(); await gone();
  const goal = (await read()).plans.find(p => p.dailyMin === 120);
  assert.equal(goal.start, null);
  await page.locator('[data-action="toggle-plan"][data-id="' + goal.id + '"]').click();
  assert.equal(await page.locator('#plan-completion-form').count(), 0);
  assert.equal(await page.locator('.toast-undo').isVisible(), true);
  assert.ok((await read()).plans.find(p => p.id === goal.id).lastDoneDate);
  console.log('PASS 每日目标：实际表单、定量无钟点、今日完成');

  await page.goto('http://127.0.0.1:' + port + '/#/important-days');
  await action('new-important-day');
  await page.locator('[name="title"]').fill('期待的考试');
  await page.locator('[name="date"]').fill('2027-01-01');
  await page.locator('[form="important-day-form"]').click(); await gone();
  assert.equal((await read()).importantDays[0].title, '期待的考试');
  assert.match(await page.locator('main').innerText(), /还有 \d+ 天|已过 \d+ 天|就是今天/);
  await action('edit-important-day');
  await page.locator('[name="note"]').fill('认真准备');
  await page.locator('[form="important-day-form"]').click(); await gone();
  await page.goto('http://127.0.0.1:' + port + '/#/settings');
  await action('test-reminder');
  await page.getByRole('dialog', { name: '计划提醒', exact: true }).waitFor();
  await page.getByRole('button', { name: '知道了', exact: true }).click();
  await page.locator('#reminder-enabled').check();
  await page.locator('#reminder-lead').fill('10');
  await action('save-reminders');
  assert.equal((await read()).settings.reminderLeadMin, 10);
  await action('export-data');
  const backup = JSON.parse(await page.locator('#export-json').inputValue());
  assert.equal(backup.ledger.entries.length, 2);
  assert.equal(backup.importantDays.length, 1);
  assert.equal(backup.plans[0].dailyMin, 120);
  await action('close-sheet');
  console.log('PASS 重要日新建编辑、倒计时、提醒设置和真实弹窗、完整备份');

  for (const theme of ['light', 'dark']) {
    await page.evaluate(theme => { const s = JSON.parse(localStorage.getItem('maolingrixu.state.v1')); s.settings.theme = theme; localStorage.setItem('maolingrixu.state.v1', JSON.stringify(s)); }, theme);
    await page.goto('http://127.0.0.1:' + port + '/#/ledger'); await page.reload();
    for (const width of [360, 390, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, theme + '/' + width);
      await page.screenshot({ path: evidence + '/ledger-' + theme + '-' + width + '.png' });
    }
  }
  console.log('PASS 360/390/1440 浅深主题无横向溢出且无页面异常');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date(2027, 0, 5, 12));
  await page.evaluate(() => {
    const key = 'maolingrixu.state.v1', state = JSON.parse(localStorage.getItem(key));
    const row = state.ledger.entries[0];
    const dates = ['2027-01-05', '2026-12-05'];
    state.ledger.entries = Array.from({ length: 186 }, (_, i) => ({
      ...row, id: 'le_page_' + i, title: '交易 ' + i, date: dates[Number(i >= 93)], sourceKey: ''
    }));
    localStorage.setItem(key, JSON.stringify(state));
  });
  await page.reload();
  const cards = page.locator('[data-action="ledger-edit-entry"]'), more = page.locator('[data-action="ledger-more"]');
  await cards.first().waitFor();
  const original = (await read()).ledger.entries;
  for (const index of [0, 93]) {
    if (index) {
      const monthForm = page.locator('[data-form="ledger-month"]');
      await monthForm.locator('[name="month"]').fill(original[index].date.slice(0, 7));
      await monthForm.locator('[type="submit"]').click();
    }
    assert.equal(await cards.count(), 40);
    assert.equal(await more.innerText(), '再看 40 笔');
    await action('ledger-more');
    assert.equal(await cards.count(), 80);
    assert.equal(await more.innerText(), '再看 13 笔');
    await action('ledger-more');
    assert.equal(await cards.count(), 93);
    assert.equal(await more.count(), 0);
  }
  assert.deepEqual((await read()).ledger.entries, original);
  assert.deepEqual(errors, []);
  console.log('PASS 账本翻页按 40 笔追加，末页显示剩余条数，切月重置且不修改流水');
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
