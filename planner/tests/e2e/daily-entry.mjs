import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { startRixuServer } from '../../scripts/serve.mjs';
import { buildSeed } from './fixtures.mjs';
import { createRixu, createStorage, STORAGE_KEY, localDate, parseBackup, exportBackup } from '../../web/src/index.js';

const evidence = process.env.RIXU_DAILY_EVIDENCE_DIR || 'evidence/v1-6-2/entry';
await mkdir(evidence, { recursive: true });
const { server, port } = await startRixuServer(0);
const base = 'http://127.0.0.1:' + port;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined), headless: true, args: ['--no-sandbox'] });
const now = Date.now(), date = localDate(new Date(now));
function seedFor(status = 'missing') {
  const raw = buildSeed({ withData: true });
  const map = new Map([[STORAGE_KEY, JSON.stringify(raw)]]);
  const app = createRixu({ clock: () => now, storage: createStorage(() => ({ getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) })), host: {} });
  app.rewards.enable(true);
  app.plans.create({ title: '已有每日计划', date, start: '08:00', durationMin: 30, repeat: 'daily' });
  app.plans.create({ title: '已有每日定量目标', date: null, start: null, durationMin: null, dailyMin: 30 });
  const wish = status !== 'missing' ? app.rewards.save({ title: '旅行', targetUnits: 100 }) : null;
  app.routines.save({ title: '旧自查表名原样保留', anchor: date, items: [{ title: '有积分项目', pointsUnits: 700 }, { title: '零积分项目', pointsUnits: 0 }] });
  app.routines.materialize();
  const step = app.steps.save({ title: '现有小步', pointsUnits: 100 });
  if (status === 'paused') app.rewards.status(wish, 'paused');
  if (['achieved', 'claimed'].includes(status)) { app.steps.complete(step); app.rewards.acknowledge(); }
  if (status === 'claimed') app.rewards.claim();
  return structuredClone(app.store.getState());
}
async function withPage(seed, fn, viewport = { width: 390, height: 844 }) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(seed => {
    if (!sessionStorage.getItem('daily-seed')) { localStorage.setItem('maolingrixu.state.v1', JSON.stringify(seed)); sessionStorage.setItem('daily-seed', '1'); }
  }, seed);
  try {
    await page.goto(base + '/#/today');
    await fn(page);
    assert.deepEqual(errors, []);
  } catch (e) {
    await page.screenshot({ path: evidence + '/failure-' + Date.now() + '.png', fullPage: true });
    throw e;
  } finally { await context.close(); }
}
const read = p => p.evaluate(() => JSON.parse(localStorage.getItem('maolingrixu.state.v1')));
const action = (p, name) => p.locator('button[data-action="' + name + '"]').first();
async function capture(p) {
  await p.locator('.bottom-nav [data-action=capture]').click();
  await p.locator('.capture-choices').waitFor();
  assert.deepEqual(await p.locator('.capture-choices b').allTextContents(), ['安排任务', '记录日常', '设置小步', '写下备忘']);
}
try {
  const original = seedFor();
  await withPage(original, async p => {
    for (const route of ['today', 'plans', 'memos', 'routines', 'rewards', 'more']) {
      await p.goto(base + '/#/' + route); await capture(p); await p.keyboard.press('Escape');
      assert.equal(await p.locator('.sheet').count(), 0);
    }
    await capture(p); await action(p, 'capture-routine').click();
    await p.locator('dialog[data-life-panel=routine-form]').waitFor({ state: 'visible' });
    assert.match(p.url(), /#\/routines$/); assert.equal(await p.locator('.sheet').count(), 0);
    assert.equal(await p.locator('[data-form=life-routine] [name=title]').inputValue(), '');
    await p.keyboard.press('Escape');
    let state = await read(p); assert.deepEqual(state.life.routines, original.life.routines);
    await capture(p); await action(p, 'capture-routine').click();
    await p.locator('dialog[data-life-panel=routine-form]').waitFor({ state: 'visible' });
    await p.keyboard.press('Escape');
    await capture(p); await action(p, 'capture-step').click();
    await p.locator('dialog[data-life-panel=steps]').waitFor({ state: 'visible' });
    assert.match(p.url(), /#\/steps$/); assert.equal(await p.locator('.sheet').count(), 0);
    const stepForm = p.locator('[data-form=life-steps]');
    assert.equal(await stepForm.getAttribute('data-id'), '');
    assert.equal(await stepForm.locator('[name=title]').inputValue(), '');
    await p.keyboard.press('Escape');
    state = await read(p); assert.deepEqual(state.life.steps, original.life.steps); assert.equal(state.life.selectedStepId, original.life.selectedStepId);
    assert.deepEqual(state.life.entries, original.life.entries);
    await p.goto(base + '/#/today'); await capture(p); await p.locator('.capture-choices [data-action=new-plan]').click();
    assert.equal(await p.locator('.sheet').count(), 1);
    await p.locator('#plan-title').fill('保留每日计划草稿'); await action(p, 'close-sheet').click();
    await capture(p); await p.locator('.capture-choices [data-action=new-memo]').click();
    await p.locator('#memo-form [name=body]').fill('保留备忘草稿'); await action(p, 'close-sheet').click();
    await capture(p); await action(p, 'capture-routine').click(); await p.getByRole('dialog').waitFor(); await p.keyboard.press('Escape');
    await capture(p); await p.locator('.capture-choices [data-action=new-plan]').click(); assert.equal(await p.locator('#plan-title').inputValue(), '保留每日计划草稿'); await action(p, 'close-sheet').click();
    await capture(p); await p.locator('.capture-choices [data-action=new-memo]').click(); assert.equal(await p.locator('#memo-form [name=body]').inputValue(), '保留备忘草稿'); await action(p, 'close-sheet').click();
    await p.goto(base + '/#/plans'); await action(p, 'new-plan').click(); await p.locator('#plan-form').waitFor(); assert.equal(await p.locator('.capture-choices').count(), 0); await action(p, 'close-sheet').click();
    await p.goto(base + '/#/routines'); await action(p, 'life-routine-new').click(); await p.locator('[data-form=life-routine]').waitFor(); await p.keyboard.press('Escape');
    for (let i = 0; i < 8; i++) { await capture(p); await p.keyboard.press('Escape'); }
    state = await read(p); assert.deepEqual(state.plans, original.plans); assert.deepEqual(state.memos, original.memos); assert.deepEqual(state.life.completions, original.life.completions);
    assert.equal(state.schemaVersion, 6); assert.equal(state.life.routines[0].title, '旧自查表名原样保留');
    assert.deepEqual(parseBackup(exportBackup(state)).life, state.life);
    console.log('PASS unified entry on all routes, exact editor handoff, cancellation, drafts, direct creation and unchanged legacy records');
  });
  for (const status of ['missing', 'paused', 'achieved', 'claimed', 'active']) {
    const seed = seedFor(status), [paid, free] = seed.life.routines[0].items;
    await withPage(seed, async p => {
      await p.goto(base + '/#/routines');
      const paidButton = p.locator('[data-action=life-step-done][data-id="' + paid.id + '"]');
      assert.equal(await paidButton.isDisabled(), status !== 'active');
      assert.equal(await p.locator('[data-action=life-step-done][data-id="' + free.id + '"]').isDisabled(), false);
      if (status !== 'active') {
        assert.ok(await p.locator('.routine-reward-issue').isVisible());
        assert.equal(await p.getByRole('link', { name: '前往心愿' }).getAttribute('href'), '#/rewards');
      }
      await p.locator('[data-action=life-step-done][data-id="' + free.id + '"]').click();
      const state = await read(p); assert.equal(state.life.occurrences[0].items[1].status, 'done');
      assert.deepEqual(state.life.entries, seed.life.entries);
      if (status === 'active') { await paidButton.click(); assert.equal((await read(p)).life.entries.reduce((n, e) => n + e.units, 0), 700); }
      else assert.equal((await read(p)).life.occurrences[0].items[0].status, 'todo');
      if (status === 'missing') await p.screenshot({ path: evidence + '/390-light-reward-blocked.png', fullPage: true });
    });
  }
  console.log('PASS rewarded vs zero-point daily completion across missing/paused/achieved/claimed/active wishes');
  for (const width of [360, 390, 1440]) for (const theme of ['light', 'dark']) {
    const seed = seedFor(); seed.settings.theme = theme;
    await withPage(seed, async p => {
      const opener = width === 1440 ? p.locator('.rail-capture') : p.locator('.nav-action');
      await opener.click(); await p.locator('.capture-choices').waitFor();
      const cols = await p.locator('.capture-choices').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length);
      assert.equal(cols, width === 1440 ? 2 : 1);
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await p.screenshot({ path: `${evidence}/${width}-${theme}-create.png`, fullPage: true });
      await action(p, 'capture-routine').click(); await p.getByRole('dialog').waitFor();
      assert.equal(await p.getByRole('dialog').evaluate(el => el.matches(':modal') && el.contains(document.activeElement)), true);
      await p.screenshot({ path: `${evidence}/${width}-${theme}-routine-dialog.png`, fullPage: true });
      await p.keyboard.press('Escape'); assert.equal(await p.getByRole('dialog').count(), 0);
    }, { width, height: width === 1440 ? 1000 : 844 });
  }
  await withPage(seedFor(), async p => {
    await p.emulateMedia({ reducedMotion: 'reduce' });
    await capture(p); await action(p, 'capture-routine').click(); await p.getByRole('dialog').waitFor();
    const bounds = await p.getByRole('dialog').boundingBox(); assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= 195 && bounds.y + bounds.height <= 275);
    await p.keyboard.press('Escape');
  }, { width: 195, height: 275 });
  console.log('PASS mobile/desktop entry layouts, theme matrix, modal focus/ESC, short viewport and reduced motion');
} finally { await browser.close(); server.close(); }
