import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { startRixuServer } from '../../scripts/serve.mjs';
import { buildSeed } from './fixtures.mjs';
import { createRixu, createStorage, STORAGE_KEY, localDate } from '../../web/src/index.js';

const out = process.env.RIXU_MANUAL_EVIDENCE_DIR || 'evidence/v1-6-2/manual';
await mkdir(out, { recursive: true });
const { server, port } = await startRixuServer(0), base = 'http://127.0.0.1:' + port;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined), headless: true, args: ['--no-sandbox'] });
function seedFor(status = 'active', target = 100000) {
  const seed = buildSeed({ withData: true });
  seed.plans[0].date = localDate();
  const data = new Map([[STORAGE_KEY, JSON.stringify(seed)]]);
  const app = createRixu({ host: {}, storage: createStorage(() => ({ getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) })) });
  app.rewards.enable(true);
  const wish = status === 'missing' ? null : app.rewards.save({ title: '周末旅行', targetUnits: target });
  app.routines.save({ title: '日常仍保留', anchor: localDate(), items: [{ title: '护肤', pointsUnits: 300 }] }); app.routines.materialize();
  const step = app.steps.save({ title: '小步仍保留', pointsUnits: 100 });
  if (status === 'paused') app.rewards.status(wish, 'paused');
  if (['achieved', 'claimed'].includes(status)) { app.steps.save({ title: '已有奖励', pointsUnits: target }, step); app.steps.complete(step); app.rewards.acknowledge(); }
  if (status === 'claimed') app.rewards.claim();
  if (status === 'disabled') app.rewards.enable(false);
  const state = structuredClone(app.store.getState()); state.schemaVersion = 4;
  if (wish) {
    const sourceId = state.plans[0].id, rule = { rewardId: wish, baseUnits: 99000, mode: 'window', start: '23:00', end: '23:59', early: null, anchorDate: null };
    state.life.policies.push({ id: 'plan:' + sourceId, kind: 'plan', sourceId, rule });
    state.life.ruleSnapshots.push({ id: 'plan:' + sourceId + ':once', rule });
  }
  return state;
}
async function run(seed, work) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } }), page = await context.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(seed => { if (!sessionStorage.getItem('manual-seed')) { localStorage.setItem('maolingrixu.state.v1', JSON.stringify(seed)); sessionStorage.setItem('manual-seed', '1'); } }, seed);
  try { await page.goto(base + '/#/plans'); await work(page); assert.deepEqual(errors, []); }
  catch (e) { await page.screenshot({ path: out + '/failure-' + Date.now() + '.png', fullPage: true }); throw e; }
  finally { await context.close(); }
}
const read = p => p.evaluate(() => JSON.parse(localStorage.getItem('maolingrixu.state.v1')));
const tick = (p, id) => p.locator('[data-action=toggle-plan][data-id="' + id + '"]').first().click();
const confirm = p => p.locator('[form=plan-completion-form]').click();
try {
  const seed = seedFor(), planId = seed.plans[0].id;
  await run(seed, async p => {
    await tick(p, planId); assert.equal((await read(p)).plans[0].status, 'todo');
    assert.equal(await p.locator('#plan-completion-points').inputValue(), '0');
    await p.keyboard.press('Escape'); assert.deepEqual((await read(p)).life.entries, seed.life.entries);
    await tick(p, planId); await p.locator('.sheet button[data-action=close-sheet]').last().click();
    assert.equal((await read(p)).plans[0].status, 'todo');
    await tick(p, planId);
    for (const invalid of ['-1', '1.234', '100000.01']) {
      await p.locator('#plan-completion-points').fill(invalid); await confirm(p);
      assert.equal((await read(p)).plans[0].status, 'todo'); assert.equal(await p.locator('[data-completion-error]').isVisible(), true);
    }
    await p.locator('#plan-completion-points').fill('1.25');
    await p.evaluate(() => { window.originalManualSet = Storage.prototype.setItem; Storage.prototype.setItem = function(k, v) { if (k === 'maolingrixu.state.v1') throw Error('quota'); return window.originalManualSet.call(this, k, v); }; });
    await confirm(p); assert.equal((await read(p)).plans[0].status, 'todo'); assert.equal(await p.locator('#plan-completion-points').inputValue(), '1.25');
    await p.evaluate(() => { Storage.prototype.setItem = window.originalManualSet; }); await confirm(p);
    let s = await read(p); assert.equal(s.plans[0].status, 'done'); assert.equal(s.life.entries.reduce((n, e) => n + e.units, 0), 125);
    assert.equal(s.schemaVersion, 6); assert.equal(s.life.completions.at(-1).rule.mode, 'none');
    assert.deepEqual(s.life.policies, seed.life.policies);
    assert.deepEqual(await p.evaluate(() => JSON.parse(localStorage.getItem('maolingrixu.state.v1.before-v5'))), seed);
    await tick(p, planId); assert.equal((await read(p)).life.entries.reduce((n, e) => n + e.units, 0), 0);
    await tick(p, planId); await p.locator('#plan-completion-points').fill('2.5'); await confirm(p);
    s = await read(p); assert.equal(s.life.entries.reduce((n, e) => n + e.units, 0), 250);
    assert.deepEqual(s.life.completions.filter(c => c.kind === 'plan').map(c => c.units), [125, 250]);
    await p.reload(); assert.equal((await read(p)).plans[0].status, 'done');
    await p.goto(base + '/#/routines'); await p.locator('[data-action=life-step-done]').first().click();
    await p.goto(base + '/#/steps'); await p.locator('[data-action=life-step-tap]').click();
    assert.equal((await read(p)).life.entries.reduce((n, e) => n + e.units, 0), 650);
    await p.goto(base + '/#/rewards'); await p.locator('[data-action=life-wish-bind]').click();
    assert.ok((await p.locator('[name=source] option').getAttribute('value')).startsWith('routine|'));
    assert.equal(await p.locator('[name=source] option[value^="plan|"]').count(), 0); await p.keyboard.press('Escape');
    console.log('PASS cancel, manual points validation, atomic quota retry, legacy policy bypass, immutable rounds, exact undo, reload and preserved routine/step scoring');
  });
  for (const status of ['missing', 'paused', 'achieved', 'claimed', 'disabled']) {
    const seed = seedFor(status), id = seed.plans[0].id;
    await run(seed, async p => {
      await tick(p, id);
      assert.equal(await p.locator('#plan-completion-form').count(), 0);
      const s = await read(p);
      assert.equal(s.plans[0].status, 'done');
      assert.deepEqual(s.life.entries, seed.life.entries);
      const receipt = s.life.completions.find(c => c.kind === 'plan' && c.sourceId === id && c.active);
      assert.equal(receipt.units, 0);
      assert.equal(receipt.rule, null);
      await p.locator('.toast-undo').click();
      const undone = await read(p);
      assert.equal(undone.plans[0].status, 'todo');
      assert.equal(undone.life.completions.find(c => c.id === receipt.id).active, false);
      assert.deepEqual(undone.life.entries, seed.life.entries);
      await tick(p, id);
      await p.reload();
      assert.equal((await read(p)).plans[0].status, 'done');
      if (status === 'missing') await p.screenshot({ path: out + '/no-wish-zero-completed.png', fullPage: true });
    });
  }
  console.log('PASS no/paused/achieved/claimed/disabled wishes never block zero-point plan completion');
  await run(seedFor('disabled'), async p => {
    const data = await read(p);
    const [now, , future] = data.plans;
    await tick(p, future.id);
    assert.match(await p.locator('.sheet').innerText(), /提前完成计划/);
    assert.ok((await p.locator('.plan-completion-task').innerText()).includes(future.date));
    await p.keyboard.press('Escape');
    assert.equal((await read(p)).plans[2].status, 'todo');
    const toggle = p.locator('[data-action=toggle-plan][data-id="' + now.id + '"]').first();
    await toggle.focus();
    await p.keyboard.press('Enter');
    assert.equal(await p.evaluate(() => document.activeElement?.dataset.id), now.id);
    await p.evaluate(() => {
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === 'maolingrixu.state.v1') { Storage.prototype.setItem = write; throw Error('quota'); }
        return write.call(this, key, value);
      };
    });
    await p.locator('.toast-undo').click();
    assert.equal((await read(p)).plans[0].status, 'done');
    await p.getByRole('button', { name: '重试撤回' }).click();
    assert.equal((await read(p)).plans[0].status, 'todo');
  });
  console.log('PASS future date cancel, keyboard focus and retry after failed quick undo');
  await run(seedFor('active', 100), async p => {
    const id = (await read(p)).plans[0].id; await tick(p, id); await p.locator('#plan-completion-points').fill('1'); await confirm(p);
    await p.locator('.wish-celebration').waitFor({ state: 'visible' }); assert.equal((await read(p)).life.rewards[0].status, 'achieved');
    await p.screenshot({ path: out + '/manual-achievement.png' });
    await p.locator('[data-action=life-achievement-close]').click();
  });
  console.log('PASS achievement celebration follows the saved confirmation');
} finally { await browser.close(); server.close(); }
