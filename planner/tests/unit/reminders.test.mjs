import test from 'node:test';
import assert from 'node:assert/strict';
import { duePlanReminders, buildNativePlanReminders, createPlanReminderController, REMINDER_STORAGE_KEY } from '../../web/src/ui/reminders.js';
const now = new Date(2026, 9, 31, 23, 58);
const plan = { id: 'pl_a', title: '即将开始', date: '2026-11-01', start: '00:02', durationMin: 30, status: 'todo', repeat: 'none' };
const memory = () => { const rows = new Map(); return { getItem: key => rows.get(key) ?? null, setItem: (key, value) => rows.set(key, value), rows }; };
test('reminders: midnight window, exact start and exclusion after start/too early', () => {
  const due = duePlanReminders([plan, plan], now, 5);
  assert.equal(due.length, 1);
  assert.equal(due[0].key, 'pl_a/2026-11-01/00:02');
  assert.equal(duePlanReminders([plan], new Date(2026, 9, 31, 23, 56), 5).length, 0);
  assert.equal(duePlanReminders([plan], new Date(2026, 10, 1, 0, 2), 0).length, 1);
  assert.equal(duePlanReminders([plan], new Date(2026, 10, 1, 0, 2, 1), 5).length, 1);
  assert.equal(duePlanReminders([plan], new Date(2026, 10, 1, 0, 2, 15, 125), 0).length, 1);
  assert.equal(duePlanReminders([plan], new Date(2026, 10, 1, 0, 3, 1), 0).length, 0);
  for (const lead of [-1, 1.5, '5', 1441]) assert.throws(() => duePlanReminders([], now, lead));
});
test('reminders: completion/occurrence semantics and malformed/unscheduled exclusions', () => {
  const daily = { ...plan, date: '2026-10-01', repeat: 'daily', lastDoneDate: '2026-10-31' };
  const variants = [null, { ...plan, date: null, start: null, durationMin: null }, { ...plan, status: 'done' },
    { ...plan, repeat: 'weekly', repeatDays: [1] }, { ...plan, durationMin: 481 }, { ...plan, repeat: 'bogus' },
    { ...plan, id: 'bad' }, { ...plan, title: 1 }, { ...daily, repeatEndDate: '2026-10-31' },
    { ...daily, lastDoneDate: '2026-11-01' }];
  assert.deepEqual(duePlanReminders(variants, now, 5), []);
  assert.equal(duePlanReminders([daily], now, 5).length, 1);
  assert.equal(duePlanReminders([{ ...daily, repeat: 'weekly', repeatDays: [0] }], now, 5).length, 1);
});
test('reminders: foreground only, bounded independent cache, reload and changed time key', async () => {
  const storage = memory(), calls = [];
  let foreground = false;
  const options = { storage: () => storage, isForeground: () => foreground, onReminder: row => calls.push(row) };
  const controller = createPlanReminderController(options);
  assert.deepEqual(await controller.check([plan], now), []);
  foreground = true;
  await controller.check([plan], now);
  await controller.check([plan], now);
  assert.equal(calls.length, 1);
  await createPlanReminderController(options).check([plan], now);
  assert.equal(calls.length, 1);
  await controller.check([{ ...plan, start: '00:03' }], now);
  assert.equal(calls.length, 2);
  assert.deepEqual([...storage.rows.keys()], [REMINDER_STORAGE_KEY]);
  const many = Array.from({ length: 600 }, (_, i) => ({ ...plan, id: 'pl_' + i }));
  await controller.check(many, now);
  assert.equal(JSON.parse(storage.getItem(REMINDER_STORAGE_KEY)).length, 512);
});
test('reminders: pending callback deduplicates concurrent polls; failed dialog is retryable', async () => {
  let finish, count = 0;
  const controller = createPlanReminderController({ storage: () => { throw Error('unavailable'); }, isForeground: () => true,
    onReminder: () => { count++; return new Promise(resolve => { finish = resolve; }); } });
  const first = controller.check([plan], now);
  assert.deepEqual(await controller.check([plan], now), []);
  finish(); await first;
  assert.equal(count, 1);
  let fail = true;
  const retry = createPlanReminderController({ storage: () => memory(), isForeground: () => true,
    onReminder: () => { if (fail) throw Error('dialog unavailable'); } });
  await assert.rejects(retry.check([plan], now), /dialog unavailable/);
  fail = false;
  assert.equal((await retry.check([plan], now)).length, 1);
});
test('reminders: native minimal snapshot, deletion clears, completed occurrence excluded, bounded horizon', () => {
  const privatePlan = { ...plan, note: 'private note', apiKey: 'do not send', financial: 9 };
  const payload = buildNativePlanReminders([privatePlan], now);
  assert.deepEqual(Object.keys(payload.reminders[0]).sort(), ['key', 'id', 'title', 'date', 'start', 'startAt', 'triggerAt'].sort());
  assert.deepEqual(buildNativePlanReminders([], now), { version: 1, reminders: [] });
  const daily = { ...plan, date: '2026-10-01', repeat: 'daily', lastDoneDate: '2026-11-01' };
  const repeated = buildNativePlanReminders([daily], now, 5, 2);
  assert.equal(repeated.reminders.length, 0);
  assert.throws(() => buildNativePlanReminders([], now, 5, 31));
  assert.throws(() => buildNativePlanReminders(Array.from({ length: 257 }, (_, i) => ({ ...plan, id: 'pl_' + i })), now), /256/);
});
test('reminders: native delivered keys suppress a second popup on foreground return', async () => {
  const calls = [], nativeKeys = ['pl_a/2026-11-01/00:02'], acknowledgements = [];
  const controller = createPlanReminderController({ storage: () => memory(), isForeground: () => true,
    onReminder: row => calls.push(row), native: () => ({ getDeliveredReminderKeys: () => JSON.stringify(nativeKeys),
      ackPlanReminder: key => acknowledgements.push(key) }) });
  assert.deepEqual(await controller.check([plan], now), []);
  assert.equal(calls.length, 0);
  assert.equal((await controller.check([{ ...plan, start: '00:03' }], now)).length, 1);
  assert.equal(calls.length, 1);
  assert.deepEqual(acknowledgements, ['pl_a/2026-11-01/00:03']);
  await controller.check([plan], now); // 尚未弹过，此时原生已投递，前端过滤。
  await controller.check([plan], new Date(2026, 10, 1, 0, 1), 0);
  controller.acknowledge({ id: 'pl_a', key: 'pl_a/2026-11-01/00:02', startAt: 1 });
  assert.equal((await controller.check([plan], now, 0)).length, 0);
  assert.ok(acknowledgements.includes('pl_a/2026-11-01/00:02'));
  const damaged = createPlanReminderController({ storage: () => memory(), isForeground: () => true,
    onReminder: row => calls.push(row), native: () => ({ getDeliveredReminderKeys: () => '{bad JSON' }) });
  assert.equal((await damaged.check([plan], now)).length, 1);
});
test('reminders: explicit bridge calls and preview use external callback without persisting', async () => {
  const calls = [], storage = memory();
  const controller = createPlanReminderController({ storage: () => storage, onReminder: row => calls.push(row), native: () => ({
    syncPlanReminders: json => { calls.push(JSON.parse(json)); return '{"ok":true,"count":1}'; },
    requestReminderPermission: () => { calls.push('permission'); return '{"ok":true,"pending":true}'; }
  }) });
  assert.equal(calls.length, 0);
  assert.equal(controller.syncNative([plan], now).ok, true);
  assert.equal(controller.requestPermission().pending, true);
  await controller.test(now);
  assert.equal(calls.at(-1).preview, true);
  assert.equal(storage.rows.size, 0);
  assert.deepEqual(createPlanReminderController({ onReminder() {}, native: () => null }).requestPermission(), { ok: false, error: 'UNSUPPORTED' });
});
