import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createImportantDays, validateImportantDays, importantDayCountdown } from '../../web/src/domain/important-days.js';
import { renderImportantDays, renderImportantDaySheet } from '../../web/src/screens/important-days.js';
const NOW = +new Date(2026, 9, 31, 23, 59);
const row = { id: 'im_a', title: '纪念日', note: '', date: '2024-02-29', repeat: 'yearly', leapDayRule: 'feb28', createdAt: 1, updatedAt: 2 };
function setup(fail = false) {
  let state = { importantDays: [] }, saved;
  const store = { getState: () => structuredClone(state), update(fn, options) {
    assert.deepEqual(options, { requirePersist: true });
    const draft = structuredClone(state);
    fn(draft);
    draft.importantDays = validateImportantDays(draft.importantDays);
    if (fail) throw new Error('PERSIST_FAILED');
    saved = JSON.stringify(draft); state = JSON.parse(saved);
  } };
  return { store, service: createImportantDays(store, () => NOW), saved: () => saved };
}
test('important days: strict normalized array, no duplicate IDs/coercion/unknown fields', () => {
  const cleaned = validateImportantDays([{ ...row, title: '  纪念日  ' }]);
  assert.equal(cleaned[0].title, '纪念日');
  assert.notEqual(cleaned[0], row);
  for (const bad of [null, {}, [row, row], [{ ...row, id: 'pl_a' }], [{ ...row, date: '2025-02-29' }],
    [{ ...row, repeat: true }], [{ ...row, leapDayRule: null }], [{ ...row, updatedAt: '2' }],
    [{ ...row, createdAt: 3 }], [{ ...row, surprise: 1 }], [{ ...row, title: '' }], Array(501).fill(row)]) {
    assert.throws(() => validateImportantDays(bad));
  }
});
test('important days: durable CRUD/restore, rollback and integration guard', () => {
  const { service, store, saved } = setup();
  const dayId = service.create({ title: '纪念日', date: '2020-10-31' });
  assert.equal(service.list().length, 1);
  assert.equal(JSON.parse(saved()).importantDays[0].id, dayId);
  service.update(dayId, { title: '新标题', repeat: 'yearly' });
  assert.equal(service.get(dayId).repeat, 'yearly');
  assert.throws(() => service.update(dayId, { id: 'im_hijack' }));
  const removed = service.remove(dayId);
  assert.equal(service.get(dayId), null);
  service.restore(removed);
  assert.throws(() => service.restore(removed));
  assert.throws(() => service.remove('im_missing'), /不存在/);
  assert.equal(store.getState().importantDays.length, 1);
  const failed = setup(true);
  assert.throws(() => failed.service.create({ title: '不能保存', date: '2026-10-31' }), /PERSIST_FAILED/);
  assert.deepEqual(failed.store.getState().importantDays, []);
  assert.throws(() => createImportantDays({ getState: () => ({}) }).create({ title: '测试', date: '2026-10-31' }),
    { code: 'INTEGRATION_REQUIRED' });
});
test('important days: past dates, today, future origin, yearly rollover and three leap rules', () => {
  const at = date => new Date(date + 'T23:59:00');
  assert.deepEqual(importantDayCountdown({ ...row, repeat: 'none' }, at('2024-03-01')),
    { date: '2024-02-29', days: -1, label: '已过 1 天' });
  assert.equal(importantDayCountdown(row, at('2025-02-28')).days, 0);
  assert.equal(importantDayCountdown({ ...row, leapDayRule: 'mar1' }, at('2025-02-28')).days, 1);
  assert.equal(importantDayCountdown({ ...row, leapDayRule: 'skip' }, at('2025-02-28')).date, '2028-02-29');
  assert.equal(importantDayCountdown(row, at('2025-03-01')).date, '2026-02-28');
  assert.equal(importantDayCountdown({ ...row, date: '2030-01-01' }, at('2026-01-01')).date, '2030-01-01');
});
test('important days: local calendar days survive 23-hour and 25-hour DST days', () => {
  const url = new URL('../../web/src/domain/important-days.js', import.meta.url).href;
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { importantDayCountdown } from ${JSON.stringify(url)};
    const day = {title:'DST', date:'2026-03-09'};
    console.log(importantDayCountdown(day, new Date(2026,2,8,0,1)).days);
    console.log(importantDayCountdown({...day,date:'2026-11-02'},new Date(2026,10,1,23,59)).days);
  `], { env: { ...process.env, TZ: 'America/New_York' }, encoding: 'utf8' });
  assert.equal(output.trim(), '1\n1');
});
test('important day screen: escaped content and explicit host form/action contract', () => {
  const day = { ...row, title: '<script>unsafe</script>', note: '<img src=x>' };
  const ctx = { state: { importantDays: [day] }, ui: { sheet: { importantDay: day, error: '<bad>' } }, now: new Date(NOW) };
  const page = renderImportantDays(ctx), sheet = renderImportantDaySheet(ctx);
  assert.match(page, /&lt;script&gt;/);
  assert.doesNotMatch(page, /<script>/);
  assert.match(page, /data-action="edit-important-day" data-id="im_a"/);
  for (const value of ['data-form="important-day"', 'data-mode="edit"', 'data-id="im_a"', 'name="leapDayRule"',
    'name="repeat"', 'name="title"', 'name="date"', 'name="note"', 'data-action="delete-important-day"', '&lt;bad&gt;']) assert.ok(sheet.includes(value), value);
});
