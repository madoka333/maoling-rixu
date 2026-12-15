import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { startRixuServer } from '../../scripts/serve.mjs';
import { buildSeed } from './fixtures.mjs';
import { validateState } from '../../web/src/core/storage.js';

const chrome = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
const browser = await chromium.launch({ executablePath: chrome, headless: true });
const { server, port } = await startRixuServer(0);
const local = 'http://127.0.0.1:' + port;
const base = 'https://planner.invalid';

// Run the very same bundle as the APK, with all traffic contained on loopback.
async function testPage(context) {
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.abort('blockedbyclient');
    try {
      const response = await route.fetch({ url: local + url.pathname + url.search, maxRedirects: 0 });
      await route.fulfill({ response });
      await response.dispose();
    } catch (error) {
      if (context.pages().length) await route.abort().catch(() => {});
    }
  });
  return context.newPage();
}
const pad = n => String(n).padStart(2, '0');
const day = offset => { const d = new Date(); d.setDate(d.getDate() + offset); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
let passed = 0;
let failed = 0;

async function withPage(seed, fn, options = {}) {
  const context = await browser.newContext({
    viewport: { width: options.width || 390, height: options.height || 844 },
    deviceScaleFactor: 1,
    colorScheme: seed.settings.theme === 'dark' ? 'dark' : 'light'
  });
  const page = await testPage(context);
  const errors = [];
  const consoleErrors = [];
  const expectedAuthError = url => url?.startsWith(base + '/mock-401/');
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => {
    const expected = expectedAuthError(m.location().url) && /status of 401/.test(m.text());
    if (m.type() === 'error' && !expected) consoleErrors.push(m.text() + (m.location().url ? ' (' + m.location().url + ')' : ''));
  });
  page.on('response', response => {
    const expected = response.status() === 401 && expectedAuthError(response.url());
    if (response.status() >= 400 && !expected) consoleErrors.push('HTTP ' + response.status() + ' ' + response.url());
  });
  if (options.clock) await page.clock.install({ time: options.clock });
  await page.addInitScript(({ value }) => {
    try {
      if (!sessionStorage.getItem('maolingrixu.e2e.seeded')) {
        localStorage.setItem('maolingrixu.state.v1', JSON.stringify(value));
        sessionStorage.setItem('maolingrixu.e2e.seeded', '1');
      }
    } catch (e) { /* noop */ }
  }, { value: seed });
  try {
    await page.goto(base + '/#/' + (options.route || 'today'), { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-route]');
    await fn(page);
    assert.deepEqual(errors, [], 'page errors: ' + errors.join(' | '));
    assert.deepEqual(consoleErrors, [], 'console errors: ' + consoleErrors.join(' | '));
  } catch (error) {
    try {
      const dir = process.env.RIXU_E2E_EVIDENCE_DIR || 'evidence/e2e-failures';
      await mkdir(dir, { recursive: true });
      const name = 'failure-' + Date.now();
      const details = await page.evaluate(() => ({ readyState: document.readyState, url: location.href, htmlReady: document.documentElement.getAttribute('data-ready'), main: document.querySelector('main')?.innerText.slice(0, 1000) || '' })).catch(() => ({}));
      await writeFile(dir + '/' + name + '.json', JSON.stringify({ message: error.stack, errors, consoleErrors, ...details }, null, 2));
      await page.screenshot({ path: dir + '/' + name + '.png' }).catch(() => {});
    } catch (captureError) { console.error('Could not capture failure evidence:', captureError.message); }
    throw error;
  } finally {
    await context.close();
  }
}

async function test(name, fn) {
  try {
    await fn();
    console.log('PASS ' + name);
    passed++;
  } catch (e) {
    console.log('FAIL ' + name + ' :: ' + (e && e.stack ? e.stack.split('\n').slice(0, 4).join(' ') : e));
    failed++;
  }
}

function state(page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('maolingrixu.state.v1')));
}
// Refuse only the main record. The separate draft store must remain usable.
async function rejectStateWrites(page) {
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === 'maolingrixu.state.v1') throw new DOMException('Test quota', 'QuotaExceededError');
      return write.call(this, key, value);
    };
    window.restoreStateWrites = () => { Storage.prototype.setItem = write; };
  });
  return () => page.evaluate(() => window.restoreStateWrites());
}
async function waitSheetGone(page) {
  await page.waitForFunction(() => !document.querySelector('.sheet'));
}
async function confirmPlanIfAsked(page) {
  if (await page.locator('#plan-completion-form').count()) await page.locator('[form=plan-completion-form]').click();
}
async function clickAction(page, action, index = 0) {
  await page.locator('[data-action="' + action + '"]').nth(index).click();
  if (action === 'toggle-plan') await confirmPlanIfAsked(page);
}

await test('boot: empty state, nav, no console errors', async () => {
  await withPage(buildSeed({ withData: false }), async page => {
    assert.match(await page.locator('main').innerText(), /今天还没有安排/);
    assert.equal(await page.locator('.course-strip').count(), 0);
    assert.equal(await page.locator('[data-action="open-courses"]').count(), 0);
    await page.locator('.nav-item', { hasText: '计划' }).click();
    await page.waitForSelector('[data-route="plans"]');
    assert.match(await page.locator('main').innerText(), /还没有计划/);
    await page.locator('.nav-item', { hasText: '备忘' }).click();
    await page.waitForSelector('[data-route="memos"]');
    assert.match(await page.locator('main').innerText(), /还没有备忘/);
  });
});

await test('plan: create, reload, edit, complete, delete undo', async () => {
  await withPage(buildSeed({ withData: false }), async page => {
    await page.locator('.nav-item', { hasText: '计划' }).click();
    await clickAction(page, 'new-plan');
    await page.waitForSelector('#plan-form');
    await page.fill('#plan-title', 'E2E 计划');
    await page.fill('#plan-note', '自动化创建');
    await page.locator('[form="plan-form"]').click();
    await waitSheetGone(page);
    let s = await state(page);
    assert.equal(s.plans.length, 1);
    assert.equal(s.plans[0].title, 'E2E 计划');

    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('[data-route="plans"]');
    assert.match(await page.locator('main').innerText(), /E2E 计划/);

    await page.locator('.plan-row', { hasText: 'E2E 计划' }).locator('[data-action="open-plan"]').first().click();
    await page.waitForSelector('#plan-form');
    await page.fill('#plan-title', 'E2E 计划已改');
    await page.locator('[form="plan-form"]').click();
    await waitSheetGone(page);
    assert.match(await page.locator('main').innerText(), /E2E 计划已改/);

    await page.locator('.plan-row', { hasText: 'E2E 计划已改' }).locator('[data-action="toggle-plan"]').click();
    await confirmPlanIfAsked(page);
    await page.waitForFunction(() => document.querySelector('.plan-row.done'));
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('[data-route="plans"]');
    assert.equal((await state(page)).plans[0].status, 'done');

    await page.locator('.plan-row', { hasText: 'E2E 计划已改' }).locator('[data-action="open-plan"]').first().click();
    await page.waitForSelector('#plan-form');
    await clickAction(page, 'delete-plan');
    await page.waitForSelector('.sheet');
    await clickAction(page, 'confirm-delete-plan');
    await waitSheetGone(page);
    assert.equal((await state(page)).plans.length, 0);
    await page.locator('.toast-undo').click();
    await page.waitForTimeout(250);
    assert.equal((await state(page)).plans.length, 1);
  });
});

await test('plans: multi-day groups show per-row dates instead of first weekday', async () => {
  const seed = buildSeed({ provider: false });
  await withPage(seed, async page => {
    await page.goto(base + '/#/plans', { waitUntil: 'networkidle' });
    await page.evaluate(() => {
      const key = 'maolingrixu.state.v1';
      const s = JSON.parse(localStorage.getItem(key));
      const pad = n => String(n).padStart(2, '0');
      const mk = (id, offset) => {
        const d = new Date();
        d.setDate(d.getDate() + offset);
        d.setSeconds(0, 0);
        return { ...s.plans[0], id: 'pl_multi_' + id, title: '检查报告 ' + id,
          date: d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()),
          start: '10:00', durationMin: 30, status: 'todo', completedAt: null, note: '' };
      };
      s.plans = [mk(1, 7), mk(2, 8)];
      localStorage.setItem(key, JSON.stringify(s));
    });
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('[data-route="plans"]');
    const group = page.locator('.plan-group.later');
    assert.equal(await group.count(), 1);
    assert.equal(await group.locator('.plan-row').count(), 2);
    const header = await group.locator('.group-head .mono').innerText();
    assert.match(header, /2 天/);
    assert.doesNotMatch(header, /周[一二三四五六日]/);
    const rows = await group.locator('.plan-row').allInnerTexts();
    assert.match(rows[0], /月\d+日 周/);
    assert.match(rows[1], /月\d+日 周/);
  });
});

await test('plan: create daily long-term with end date, list and complete today', async () => {
  const today = day(0);
  const end = day(7);
  await withPage(buildSeed({ withData: false }), async page => {
    await page.locator('.nav-item', { hasText: '计划' }).click();
    await page.locator('.head-actions [data-action="new-plan"]').click();
    await page.waitForSelector('#plan-form');
    await page.fill('#plan-title', '每天复盘');
    await page.fill('#plan-date', today);
    await page.fill('#plan-start', '00:00');
    await page.fill('#plan-duration', '30');
    await page.check('#plan-longterm');
    await page.fill('#plan-repeat-end', end);
    await page.waitForTimeout(100);
    assert.match(await page.locator('[data-repeat-summary]').innerText(), /每天/);
    await page.locator('[form="plan-form"]').click();
    await waitSheetGone(page);
    const created = (await state(page)).plans[0];
    assert.equal(created.repeat, 'daily');
    assert.equal(created.repeatEndDate, end);
    await page.locator('.nav-item', { hasText: '计划' }).click();
    await page.waitForSelector('.plan-group.longterm');
    assert.match(await page.locator('.plan-group.longterm').innerText(), /每天/);
    await page.locator('.nav-item', { hasText: '今日' }).click();
    await page.waitForSelector('.tl-row');
    const row = page.locator('.tl-row', { hasText: '每天复盘' });
    assert.equal(await row.count(), 1);
    await row.locator('[data-action="toggle-plan"]').click();
    await confirmPlanIfAsked(page);
    await page.waitForTimeout(200);
    assert.equal((await state(page)).plans[0].lastDoneDate, today);
  });
});

await test('plan: weekly long-term and end-date validation', async () => {
  await withPage(buildSeed({ withData: false }), async page => {
    await page.locator('.nav-item', { hasText: '计划' }).click();
    await page.locator('.head-actions [data-action="new-plan"]').click();
    await page.waitForSelector('#plan-form');
    await page.fill('#plan-title', '每周整理');
    await page.fill('#plan-date', day(0));
    await page.fill('#plan-start', '00:00');
    await page.fill('#plan-duration', '30');
    await page.check('#plan-longterm');
    await page.locator('[data-repeat-mode="weekly"]').click();
    for (const weekday of [1, 5]) {
      const dayButton = page.locator('[data-repeat-day="' + weekday + '"]');
      if ((await dayButton.getAttribute('aria-pressed')) !== 'true') await dayButton.click();
      assert.equal(await dayButton.getAttribute('aria-pressed'), 'true');
    }
    await page.fill('#plan-repeat-end', day(-1));
    await page.locator('[form="plan-form"]').click();
    await page.waitForSelector('.form-error.show');
    assert.match(await page.locator('.form-error.show').innerText(), /结束日期|可执行/);
    await page.fill('#plan-repeat-end', day(30));
    await page.locator('[form="plan-form"]').click();
    await waitSheetGone(page);
    const plan = (await state(page)).plans[0];
    assert.equal(plan.repeat, 'weekly');
    assert.ok(plan.repeatDays.includes(1) && plan.repeatDays.includes(5));
    assert.equal(plan.repeatEndDate, day(30));
  });
});

await test('plan: unscheduled plan hides time, groups and can be scheduled', async () => {
  await withPage(buildSeed({ withData: false }), async page => {
    await page.locator('.nav-item', { hasText: '计划' }).click();
    await page.locator('.head-actions [data-action="new-plan"]').click();
    await page.waitForSelector('#plan-form');
    assert.equal(await page.locator('#plan-ai-today').isHidden(), true);
    await page.fill('#plan-title', '还没排期的事');
    await page.locator('button[data-plan-type="backlog"]').click();
    assert.equal(await page.locator('[data-schedule-fields]').isHidden(), true);
    assert.equal(await page.locator('#plan-ai-today').isVisible(), false);
    assert.equal(await page.locator('#plan-ai-today').isChecked(), false);
    await page.locator('[form="plan-form"]').click();
    await waitSheetGone(page);
    let plan = (await state(page)).plans[0];
    assert.equal(plan.date, null);
    assert.equal(plan.start, null);
    assert.equal(plan.durationMin, null);
    assert.equal(plan.aiPlanningDate, null);
    await page.waitForSelector('.plan-group.unscheduled');
    assert.match(await page.locator('.plan-group.unscheduled').innerText(), /无规划/);
    await page.locator('.nav-item', { hasText: '今日' }).click();
    assert.equal(await page.locator('.unscheduled-strip').count(), 1);
    assert.equal(await page.locator('.tl-row', { hasText: '还没排期的事' }).count(), 0);
    await page.locator('.nav-item', { hasText: '计划' }).click();
    await page.locator('.plan-group.unscheduled [data-action="open-plan"]').click();
    await page.waitForSelector('#plan-form');
    await page.locator('button[data-plan-type="scheduled"]').click();
    assert.equal(await page.locator('[data-schedule-fields]').isVisible(), true);
    await page.fill('#plan-date', day(1));
    await page.fill('#plan-start', '10:00');
    await page.fill('#plan-duration', '30');
    await page.locator('[form="plan-form"]').click();
    await waitSheetGone(page);
    plan = (await state(page)).plans[0];
    assert.equal(plan.date, day(1));
    assert.equal(plan.start, '10:00');
    assert.equal(plan.durationMin, 30);
    assert.equal(await page.locator('.plan-group.unscheduled').count(), 0);
  });
});

await test('plan: today AI option persists and title edits keep the date', async () => {
  await withPage(buildSeed({ withData: false }), async page => {
    await page.locator('.nav-item', { hasText: '计划' }).click();
    await page.locator('.head-actions [data-action="new-plan"]').click();
    await page.waitForSelector('#plan-form');
    await page.fill('#plan-title', '今天要交的事');
    await page.locator('button[data-plan-type="ai"]').click();
    await page.locator('[form="plan-form"]').click();
    await waitSheetGone(page);
    let plan = (await state(page)).plans[0];
    assert.equal(plan.aiPlanningDate, day(0));
    assert.match(await page.locator('.plan-group.unscheduled').innerText(), /今天需要完成/);
    await page.locator('.nav-item', { hasText: '今日' }).click();
    assert.match(await page.locator('.unscheduled-strip').innerText(), /今日 AI 1/);
    await page.locator('.nav-item', { hasText: '计划' }).click();

    await page.locator('.plan-group.unscheduled [data-action="open-plan"]').click();
    await page.waitForSelector('#plan-form');
    assert.equal(await page.locator('#plan-ai-today').isChecked(), true);
    await page.fill('#plan-title', '今天要交的事（改）');
    await page.locator('[form="plan-form"]').click();
    await waitSheetGone(page);
    plan = (await state(page)).plans[0];
    assert.equal(plan.title, '今天要交的事（改）');
    assert.equal(plan.aiPlanningDate, day(0));
  });
});

await test('plan: midnight form asks before moving today AI target', async () => {
  const fake = new Date();
  fake.setHours(23, 59, 0, 0);
  await withPage(buildSeed({ withData: false }), async page => {
    await page.locator('.nav-item', { hasText: '计划' }).click();
    await page.locator('.head-actions [data-action="new-plan"]').click();
    await page.waitForSelector('#plan-form');
    await page.fill('#plan-title', '跨日目标');
    await page.locator('button[data-plan-type="ai"]').click();
    await page.clock.fastForward(2 * 60 * 1000);
    await page.locator('[form="plan-form"]').click();
    assert.match(await page.locator('.form-error.show').innerText(), /日期已变化/);
    await page.locator('[form="plan-form"]').click();
    await waitSheetGone(page);
    const plan = (await state(page)).plans[0];
    assert.equal(plan.aiPlanningDate, day(1));
  }, { clock: fake });
});

await test('plan: old AI date stays old and is shown when editing title', async () => {
  const now = Date.now();
  const seed = buildSeed({ withData: false });
  seed.plans = [{
    id: 'pl_old_target', title: '旧目标', note: '', date: null, start: null, durationMin: null,
    priority: 'medium', status: 'todo', repeat: 'none', repeatDays: [], repeatEndDate: null, lastDoneDate: null,
    aiPlanningDate: day(-1), createdAt: now - 1000, updatedAt: now - 1000, completedAt: null
  }];
  await withPage(seed, async page => {
    await page.locator('.nav-item', { hasText: '计划' }).click();
    assert.match(await page.locator('.plan-group.unscheduled').innerText(), /上次安排/);
    await page.locator('.plan-group.unscheduled [data-action="open-plan"]').click();
    await page.waitForSelector('#plan-form');
    assert.equal(await page.locator('#plan-ai-today').isChecked(), false);
    assert.match(await page.locator('[data-ai-plan-last]').innerText(), /上次安排/);
    await page.fill('#plan-title', '旧目标（改）');
    await page.locator('[form="plan-form"]').click();
    await waitSheetGone(page);
    const plan = (await state(page)).plans[0];
    assert.equal(plan.title, '旧目标（改）');
    assert.equal(plan.aiPlanningDate, day(-1));
  });
});

await test('ai: backlog without today target disables generate', async () => {
  const now = Date.now();
  const seed = buildSeed({ withData: false, provider: true, apiBaseUrl: base + '/mock/v1' });
  seed.plans = [
    { id: 'pl_off_one', title: '未勾选一', note: '', date: null, start: null, durationMin: null, priority: 'medium', status: 'todo', repeat: 'none', repeatDays: [], repeatEndDate: null, lastDoneDate: null, aiPlanningDate: null, createdAt: now, updatedAt: now, completedAt: null },
    { id: 'pl_off_two', title: '未勾选二', note: '', date: null, start: null, durationMin: null, priority: 'medium', status: 'todo', repeat: 'none', repeatDays: [], repeatEndDate: null, lastDoneDate: null, aiPlanningDate: day(-1), createdAt: now, updatedAt: now, completedAt: null }
  ];
  await withPage(seed, async page => {
    let requests = 0;
    page.on('request', req => { if (req.url().includes('/chat/completions')) requests++; });
    await page.goto(base + '/#/ai', { waitUntil: 'networkidle' });
    assert.match(await page.locator('main').innerText(), /暂无参与 AI 规划的待办/);
    assert.equal(await page.locator('[data-action="generate-ai"]').count(), 0);
    assert.equal(requests, 0);
  });
});

await test('today: future recurring plan is NEXT before later one-off', async () => {
  const now = Date.now();
  const seed = buildSeed({ withData: false, provider: false });
  const mk = (id, title, offset, start, repeat) => ({
    id, title, note: '', date: day(offset), start, durationMin: 30, priority: 'medium', status: 'todo',
    repeat, repeatDays: [], repeatEndDate: null, lastDoneDate: null,
    createdAt: now - 1000, updatedAt: now - 1000, completedAt: null
  });
  seed.plans = [
    mk('pl_future_daily', '明天早起复盘', 1, '09:00', 'daily'),
    mk('pl_later_one', '后天一次会议', 2, '10:00', 'none')
  ];
  await withPage(seed, async page => {
    await page.waitForSelector('.next-card');
    const text = await page.locator('.next-card').innerText();
    assert.match(text, /明天早起复盘/);
    assert.doesNotMatch(text, /后天一次会议/);
    await page.locator('.next-card .complete-btn').click();
    await confirmPlanIfAsked(page);
    await page.waitForTimeout(250);
    const plan = (await state(page)).plans.find(p => p.id === 'pl_future_daily');
    assert.equal(plan.lastDoneDate, day(1));
  });
});

await test('courses: CSV file import, today display, manual add', async () => {
  const now = new Date();
  const isoDay = now.getDay() === 0 ? 7 : now.getDay();
  const monday = day(-((now.getDay() + 6) % 7));
  const seed = buildSeed({ withData: false, timetable: true });
  seed.term = { startDate: monday, totalWeeks: 20 };
  seed.courses = [];
  const csv = '课程,星期,开始,结束,地点,周次\n高等数学,周' + ['一', '二', '三', '四', '五', '六', '日'][isoDay - 1] + ',08:00,09:40,教三-201,1-20';
  await withPage(seed, async page => {
    await clickAction(page, 'open-courses');
    await page.waitForSelector('.sheet');
    await page.setInputFiles('#course-file', { name: 'timetable.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') });
    await page.waitForSelector('.import-preview');
    await clickAction(page, 'confirm-course-import');
    await waitSheetGone(page);
    let st = await state(page);
    assert.equal(st.courses.length, 1);
    assert.match(await page.locator('.course-strip').innerText(), /高等数学/);
    await page.reload({ waitUntil: 'networkidle' });
    assert.match(await page.locator('.course-strip').innerText(), /高等数学/);

    await clickAction(page, 'open-courses');
    await page.getByRole('tab', { name: '手动添加' }).click();
    await page.fill('#manual-course-title', '大学英语');
    await page.selectOption('#manual-course-day', String(isoDay));
    await page.fill('#manual-course-start', '10:00');
    await page.fill('#manual-course-end', '11:40');
    await clickAction(page, 'add-course');
    st = await state(page);
    assert.equal(st.courses.length, 2);
    await page.locator('.sheet [data-action="close-sheet"]').last().click();
    await waitSheetGone(page);
    assert.match(await page.locator('.course-strip').innerText(), /大学英语/);
  });
});

await test('courses: CSV defaults to append, replacement is explicit and undo restores exact course IDs', async () => {
  const seed = buildSeed({ withData: false, timetable: true });
  seed.term = { startDate: day(-((new Date().getDay() + 6) % 7)), totalWeeks: 16 };
  seed.courses = [{ id: 'co_previous', title: '原课程', location: '北楼', note: '保留', weekday: 2,
    timeMode: 'fixed', start: '08:00', durationMin: 50, periods: [], weeks: [1, 2], createdAt: 1, updatedAt: 1 }];
  const csv = '课程,星期,开始,时长,周次,备注\n写作,周一,10:00,45,1-16单,"记得带笔 <b id=""csv-mark"">"';
  await withPage(seed, async page => {
    const load = async body => {
      await clickAction(page, 'open-courses');
      await page.setInputFiles('#course-file', { name: '读书会.csv', mimeType: 'text/csv', buffer: Buffer.from(body) });
      await page.waitForSelector('.course-csv');
      assert.equal(await page.locator('.course-csv').evaluate(el => document.activeElement === el), true);
      assert.equal(await page.locator('#csv-mark').count(), 0);
      assert.equal(await page.evaluate(() => document.querySelector('.sheet-body').scrollWidth <= document.querySelector('.sheet-body').clientWidth), true);
    };
    await load(csv);
    const replace = page.locator('#replace-course-csv');
    assert.equal(await replace.isChecked(), false);
    assert.match(await page.locator('.course-csv h3').innerText(), /新增 1 门.*保留原有 1 门/);
    assert.deepEqual((await state(page)).courses, seed.courses);
    await clickAction(page, 'confirm-course-import');
    await waitSheetGone(page);
    assert.deepEqual((await state(page)).courses.map(c => c.title), ['原课程', '写作']);
    await page.locator('.toast-undo').click();
    assert.deepEqual((await state(page)).courses, seed.courses);
    await load(csv);
    await replace.click();
    assert.match(await page.locator('.course-csv .crit').innerText(), /移除/);
    assert.match(await page.locator('[data-action="confirm-course-import"]').innerText(), /确认替换/);
    await clickAction(page, 'confirm-course-import');
    await waitSheetGone(page);
    assert.deepEqual((await state(page)).courses.map(c => c.title), ['写作']);
    await page.locator('.toast-undo').click();
    assert.deepEqual((await state(page)).courses, seed.courses);
    await load(csv + '\n\n错误课程,周五,08:00,95,1-25,');
    assert.equal(await replace.count(), 0);
    assert.match(await page.locator('.csv-problems').innerText(), /第 4 行/);
    await clickAction(page, 'confirm-course-import');
    await waitSheetGone(page);
    assert.deepEqual((await state(page)).courses.map(c => c.title), ['原课程', '写作']);
    await load(csv);
    assert.equal(await page.locator('[data-action="confirm-course-import"]').isDisabled(), true);
    await replace.click();
    await page.setInputFiles('#course-file', { name: 'new.csv', mimeType: 'text/csv', buffer: Buffer.from(csv.replace('写作', '绘画')) });
    await page.waitForSelector('.csv-row:has-text("绘画")');
    assert.equal(await replace.isChecked(), false);
    await page.locator('.sheet-close').click();
    assert.deepEqual((await state(page)).courses.map(c => c.title), ['原课程', '写作']);
  }, { width: 320, height: 660 });
});

await test('courses: structural errors and a dirty term invalidate the previous file preview', async () => {
  const seed = buildSeed({ withData: false, timetable: true });
  seed.term = { startDate: day(-((new Date().getDay() + 6) % 7)), totalWeeks: 16 };
  const input = text => ({ name: 'test.csv', mimeType: 'text/csv', buffer: Buffer.from(text) });
  const csv = '课程,星期,开始,结束,周次\n书法,周二,08:00,09:30,1-16';
  await withPage(seed, async page => {
    await clickAction(page, 'open-courses');
    await page.setInputFiles('#course-file', input(csv));
    await page.waitForSelector('.course-csv');
    await page.setInputFiles('#course-file', input(csv + '\n"未闭合,1,08:00,09:00,1-2'));
    await page.waitForSelector('.sheet .form-error.show:has-text("引号")');
    assert.equal(await page.locator('.course-csv').count(), 0);
    await page.setInputFiles('#course-file', input(csv));
    await page.waitForSelector('.course-csv');
    await page.fill('#course-term-weeks', '8');
    assert.equal(await page.locator('.course-csv').count(), 0);
    assert.equal(await page.locator('#course-file').isDisabled(), true);
    assert.deepEqual((await state(page)).courses, []);
  });
});

await test('courses: slow older CSV cannot overwrite latest selection', async () => {
  const now = new Date();
  const monday = day(-((now.getDay() + 6) % 7));
  const seed = buildSeed({ withData: false, timetable: true });
  seed.term = { startDate: monday, totalWeeks: 20 };
  seed.courses = [];
  await withPage(seed, async page => {
    await clickAction(page, 'open-courses');
    await page.evaluate(() => {
      const original = File.prototype.arrayBuffer;
      window.__csvStarted = false;
      window.__csvReadFinished = false;
      const delayed = new Promise(resolve => { window.__releaseCsv = resolve; });
      File.prototype.arrayBuffer = async function () {
        if (this.name === 'older-A.csv') { window.__csvStarted = true; await delayed; }
        const value = await original.call(this);
        if (this.name === 'older-A.csv') window.__csvReadFinished = true;
        return value;
      };
    });
    const csv = title => '课程,星期,开始,结束,周次\n' + title + ',1,08:00,08:45,1-16\n';
    await page.setInputFiles('#course-file', { name: 'older-A.csv', mimeType: 'text/csv', buffer: Buffer.from(csv('Older A first') + 'Older A second,2,09:00,09:45,1-16\n') });
    await page.waitForFunction(() => window.__csvStarted);
    await page.setInputFiles('#course-file', { name: 'latest-B.csv', mimeType: 'text/csv', buffer: Buffer.from(csv('Latest B expected')) });
    await page.waitForFunction(() => document.querySelector('.import-preview')?.textContent.includes('1 门'));
    await page.evaluate(() => window.__releaseCsv());
    await page.waitForFunction(() => window.__csvReadFinished);
    await page.waitForTimeout(200);
    assert.match(await page.locator('.course-file-name').innerText(), /latest-B/);
    assert.match(await page.locator('.import-preview').innerText(), /1 门/);
    await clickAction(page, 'confirm-course-import');
    await waitSheetGone(page);
    const st = await state(page);
    assert.deepEqual(st.courses.map(c => c.title), ['Latest B expected']);
  });
});

await test('courses: image recognition is explicit, editable, then confirmed', async () => {
  const now = new Date();
  const monday = day(-((now.getDay() + 6) % 7));
  const seed = buildSeed({ withData: false, provider: true, apiBaseUrl: base + '/mock-courses/v1', timetable: true });
  seed.term = { startDate: monday, totalWeeks: 20 };
  seed.courses = [];
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABQAAAAUCAYAAACNiR0NAAAAHklEQVR4nGNQc+z/T03MMGrgqIGjBo4aOGrgSDUQADvxDv6D5Ta2AAAAAElFTkSuQmCC', 'base64');
  await withPage(seed, async page => {
    await clickAction(page, 'open-courses');
    await page.getByRole('tab', { name: '图片识别' }).click();
    await page.setInputFiles('#course-image', { name: 'timetable.png', mimeType: 'image/png', buffer: png });
    await page.waitForTimeout(1200);
    await page.waitForSelector('.course-image-preview');
    await clickAction(page, 'start-course-recognition');
    await page.waitForSelector('.course-image-row');
    const before = await state(page);
    assert.equal(before.courses.length, 0);
    await page.locator('[data-course-field="title"]').fill('图片课已改');
    await page.locator('[data-course-field="title"]').blur();
    await page.waitForSelector('.course-image-row:not(.error)');
    await clickAction(page, 'confirm-course-image');
    await waitSheetGone(page);
    const after = await state(page);
    assert.equal(after.courses.length, 1);
    assert.equal(after.courses[0].title, '图片课已改');
    const last = await (await page.request.get(local + '/mock-courses/last')).json();
    assert.equal(last.hasImage, true);
    await page.reload({ waitUntil: 'networkidle' });
    assert.match(await page.locator('.course-strip').innerText(), /图片课已改/);
  });
});

await test('courses: cancel image recognition leaves courses untouched', async () => {
  const now = new Date();
  const monday = day(-((now.getDay() + 6) % 7));
  const seed = buildSeed({ withData: false, provider: true, apiBaseUrl: base + '/mock-courses-slow/v1', timetable: true });
  seed.term = { startDate: monday, totalWeeks: 20 };
  seed.courses = [];
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABQAAAAUCAYAAACNiR0NAAAAHklEQVR4nGNQc+z/T03MMGrgqIGjBo4aOGrgSDUQADvxDv6D5Ta2AAAAAElFTkSuQmCC', 'base64');
  await withPage(seed, async page => {
    await clickAction(page, 'open-courses');
    await page.getByRole('tab', { name: '图片识别' }).click();
    await page.setInputFiles('#course-image', { name: 'timetable.png', mimeType: 'image/png', buffer: png });
    await page.waitForSelector('.course-image-preview');
    await clickAction(page, 'start-course-recognition');
    await clickAction(page, 'cancel-course-recognition');
    await page.waitForTimeout(2800);
    assert.equal((await state(page)).courses.length, 0);
    assert.equal(await page.locator('.course-image-row').count(), 0);
  });
});

await test('courses: replacing image clears recognition busy state', async () => {
  const now = new Date();
  const monday = day(-((now.getDay() + 6) % 7));
  const seed = buildSeed({ withData: false, provider: true, apiBaseUrl: base + '/mock-courses-slow/v1', timetable: true });
  seed.term = { startDate: monday, totalWeeks: 20 };
  seed.courses = [];
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABQAAAAUCAYAAACNiR0NAAAAHklEQVR4nGNQc+z/T03MMGrgqIGjBo4aOGrgSDUQADvxDv6D5Ta2AAAAAElFTkSuQmCC', 'base64');
  await withPage(seed, async page => {
    await clickAction(page, 'open-courses');
    await page.getByRole('tab', { name: '图片识别' }).click();
    await page.setInputFiles('#course-image', { name: 'a.png', mimeType: 'image/png', buffer: png });
    await page.waitForSelector('.course-image-preview');
    await clickAction(page, 'start-course-recognition');
    await page.locator('[data-course-image-role]').selectOption('schedule');
    await page.waitForFunction(() => {
      const b = document.querySelector('[data-action="start-course-recognition"]');
      return b && !b.disabled;
    });
    await page.setInputFiles('#course-image', { name: 'b.png', mimeType: 'image/png', buffer: png });
    await page.waitForSelector('.course-image-preview');
    await page.waitForFunction(() => {
      const b = document.querySelector('[data-action="start-course-recognition"]');
      return b && !b.disabled && b.innerText.includes('识别这');
    });
    await page.waitForTimeout(2600);
    assert.equal((await state(page)).courses.length, 0);
    assert.equal(await page.locator('.course-image-row').count(), 0);
    await clickAction(page, 'start-course-recognition');
    await page.waitForSelector('.course-image-row', { timeout: 10000 });
  });
});

await test('courses: unsaved term edit survives image response and blocks import', async () => {
  const now = new Date();
  const monday = day(-((now.getDay() + 6) % 7));
  const seed = buildSeed({ withData: false, provider: true, apiBaseUrl: base + '/mock-courses-slow/v1', timetable: true });
  seed.term = { startDate: monday, totalWeeks: 20 };
  seed.courses = [];
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABQAAAAUCAYAAACNiR0NAAAAHklEQVR4nGNQc+z/T03MMGrgqIGjBo4aOGrgSDUQADvxDv6D5Ta2AAAAAElFTkSuQmCC', 'base64');
  await withPage(seed, async page => {
    await clickAction(page, 'open-courses');
    await page.getByRole('tab', { name: '图片识别' }).click();
    await page.setInputFiles('#course-image', { name: 'timetable.png', mimeType: 'image/png', buffer: png });
    await page.waitForSelector('.course-image-preview');
    await clickAction(page, 'start-course-recognition');
    await page.fill('#course-term-weeks', '12');
    await page.locator('#course-term-weeks').blur();
    await page.waitForTimeout(2800);
    assert.equal(await page.inputValue('#course-term-weeks'), '12');
    assert.equal(await page.locator('.course-image-row').count(), 0);
    assert.equal(await page.locator('[data-action="confirm-course-image"]').count(), 0);
    await page.fill('#course-term-weeks', '20');
    await page.locator('#course-term-weeks').blur();
    assert.equal(await page.locator('[data-term-dirty]').isHidden(), true);
    assert.equal(await page.locator('#course-image').isDisabled(), false);
    assert.equal(await page.locator('[data-action="start-course-recognition"]').isEnabled(), true);
    assert.match(await page.locator('[data-action="start-course-recognition"]').innerText(), /开始识别/);
    await page.fill('#course-term-weeks', '12');
    await page.locator('#course-term-weeks').blur();
    await clickAction(page, 'save-term');
    const saved = await state(page);
    assert.equal(saved.term.totalWeeks, 12);
    assert.equal(await page.inputValue('#course-term-weeks'), '12');
  });
});

await test('courses: multi-image periods recognition and schedule preset', async () => {
  const now = new Date();
  const monday = day(-((now.getDay() + 6) % 7));
  const seed = buildSeed({ withData: false, provider: true, apiBaseUrl: base + '/mock-courses-multi/v1', timetable: true });
  seed.term = { startDate: monday, totalWeeks: 20 };
  seed.courses = [];
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABQAAAAUCAYAAACNiR0NAAAAHklEQVR4nGNQc+z/T03MMGrgqIGjBo4aOGrgSDUQADvxDv6D5Ta2AAAAAElFTkSuQmCC', 'base64');
  await withPage(seed, async page => {
    let payload = null;
    page.on('request', req => {
      if (req.url().includes('/mock-courses-multi/')) payload = req.postDataJSON();
    });
    await clickAction(page, 'open-courses');
    await page.getByRole('tab', { name: '图片识别' }).click();
    await page.setInputFiles('#course-image', [
      { name: 'upper.png', mimeType: 'image/png', buffer: png },
      { name: 'lower.png', mimeType: 'image/png', buffer: png }
    ]);
    await page.waitForSelector('.course-image-card');
    assert.equal(await page.locator('.course-image-card').count(), 2);
    assert.match(await page.locator('[data-action="start-course-recognition"]').innerText(), /识别这 2 张图/);
    const secondRole = page.locator('[data-course-image-role]').nth(1);
    await secondRole.selectOption('schedule');
    await page.waitForTimeout(120);
    assert.equal(await page.locator('[data-course-image-role]').nth(1).inputValue(), 'schedule');
    await clickAction(page, 'start-course-recognition');
    await page.waitForSelector('.course-image-row');
    assert.ok(payload, 'course recognition payload captured');
    const roles = payload.messages.find(m => m.role === 'user').content
      .filter(p => p.type === 'text').map(p => p.text).filter(t => t.includes('角色'));
    assert.ok(roles.some(t => /第 2 张图，角色：schedule/.test(t)));
    assert.ok(roles.some(t => /第 1 张图，角色：auto/.test(t)));
    assert.equal(await page.locator('[data-course-field="timeMode"]').inputValue(), 'periods');
    assert.equal(await page.locator('[data-course-field="periods"]').inputValue(), '5,6');
    assert.equal(await page.locator('[data-action="confirm-course-image"]').isDisabled(), true);
    await clickAction(page, 'use-default-schedule');
    await page.waitForTimeout(150);
    assert.equal(await page.locator('[data-action="confirm-course-image"]').isDisabled(), false);
    await page.locator('[data-course-field="title"]').fill('多图节次课');
    await page.locator('[data-course-field="title"]').blur();
    await page.waitForTimeout(100);
    assert.equal(await page.locator('.course-image-issue').count(), 0);
    assert.equal(await page.locator('[data-action="confirm-course-image"]').isDisabled(), false);
    await page.locator('[data-course-field="periods"]').fill('99');
    await page.locator('[data-course-field="periods"]').blur();
    await page.waitForTimeout(100);
    assert.equal(await page.locator('[data-action="confirm-course-image"]').isDisabled(), true);
    assert.match(await page.locator('.course-image-issue').innerText(), /节次/);
    await page.locator('[data-course-field="periods"]').fill('5,6');
    await page.locator('[data-course-field="periods"]').blur();
    await page.waitForTimeout(100);
    assert.equal(await page.locator('.course-image-issue').count(), 0);
    assert.equal(await page.locator('[data-action="confirm-course-image"]').isDisabled(), false);
    await clickAction(page, 'confirm-course-image');
    await waitSheetGone(page);
    const st = await state(page);
    assert.equal(st.courses.length, 1);
    assert.equal(st.courses[0].timeMode, 'periods');
    assert.deepEqual(st.courses[0].periods, [5, 6]);
    const today = await page.locator('.course-strip').innerText();
    assert.match(today, /多图节次课/);
    assert.match(today, /13:30|14:00/);
  });
});

await test('courses: recognized schedule candidate keeps drafts', async () => {
  const now = new Date();
  const monday = day(-((now.getDay() + 6) % 7));
  const seed = buildSeed({ withData: false, provider: true, apiBaseUrl: base + '/mock-courses-candidate/v1', timetable: true });
  seed.term = { startDate: monday, totalWeeks: 20 };
  seed.courses = [];
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABQAAAAUCAYAAACNiR0NAAAAHklEQVR4nGNQc+z/T03MMGrgqIGjBo4aOGrgSDUQADvxDv6D5Ta2AAAAAElFTkSuQmCC', 'base64');
  await withPage(seed, async page => {
    await clickAction(page, 'open-courses');
    await page.getByRole('tab', { name: '图片识别' }).click();
    await page.setInputFiles('#course-image', { name: 'schedule.png', mimeType: 'image/png', buffer: png });
    await page.waitForSelector('.course-image-card');
    await clickAction(page, 'start-course-recognition');
    await page.waitForSelector('.course-image-row');
    assert.equal(await page.locator('[data-action="confirm-course-image"]').isDisabled(), true);
    assert.equal(await page.locator('[data-action="use-recognized-schedule"]').count(), 1);
    await clickAction(page, 'use-recognized-schedule');
    await page.waitForTimeout(150);
    assert.equal(await page.locator('.course-image-row').count(), 1);
    assert.equal(await page.locator('[data-action="use-recognized-schedule"]').count(), 0);
    assert.equal(await page.locator('[data-action="clear-recognized-schedule"]').count(), 1);
    assert.match(await page.locator('.course-schedule-diff').innerText(), /导入时一并保存|15:00/);
    assert.equal(await page.locator('[data-action="confirm-course-image"]').isDisabled(), false);
    let st = await state(page);
    assert.equal(st.courseSchedule, null);
    await clickAction(page, 'clear-recognized-schedule');
    await page.waitForTimeout(100);
    assert.equal(await page.locator('[data-action="confirm-course-image"]').isDisabled(), true);
    await clickAction(page, 'use-recognized-schedule');
    await page.waitForTimeout(100);
    assert.equal(await page.locator('[data-action="confirm-course-image"]').isDisabled(), false);
    await clickAction(page, 'confirm-course-image');
    await waitSheetGone(page);
    st = await state(page);
    assert.equal(st.courses.length, 1);
    assert.deepEqual(st.courses[0].periods, [5, 6]);
    const today = await page.locator('.course-strip').innerText();
    assert.match(today, /候选作息课/);
    assert.match(today, /15:00/);
  });
});

await test('courses: storage failure keeps candidate import retryable', async () => {
  const now = new Date();
  const monday = day(-((now.getDay() + 6) % 7));
  const seed = buildSeed({ withData: false, provider: true, apiBaseUrl: base + '/mock-courses-candidate/v1', timetable: true });
  seed.term = { startDate: monday, totalWeeks: 20 };
  seed.courses = [];
  seed.courseSchedule = null;
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABQAAAAUCAYAAACNiR0NAAAAHklEQVR4nGNQc+z/T03MMGrgqIGjBo4aOGrgSDUQADvxDv6D5Ta2AAAAAElFTkSuQmCC', 'base64');
  await withPage(seed, async page => {
    let requests = 0;
    page.on('request', req => { if (req.url().includes('/chat/completions')) requests++; });
    await clickAction(page, 'open-courses');
    await page.getByRole('tab', { name: '图片识别' }).click();
    await page.setInputFiles('#course-image', { name: 'schedule.png', mimeType: 'image/png', buffer: png });
    await page.waitForSelector('.course-image-card');
    await clickAction(page, 'start-course-recognition');
    await page.waitForSelector('.course-image-row');
    await clickAction(page, 'use-recognized-schedule');
    await page.waitForTimeout(100);
    await page.evaluate(() => {
      const original = Storage.prototype.setItem;
      window.__maolingrixuOriginalSetItem = original;
      Storage.prototype.setItem = function (key, value) {
        if (key === 'maolingrixu.state.v1') throw new Error('quota');
        return original.call(this, key, value);
      };
    });
    await clickAction(page, 'confirm-course-image');
    await page.waitForTimeout(150);
    assert.equal(await page.locator('.sheet').count(), 1);
    assert.equal(await page.locator('.course-image-row').count(), 1);
    assert.match(await page.locator('.form-error.show').innerText(), /无法保存/);
    let st = await state(page);
    assert.equal(st.courseSchedule, null);
    assert.equal(st.courses.length, 0);
    assert.equal(await page.locator('.toast', { hasText: /已导入/ }).count(), 0);
    await page.evaluate(() => {
      Storage.prototype.setItem = window.__maolingrixuOriginalSetItem;
      delete window.__maolingrixuOriginalSetItem;
    });
    await clickAction(page, 'confirm-course-image');
    await waitSheetGone(page);
    st = await state(page);
    assert.equal(st.courseSchedule.mode, 'winter');
    assert.equal(st.courseSchedule.winter.find(p => p.period === 5).start, '15:00');
    assert.equal(st.courses.length, 1);
    assert.equal(requests, 1);
  });
});

await test('courses: cancelling candidate import leaves schedule unchanged', async () => {
  const now = new Date();
  const monday = day(-((now.getDay() + 6) % 7));
  const seed = buildSeed({ withData: false, provider: true, apiBaseUrl: base + '/mock-courses-candidate/v1', timetable: true });
  seed.term = { startDate: monday, totalWeeks: 20 };
  const rows = () => [{ period: 5, start: '13:30', end: '14:15' }, { period: 6, start: '14:20', end: '15:05' }];
  seed.courseSchedule = { mode: 'winter', summerStart: '05-01', winterStart: '10-01', winter: rows(), summer: rows() };
  seed.courses = [{ id: 'co_existing', title: '已有节次课', location: '', note: '', weekday: 1, timeMode: 'periods', periods: [5, 6], start: null, durationMin: null, weeks: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20], createdAt: 1, updatedAt: 1 }];
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABQAAAAUCAYAAACNiR0NAAAAHklEQVR4nGNQc+z/T03MMGrgqIGjBo4aOGrgSDUQADvxDv6D5Ta2AAAAAElFTkSuQmCC', 'base64');
  await withPage(seed, async page => {
    await clickAction(page, 'open-courses');
    await page.getByRole('tab', { name: '图片识别' }).click();
    await page.setInputFiles('#course-image', { name: 'schedule.png', mimeType: 'image/png', buffer: png });
    await page.waitForSelector('.course-image-card');
    await clickAction(page, 'start-course-recognition');
    await page.waitForSelector('.course-image-row');
    await clickAction(page, 'use-recognized-schedule');
    await page.waitForTimeout(100);
    await page.locator('.sheet [data-action="close-sheet"]').last().click();
    await waitSheetGone(page);
    const st = await state(page);
    assert.equal(st.courseSchedule.mode, 'winter');
    assert.equal(st.courseSchedule.winter.find(p => p.period === 5).start, '13:30');
    assert.deepEqual(st.courses.map(c => c.id), ['co_existing']);
  });
});

await test('courses: schedule editor saves winter/summer period times', async () => {
  const now = new Date();
  const monday = day(-((now.getDay() + 6) % 7));
  const seed = buildSeed({ withData: false, timetable: true });
  seed.term = { startDate: monday, totalWeeks: 20 };
  seed.courses = [];
  await withPage(seed, async page => {
    await clickAction(page, 'open-courses');
    await clickAction(page, 'use-default-schedule');
    await page.locator('.course-schedule-editor summary').click();
    await page.fill('#schedule-winter-5-start', '13:45');
    await clickAction(page, 'save-schedule');
    const st = await state(page);
    assert.equal(st.courseSchedule.winter.find(p => p.period === 5).start, '13:45');
    assert.equal(st.courseSchedule.summer.find(p => p.period === 5).start, '14:00');
  });
});

await test('courses: AI suggestion overlapping class requires confirmation', async () => {
  const now = new Date();
  const late = now.getHours() >= 22;
  const suggested = late ? new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 8, 30) : new Date(now.getTime() + 5 * 60000);
  const isoDay = suggested.getDay() === 0 ? 7 : suggested.getDay();
  const monday = day(-((now.getDay() + 6) % 7));
  const seed = buildSeed({ withData: false, provider: true, apiBaseUrl: base + '/mock/v1', timetable: true });
  seed.term = { startDate: monday, totalWeeks: 20 };
  seed.courses = [{ id: 'co_test', title: '固定课程', location: 'A101', weekday: isoDay,
    start: String(suggested.getHours()).padStart(2, '0') + ':' + String(suggested.getMinutes()).padStart(2, '0'),
    durationMin: 60, weeks: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20],
    createdAt: Date.now(), updatedAt: Date.now() }];
  seed.plans = [{ id: 'pl_ai_course', title: '写报告', note: '', date: day(0), start: '23:00',
    durationMin: 30, priority: 'medium', status: 'todo', repeat: 'none', repeatDays: [], repeatEndDate: null,
    lastDoneDate: null, createdAt: Date.now() - 1000, updatedAt: Date.now() - 1000, completedAt: null }];
  await withPage(seed, async page => {
    await page.goto(base + '/#/ai', { waitUntil: 'networkidle' });
    await clickAction(page, 'generate-ai');
    await page.waitForSelector('.dossier', { timeout: 15000 });
    await clickAction(page, 'apply-preview');
    await page.waitForSelector('.sheet');
    assert.match(await page.locator('.conflict-hint.show').innerText(), /冲突/);
    await page.check('#allow-conflicts');
    await clickAction(page, 'confirm-apply');
    await waitSheetGone(page);
    const st = await state(page);
    assert.equal(st.decisions[0].appliedAt > 0, true);
  });
});

await test('memo: failed pin, edit, delete and undo keep the last saved version and can retry', async () => {
  const seed = buildSeed();
  seed.memos = [seed.memos.find(m => !m.pinned)];
  await withPage(seed, async page => {
    const pin = page.locator('.memo-pin');
    let resume = await rejectStateWrites(page);
    await pin.click();
    assert.match(await page.locator('.toast').innerText(), /无法保存/);
    assert.equal(await page.locator('.memo-pin.active').count(), 0);
    assert.equal((await state(page)).memos[0].pinned, false);
    await resume();
    await pin.click();
    assert.equal((await state(page)).memos[0].pinned, true);
    await page.reload();
    await page.locator('.memo-pin.active').waitFor();

    await clickAction(page, 'open-memo');
    await page.fill('#memo-body', '编辑后重试');
    resume = await rejectStateWrites(page);
    const submit = page.locator('[form="memo-form"]');
    await submit.click();
    assert.match(await page.locator('[data-form-error]').innerText(), /无法保存/);
    assert.equal(await page.inputValue('#memo-body'), '编辑后重试');
    assert.equal((await state(page)).memos[0].body, seed.memos[0].body);
    await resume();
    await submit.click();
    await waitSheetGone(page);
    const saved = (await state(page)).memos;
    assert.equal(saved[0].body, '编辑后重试');

    await clickAction(page, 'open-memo');
    await clickAction(page, 'delete-memo');
    resume = await rejectStateWrites(page);
    await clickAction(page, 'confirm-delete-memo');
    assert.match(await page.locator('.sheet .form-error.show').innerText(), /无法保存/);
    assert.deepEqual((await state(page)).memos, saved);
    await resume();
    await clickAction(page, 'confirm-delete-memo');
    await waitSheetGone(page);
    resume = await rejectStateWrites(page);
    await page.locator('.toast-undo').click();
    assert.equal((await state(page)).memos.length, 0);
    assert.equal(await page.locator('.memo-card').count(), 0);
    await resume();
    await page.getByRole('button', { name: '重试撤回' }).click();
    await page.reload();
    assert.deepEqual((await state(page)).memos, saved);
  }, { route: 'memos' });
});

await test('undo: long translations keep retry and dismiss inside a narrow screen', async () => {
  for (const language of ['de', 'fr']) {
    const seed = buildSeed();
    seed.settings.language = language;
    await withPage(seed, async page => {
      await clickAction(page, 'open-memo');
      await clickAction(page, 'delete-memo');
      await clickAction(page, 'confirm-delete-memo');
      const resume = await rejectStateWrites(page);
      await page.locator('.toast-undo').click();
      const controls = page.locator('.toast button');
      await page.locator('.toast-dismiss').waitFor();
      assert.equal(await controls.count(), 2);
      assert.ok(await page.locator('.toast').evaluate(box => {
        const bounds = box.getBoundingClientRect();
        return box.scrollWidth <= box.clientWidth + 1 && [...box.querySelectorAll('button')].every(b => {
          const r = b.getBoundingClientRect();
          return r.left >= Math.max(0, bounds.left) && r.right <= Math.min(innerWidth, bounds.right);
        });
      }), language);
      await page.locator('.toast-dismiss').click({ trial: true });
      await resume();
      await page.locator('.toast-undo').click();
      assert.equal((await state(page)).memos.length, seed.memos.length);
    }, { width: 320, height: 640, route: 'memos' });
  }
});

await test('memo: create, pin, search, reload, delete undo', async () => {
  await withPage(buildSeed({ withData: false }), async page => {
    await page.locator('.nav-item', { hasText: '备忘' }).click();
    await clickAction(page, 'new-memo');
    await page.waitForSelector('#memo-form');
    await page.fill('#memo-body', 'E2E 备忘内容');
    await page.locator('[name="pinned"]').check();
    await page.locator('[form="memo-form"]').click();
    await waitSheetGone(page);
    assert.equal((await state(page)).memos[0].pinned, true);
    await page.fill('#memo-search', 'E2E');
    await page.waitForTimeout(100);
    assert.equal(await page.locator('.memo-card:not([hidden])').count(), 1);
    assert.equal(await page.inputValue('#memo-search'), 'E2E');
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('[data-route="memos"]');
    assert.match(await page.locator('main').innerText(), /E2E 备忘内容/);
    await page.locator('.memo-card [data-action="open-memo"]').click();
    await page.waitForSelector('#memo-form');
    await clickAction(page, 'delete-memo');
    await page.waitForSelector('.sheet');
    await clickAction(page, 'confirm-delete-memo');
    await waitSheetGone(page);
    assert.equal((await state(page)).memos.length, 0);
    await page.locator('.toast-undo').click();
    await page.waitForTimeout(250);
    assert.equal((await state(page)).memos.length, 1);
  });
});

await test('settings: timetable switch hides and restores saved courses', async () => {
  const now = new Date();
  const isoDay = now.getDay() === 0 ? 7 : now.getDay();
  const monday = day(-((now.getDay() + 6) % 7));
  const seed = buildSeed({ withData: false });
  seed.term = { startDate: monday, totalWeeks: 20 };
  seed.courseSchedule = null;
  seed.courses = [{ id: 'co_sleeping', title: '休眠课程', location: '', note: '', weekday: isoDay,
    timeMode: 'fixed', start: '08:00', durationMin: 60, weeks: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20],
    createdAt: 1, updatedAt: 1 }];
  await withPage(seed, async page => {
    assert.equal(await page.locator('.course-strip').count(), 0);
    assert.equal(await page.locator('[data-action="open-courses"]').count(), 0);
    await page.goto(base + '/#/settings', { waitUntil: 'networkidle' });
    assert.equal(await page.locator('#timetable-enabled').isChecked(), false);
    await page.fill('#settings-form [name="model"]', 'unsaved-draft-model');
    await page.check('#timetable-enabled');
    await page.waitForFunction(() => document.querySelector('#timetable-enabled')?.checked === true);
    assert.equal((await state(page)).settings.timetableEnabled, true);
    assert.equal((await state(page)).settings.model, '');
    assert.equal(await page.inputValue('#settings-form [name="model"]'), 'unsaved-draft-model');
    assert.equal(await page.locator('[data-action="open-courses"]').count(), 1);
    await page.goto(base + '/#/today', { waitUntil: 'networkidle' });
    assert.match(await page.locator('.course-strip').innerText(), /休眠课程/);
    await page.goto(base + '/#/settings', { waitUntil: 'networkidle' });
    await page.uncheck('#timetable-enabled');
    await page.waitForFunction(() => document.querySelector('#timetable-enabled')?.checked === false);
    let st = await state(page);
    assert.equal(st.settings.timetableEnabled, false);
    assert.equal(st.courses.length, 1);
    assert.equal(await page.locator('[data-action="open-courses"]').count(), 0);
    await page.goto(base + '/#/today', { waitUntil: 'networkidle' });
    assert.equal(await page.locator('.course-strip').count(), 0);
    await page.goto(base + '/#/settings', { waitUntil: 'networkidle' });
    await page.check('#timetable-enabled');
    await page.waitForFunction(() => document.querySelector('#timetable-enabled')?.checked === true);
    await page.goto(base + '/#/today', { waitUntil: 'networkidle' });
    assert.match(await page.locator('.course-strip').innerText(), /休眠课程/);
  });
});

await test('ai: timetable switch controls course payload', async () => {
  const now = new Date();
  const isoDay = now.getDay() === 0 ? 7 : now.getDay();
  const monday = day(-((now.getDay() + 6) % 7));
  const seed = buildSeed({ withData: false, provider: true, apiBaseUrl: base + '/mock/v1' });
  seed.term = { startDate: monday, totalWeeks: 20 };
  seed.courseSchedule = null;
  seed.courses = [{ id: 'co_payload', title: 'PAYLOAD_COURSE_SECRET', location: 'SECRET_ROOM', note: '',
    weekday: isoDay, timeMode: 'fixed', start: '08:00', durationMin: 60, weeks: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20],
    createdAt: 1, updatedAt: 1 }];
  seed.plans = [{ id: 'pl_payload', title: '普通计划', note: '', date: day(0), start: '09:00', durationMin: 30,
    priority: 'medium', status: 'todo', repeat: 'none', repeatDays: [], repeatEndDate: null, lastDoneDate: null,
    createdAt: Date.now() - 1000, updatedAt: Date.now() - 1000, completedAt: null }];
  await withPage(seed, async page => {
    const payloads = [];
    page.on('request', req => {
      if (req.url().includes('/chat/completions')) payloads.push(req.postDataJSON());
    });
    await page.goto(base + '/#/ai', { waitUntil: 'networkidle' });
    await clickAction(page, 'generate-ai');
    await page.waitForSelector('.dossier', { timeout: 15000 });
    assert.equal(payloads.length, 1);
    let context = JSON.parse(payloads[0].messages.find(m => m.role === 'user').content);
    assert.deepEqual(context.courses, []);
    assert.equal(context.term, null);
    assert.equal(context.schedule, null);
    assert.equal(JSON.stringify(payloads[0]).includes('PAYLOAD_COURSE_SECRET'), false);
    assert.equal(JSON.stringify(payloads[0]).includes('SECRET_ROOM'), false);

    await page.goto(base + '/#/settings', { waitUntil: 'networkidle' });
    await page.check('#timetable-enabled');
    await page.waitForFunction(() => document.querySelector('#timetable-enabled')?.checked === true);
    await page.goto(base + '/#/ai', { waitUntil: 'networkidle' });
    await clickAction(page, 'generate-ai');
    await page.waitForFunction(() => true);
    await page.waitForTimeout(800);
    assert.equal(payloads.length, 2);
    context = JSON.parse(payloads[1].messages.find(m => m.role === 'user').content);
    assert.equal(context.courses.length, 1);
    assert.equal(context.courses[0].title, 'PAYLOAD_COURSE_SECRET');
    assert.equal(JSON.stringify(payloads[1]).includes('SECRET_ROOM'), false);
    assert.equal(context.term.startDate, monday);
  });
});

await test('settings: timetable switch failure keeps off and asks retry', async () => {
  await withPage(buildSeed({ withData: false }), async page => {
    await page.goto(base + '/#/settings', { waitUntil: 'networkidle' });
    await page.evaluate(() => {
      const original = Storage.prototype.setItem;
      window.__maolingrixuOriginalSetItem = original;
      Storage.prototype.setItem = function (key, value) {
        if (key === 'maolingrixu.state.v1') throw new Error('quota');
        return original.call(this, key, value);
      };
    });
    await page.locator('#timetable-enabled').click();
    await page.waitForTimeout(150);
    assert.equal(await page.locator('#timetable-enabled').isChecked(), false);
    assert.match(await page.locator('.form-error.show').innerText(), /无法保存/);
    assert.equal((await state(page)).settings.timetableEnabled, false);
    await page.evaluate(() => {
      Storage.prototype.setItem = window.__maolingrixuOriginalSetItem;
      delete window.__maolingrixuOriginalSetItem;
    });
    await page.check('#timetable-enabled');
    await page.waitForFunction(() => document.querySelector('#timetable-enabled')?.checked === true);
    assert.equal((await state(page)).settings.timetableEnabled, true);
  });
});

await test('settings: unsaved draft survives theme, clear-key and test connection uses no stale key', async () => {
  const seed = buildSeed({ provider: true, apiBaseUrl: base + '/mock/v1' });
  await withPage(seed, async page => {
    let authHeader = 'not-seen';
    page.on('request', req => {
      if (req.url().includes('/chat/completions')) {
        authHeader = req.headers()['authorization'] || null;
      }
    });
    await page.goto(base + '/#/settings', { waitUntil: 'networkidle' });
    await page.fill('input[name="apiBaseUrl"]', 'https://local.example/v1');
    await page.fill('input[name="model"]', 'typed-model');
    await page.fill('input[name="apiKey"]', 'typed-key');
    const hint = await page.locator('[data-test-target]').innerText();
    assert.ok(hint.includes('https://local.example/v1/chat/completions') && hint.includes('typed-model'));
    assert.ok(!hint.includes('typed-key'));
    await page.locator('[data-action="set-theme"][data-value="dark"]').click();
    await page.waitForTimeout(200);
    assert.equal(await page.inputValue('input[name="apiBaseUrl"]'), 'https://local.example/v1');
    assert.equal(await page.inputValue('input[name="model"]'), 'typed-model');
    assert.equal(await page.inputValue('input[name="apiKey"]'), 'typed-key');
    await page.locator('[data-action="clear-key"]').click();
    await page.waitForTimeout(200);
    assert.equal(await page.inputValue('input[name="apiKey"]'), '');
    assert.equal(await page.inputValue('input[name="model"]'), 'typed-model');
    await page.fill('input[name="apiBaseUrl"]', base + '/mock/v1');
    await clickAction(page, 'test-ai');
    await page.waitForSelector('.test-result.show');
    assert.match(await page.locator('.test-result').innerText(), /连接正常/);
    assert.equal(authHeader, null);
  });
});

await test('settings: stale test result ignored after config edit', async () => {
  const seed = buildSeed({ provider: true, apiBaseUrl: base + '/mock-slow/v1' });
  await withPage(seed, async page => {
    await page.goto(base + '/#/settings', { waitUntil: 'networkidle' });
    await page.fill('input[name="model"]', 'old-model');
    await page.fill('input[name="apiBaseUrl"]', base + '/mock-slow/v1');
    await clickAction(page, 'test-ai');
    await page.fill('input[name="model"]', 'new-model');
    await page.waitForTimeout(3000);
    assert.equal(await page.locator('.test-result.show').count(), 0);
    assert.equal(await page.locator('.test-result').innerText(), '');
  });
});

await test('clipboard: native failure is surfaced instead of a false success', async () => {
  const seed = buildSeed({ provider: true, apiBaseUrl: base + '/mock/v1' });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await testPage(context);
  await page.addInitScript(value => {
    if (!sessionStorage.getItem('maolingrixu.e2e.clip')) {
      localStorage.setItem('maolingrixu.state.v1', JSON.stringify(value));
      sessionStorage.setItem('maolingrixu.e2e.clip', '1');
    }
    window.RixuNative = {
      copyText: (id, text) => setTimeout(() => window.RixuBridge.resolveClipboard(id, false), 20)
    };
  }, seed);
  await page.goto(base + '/#/settings', { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-route="settings"]');
  await clickAction(page, 'export-data');
  await page.waitForSelector('#export-json');
  await clickAction(page, 'copy-export');
  await page.waitForSelector('.toast');
  assert.match(await page.locator('.toast').innerText(), /复制失败/);
  await context.close();
});

await test('settings: test, save, export no key, clear+undo, import', async () => {
  const seed = buildSeed({ provider: true, apiBaseUrl: base + '/mock/v1' });
  await withPage(seed, async page => {
    await page.goto(base + '/#/settings', { waitUntil: 'networkidle' });
    await page.fill('input[name="model"]', 'mock-2');
    await clickAction(page, 'test-ai');
    await page.waitForSelector('.test-result.show');
    assert.match(await page.locator('.test-result').innerText(), /连接正常/);
    await clickAction(page, 'save-settings');
    await page.waitForTimeout(250);
    assert.equal((await state(page)).settings.model, 'mock-2');

    await clickAction(page, 'export-data');
    await page.waitForSelector('#export-json');
    const exported = await page.inputValue('#export-json');
    assert.ok(exported.includes('"plans"'));
    assert.ok(!exported.includes('test-only'));
    const tamperedObject = JSON.parse(exported);
    tamperedObject.settings.apiBaseUrl = 'https://evil.example/v1';
    tamperedObject.settings.model = 'evil-model';
    tamperedObject.settings.theme = 'dark';
    tamperedObject.settings.apiKey = 'foreign-key';
    const tampered = JSON.stringify(tamperedObject);
    await page.locator('.sheet-close').click();

    await clickAction(page, 'clear-data');
    await page.waitForSelector('.sheet');
    await clickAction(page, 'confirm-clear');
    await waitSheetGone(page);
    assert.equal((await state(page)).plans.length, 0);
    await clickAction(page, 'import-data');
    await page.waitForSelector('#import-json');
    await page.fill('#import-json', tampered);
    await clickAction(page, 'check-import');
    await page.waitForSelector('.import-preview');
    await clickAction(page, 'confirm-import');
    await waitSheetGone(page);
    const imported = await state(page);
    assert.ok(imported.plans.length > 0);
    assert.equal(imported.settings.apiKey, 'test-only');
    assert.equal(imported.settings.apiBaseUrl, seed.settings.apiBaseUrl);
    assert.equal(imported.settings.model, 'mock-2');
    assert.equal(imported.settings.theme, 'light');
  });
});

await test('settings: editing import JSON invalidates the old preview', async () => {
  await withPage(buildSeed({ provider: true }), async page => {
    await page.goto(base + '/#/settings', { waitUntil: 'networkidle' });
    await clickAction(page, 'export-data');
    await page.waitForSelector('#export-json');
    const backup = await page.inputValue('#export-json');
    await page.locator('.sheet-close').click();
    const emptyBackup = JSON.parse(backup);
    emptyBackup.plans = [];
    emptyBackup.memos = [];
    emptyBackup.decisions = [];
    const empty = JSON.stringify(emptyBackup);
    await clickAction(page, 'import-data');
    await page.waitForSelector('#import-json');
    await page.fill('#import-json', backup);
    await clickAction(page, 'check-import');
    await page.waitForSelector('.import-preview');
    await page.fill('#import-json', empty);
    assert.equal(await page.locator('.import-preview').count(), 0);
    assert.equal(await page.locator('[data-action="confirm-import"]').isDisabled(), true);
    await clickAction(page, 'check-import');
    await page.waitForSelector('.import-preview');
    assert.match(await page.locator('.import-preview').innerText(), /0 项计划/);
    await clickAction(page, 'confirm-import');
    await waitSheetGone(page);
    assert.equal((await state(page)).plans.length, 0);
  });
});

await test('ai: enabling timetable invalidates old request', async () => {
  const seed = buildSeed({ provider: true, apiBaseUrl: base + '/mock/v1' });
  await withPage(seed, async page => {
    let release, requested, calls = 0;
    const started = new Promise(r => { requested = r; });
    const gate = new Promise(r => { release = r; });
    await page.route('**/chat/completions', async route => {
      calls++;
      if (calls === 1) { requested(); await gate; }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content: JSON.stringify({ verdict: 'synthetic', summary: '', order: [], warnings: [], defer: [], next_action: null }) } }] }) }).catch(() => {});
    });
    await page.goto(base + '/#/ai', { waitUntil: 'networkidle' });
    await clickAction(page, 'generate-ai');
    await started;
    await page.goto(base + '/#/settings', { waitUntil: 'networkidle' });
    await page.check('#timetable-enabled');
    await page.goto(base + '/#/ai', { waitUntil: 'networkidle' });
    assert.equal(await page.locator('.ai-loading-card').count(), 0);
    release();
    await page.waitForTimeout(400);
    assert.equal((await state(page)).settings.timetableEnabled, true);
    assert.equal((await state(page)).decisions.length, 0);
    assert.equal(await page.locator('.ai-error').count(), 0);
  });
});

await test('ai: disabling timetable invalidates old request', async () => {
  const seed = buildSeed({ provider: true, apiBaseUrl: base + '/mock-slow/v1', timetable: true });
  await withPage(seed, async page => {
    await page.goto(base + '/#/ai', { waitUntil: 'networkidle' });
    await clickAction(page, 'generate-ai');
    await page.waitForSelector('.ai-loading-card');
    await page.goto(base + '/#/settings', { waitUntil: 'networkidle' });
    await page.uncheck('#timetable-enabled');
    await page.goto(base + '/#/ai', { waitUntil: 'networkidle' });
    assert.equal(await page.locator('.ai-loading-card').count(), 0);
    await page.waitForTimeout(2600);
    assert.equal((await state(page)).decisions.length, 0);
    assert.equal(await page.locator('.ai-error').count(), 0);
  });
});

await test('ai: preview matches transmitted fields, memo permission expires after use and navigation', async () => {
  const seed = buildSeed({ provider: true, apiBaseUrl: base + '/mock/v1' });
  seed.memos[0].body = 'MEMO_PRIVATE </pre><img id="memo-probe">';
  seed.plans[0].note = 'PLAN_NOTE </pre><img id="note-probe">';
  await withPage(seed, async page => {
    const toggle = page.locator('#include-ai-memos');
    const preview = page.locator('[data-send-preview]');
    const payloads = [];
    page.on('request', req => {
      if (req.url().includes('/chat/completions')) payloads.push(req.postDataJSON());
    });
    const data = async () => JSON.parse(await preview.textContent());
    const send = async () => {
      const before = await data();
      const count = (await state(page)).decisions.length;
      await clickAction(page, 'generate-ai');
      await page.waitForFunction(n => JSON.parse(localStorage.getItem('maolingrixu.state.v1')).decisions.length > n, count);
      await page.waitForSelector('.dossier');
      const payload = payloads.at(-1);
      const actual = JSON.parse(payload.messages.find(m => m.role === 'user').content);
      assert.ok(!JSON.stringify(payload).includes('test-only'));
      assert.equal(payload.model, seed.settings.model);
      assert.deepEqual({ ...actual, now: before.now }, before);
      return actual;
    };
    assert.equal(await toggle.isChecked(), false);
    assert.equal(await page.locator('[data-send-target] small').textContent(), base + '/mock/v1/chat/completions');
    assert.ok(!(await page.locator('main').textContent()).includes('test-only'));
    await page.locator('.ai-scope-data summary').click();
    assert.match(await preview.innerText(), /PLAN_NOTE/);
    assert.doesNotMatch(await preview.innerText(), /MEMO_PRIVATE/);
    await toggle.click();
    assert.equal(await toggle.isChecked(), true);
    assert.equal(await preview.isVisible(), true);
    assert.match(await preview.textContent(), /MEMO_PRIVATE/);
    assert.equal(await page.locator('#note-probe, #memo-probe').count(), 0);
    assert.equal(payloads.length, 0);
    await page.goto(base + '/#/today');
    await page.waitForSelector('[data-route="today"]');
    await page.goto(base + '/#/ai');
    await page.waitForSelector('#include-ai-memos');
    assert.equal(await toggle.isChecked(), false);
    assert.deepEqual((await send()).memos, []);
    await toggle.click();
    assert.ok((await send()).memos.some(m => m.body.includes('MEMO_PRIVATE')));
    assert.equal(await toggle.isChecked(), false);
    assert.deepEqual((await send()).memos, []);
    assert.equal(payloads.length, 3);
    assert.ok(!Object.hasOwn((await state(page)).settings, 'includeMemos'));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }, { route: 'ai', width: 320 });
});

await test('ai: failed apply keeps the preview, failed undo can retry from either control', async () => {
  const seed = buildSeed({ provider: true, apiBaseUrl: base + '/mock-conflict/v1' });
  await withPage(seed, async page => {
    await clickAction(page, 'generate-ai');
    await page.locator('.dossier').waitFor();
    const before = await state(page);
    await clickAction(page, 'apply-preview');
    await page.check('#allow-conflicts');
    let resume = await rejectStateWrites(page);
    await clickAction(page, 'confirm-apply');
    assert.match(await page.locator('.sheet .form-error.show').innerText(), /无法保存/);
    assert.equal(await page.isChecked('#allow-conflicts'), true);
    assert.equal(await page.locator('[data-action="undo-decision"]').count(), 0);
    assert.deepEqual(await state(page), before);
    await resume();
    await clickAction(page, 'confirm-apply');
    await waitSheetGone(page);
    const applied = await state(page);
    assert.ok(applied.decisions[0].appliedAt);
    assert.notDeepEqual(applied.plans, before.plans);

    resume = await rejectStateWrites(page);
    await page.locator('.toast-undo').click();
    const retry = page.getByRole('button', { name: '重试撤回' });
    assert.equal(await retry.isVisible(), true);
    assert.deepEqual(await state(page), applied);
    await clickAction(page, 'undo-decision');
    assert.match(await page.locator('.toast').innerText(), /无法保存/);
    assert.equal(await retry.isVisible(), true);
    assert.deepEqual(await state(page), applied);
    await resume();
    await retry.click();
    assert.equal(await page.locator('[data-action="undo-decision"]').count(), 0);
    await page.reload();
    assert.deepEqual(await state(page), before);
  }, { route: 'ai' });
});

await test('ai: generate, apply, undo', async () => {
  const seed = buildSeed({ provider: true, apiBaseUrl: base + '/mock/v1' });
  await withPage(seed, async page => {
    let payload = null;
    page.on('request', req => {
      if (req.url().includes('/chat/completions')) payload = req.postDataJSON();
    });
    await page.goto(base + '/#/ai', { waitUntil: 'networkidle' });
    await clickAction(page, 'generate-ai');
    await page.waitForSelector('.dossier', { timeout: 15000 });
    assert.match(await page.locator('.verdict').first().innerText(), /先做/);
    assert.ok(payload, 'request payload captured');
    const context = JSON.parse(payload.messages.find(m => m.role === 'user').content);
    const ids = context.plans.map(p => p.id).sort();
    const openIds = seed.plans.filter(p => p.status === 'todo').map(p => p.id).sort();
    assert.deepEqual(ids.filter(id => openIds.includes(id)).sort(), openIds);
    assert.ok(!JSON.stringify(payload).includes('test-only'));

    const before = (await state(page)).plans.map(p => p.start);
    await clickAction(page, 'apply-preview');
    await page.waitForSelector('.sheet');
    const conflict = page.locator('#allow-conflicts');
    if (await conflict.count()) await conflict.check();
    await clickAction(page, 'confirm-apply');
    await waitSheetGone(page);
    await page.waitForTimeout(300);
    const applied = await state(page);
    assert.ok(applied.decisions[0].appliedAt);
    assert.notDeepEqual(applied.plans.map(p => p.start), before);
    await clickAction(page, 'undo-decision');
    await page.waitForTimeout(300);
    const undone = await state(page);
    assert.equal(undone.decisions[0].appliedAt, null);
    assert.deepEqual(undone.plans.map(p => p.start), before);
  });
});

await test('ai: saved decision remains browsable with no open plans', async () => {
  const seed = buildSeed({ provider: true, apiBaseUrl: base + '/mock/v1' });
  await withPage(seed, async page => {
    await page.goto(base + '/#/ai', { waitUntil: 'networkidle' });
    await clickAction(page, 'generate-ai');
    await page.waitForSelector('.dossier', { timeout: 15000 });
    await page.evaluate(() => {
      const key = 'maolingrixu.state.v1';
      const s = JSON.parse(localStorage.getItem(key));
      const now = Date.now();
      for (const p of s.plans) { p.status = 'done'; p.completedAt = now; }
      localStorage.setItem(key, JSON.stringify(s));
    });
    await page.reload({ waitUntil: 'networkidle' });
    await page.goto(base + '/#/ai', { waitUntil: 'networkidle' });
    await page.waitForSelector('.dossier');
    assert.equal(await page.locator('.ai-browse-note').count(), 1);
    assert.match(await page.locator('.ai-browse-note').innerText(), /没有待办/);
    assert.equal(await page.locator('[data-action="generate-ai"]').count(), 0);
    assert.equal(await page.locator('[data-action="copy-decision"]').count(), 1);
  });
});

await test('ai: only today-target unscheduled plans are sent', async () => {
  const today = '2027-01-04';
  const now = +new Date(today + 'T09:00:00');
  const seed = buildSeed({ withData: false, provider: true, apiBaseUrl: base + '/mock/v1' });
  const backlog = (id, title, aiPlanningDate) => ({
    id, title, note: '', date: null, start: null, durationMin: null,
    priority: 'medium', status: 'todo', repeat: 'none', repeatDays: [], repeatEndDate: null, lastDoneDate: null,
    aiPlanningDate, createdAt: now - 1000, updatedAt: now - 1000, completedAt: null
  });
  seed.plans = [
    backlog('pl_backlog_ai', '还没排期的事', today),
    backlog('pl_backlog_off', '未纳入的事', null)
  ];
  await withPage(seed, async page => {
    let payload = null;
    page.on('request', req => {
      if (req.url().includes('/chat/completions')) payload = req.postDataJSON();
    });
    await page.goto(base + '/#/ai', { waitUntil: 'networkidle' });
    assert.match(await page.locator('.ai-reading').innerText(), /另有 1 项无规划待办未纳入/);
    await clickAction(page, 'generate-ai');
    await page.waitForSelector('.dossier', { timeout: 15000 });
    assert.ok(payload, 'request payload captured');
    const context = JSON.parse(payload.messages.find(m => m.role === 'user').content);
    assert.deepEqual(context.plans.map(p => p.id), ['pl_backlog_ai']);
    assert.equal(JSON.stringify(payload).includes('未纳入的事'), false);
    assert.equal(context.plans[0].scheduled, false);
    assert.equal(context.plans[0].aiPlanningDate, today);

    await clickAction(page, 'apply-preview');
    await page.waitForSelector('.sheet');
    assert.match(await page.locator('.sheet .confirm-list').innerText(), /无规划/);
    await clickAction(page, 'confirm-apply');
    await waitSheetGone(page);
    let plan = (await state(page)).plans.find(p => p.id === 'pl_backlog_ai');
    assert.equal(plan.date, today);
    assert.ok(plan.start);
    assert.ok(plan.durationMin);
    assert.equal(plan.aiPlanningDate, null);
    assert.equal((await state(page)).plans.find(p => p.id === 'pl_backlog_off').date, null);
    await clickAction(page, 'undo-decision');
    await page.waitForTimeout(300);
    plan = (await state(page)).plans.find(p => p.id === 'pl_backlog_ai');
    assert.equal(plan.date, null);
    assert.equal(plan.aiPlanningDate, today);
  }, { clock: new Date(now) });
});

await test('ai: stale after edit hides apply', async () => {
  const seed = buildSeed({ provider: true, apiBaseUrl: base + '/mock/v1' });
  await withPage(seed, async page => {
    await page.goto(base + '/#/ai', { waitUntil: 'networkidle' });
    await clickAction(page, 'generate-ai');
    await page.waitForSelector('.dossier', { timeout: 15000 });
    await page.goto(base + '/#/plans', { waitUntil: 'networkidle' });
    await page.locator('.plan-row').first().locator('[data-action="open-plan"]').first().click();
    await page.waitForSelector('#plan-form');
    await page.fill('#plan-title', '改过之后');
    await page.locator('[form="plan-form"]').click();
    await waitSheetGone(page);
    await page.goto(base + '/#/ai', { waitUntil: 'networkidle' });
    await page.waitForSelector('.dossier');
    const text = await page.locator('.dossier').innerText();
    assert.match(text, /计划已变化|计划已变/);
    assert.equal(await page.locator('[data-action="apply-preview"]').count(), 0);
  });
});

await test('ai: 401 shows auth error, no history', async () => {
  const seed = buildSeed({ provider: true, apiBaseUrl: base + '/mock-401/v1' });
  await withPage(seed, async page => {
    await page.goto(base + '/#/ai', { waitUntil: 'networkidle' });
    await clickAction(page, 'generate-ai');
    await page.waitForSelector('.ai-error', { timeout: 15000 });
    assert.match(await page.locator('.ai-error').innerText(), /Key 无效|无权限/);
    assert.equal((await state(page)).decisions.length, 0);
  });
});

await test('ai: cancel slow request keeps history empty', async () => {
  const seed = buildSeed({ provider: true, apiBaseUrl: base + '/mock-slow/v1' });
  await withPage(seed, async page => {
    await page.goto(base + '/#/ai', { waitUntil: 'networkidle' });
    await clickAction(page, 'generate-ai');
    await page.waitForSelector('.ai-loading-card', { timeout: 5000 });
    await clickAction(page, 'cancel-ai');
    await page.waitForFunction(() => !document.querySelector('.ai-loading-card'), { timeout: 10000 });
    await page.waitForTimeout(2800);
    assert.equal((await state(page)).decisions.length, 0);
  });
});

await test('ai: conflict requires explicit confirmation', async () => {
  const seed = buildSeed({ provider: true, apiBaseUrl: base + '/mock-conflict/v1' });
  await withPage(seed, async page => {
    await page.goto(base + '/#/ai', { waitUntil: 'networkidle' });
    await clickAction(page, 'generate-ai');
    await page.waitForSelector('.dossier', { timeout: 15000 });
    await clickAction(page, 'apply-preview');
    await page.waitForSelector('.sheet');
    assert.ok(await page.locator('#allow-conflicts').count());
    await clickAction(page, 'confirm-apply');
    await page.waitForSelector('.sheet .form-error.show');
    assert.match(await page.locator('.sheet .form-error.show').innerText(), /冲突|核对/);
    await page.locator('#allow-conflicts').check();
    await clickAction(page, 'confirm-apply');
    await waitSheetGone(page);
    await page.waitForTimeout(250);
    assert.ok((await state(page)).decisions[0].appliedAt);
  });
});

await test('quick capture from the center nav', async () => {
  await withPage(buildSeed({ withData: false }), async page => {
    await page.locator('.nav-action').click();
    await page.waitForSelector('.sheet');
    assert.deepEqual(await page.locator('.capture-choices b').allTextContents(), ['安排任务', '记录日常', '设置小步', '写下备忘']);
    await page.locator('.sheet [data-action="new-plan"]').click();
    await page.waitForSelector('#plan-form');
    await page.fill('#plan-title', '导航快速记录');
    await page.locator('[form="plan-form"]').click();
    await waitSheetGone(page);
    assert.equal((await state(page)).plans.length, 1);
  });
});

await test('storage: corrupt data is not overwritten without confirmation', async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await testPage(context);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    try { localStorage.setItem('maolingrixu.state.v1', '{broken'); } catch (e) { /* noop */ }
  });
  await page.goto(base + '/#/today', { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-route]');
  assert.match(await page.locator('.banner.crit').innerText(), /本地数据无法读取/);
  assert.equal(await page.evaluate(() => localStorage.getItem('maolingrixu.state.v1')), '{broken');
  await clickAction(page, 'replace-storage');
  await page.waitForSelector('.sheet');
  await clickAction(page, 'confirm-replace');
  await page.waitForSelector('.sheet .form-error.show');
  assert.equal(await page.evaluate(() => localStorage.getItem('maolingrixu.state.v1')), '{broken');
  await page.locator('#confirm-replace').check();
  await clickAction(page, 'confirm-replace');
  await waitSheetGone(page);
  const raw = await page.evaluate(() => localStorage.getItem('maolingrixu.state.v1'));
  assert.doesNotThrow(() => JSON.parse(raw));
  assert.deepEqual(errors, []);
  await context.close();
});

await test('ai: unparseable content exposes a copyable raw response', async () => {
  const seed = buildSeed({ provider: true, apiBaseUrl: base + '/mock-parse/v1' });
  await withPage(seed, async page => {
    await page.goto(base + '/#/ai', { waitUntil: 'networkidle' });
    await clickAction(page, 'generate-ai');
    await page.waitForSelector('.ai-error', { timeout: 15000 });
    assert.match(await page.locator('.ai-error').innerText(), /无法解析/);
    await page.locator('.ai-error details summary').click();
    assert.match(await page.locator('.ai-error pre').innerText(), /not json/);
    assert.equal((await state(page)).decisions.length, 0);
  });
});

await test('responsive: no horizontal overflow at 360 and 390', async () => {
  for (const width of [360, 390]) {
    await withPage(buildSeed({ provider: true }), async page => {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      assert.equal(overflow, false, 'overflow at ' + width);
    }, { width, height: 800 });
  }
});

const sheetTestClock = () => { const d = new Date(); d.setMinutes(0, 0, 0); return d; };

await test('sheet: cancel or Esc keeps the main page DOM untouched', async () => {
  await withPage(buildSeed({ withData: true }), async page => {
    await page.locator('.nav-item', { hasText: '计划' }).click();
    await page.waitForSelector('[data-route="plans"]');
    await page.evaluate(() => {
      document.querySelector('main').dataset.probe = 'keep';
      window.__appChildren = document.getElementById('app').children.length;
    });
    await clickAction(page, 'new-plan');
    await page.waitForSelector('#plan-form');
    await page.locator('.sheet-close').first().click();
    await waitSheetGone(page);
    assert.equal(await page.evaluate(() => document.querySelector('main')?.dataset.probe || ''), 'keep', '取消后主页面不应被重建');
    await clickAction(page, 'new-plan');
    await page.waitForSelector('#plan-form');
    await page.keyboard.press('Escape');
    await waitSheetGone(page);
    assert.equal(await page.evaluate(() => document.querySelector('main')?.dataset.probe || ''), 'keep', 'Esc 取消后主页面不应被重建');
    const after = await page.evaluate(() => ({
      children: document.getElementById('app').children.length,
      saved: window.__appChildren
    }));
    assert.equal(after.children, after.saved, '主页面子节点数量保持不变');
  }, { clock: sheetTestClock() });
});

await test('sheet: saving a plan refreshes the main page and shows the record', async () => {
  await withPage(buildSeed({ withData: false }), async page => {
    await page.locator('.nav-item', { hasText: '计划' }).click();
    await page.waitForSelector('[data-route="plans"]');
    // 主内容在复用的 <main> 内部替换，所以用 main 子节点是否被重写判断是否刷新。
    await page.evaluate(() => {
      window.__mainRefreshed = 0;
      new MutationObserver(records => {
        for (const record of records) if (record.addedNodes.length || record.removedNodes.length) window.__mainRefreshed++;
      }).observe(document.querySelector('main'), { childList: true });
    });
    await clickAction(page, 'new-plan');
    await page.waitForSelector('#plan-form');
    await page.fill('#plan-title', '抽屉刷新验证');
    await page.locator('[form="plan-form"]').click();
    await waitSheetGone(page);
    await page.waitForFunction(() => document.querySelector('main')?.innerText.includes('抽屉刷新验证'));
    assert.equal(await page.evaluate(() => window.__mainRefreshed), 1, '提交成功应刷新主页面一次');
    assert.equal((await state(page)).plans.length, 1);
  }, { clock: sheetTestClock() });
});

await test('sheet: 20 rapid open/close cycles keep one overlay and no node growth', async () => {
  await withPage(buildSeed({ withData: true }), async page => {
    await page.locator('.nav-item', { hasText: '计划' }).click();
    await page.waitForSelector('[data-route="plans"]');
    const baseline = await page.evaluate(() => ({
      appChildren: document.getElementById('app').children.length,
      nodes: document.getElementsByTagName('*').length
    }));
    for (let i = 0; i < 20; i++) {
      await clickAction(page, 'new-plan');
      await page.waitForSelector('#plan-form');
      await page.locator('.sheet-close').first().click();
      await waitSheetGone(page);
    }
    const after = await page.evaluate(() => ({
      appChildren: document.getElementById('app').children.length,
      nodes: document.getElementsByTagName('*').length,
      sheets: document.querySelectorAll('.sheet').length
    }));
    assert.equal(after.sheets, 0, '不应残留浮层');
    assert.equal(after.appChildren, baseline.appChildren, '主页面子节点数量不应增长');
    assert.ok(after.nodes <= baseline.nodes + 40, '节点总数不应持续增长：' + baseline.nodes + ' → ' + after.nodes);
  }, { clock: sheetTestClock() });
});

await test('sheet: course tab switch keeps the sheet shell', async () => {
  await withPage(buildSeed({ withData: false, timetable: true }), async page => {
    await page.goto(base + '/#/settings', { waitUntil: 'networkidle' });
    await clickAction(page, 'open-courses');
    await page.waitForSelector('.sheet');
    await page.evaluate(() => { document.querySelector('.sheet-layer').dataset.probe = 'shell'; });
    await page.getByRole('tab', { name: '手动添加' }).click();
    await page.waitForTimeout(80);
    assert.equal(await page.evaluate(() => document.querySelector('.sheet-layer')?.dataset.probe || ''), 'shell', '子页切换不应重建外壳');
    assert.equal(await page.locator('.sheet').count(), 1, '只应有一个浮层');
  }, { clock: sheetTestClock() });
});

await test('sheet: saving a plan replaces the main page exactly once', async () => {
  await withPage(buildSeed({ withData: false }), async page => {
    await page.locator('.nav-item', { hasText: '计划' }).click();
    await page.waitForSelector('[data-route="plans"]');
    const count = await page.evaluate(() => {
      // 外壳与 <main> 节点复用，内容在 main 内部替换；这里统计内容被重写几次。
      window.__replaced = 0;
      new MutationObserver(records => {
        for (const record of records) if (record.addedNodes.length || record.removedNodes.length) window.__replaced++;
      }).observe(document.querySelector('main'), { childList: true });
    });
    await clickAction(page, 'new-plan');
    await page.waitForSelector('#plan-form');
    await page.fill('#plan-title', '只刷新一次');
    await page.locator('[form="plan-form"]').click();
    await waitSheetGone(page);
    await page.waitForFunction(() => document.querySelector('main')?.innerText.includes('只刷新一次'));
    await page.waitForTimeout(120);
    const replaced = await page.evaluate(() => window.__replaced);
    assert.equal(replaced, 1, '保存后主内容应只刷新一次，实际 ' + replaced);
  }, { clock: sheetTestClock() });
});

await test('sheet: saving a memo replaces the main page exactly once', async () => {
  await withPage(buildSeed({ withData: false }), async page => {
    await page.locator('.nav-item', { hasText: '备忘' }).click();
    await page.waitForSelector('[data-route="memos"]');
    await page.evaluate(() => {
      // 外壳与 <main> 节点复用，内容在 main 内部替换；这里统计内容被重写几次。
      window.__replaced = 0;
      new MutationObserver(records => {
        for (const record of records) if (record.addedNodes.length || record.removedNodes.length) window.__replaced++;
      }).observe(document.querySelector('main'), { childList: true });
    });
    await clickAction(page, 'new-memo');
    await page.waitForSelector('#memo-form');
    await page.fill('#memo-body', '只刷新一次的备忘');
    await page.locator('[form="memo-form"]').click();
    await waitSheetGone(page);
    await page.waitForFunction(() => document.querySelector('main')?.innerText.includes('只刷新一次的备忘'));
    await page.waitForTimeout(120);
    assert.equal(await page.evaluate(() => window.__replaced), 1, '备忘保存也应只刷新一次');
  }, { clock: sheetTestClock() });
});

await test('sheet: cancel replaces the main page zero times', async () => {
  await withPage(buildSeed({ withData: true }), async page => {
    await page.locator('.nav-item', { hasText: '计划' }).click();
    await page.waitForSelector('[data-route="plans"]');
    await page.evaluate(() => {
      // 外壳与 <main> 节点复用，内容在 main 内部替换；这里统计内容被重写几次。
      window.__replaced = 0;
      new MutationObserver(records => {
        for (const record of records) if (record.addedNodes.length || record.removedNodes.length) window.__replaced++;
      }).observe(document.querySelector('main'), { childList: true });
    });
    await clickAction(page, 'new-plan');
    await page.waitForSelector('#plan-form');
    await page.locator('.sheet-close').first().click();
    await waitSheetGone(page);
    await page.waitForTimeout(120);
    assert.equal(await page.evaluate(() => window.__replaced), 0, '取消不应重建主页面');
  }, { clock: sheetTestClock() });
});

await test('sheet: reused shell keeps aria-label in sync with visible title', async () => {
  await withPage(buildSeed({ withData: true }), async page => {
    // 在今日页快速记录才会先弹「记一件」，再切到计划：外壳被复用，语义属性必须同步
    await page.waitForSelector('[data-route="today"]');
    await page.locator('.bottom-nav [data-action="capture"]').click();
    await page.waitForSelector('.sheet-choice');
    await clickAction(page, 'new-plan');
    await page.waitForSelector('#plan-form');
    const state = await page.evaluate(() => {
      const sheet = document.querySelector('.sheet');
      return { label: sheet.getAttribute('aria-label'), title: sheet.querySelector('.sheet-head h2')?.textContent || '' };
    });
    assert.equal(state.label, state.title, 'aria-label 应与可见标题一致（' + state.label + ' vs ' + state.title + '）');
    assert.equal(state.label, '新建计划');
  }, { clock: sheetTestClock() });
});

await test('sheet: adding a course resets the submitted draft', async () => {
  await withPage(buildSeed({ withData: false, timetable: true }), async page => {
    await page.goto(base + '/#/settings', { waitUntil: 'networkidle' });
    await page.evaluate(() => { localStorage.setItem('maolingrixu.e2e.seeded', '1'); });
    // 设置学期后打开课表手动作业
    await page.evaluate(() => {
      const raw = JSON.parse(localStorage.getItem('maolingrixu.state.v1'));
      raw.term = { startDate: '2026-08-31', totalWeeks: 20 };
      localStorage.setItem('maolingrixu.state.v1', JSON.stringify(raw));
    });
    await page.reload({ waitUntil: 'networkidle' });
    await clickAction(page, 'open-courses');
    await page.waitForSelector('.sheet');
    await page.locator('[data-action="course-view"][data-value="manual"]').click();
    await page.waitForSelector('#manual-course-title');
    await page.evaluate(() => {
      // 外壳与 <main> 节点复用，内容在 main 内部替换；这里统计内容被重写几次。
      window.__replaced = 0;
      new MutationObserver(records => {
        for (const record of records) if (record.addedNodes.length || record.removedNodes.length) window.__replaced++;
      }).observe(document.querySelector('main'), { childList: true });
    });
    await page.fill('#manual-course-title', '合成课程甲');
    await clickAction(page, 'add-course');
    await page.waitForFunction(() => !document.querySelector('.toast'));
    await page.waitForTimeout(120);
    const value = await page.evaluate(() => document.getElementById('manual-course-title')?.value ?? '(missing)');
    assert.equal(value, '', '提交成功后标题应清空，实际残留：' + value);
    assert.equal(await page.evaluate(() => window.__replaced), 1, '课程保存后主内容应只刷新一次');
    const courses = (await state(page)).courses.length;
    assert.ok(courses >= 1, '课程应已写入');
  }, { clock: sheetTestClock() });
});


await test('large lists: reveal rows and search unloaded memos', async () => {
  const seed = buildSeed({ withData: true });
  seed.plans = Array.from({ length: 75 }, (_, i) => ({ ...seed.plans[0], id: 'pl_large_' + i, title: '批量计划 ' + i }));
  seed.memos = Array.from({ length: 75 }, (_, i) => ({ ...seed.memos[0], id: 'me_large_' + i, body: i === 74 ? '独特末尾词' : '批量备忘 ' + i, pinned: false, updatedAt: Date.now() - i }));
  await withPage(seed, async page => {
    await page.locator('.nav-item', { hasText: '计划' }).click();
    assert.equal(await page.locator('.plan-row').count(), 50);
    await page.locator('[data-action="more-rows"]').first().click();
    assert.equal(await page.locator('.plan-row').count(), 75);
    assert.equal(await page.locator('.plan-group').first().evaluate(el => getComputedStyle(el).animationName), 'none');
    await page.locator('.plan-row').last().locator('[data-action="toggle-plan"]').click();
    await confirmPlanIfAsked(page);
    assert.equal((await state(page)).plans.filter(p => p.status === 'done').length, 1);
    await page.locator('.nav-item', { hasText: '备忘' }).click();
    assert.equal(await page.locator('.memo-card').count(), 50);
    await page.locator('#memo-search').fill('独特末尾词');
    assert.equal(await page.locator('.memo-card').count(), 1);
    await page.locator('#memo-search').fill('');
    assert.equal(await page.locator('.memo-card').count(), 50);
    await page.locator('[data-action="more-rows"]').click();
    assert.equal(await page.locator('.memo-card').count(), 75);
    assert.equal(await page.locator('.memo-card').last().evaluate(el => getComputedStyle(el).animationName), 'none');
    await page.locator('.memo-card').last().locator('[data-action="open-memo"]').click();
    await page.waitForSelector('#memo-form');
    await page.locator('.sheet-close').first().click();
    await waitSheetGone(page);
    const input = page.locator('#memo-search');
    await input.fill('独特末尾词');
    assert.equal(await page.locator('.memo-card').count(), 1);
    assert.equal(await page.locator('.memo-card').first().evaluate(el => getComputedStyle(el).animationName), 'none');
    assert.equal(await input.evaluate(el => document.activeElement === el && el.selectionStart === el.value.length), true);
    await input.fill('');
    assert.equal(await page.locator('.memo-card').count(), 50);
  });
});

await test('plans: search full dataset, preserve filters and input, clear', async () => {
  const seed = buildSeed({ withData: true });
  seed.plans = Array.from({ length: 75 }, (_, i) => ({ ...seed.plans[0], id: 'pl_search_' + i, title: 'Synthetic ' + i, note: i === 74 ? 'Hidden NEEdle remark' : '', status: 'todo' }));
  await withPage(seed, async page => {
    await page.locator('.nav-item', { hasText: '计划' }).click();
    assert.equal(await page.locator('.plan-row').count(), 50);
    const input = page.locator('#plan-search');
    await input.evaluate(el => { window.__searchInput = el; });
    await input.fill('  needle  ');
    assert.equal(await page.locator('.plan-row').count(), 1);
    assert.match(await page.locator('[data-plan-count]').innerText(), /1 项/);
    assert.equal(await page.locator('.plan-group').first().evaluate(el => getComputedStyle(el).animationName), 'none');
    assert.equal(await input.evaluate(el => el === window.__searchInput && document.activeElement === el && el.selectionStart === el.value.length), true);
    await page.locator('[data-action="set-plan-filter"][data-value="todo"]').click();
    await page.locator('.plan-row [data-action="open-plan"]').first().click();
    await page.fill('#plan-title', 'Edited Synthetic');
    await page.locator('[form="plan-form"]').click();
    await waitSheetGone(page);
    assert.equal(await page.locator('#plan-search').inputValue(), '  needle  ');
    assert.equal(await page.locator('[data-value="todo"][aria-selected="true"]').count(), 1);
    await page.locator('.plan-row [data-action="toggle-plan"]').click();
    await confirmPlanIfAsked(page);
    assert.equal(await page.locator('.plan-row').count(), 0);
    await page.locator('[data-action="set-plan-filter"][data-value="done"]').click();
    assert.equal(await page.locator('.plan-row').count(), 1);
    assert.match(await page.locator('.plan-row').innerText(), /Edited Synthetic/);
    await page.locator('.head-actions [data-action="new-plan"]').click();
    await page.fill('#plan-title', 'New visible plan');
    await page.locator('[form="plan-form"]').click();
    await waitSheetGone(page);
    assert.equal(await page.locator('#plan-search').inputValue(), '');
    assert.equal(await page.locator('[data-value="all"][aria-selected="true"]').count(), 1);
    assert.match(await page.locator('#plan-results').innerText(), /New visible plan/);
    await page.locator('[data-action="set-plan-filter"][data-value="all"]').click();
    await page.locator('#plan-search').fill('no-such-plan');
    assert.match(await page.locator('#plan-results').innerText(), /没有找到/);
    await page.locator('[data-action="clear-plan-search"]').click();
    assert.equal(await page.locator('#plan-search').inputValue(), '');
    assert.equal(await page.locator('.plan-row').count(), 51); // 50 todo plus 1 done
  });
});

await test('settings: version matches package metadata', async () => {
  const { readFile } = await import('node:fs/promises');
  const { version } = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
  await withPage(buildSeed({ withData: false }), async page => {
    await page.goto(base + '/#/settings');
    assert.match(await page.locator('.settings-version').innerText(), new RegExp(version.replaceAll('.', '\\.')));
  });
});

await test('backup file: downloaded bytes, reimport after clear and undo', async () => {
  const seed = buildSeed({ provider: true, theme: 'dark' });
  await withPage(seed, async page => {
    const before = await state(page);
    await clickAction(page, 'export-data');
    const [download] = await Promise.all([page.waitForEvent('download'), clickAction(page, 'save-backup')]);
    assert.match(download.suggestedFilename(), /^MaolingRixu-mobile-\d{4}-\d{2}-\d{2}-\d{6}\.json$/);
    const buffers = [];
    for await (const chunk of await download.createReadStream()) buffers.push(chunk);
    const json = Buffer.concat(buffers).toString('utf8');
    assert.equal(json, await page.locator('#export-json').inputValue());
    assert.ok(!json.includes('test-only') && !json.includes(seed.settings.apiBaseUrl));
    assert.equal(JSON.parse(json).platform, 'maoling-rixu/mobile');
    await page.locator('.sheet-close').click();
    await clickAction(page, 'clear-data');
    await clickAction(page, 'confirm-clear');
    await waitSheetGone(page);
    const cleared = await state(page);
    assert.equal(cleared.plans.length, 0);
    await clickAction(page, 'import-data');
    await page.locator('#backup-file').setInputFiles({
      name: download.suggestedFilename(), mimeType: 'application/json',
      buffer: Buffer.from(json.replace(/\n/g, '\r\n'))
    });
    await page.waitForSelector('.import-preview');
    assert.ok((await page.locator('.import-preview').innerText()).includes(before.plans.length + ' 项计划'));
    assert.deepEqual(await state(page), cleared);
    await clickAction(page, 'confirm-import');
    await waitSheetGone(page);
    assert.deepEqual((await state(page)).plans, validateState(before).plans);
    assert.deepEqual((await state(page)).settings, validateState(before).settings);
    await page.locator('.toast-undo').click();
    assert.deepEqual(await state(page), cleared);
    await download.delete();
  }, { route: 'settings' });
});

await test('backup file: preview, validation, confirm and undo preserve settings', async () => {
  const seed = buildSeed({ provider: true, theme: 'dark', timetable: true });
  await withPage(seed, async page => {
    await page.goto(base + '/#/settings');
    await clickAction(page, 'export-data');
    const backup = JSON.parse(await page.locator('#export-json').inputValue());
    await page.locator('.sheet-close').click();
    backup.plans = []; backup.memos = []; backup.settings = { ...backup.settings, apiKey: 'foreign', theme: 'light', timetableEnabled: false };
    const before = await state(page);
    await clickAction(page, 'import-data');
    const upload = (name, value) => page.locator('#backup-file').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(value) });
    await upload('valid.json', JSON.stringify(backup));
    await page.waitForSelector('.import-preview');
    assert.match(await page.locator('.sheet [role="status"]').innerText(), /已读取文件：valid.json/);
    await page.locator('#import-json').fill('changed');
    assert.match(await page.locator('.sheet [role="status"]').innerText(), /检查 JSON/);
    await upload('valid.json', JSON.stringify(backup));
    await page.waitForSelector('.import-preview');
    assert.deepEqual(await state(page), before);
    await upload('bad.json', '{bad');
    await page.waitForSelector('.form-error.show');
    assert.equal(await page.locator('.import-preview').count(), 0);
    assert.equal(await page.locator('[data-action="confirm-import"]').isDisabled(), true);
    await upload('large.json', 'x'.repeat(5000001));
    await page.waitForSelector('.form-error.show');
    assert.match(await page.locator('.form-error.show').innerText(), /5 MB/);
    assert.equal(await page.locator('[data-action="confirm-import"]').isDisabled(), true);
    await upload('valid.json', JSON.stringify(backup));
    await page.waitForSelector('.import-preview');
    await clickAction(page, 'confirm-import');
    await waitSheetGone(page);
    const imported = await state(page);
    assert.equal(imported.plans.length, 0); assert.equal(imported.memos.length, 0);
    assert.deepEqual(imported.settings, before.settings);
    await page.locator('.toast-undo').click();
    const undone = await state(page);
    assert.deepEqual(validateState(undone), validateState(before));
    assert.deepEqual(undone.settings, before.settings);
  });
});

await test('backup file: stale asynchronous reads cannot replace a newer draft', async () => {
  await withPage(buildSeed(), async page => {
    await page.goto(base + '/#/settings');
    await clickAction(page, 'export-data');
    const backup = await page.locator('#export-json').inputValue();
    await page.locator('.sheet-close').click();
    await page.evaluate(() => { const original = Blob.prototype.arrayBuffer; Blob.prototype.arrayBuffer = function() { return this.name === 'slow.json' ? new Promise(resolve => setTimeout(() => resolve(original.call(this)), 700)) : original.call(this); }; });
    const upload = (name, value) => page.locator('#backup-file').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(value) });
    await clickAction(page, 'import-data');
    await upload('slow.json', backup);
    await page.locator('.sheet-close').click();
    await clickAction(page, 'import-data');
    await page.locator('#import-json').fill('new draft');
    await page.waitForTimeout(900);
    assert.equal(await page.locator('#import-json').inputValue(), 'new draft');
    await upload('slow.json', backup);
    await upload('invalid.json', '{invalid');
    await page.waitForTimeout(900);
    assert.equal(await page.locator('#import-json').inputValue(), '{invalid');
    assert.equal(await page.locator('[data-action="confirm-import"]').isDisabled(), true);
  });
});

await test('dialog: keyboard focus stays inside and skips hidden controls', async () => {
  await withPage(buildSeed({ withData: false }), async page => {
    await page.locator('.nav-item', { hasText: '计划' }).click();
    await page.locator('.head-actions [data-action="new-plan"]').click();
    const inside = () => page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'));
    await page.keyboard.press('Shift+Tab');
    assert.equal(await inside(), true);
    await page.locator('button[data-plan-type="backlog"]').click();
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press('Tab');
      assert.equal(await inside(), true);
      assert.equal(await page.evaluate(() => !!document.activeElement?.getClientRects().length), true);
    }
    await page.evaluate(() => document.querySelector('.nav-item').focus());
    assert.equal(await inside(), true);
    await page.keyboard.press('Escape'); await waitSheetGone(page);
    assert.equal(await page.locator('.head-actions [data-action="new-plan"]').evaluate(el => document.activeElement === el), true);
    await page.locator('.head-actions [data-action="new-plan"]').click();
    await page.locator('.sheet-close').click(); await waitSheetGone(page);
    assert.equal(await page.locator('.head-actions [data-action="new-plan"]').evaluate(el => document.activeElement === el), true);
    await page.locator('.nav-item', { hasText: '备忘' }).click();
    assert.equal(await page.locator('main[data-route="memos"]').count(), 1);
  });
});

await test('storage recovery: import and clear remain retryable after write failure', async () => {
  await withPage(buildSeed(), async page => {
    await page.goto(base + '/#/settings');
    await clickAction(page, 'export-data');
    const backup = JSON.parse(await page.locator('#export-json').inputValue());
    await page.locator('.sheet-close').click();
    backup.plans = []; backup.memos = [];
    const before = await state(page);
    await page.evaluate(() => { const original = Storage.prototype.setItem; window.__storageOriginal = original; Storage.prototype.setItem = function(k, v) { if (k === 'maolingrixu.state.v1' && window.__failStorage) throw new Error('injected write failure'); return original.call(this, k, v); }; });
    await clickAction(page, 'import-data');
    await page.locator('#backup-file').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
    await page.waitForSelector('.import-preview');
    await page.evaluate(() => { window.__failStorage = true; });
    await clickAction(page, 'confirm-import');
    await page.waitForSelector('.sheet .form-error.show');
    assert.deepEqual(await state(page), before);
    assert.equal(await page.locator('.import-preview').count(), 1);
    await page.evaluate(() => { window.__failStorage = false; });
    await clickAction(page, 'confirm-import'); await waitSheetGone(page);
    assert.equal((await state(page)).plans.length, 0);
    await page.locator('.toast-undo').click();
    const restored = await state(page);
    assert.deepEqual(validateState(restored), validateState(before));
    await clickAction(page, 'clear-data');
    await page.evaluate(() => { window.__failStorage = true; });
    await clickAction(page, 'confirm-clear');
    await page.waitForSelector('.sheet .form-error.show');
    assert.deepEqual(await state(page), restored);
    await page.evaluate(() => { window.__failStorage = false; });
    await clickAction(page, 'confirm-clear'); await waitSheetGone(page);
    assert.equal((await state(page)).plans.length, 0);
  });
});

await test('storage recovery: failed undo persists until retry or dismissal', async () => {
  await withPage(buildSeed(), async page => {
    await page.goto(base + '/#/settings');
    const before = await state(page);
    await page.evaluate(() => { const original = Storage.prototype.setItem; Storage.prototype.setItem = function(k, v) { if (k === 'maolingrixu.state.v1' && window.__failStorage) throw new Error('injected write failure'); return original.call(this, k, v); }; });
    await clickAction(page, 'clear-data'); await clickAction(page, 'confirm-clear'); await waitSheetGone(page);
    const cleared = await state(page);
    await page.evaluate(() => { window.__failStorage = true; });
    await page.locator('.toast-undo').click();
    assert.match(await page.locator('.toast-undo').innerText(), /重试撤回/);
    assert.equal(await page.locator('.toast').evaluate(el => getComputedStyle(el).color), 'rgb(255, 255, 255)');
    assert.equal(await page.locator('.toast-dismiss').evaluate(el => getComputedStyle(el).color), 'rgb(255, 255, 255)');
    assert.deepEqual(await state(page), cleared);
    await page.waitForTimeout(6200);
    assert.equal(await page.locator('.toast-undo').isVisible(), true);
    await page.evaluate(() => { window.__failStorage = false; });
    await page.locator('.toast-undo').click();
    assert.deepEqual(validateState(await state(page)), validateState(before));
    await clickAction(page, 'clear-data'); await clickAction(page, 'confirm-clear'); await waitSheetGone(page);
    await page.evaluate(() => { window.__failStorage = true; });
    await page.locator('.toast-undo').click();
    await page.locator('.toast-dismiss').click();
    assert.equal(await page.locator('.toast').count(), 0);
  });
});

await test('storage: recover corrupt data from backup with explicit consent and retry', async () => {
  await withPage(buildSeed({ provider: true }), async page => {
    await page.goto(base + '/#/settings');
    await clickAction(page, 'export-data');
    const backup = JSON.parse(await page.locator('#export-json').inputValue());
    await page.locator('.sheet-close').click();
    backup.settings.apiKey = 'foreign-key'; backup.settings.apiBaseUrl = 'https://foreign.example';
    await page.evaluate(() => localStorage.setItem('maolingrixu.state.v1', '{broken-recovery'));
    await page.reload();
    await page.waitForSelector('.banner.crit');
    const raw = () => page.evaluate(() => localStorage.getItem('maolingrixu.state.v1'));
    assert.equal(await raw(), '{broken-recovery');
    await page.locator('.banner [data-action="import-data"]').click();
    await page.locator('#import-json').fill('{invalid');
    await clickAction(page, 'check-import');
    await page.waitForSelector('.sheet .form-error.show');
    assert.equal(await page.locator('[data-action="confirm-import"]').isDisabled(), true);
    assert.equal(await raw(), '{broken-recovery');
    await page.locator('.sheet-close').click();
    assert.equal(await raw(), '{broken-recovery');
    await page.locator('.banner [data-action="import-data"]').click();
    await page.locator('#backup-file').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
    await page.waitForSelector('.import-preview');
    assert.equal(await page.locator('[data-action="confirm-import"]').isDisabled(), true);
    await page.locator('#confirm-recover-import').check();
    assert.equal(await raw(), '{broken-recovery');
    await page.evaluate(() => { const original = Storage.prototype.setItem; Storage.prototype.setItem = function(k, v) { if (k === 'maolingrixu.state.v1' && window.__failRecovery) throw Error('injected'); return original.call(this, k, v); }; window.__failRecovery = true; });
    await clickAction(page, 'confirm-import');
    await page.waitForSelector('.sheet .form-error.show');
    assert.equal(await raw(), '{broken-recovery');
    assert.equal(await page.locator('#confirm-recover-import').isChecked(), true);
    assert.equal(await page.locator('.import-preview').count(), 1);
    await page.evaluate(() => { window.__failRecovery = false; });
    await clickAction(page, 'confirm-import'); await waitSheetGone(page);
    assert.equal(await page.locator('.banner.crit').count(), 0);
    assert.equal(await page.locator('.toast-undo').count(), 0);
    const recovered = await state(page);
    assert.equal(recovered.plans.length, backup.plans.length);
    assert.notEqual(recovered.settings.apiKey, 'foreign-key');
    assert.notEqual(recovered.settings.apiBaseUrl, 'https://foreign.example');
    await page.reload();
    assert.equal((await state(page)).plans.length, backup.plans.length);
    await page.locator('.nav-item', { hasText: '计划' }).click();
    assert.match(await page.locator('main').innerText(), /写课程报告提纲/);
  });
});

await test('corrupt recovery: clipboard fallback keeps focus and cleans temporary input', async () => {
  await withPage(buildSeed(), async page => {
    await page.evaluate(() => localStorage.setItem('maolingrixu.state.v1', '{broken-copy'));
    await page.reload();
    await page.locator('.banner [data-action="import-data"]').click();
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(Error('denied')) }, configurable: true });
      document.execCommand = function() {
        const active = document.activeElement;
        window.__copyProbe = { value: active.value, inDialog: !!active.closest('[role="dialog"]'), start: active.selectionStart, end: active.selectionEnd };
        if (window.__copyMode === 'throw') throw Error('copy failed');
        return window.__copyMode !== 'false';
      };
    });
    const button = page.locator('.sheet [data-action="copy-raw"]');
    for (const mode of ['success', 'false', 'throw']) {
      await page.evaluate(value => { window.__copyMode = value; }, mode);
      await button.click();
      await page.waitForSelector('.toast');
      const probe = await page.evaluate(() => window.__copyProbe);
      assert.deepEqual(probe, { value: '{broken-copy', inDialog: true, start: 0, end: 12 });
      assert.match(await page.locator('.toast').innerText(), mode === 'success' ? /已复制/ : /复制失败/);
      assert.equal(await button.evaluate(el => document.activeElement === el), true);
      assert.equal(await page.locator('.sheet textarea').count(), 1);
    }
  });
});

await test('new drafts: preserve, clear, submit and keep inputs stable', async () => {
  await withPage(buildSeed({ withData: false }), async page => {
    await page.locator('.nav-item', { hasText: '计划' }).click();
    await clickAction(page, 'new-plan');
    await page.evaluate(() => { window.__draftNodes = [document.querySelector('main'), document.querySelector('.sheet-body'), document.querySelector('#plan-title')]; });
    await page.fill('#plan-title', '草稿计划'); await page.fill('#plan-note', '保留备注');
    await page.locator('button[data-plan-type="ai"]').click();
    await page.waitForTimeout(550);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('maolingrixu.draft.plan.v1')).values.title), '草稿计划');
    assert.equal(await page.evaluate(() => window.__draftNodes.every((x,i) => x === [document.querySelector('main'), document.querySelector('.sheet-body'), document.querySelector('#plan-title')][i])), true);
    await page.keyboard.press('Escape'); await clickAction(page, 'new-plan');
    assert.equal(await page.locator('#plan-title').inputValue(), '草稿计划');
    assert.equal(await page.locator('#plan-ai-today').isChecked(), true);
    await page.reload(); await clickAction(page, 'new-plan');
    assert.equal(await page.locator('#plan-note').inputValue(), '保留备注');
    await page.locator('[form="plan-form"]').click(); await waitSheetGone(page);
    assert.equal(await page.evaluate(() => localStorage.getItem('maolingrixu.draft.plan.v1')), null);
    await clickAction(page, 'new-plan'); assert.equal(await page.locator('#plan-title').inputValue(), '');
    await page.locator('.sheet-close').click();
    await page.locator('.nav-item', { hasText: '备忘' }).click(); await clickAction(page, 'new-memo');
    await page.fill('#memo-body', '本机备忘草稿'); await page.check('#memo-form [name="pinned"]');
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('maolingrixu.draft.memo.v1')).values.body), '本机备忘草稿');
    await page.reload(); await clickAction(page, 'new-memo');
    assert.equal(await page.locator('#memo-body').inputValue(), '本机备忘草稿');
    assert.equal(await page.locator('#memo-form [name="pinned"]').isChecked(), true);
    await clickAction(page, 'clear-new-draft'); assert.equal(await page.locator('#memo-body').inputValue(), '');
    assert.equal((await state(page)).plans.length, 1);
  });
});

await test('new drafts: preserve corrupt raw and report storage failures', async () => {
  await withPage(buildSeed({ withData: false }), async page => {
    await page.evaluate(() => localStorage.setItem('maolingrixu.draft.memo.v1', '{broken'));
    await page.locator('.nav-item', { hasText: '备忘' }).click(); await clickAction(page, 'new-memo');
    await page.fill('#memo-body', '当前输入'); await page.waitForTimeout(550);
    assert.equal(await page.evaluate(() => localStorage.getItem('maolingrixu.draft.memo.v1')), '{broken');
    assert.match(await page.locator('[data-new-draft-status]').innerText(), /原文已保留/);
    await clickAction(page, 'clear-new-draft');
    await page.evaluate(() => { const original = Storage.prototype.setItem; Storage.prototype.setItem = function(k,v) { if (k === 'maolingrixu.draft.memo.v1') throw Error('injected'); return original.call(this,k,v); }; });
    await page.fill('#memo-body', '失败时保留'); await page.waitForTimeout(550);
    assert.match(await page.locator('[data-new-draft-status]').innerText(), /未能保存/);
    assert.equal(await page.locator('#memo-body').inputValue(), '失败时保留');
  });
});

await test('new drafts: edit isolation and failed main save retains draft until retry', async () => {
  await withPage(buildSeed(), async page => {
    await page.locator('.nav-item', { hasText: '计划' }).click(); await clickAction(page, 'new-plan');
    await page.fill('#plan-title', '待重试草稿'); await page.waitForTimeout(550); await page.locator('.sheet-close').click();
    const draft = await page.evaluate(() => localStorage.getItem('maolingrixu.draft.plan.v1'));
    await page.locator('.plan-row [data-action="open-plan"]').first().click();
    assert.equal(await page.locator('[data-action="clear-new-draft"]').count(), 0);
    await page.fill('#plan-title', '编辑不覆盖草稿'); await page.locator('.sheet-close').click();
    assert.equal(await page.evaluate(() => localStorage.getItem('maolingrixu.draft.plan.v1')), draft);
    await page.evaluate(() => { const original = Storage.prototype.setItem; Storage.prototype.setItem = function(k,v) { if (k === 'maolingrixu.state.v1' && window.__failMain) throw Error('injected'); return original.call(this,k,v); }; window.__failMain = true; });
    await clickAction(page, 'new-plan'); await page.locator('[form="plan-form"]').click(); await page.waitForSelector('.form-error.show');
    await page.locator('.sheet-close').click();
    assert.ok(await page.evaluate(() => localStorage.getItem('maolingrixu.draft.plan.v1')));
    await page.evaluate(() => { window.__failMain = false; });
    await clickAction(page, 'retry-save');
    assert.equal(await page.evaluate(() => localStorage.getItem('maolingrixu.draft.plan.v1')), null);
  });
});

await test('new drafts: remove failure leaves current input intact', async () => {
  await withPage(buildSeed({ withData: false }), async page => {
    await page.locator('.nav-item', { hasText: '备忘' }).click(); await clickAction(page, 'new-memo');
    await page.fill('#memo-body', '保留的草稿'); await page.waitForTimeout(550);
    await page.evaluate(() => { const original = Storage.prototype.removeItem; Storage.prototype.removeItem = function(k) { if (k === 'maolingrixu.draft.memo.v1') throw Error('injected'); return original.call(this,k); }; });
    await clickAction(page, 'clear-new-draft');
    assert.match(await page.locator('[data-new-draft-status]').innerText(), /未能清空/);
    assert.equal(await page.locator('#memo-body').inputValue(), '保留的草稿');
  });
});

await test('new drafts: repeat schedule and selection survive autosave', async () => {
  await withPage(buildSeed({ withData: false }), async page => {
    await page.locator('.nav-item', { hasText: '计划' }).click(); await clickAction(page, 'new-plan');
    await page.fill('#plan-title', '每周草稿'); await page.check('#plan-longterm');
    await page.locator('[data-repeat-mode="weekly"]').click(); await page.locator('[data-repeat-day="1"]').click();
    await page.fill('#plan-repeat-end', day(30)); await page.fill('#plan-note', '光标位置测试');
    await page.locator('#plan-note').evaluate(el => { el.focus(); el.setSelectionRange(2,4); window.__draftNote = el; });
    await page.waitForTimeout(550);
    assert.equal(await page.locator('#plan-note').evaluate(el => el === window.__draftNote && document.activeElement === el && el.selectionStart === 2 && el.selectionEnd === 4), true);
    await page.locator('.sheet-close').click(); await page.reload(); await clickAction(page, 'new-plan');
    assert.equal(await page.locator('#plan-longterm').isChecked(), true);
    assert.equal(await page.locator('[data-repeat-mode="weekly"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#plan-repeat-end').inputValue(), day(30));
  });
});

await test('new drafts: incomplete scheduled values survive and validation remains active', async () => {
  await withPage(buildSeed({ withData: false }), async page => {
    await page.locator('.nav-item', { hasText: '计划' }).click(); await clickAction(page, 'new-plan');
    await page.fill('#plan-title', '未完成排期'); await page.fill('#plan-date', ''); await page.fill('#plan-duration', '');
    await page.locator('.sheet-close').click(); await clickAction(page, 'new-plan');
    assert.equal(await page.locator('#plan-unscheduled').isChecked(), false);
    assert.equal(await page.locator('#plan-date').inputValue(), ''); assert.equal(await page.locator('#plan-duration').inputValue(), '');
    await page.fill('#plan-date', day(0)); await page.fill('#plan-duration', '1');
    await page.locator('.sheet-close').click(); await clickAction(page, 'new-plan');
    assert.equal(await page.locator('#plan-duration').inputValue(), '1');
    await page.locator('[form="plan-form"]').click(); await page.waitForSelector('.form-error.show');
    assert.equal((await state(page)).plans.length, 0);
  });
});

await test('new drafts: erased content and cleared drafts do not return', async () => {
  await withPage(buildSeed({ withData: false }), async page => {
    await page.locator('.nav-item', { hasText: '备忘' }).click(); await clickAction(page, 'new-memo');
    await page.fill('#memo-body', '旧文本'); await page.waitForTimeout(550);
    await page.fill('#memo-body', ''); await page.waitForTimeout(550);
    await page.locator('.sheet-close').click(); await clickAction(page, 'new-memo');
    assert.equal(await page.locator('#memo-body').inputValue(), '');
    await page.fill('#memo-body', '再次清空'); await clickAction(page, 'clear-new-draft');
    await page.locator('.sheet-close').click(); await clickAction(page, 'new-memo');
    assert.equal(await page.locator('#memo-body').inputValue(), '');
    assert.equal(await page.evaluate(() => localStorage.getItem('maolingrixu.draft.memo.v1')), null);
  });
});

await test('new drafts: failed main save retry does not duplicate record', async () => {
  await withPage(buildSeed({ withData: false }), async page => {
    await page.locator('.nav-item', { hasText: '备忘' }).click(); await clickAction(page, 'new-memo');
    const resume = await rejectStateWrites(page);
    await page.fill('#memo-body', '一次提交');
    await page.locator('[form="memo-form"]').click();
    assert.match(await page.locator('[data-form-error]').innerText(), /无法保存/);
    assert.equal(await page.inputValue('#memo-body'), '一次提交');
    assert.equal((await state(page)).memos.length, 0);
    await page.locator('.sheet-close').click();
    await clickAction(page, 'new-memo');
    assert.equal(await page.inputValue('#memo-body'), '一次提交');
    await resume();
    await page.locator('[form="memo-form"]').click(); await waitSheetGone(page);
    assert.equal((await state(page)).memos.filter(m => m.body === '一次提交').length, 1);
    assert.equal(await page.evaluate(() => localStorage.getItem('maolingrixu.draft.memo.v1')), null);
  });
});

await test('sheet readability: opaque backgrounds and pointer clear focus', async () => {
  for (const [width, theme] of [[390, 'light'], [360, 'dark'], [1280, 'light']]) {
    await withPage(buildSeed({ theme }), async page => {
      const check = async () => {
        const style = await page.locator('.sheet').evaluate(el => ({ background: getComputedStyle(el).backgroundColor, filter: getComputedStyle(el).backdropFilter, overflow: document.documentElement.scrollWidth > innerWidth }));
        assert.match(style.background, /^rgb\(/); assert.equal(style.filter, 'none'); assert.equal(style.overflow, false);
      };
      await page.goto(base + '/#/plans'); await page.locator('.head-actions [data-action="new-plan"]').click(); await check();
      await page.fill('#plan-title', '清空焦点'); await page.locator('[data-action="clear-new-draft"]').click();
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('role')), 'dialog');
      assert.equal(await page.locator('#plan-title').inputValue(), '');
      await page.keyboard.press('Tab'); assert.equal(await page.evaluate(() => !!document.activeElement.closest('[role="dialog"]')), true);
      await page.keyboard.press('Escape'); await waitSheetGone(page);
      assert.equal(await page.evaluate(() => localStorage.getItem('maolingrixu.draft.plan.v1')), null);
      await page.goto(base + '/#/memos'); await page.locator('.head-actions [data-action="new-memo"]').click(); await check();
      await page.locator('.sheet-close').click(); await page.goto(base + '/#/settings'); await clickAction(page, 'import-data'); await check();
    }, { width, height: 844 });
  }
});

await test('sheet readability: keyboard clear restores input focus', async () => {
  await withPage(buildSeed({ withData: false }), async page => {
    await page.goto(base + '/#/plans'); const trigger = page.locator('.head-actions [data-action="new-plan"]');
    await trigger.focus(); await page.keyboard.press('Enter'); await page.waitForSelector('#plan-form');
    await page.fill('#plan-title', '键盘草稿');
    await page.locator('[data-action="clear-new-draft"]').focus(); await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'plan-title');
    await page.keyboard.press('Escape'); await waitSheetGone(page);
    assert.equal(await trigger.evaluate(el => document.activeElement === el), true);
    assert.equal(await page.evaluate(() => localStorage.getItem('maolingrixu.draft.plan.v1')), null);
  });
});

await test('sheet readability: touch clear and memo keyboard focus', async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await testPage(context);
  await page.addInitScript(value => localStorage.setItem('maolingrixu.state.v1', JSON.stringify(value)), buildSeed({ withData: false }));
  try {
    await page.goto(base + '/#/memos'); await page.locator('.head-actions [data-action="new-memo"]').tap();
    await page.fill('#memo-body', '触屏草稿'); await page.locator('[data-action="clear-new-draft"]').tap();
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('role')), 'dialog');
    await page.keyboard.press('Escape'); await waitSheetGone(page);
    const trigger = page.locator('.head-actions [data-action="new-memo"]'); await trigger.focus(); await page.keyboard.press('Enter');
    await page.fill('#memo-body', '键盘草稿'); await page.locator('[data-action="clear-new-draft"]').focus(); await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'memo-body');
    await page.keyboard.press('Escape'); await waitSheetGone(page);
    assert.equal(await trigger.evaluate(el => document.activeElement === el), true);
  } finally { await context.close(); }
});

await test('clock: a minute change during search blur must not swallow a list click', async () => {
  const seed = buildSeed();
  seed.memos = Array.from({ length: 75 }, (_, i) => ({ ...seed.memos[0], id: 'me_minute_' + i,
    body: '列表记录 ' + i, pinned: false, updatedAt: Date.now() - i }));
  await withPage(seed, async page => {
    const input = page.locator('#memo-search');
    await input.fill('列表记录 74');
    assert.equal(await page.locator('.memo-card').count(), 1);
    await input.fill('');
    assert.equal(await page.locator('.memo-card').count(), 50);
    await page.clock.setSystemTime(new Date(2026, 9, 28, 12, 35));
    await page.locator('[data-action="more-rows"]').click();
    await page.clock.runFor(450);
    assert.equal(await page.locator('.memo-card').count(), 75);
    await input.focus();
    await page.clock.setSystemTime(new Date(2026, 9, 28, 12, 36));
    await page.locator('.memo-main').last().click();
    await page.waitForSelector('#memo-form', { timeout: 3000 });
    assert.equal(await page.locator('#memo-body').inputValue(), '列表记录 74');
  }, { route: 'memos', clock: new Date(2026, 9, 28, 12, 34, 30) });
});

await test('clock: a held button survives rollover and keyboard paging moves to new rows', async () => {
  const seed = buildSeed();
  seed.plans = Array.from({ length: 75 }, (_, i) => ({ ...seed.plans[0], id: 'pl_minute_' + i,
    title: '待办 ' + i, date: '2026-10-28', start: '10:00' }));
  await withPage(seed, async page => {
    const more = page.locator('[data-action="more-rows"]').first();
    await more.focus();
    await page.keyboard.down('Space');
    await page.clock.runFor(31000);
    await page.keyboard.up('Space');
    await page.clock.runFor(500);
    assert.equal(await page.locator('.plan-row').count(), 75);
    assert.equal(await page.locator('.plan-main').nth(50).evaluate(el => document.activeElement === el), true);
    await page.locator('#plan-search').fill('待办');
    await more.scrollIntoViewIfNeeded();
    const rect = await more.boundingBox();
    await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await page.mouse.down();
    await page.clock.runFor(60500);
    await page.mouse.up();
    await page.clock.runFor(500);
    assert.equal(await page.locator('.plan-row').count(), 75);
  }, { route: 'plans', clock: new Date(2026, 9, 28, 12, 0, 30) });
});

await test('clock: an open personal data preview stays readable until the date changes', async () => {
  const seed = buildSeed({ provider: true, apiBaseUrl: base + '/mock/v1' });
  await withPage(seed, async page => {
    await page.locator('.ai-scope-data summary').click();
    await page.clock.runFor(31000);
    assert.equal(await page.locator('[data-send-preview]').isVisible(), true);
    await page.clock.setSystemTime(new Date(2026, 9, 29, 0, 1));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    const data = JSON.parse(await page.locator('[data-send-preview]').textContent());
    assert.equal(data.localDate, '2026-10-29');
  }, { route: 'ai', clock: new Date(2026, 9, 28, 23, 58, 30) });
});

await test('clock: aligned minute and visibility catch-up', async () => {
  const start = new Date(2026, 9, 28, 23, 59, 30);
  const seed = buildSeed(); seed.plans = [{ ...seed.plans[0], id: 'pl_clock', title: '跨日计划', date: '2026-10-29', start: '10:00' }];
  await withPage(seed, async page => {
    await page.evaluate(() => { window.__clockMain = document.querySelector('main').firstElementChild; Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange')); Object.defineProperty(document, 'hidden', { configurable: true, value: false }); document.dispatchEvent(new Event('visibilitychange')); });
    assert.equal(await page.evaluate(() => window.__clockMain === document.querySelector('main').firstElementChild), true);
    await page.clock.runFor(31000);
    assert.equal(await page.locator('.now-clock').innerText(), '00:00');
    assert.match(await page.locator('main').innerText(), /10月29日/);
    assert.match(await page.locator('.tl-row').innerText(), /跨日计划/);
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange')); });
    await page.clock.setSystemTime(new Date(2026, 9, 30, 0, 1, 0));
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: false }); document.dispatchEvent(new Event('visibilitychange')); });
    assert.equal(await page.locator('.now-clock').innerText(), '00:01');
    assert.match(await page.locator('main').innerText(), /10月30日/);
  }, { clock: start });
});

await test('clock: defer during sheet and search, catch up after closing or blur', async () => {
  const start = new Date(2026, 9, 28, 23, 59, 30);
  await withPage(buildSeed(), async page => {
    await page.goto(base + '/#/plans'); const trigger = page.locator('.head-actions [data-action="new-plan"]'); await trigger.click();
    await page.fill('#plan-title', '跨日输入'); await page.locator('#plan-title').evaluate(el => { el.setSelectionRange(1, 2); window.__clockInput = el; });
    await page.clock.setSystemTime(new Date(2026, 9, 29, 0, 1));
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: false }); document.dispatchEvent(new Event('visibilitychange')); });
    assert.equal(await page.locator('#plan-title').evaluate(el => el === window.__clockInput && el.value === '跨日输入' && el.selectionStart === 1 && el.selectionEnd === 2), true);
    await page.keyboard.press('Escape'); await waitSheetGone(page);
    assert.equal(await trigger.evaluate(el => document.activeElement === el), true);
    const input = page.locator('#plan-search'); await input.fill('报告');
    await page.evaluate(() => { window.__searchMain = document.querySelector('main').firstElementChild; });
    await page.clock.setSystemTime(new Date(2026, 9, 30, 0, 2));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    assert.equal(await page.evaluate(() => window.__searchMain === document.querySelector('main').firstElementChild), true);
    await input.blur(); await page.waitForFunction(() => window.__searchMain !== document.querySelector('main').firstElementChild);
    assert.equal(await page.locator('#plan-search').inputValue(), '报告');
  }, { clock: start });
});

await test('clock: visibility updates next day course and memo blur catches up', async () => {
  const start = new Date(2026, 9, 28, 23, 59, 30);
  const { parseCoursesCsv } = await import('../../web/src/index.js');
  const seed = buildSeed({ withData: false, timetable: true }); seed.term = { startDate: '2026-10-26', totalWeeks: 20 };
  seed.courses = parseCoursesCsv('课程,星期,开始,结束,地点,周次\n跨日课程,周四,08:00,09:40,教室,1-20', { totalWeeks: 20 }).map(c => ({ ...c, id: 'co_clock', createdAt: 1, updatedAt: 1 }));
  await withPage(seed, async page => {
    assert.doesNotMatch(await page.locator('main').innerText(), /跨日课程/);
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange')); });
    await page.clock.setSystemTime(new Date(2026, 9, 29, 0, 0, 10));
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: false }); document.dispatchEvent(new Event('visibilitychange')); });
    assert.match(await page.locator('.course-strip').innerText(), /跨日课程/);
    await page.goto(base + '/#/memos'); const input = page.locator('#memo-search'); await input.fill('课程');
    await page.evaluate(() => { window.__memoClockMain = document.querySelector('main').firstElementChild; });
    await page.clock.setSystemTime(new Date(2026, 9, 30, 0, 0, 10));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    assert.equal(await page.evaluate(() => window.__memoClockMain === document.querySelector('main').firstElementChild), true);
    await input.blur(); await page.waitForFunction(() => window.__memoClockMain !== document.querySelector('main').firstElementChild);
    assert.equal(await page.locator('#memo-search').inputValue(), '课程');
  }, { clock: start });
});

await test('clock: saving across minute refreshes main once', async () => {
  await withPage(buildSeed({ withData: false }), async page => {
    await page.goto(base + '/#/plans'); await clickAction(page, 'new-plan');
    await page.fill('#plan-title', '跨分钟提交');
    await page.evaluate(() => { window.__clockReplacements = 0; new MutationObserver(rows => { for (const row of rows) if (row.addedNodes.length || row.removedNodes.length) window.__clockReplacements++; }).observe(document.querySelector('main'), { childList: true }); });
    await page.clock.setSystemTime(new Date(2026, 9, 28, 23, 59, 0));
    await page.locator('[form="plan-form"]').click(); await waitSheetGone(page);
    await page.waitForFunction(() => document.querySelector('main').innerText.includes('跨分钟提交'));
    await page.waitForFunction(() => window.__clockReplacements > 0);
    assert.equal(await page.evaluate(() => window.__clockReplacements), 1);
  }, { clock: new Date(2026, 9, 28, 23, 58, 30) });
});

await test('today flow: Android back dismisses a sheet before returning to the actual entry point', async () => {
  const seed = buildSeed({ withData: false });
  await withPage(seed, async page => {
    const back = async route => {
      assert.equal(await page.evaluate(() => window.RixuBridge.back()), true);
      await page.waitForSelector('main[data-route="' + route + '"]');
    };
    await page.locator('.home-settings:visible').click();
    await page.locator('[data-action="export-data"]').click();
    await page.waitForSelector('.sheet');
    await back('settings');
    await waitSheetGone(page);
    await back('today');
    await page.locator('.home-tools [href="#/ledger"]').click();
    await page.waitForSelector('main[data-route="ledger"]');
    await back('today');
    await page.locator('.bottom-nav [href="#/memos"]').click();
    await page.waitForSelector('main[data-route="memos"]');
    await page.locator('[aria-label="更多功能"]:visible').click();
    await page.locator('.tool-row[href="#/settings"]').click();
    await page.waitForSelector('main[data-route="settings"]');
    await back('more');
    await back('memos');
    await back('today');
    assert.equal(await page.evaluate(() => window.RixuBridge.back()), false);
  }, { width: 320, height: 600 });
});

await test('today flow: a direct More link cannot loop on Android back', async () => {
  await withPage(buildSeed({ withData: false }), async page => {
    assert.equal(await page.evaluate(() => window.RixuBridge.back()), true);
    await page.waitForSelector('main[data-route="today"]');
    assert.equal(await page.evaluate(() => window.RixuBridge.back()), false);
  }, { route: 'more' });
});

await test('today flow: cross-midnight repeat completes only the visible occurrence and undo restores it', async () => {
  const seed = buildSeed({ withData: true });
  seed.plans = [{ ...seed.plans[0], id: 'pl_overnight', title: '夜间阅读', date: '2026-10-26',
    start: '23:30', durationMin: 60, status: 'todo', repeat: 'daily', repeatDays: [], repeatEndDate: null, lastDoneDate: null }];
  await withPage(seed, async page => {
    const previous = '.tl-check[data-date="2026-10-27"]';
    const today = '.tl-check[data-date="2026-10-28"]';
    assert.equal(await page.locator('.tl-check').count(), 2);
    await page.locator('.next-card .complete-btn').click();
    assert.deepEqual((await state(page)).plans[0].occurrenceDoneDates, ['2026-10-27']);
    assert.ok(await page.locator(previous + '.done').isVisible());
    assert.equal(await page.locator(today + '.done').count(), 0);
    await page.locator('.toast-undo').click();
    await page.waitForSelector(previous + ':not(.done)');
    assert.deepEqual((await state(page)).plans[0].occurrenceDoneDates, []);
    await page.locator(today).click();
    assert.deepEqual((await state(page)).plans[0].occurrenceDoneDates, ['2026-10-28']);
    assert.ok(await page.locator(previous + ':not(.done)').isVisible());
  }, { clock: new Date(2026, 9, 28, 0, 5), width: 390 });
});

await test('today timeline: paging preserves shell, actions and day boundaries', async () => {
  const clock = new Date(2026, 9, 28, 12, 0, 30);
  const seed = buildSeed({ withData: true });
  seed.plans = Array.from({ length: 125 }, (_, i) => ({ ...seed.plans[0], id: 'pl_timeline_' + i, title: '时间线 ' + i, date: '2026-10-28', start: i < 124 ? '08:00' : '12:10', durationMin: 30, status: 'todo' }));
  seed.plans.push(...Array.from({ length: 70 }, (_, i) => ({ ...seed.plans[0], id: 'pl_tomorrow_' + i, title: '次日计划 ' + i, date: '2026-10-29', start: '09:00', status: 'todo' })));
  await withPage(seed, async page => {
    assert.equal(await page.locator('.tl-row').count(), 50);
    assert.match(await page.locator('[data-timeline-count]').innerText(), /50 \/ 125/);
    assert.match(await page.locator('main').innerText(), /今天还剩 125 件/);
    assert.match(await page.locator('.next-card').innerText(), /时间线 124/);
    assert.equal(await page.locator('#today-timeline .now-row').count(), 0);
    await page.evaluate(() => { window.__timelineNodes = [document.querySelector('main'), document.querySelector('.now-clock'), document.querySelector('.next-card')]; });
    const more = page.locator('#today-timeline [data-action="more-rows"]'); await more.focus(); await page.keyboard.press('Enter');
    assert.equal(await page.locator('.tl-row').count(), 100);
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), '时间线 50');
    assert.equal(await page.evaluate(() => window.__timelineNodes.every((el, i) => el === [document.querySelector('main'), document.querySelector('.now-clock'), document.querySelector('.next-card')][i])), true);
    await more.click(); assert.equal(await page.locator('.tl-row').count(), 125);
    await page.locator('.tl-row', { hasText: '时间线 100' }).locator('[data-action="open-plan"]').click();
    await page.fill('#plan-note', '展开后可编辑'); await page.locator('[form="plan-form"]').click(); await waitSheetGone(page);
    await page.locator('.tl-row', { hasText: '时间线 100' }).locator('[data-action="toggle-plan"]').click();
    await confirmPlanIfAsked(page);
    assert.equal((await state(page)).plans.find(p => p.id === 'pl_timeline_100').status, 'done');
    assert.match(await page.locator('main').innerText(), /今天还剩 124 件/);
    await page.clock.setSystemTime(new Date(2026, 9, 28, 12, 1));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    assert.equal(await page.locator('.tl-row').count(), 125);
    await page.clock.setSystemTime(new Date(2026, 9, 29, 0, 1));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    assert.equal(await page.locator('.tl-row').count(), 50);
    assert.match(await page.locator('[data-timeline-count]').innerText(), /50 \/ 70/);
    assert.match(await page.locator('main').innerText(), /今天还剩 70 件/);
    assert.equal(await page.locator('#today-timeline [data-action="more-rows"]').count(), 1);
    assert.match(await page.locator('.tl-row').first().innerText(), /次日计划/);
  }, { clock });
});

await test('today timeline: recurring visible occurrence completes today', async () => {
  const seed = buildSeed({ withData: true }); seed.plans = [{ ...seed.plans[0], id: 'pl_recurring_timeline', title: '重复计划', date: '2026-10-28', start: '10:00', repeat: 'daily', repeatDays: [], repeatEndDate: null, lastDoneDate: null }];
  await withPage(seed, async page => {
    await page.locator('.tl-row [data-action="toggle-plan"]').click();
    await confirmPlanIfAsked(page);
    assert.equal((await state(page)).plans[0].lastDoneDate, '2026-10-28');
  }, { clock: new Date(2026, 9, 28, 12, 0, 30) });
});

await test('search composition: deferred updates, cancellation, blur and ordinary input', async () => {
  const seed = buildSeed({ withData: true });
  seed.plans = Array.from({ length: 75 }, (_, i) => ({ ...seed.plans[0], id: 'pl_ime_' + i, title: i < 60 ? '中文计划 ' + i : '其他 ' + i }));
  seed.memos = Array.from({ length: 75 }, (_, i) => ({ ...seed.memos[0], id: 'me_ime_' + i, body: i < 60 ? '中文备忘 ' + i : '其他 ' + i, pinned: false }));
  for (const route of ['plans', 'memos']) await withPage(seed, async page => {
    await page.goto(base + '/#/' + route);
    const id = route === 'plans' ? '#plan-search' : '#memo-search'; const results = route === 'plans' ? '#plan-results' : '#memo-results';
    const input = page.locator(id);
    await page.evaluate(({ id, results }) => { window.__imeInput = document.querySelector(id); window.__imeChanges = 0; new MutationObserver(rs => { for (const r of rs) if (r.addedNodes.length || r.removedNodes.length) window.__imeChanges++; }).observe(document.querySelector(results), { childList: true }); }, { id, results });
    await input.evaluate(el => { el.focus(); el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })); for (const v of ['中', '中文']) { el.value = v; el.setSelectionRange(v.length, v.length); el.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true })); } });
    assert.equal(await page.evaluate(() => window.__imeChanges), 0);
    await input.evaluate(el => { el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })); el.dispatchEvent(new InputEvent('input', { bubbles: true })); });
    assert.equal(await page.evaluate(() => window.__imeChanges), 1);
    assert.match(await page.locator(route === 'plans' ? '[data-plan-count]' : '[data-memo-count]').innerText(), /60/);
    assert.equal(await input.evaluate(el => el === window.__imeInput && document.activeElement === el && el.selectionStart === 2), true);
    assert.equal(await page.locator(route === 'plans' ? '.plan-row' : '.memo-card').count(), 50);
    await page.locator('[data-action="more-rows"]').first().click();
    assert.equal(await page.locator(route === 'plans' ? '.plan-row' : '.memo-card').count(), 60);
    if (route === 'plans') { await page.locator('[data-action="set-plan-filter"][data-value="todo"]').click(); assert.equal(await page.locator('.plan-row').count(), 50); }
    await page.locator(id).fill('其他'); assert.equal(await page.locator(route === 'plans' ? '.plan-row' : '.memo-card').count(), 15);
    await page.locator(id).fill('');
    await page.evaluate(results => { window.__cancelNode = document.querySelector(results).firstElementChild; }, results);
    await page.locator(id).evaluate(el => { window.__imeChanges = 0; el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })); el.value = '中'; el.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true })); el.value = ''; el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })); });
    assert.equal(await page.evaluate(results => window.__cancelNode === document.querySelector(results).firstElementChild, results), true);
    await page.locator(id).evaluate(el => { el.focus(); el.value = '其他'; el.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true })); });
    await page.locator(id).blur();
    assert.equal(await page.locator(route === 'plans' ? '.plan-row' : '.memo-card').count(), 15);
    assert.equal(await page.locator(id).inputValue(), '其他');
    assert.equal(await page.locator(route === 'plans' ? '.plan-row' : '.memo-card').evaluateAll(els => els.every(el => el.innerText.includes('其他'))), true);
    await page.locator(id).evaluate(el => { el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })); el.value = '未完成'; el.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true })); window.__oldIme = el; });
    assert.equal(await page.evaluate(results => { const before = document.querySelector(results).firstElementChild; location.hash = '#/today'; window.__oldIme.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })); return before === document.querySelector(results).firstElementChild; }, results), true);
    await page.waitForSelector('main[data-route="today"]');
    await page.evaluate(() => window.__oldIme.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })));
    assert.equal(await page.locator('main[data-route="today"]').count(), 1);
  }, { clock: new Date(2026, 9, 28, 12, 0, 0) });
});

await test('sheet motion: one opaque monotonic entry and stable shell on update', async () => {
  await withPage(buildSeed({ withData: false }), async page => {
    await page.locator('.next-empty [data-action="new-plan"]').click();
    const motion = await page.locator('.sheet').evaluate(el => {
      const animations = el.getAnimations().filter(a => a.animationName === 'sheet-up');
      if (animations.length !== 1) return { count: animations.length };
      const a = animations[0]; window.__motionAnimation = a; a.pause();
      return { count: animations.length, samples: [0, 115, 229].map(t => { a.currentTime = t; const s = getComputedStyle(el); return { opacity: Number(s.opacity), y: new DOMMatrixReadOnly(s.transform).m42 }; }) };
    });
    assert.equal(motion.count, 1); assert.ok(motion.samples.every(s => s.opacity === 1));
    assert.ok(motion.samples[0].y > motion.samples[1].y && motion.samples[1].y > motion.samples[2].y && motion.samples[2].y >= 0);
    await page.fill('#plan-title', '动画保留输入');
    await page.evaluate(() => { window.__sheetNode = document.querySelector('.sheet'); });
    await page.locator('button[data-plan-type="backlog"]').click();
    assert.equal(await page.evaluate(() => document.querySelector('.sheet') === window.__sheetNode && document.querySelector('.sheet').getAnimations().includes(window.__motionAnimation) && window.__motionAnimation.currentTime === 229), true);
    assert.equal(await page.locator('#plan-title').inputValue(), '动画保留输入');
    await page.keyboard.press('Escape'); await clickAction(page, 'new-plan');
    assert.equal(await page.locator('#plan-title').inputValue(), '动画保留输入');
    await page.locator('[form="plan-form"]').click(); await waitSheetGone(page);
    assert.equal((await state(page)).plans.length, 1);
  }, { clock: sheetTestClock() });
});

await test('sheet motion: reduced motion, keyboard focus and short viewport', async () => {
  const context = await browser.newContext({ viewport: { width: 360, height: 560 }, reducedMotion: 'reduce' });
  const page = await testPage(context); await page.addInitScript(s => localStorage.setItem('maolingrixu.state.v1', JSON.stringify(s)), buildSeed({ withData: false }));
  try {
    await page.goto(base + '/#/today'); const trigger = page.locator('.next-empty [data-action="new-plan"]');
    await trigger.focus(); await page.keyboard.press('Enter'); await page.waitForSelector('#plan-form');
    await page.waitForFunction(() => document.activeElement?.id === 'plan-title');
    assert.equal(await page.locator('.sheet').evaluate(el => getComputedStyle(el).animationName), 'none');
    const save = page.locator('[form="plan-form"]');
    assert.equal(await save.evaluate(el => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }), true);
    await save.click({ trial: true });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.keyboard.press('Escape'); await waitSheetGone(page);
    assert.equal(await trigger.evaluate(el => document.activeElement === el), true);
  } finally { await context.close(); }
});

await browser.close();
server.closeAllConnections();
await new Promise(resolve => server.close(resolve));
console.log('RESULT ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
