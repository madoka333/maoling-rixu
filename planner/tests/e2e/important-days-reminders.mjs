import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { startRixuServer } from '../../scripts/serve.mjs';

// Standalone integration preview: production entrypoints deliberately remain untouched.
const { server, port } = await startRixuServer(0);
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined), headless: true });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  // A real minute rollover refreshes the route and replaces this injected fixture.
  await page.clock.setFixedTime(new Date(2026, 9, 31, 12));
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/__modules/**', async route => {
    const path = new URL(route.request().url()).pathname.slice('/__modules/'.length);
    assert.ok(['ui/reminders.js', 'screens/important-days.js'].includes(path));
    // Inline local JSON like the production build. No extra network access or CSP exceptions.
    const { outputFiles } = await build({
      entryPoints: [fileURLToPath(new URL('../../web/src/' + path, import.meta.url))],
      format: 'esm', bundle: true, write: false
    });
    await route.fulfill({ contentType: 'text/javascript', body: outputFiles[0].text });
  });
  await page.goto('http://127.0.0.1:' + port + '/#/today');
  await page.waitForSelector('[data-route]');
  await page.evaluate(async () => {
    const { createPlanReminderController, showPlanReminderDialog } = await import('/__modules/ui/reminders.js');
    const { renderImportantDays, renderImportantDaySheet } = await import('/__modules/screens/important-days.js');
    const preview = document.createElement('section');
    preview.id = 'independent-module-preview';
    const ctx = { state: { importantDays: [] }, ui: { sheet: {} }, now: new Date(2026, 9, 31) };
    preview.innerHTML = renderImportantDays(ctx);
    const button = document.createElement('button');
    button.className = 'btn btn-primary'; button.textContent = '测试提醒弹窗'; button.id = 'test-plan-reminder';
    document.addEventListener('click', event => {
      if (event.target.closest('[data-action="dismiss-plan-reminder"], [data-action="open-reminder-plan"]'))
        window.reminderEventLeaked = true;
    });
    const controller = createPlanReminderController({ onReminder: row => showPlanReminderDialog(row) });
    button.onclick = () => { controller.test().catch(error => { throw error; }); };
    preview.prepend(button);
    const host = document.querySelector('main');
    host.replaceChildren(preview);
    preview.addEventListener('click', event => {
      if (event.target.closest('[data-action="new-important-day"]')) {
        event.stopPropagation();
        preview.insertAdjacentHTML('beforeend', renderImportantDaySheet(ctx));
      }
      if (event.target.closest('[data-action="close-sheet"]')) {
        event.stopPropagation();
        preview.querySelector('.sheet-layer')?.remove();
      }
    });
  });
  await page.locator('#test-plan-reminder').click();
  await page.getByRole('dialog', { name: '计划提醒', exact: true }).waitFor({ state: 'visible' });
  assert.equal(await page.getByText('提醒弹窗测试', { exact: true }).count(), 1);
  assert.equal(await page.evaluate(() => document.querySelector('dialog').matches(':modal')), true);
  if (process.env.RIXU_REMINDER_SCREENSHOT) await page.screenshot({ path: process.env.RIXU_REMINDER_SCREENSHOT });
  await page.getByRole('button', { name: '知道了', exact: true }).click();
  // dialog.close() queues the close handler that removes the node and restores focus.
  await page.locator('dialog').waitFor({ state: 'detached', timeout: 3000 });
  assert.equal(await page.locator('dialog').count(), 0);
  assert.equal(await page.evaluate(() => window.reminderEventLeaked ?? false), false);
  assert.equal(await page.locator('#test-plan-reminder').evaluate(element => document.activeElement === element), true);
  await page.getByRole('button', { name: '新建重要日期', exact: true }).first().click();
  await page.getByRole('dialog', { name: '新建重要日期', exact: true }).waitFor({ state: 'visible' });
  await page.locator('[name="title"]').fill('生日');
  await page.locator('[name="date"]').fill('2024-02-29');
  await page.locator('[name="repeat"]').selectOption('yearly');
  await page.locator('[name="leapDayRule"]').selectOption('skip');
  assert.deepEqual(await page.locator('[data-form="important-day"]').evaluate(form => Object.fromEntries(new FormData(form))),
    { title: '生日', date: '2024-02-29', repeat: 'yearly', leapDayRule: 'skip', note: '' });
  await page.getByRole('button', { name: '关闭', exact: true }).click();
  assert.deepEqual(errors, []);
  console.log('PASS actual app shell + independent important-day sheet + foreground modal click/dismiss/focus restoration');
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
