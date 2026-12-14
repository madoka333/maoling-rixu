import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { startRixuServer } from '../../scripts/serve.mjs';
import { emptyState, createRixu, buildContext } from '../../web/src/index.js';

const { server, port } = await startRixuServer(0);
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined), headless: true });
const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await context.newPage();
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const origin = 'http://127.0.0.1:' + port;
const evidence = new URL('../../evidence/v1-4-4/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const action = name => page.locator('button[data-action="' + name + '"]').first().click();
const type = name => page.locator('button[data-plan-type="' + name + '"]').click();
const submit = () => page.locator('[form="plan-form"]').click();
const gone = () => page.locator('.sheet').waitFor({ state: 'detached' });
const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('maolingrixu.state.v1')));
async function seed(state) {
  await page.goto(origin);
  await page.evaluate(state => { localStorage.clear(); localStorage.setItem('maolingrixu.state.v1', JSON.stringify(state)); }, state);
  await page.goto(origin + '/#/plans'); await page.reload();
}
try {
  await mkdir(evidence, { recursive: true });
  await seed(emptyState());
  await action('new-plan');
  await page.fill('#plan-title', '保留所有输入');
  await page.fill('#plan-date', '2027-01-04'); await page.fill('#plan-start', '10:15'); await page.fill('#plan-duration', '90');
  await page.check('#plan-longterm'); await page.locator('[data-repeat-mode="weekly"]').click();
  await page.fill('#plan-repeat-end', '2027-02-01');
  await type('ai'); await page.locator('[data-ai-kind="daily"]').click();
  await page.fill('#plan-daily-hours', '2'); await page.fill('#plan-daily-minutes', '15');
  await type('backlog'); await action('close-sheet'); await page.reload(); await action('new-plan');
  await type('scheduled');
  assert.equal(await page.inputValue('#plan-date'), '2027-01-04');
  assert.equal(await page.inputValue('#plan-start'), '10:15');
  assert.equal(await page.inputValue('#plan-duration'), '90');
  assert.equal(await page.isChecked('#plan-longterm'), true);
  assert.equal(await page.inputValue('#plan-repeat-end'), '2027-02-01');
  await type('ai');
  assert.equal(await page.inputValue('#plan-daily-hours'), '2');
  assert.equal(await page.inputValue('#plan-daily-minutes'), '15');
  assert.match(await page.locator('[data-plan-summary]').innerText(), /2 小时 15 分/);
  await page.fill('#plan-daily-minutes', '60'); await submit();
  assert.match(await page.locator('[data-form-error]').innerText(), /0–59/);
  await page.fill('#plan-daily-minutes', '15'); await submit(); await gone();
  let row = (await stored()).plans[0];
  assert.equal(row.dailyMin, 135); assert.equal(row.aiPlanningDate, null);
  await page.locator('[data-action="open-plan"][data-id="' + row.id + '"]').click();
  await type('backlog'); await submit(); await gone();
  row = (await stored()).plans[0]; assert.equal(row.dailyMin, undefined); assert.equal(row.date, null);
  await page.locator('[data-action="open-plan"][data-id="' + row.id + '"]').click();
  await type('scheduled'); await submit(); await gone();
  assert.ok((await stored()).plans[0].date);
  console.log('PASS 类型切换保留多模式草稿，小时分钟校验，每日目标退出和重新排期');

  await seed(emptyState()); await action('new-plan'); await page.fill('#plan-title', '只创建一次');
  await page.evaluate(() => { const original = Storage.prototype.setItem; window.__failPlanSave = true;
    Storage.prototype.setItem = function(key, value) { if (key === 'maolingrixu.state.v1' && window.__failPlanSave) throw Error('injected'); return original.call(this, key, value); }; });
  await submit(); await page.locator('.form-error.show').waitFor();
  assert.equal(await page.locator('#plan-form').count(), 1);
  assert.match(await page.locator('.form-error.show').innerText(), /暂未保存/);
  assert.equal((await stored()).plans.length, 0);
  await page.fill('#plan-title', '失败后修改并重新打开');
  await action('close-sheet'); await action('new-plan');
  assert.equal(await page.inputValue('#plan-title'), '失败后修改并重新打开');
  await page.evaluate(() => { window.__failPlanSave = false; });
  await submit(); await gone(); assert.equal((await stored()).plans.length, 1);
  row = (await stored()).plans[0];
  await page.locator('[data-action="open-plan"][data-id="' + row.id + '"]').click();
  await page.fill('#plan-title', '编辑失败保留输入');
  await page.evaluate(() => { window.__failPlanSave = true; });
  await submit(); await page.locator('.form-error.show').waitFor();
  assert.equal((await stored()).plans[0].title, '失败后修改并重新打开');
  assert.equal(await page.inputValue('#plan-title'), '编辑失败保留输入');
  await page.evaluate(() => { window.__failPlanSave = false; }); await submit(); await gone();
  assert.equal((await stored()).plans.length, 1);
  console.log('PASS 新建和编辑保存失败留在表单，重试不重复且编辑原子保存');

  const stamp = Date.now();
  const state = emptyState();
  state.plans.push({ id: 'pl_overlap', title: '周二固定安排', date: '2027-01-05', start: '10:00', durationMin: 60, priority: 'medium', status: 'todo', repeat: 'weekly', repeatDays: [2], createdAt: stamp, updatedAt: stamp });
  await seed(state); await action('new-plan');
  await page.fill('#plan-date', '2027-01-04'); await page.fill('#plan-start', '10:00'); await page.fill('#plan-duration', '30');
  await page.check('#plan-longterm'); await page.locator('[data-repeat-mode="weekly"]').click();
  await page.waitForTimeout(150); assert.equal(await page.locator('#plan-conflict').innerText(), '');
  await page.locator('[data-repeat-day="2"]').click();
  await page.waitForFunction(() => document.querySelector('#plan-conflict').textContent.includes('周二固定安排'));
  await page.locator('[data-repeat-day="2"]').click();
  await page.waitForFunction(() => !document.querySelector('#plan-conflict').textContent);
  await page.locator('[data-date-shortcut="1"]').click();
  assert.equal(await page.locator('#plan-repeat-end').getAttribute('min'), await page.inputValue('#plan-date'));
  console.log('PASS 星期切换即时刷新冲突，日期快捷按钮刷新日期范围');

  const now = +new Date(2027, 0, 4, 9);
  const app = createRixu({ storage: { load: () => ({ state: emptyState(), error: null }), save: () => null }, clock: () => now });
  const goalId = app.plans.create({ title: '每日英语', date: null, start: null, durationMin: null, dailyMin: 120 });
  const decisionId = app.decisions.save({ model: 'test', contextHash: buildContext(app.store.getState(), new Date(now)).contextHash,
    result: { verdict: '学习', summary: '', order: [{ plan_id: goalId, rank: 1, suggested_date: '2027-01-04', suggested_start: '10:00', duration_min: 120, why: '' }], warnings: [], defer: [], next_action: null } });
  app.decisions.apply(decisionId);
  const child = app.store.getState().plans.find(plan => plan.sourceGoalId);
  await seed(app.store.getState()); app.dispose();
  await page.locator('[data-action="open-plan"][data-id="' + child.id + '"]').click();
  assert.equal(await page.isDisabled('#plan-date'), true);
  assert.equal(await page.isDisabled('#plan-duration'), true);
  assert.equal(await page.locator('#plan-longterm').isVisible(), false);
  assert.equal(await page.locator('button[data-plan-type]:enabled').count(), 0);
  await page.fill('#plan-start', '11:00'); await page.waitForTimeout(150);
  assert.equal(await page.isDisabled('#plan-date'), true);
  for (const theme of ['light', 'dark']) {
    await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme);
    for (const width of [360, 390, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.screenshot({ path: evidence + '/execution-' + theme + '-' + width + '.png' });
    }
  }
  await action('close-sheet'); await action('new-plan'); await type('ai'); await page.locator('[data-ai-kind="daily"]').click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(450);
  for (const theme of ['light', 'dark']) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; document.documentElement.style.colorScheme = theme; }, theme);
    await page.screenshot({ path: evidence + '/daily-form-' + theme + '.png' });
  }
  assert.deepEqual(errors, []);
  console.log('PASS 执行项锁定日期时长和类型，360/390/1440 无横向溢出');
} finally {
  await browser.close(); await new Promise(resolve => server.close(resolve));
}
