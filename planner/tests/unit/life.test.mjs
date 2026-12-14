import test from 'node:test';
import assert from 'node:assert/strict';
import { createRixu, emptyState, createStorage, STORAGE_KEY, parseBackup, exportBackup, localDate, isDoneOn } from '../../web/src/index.js';
import { score, rewardTotal } from '../../web/src/domain/rewards.js';
import { itemDue, routineToday } from '../../web/src/domain/routines.js';
import { lifeProjection } from '../../web/src/ui/life-native.js';

function fixture() {
  let now = +new Date('2026-11-06T10:00:00'), fail = false;
  const map = new Map();
  const storage = createStorage(() => ({ getItem: k => map.get(k) ?? null, setItem: (k, v) => { if (fail) throw Error('quota'); map.set(k, v); } }));
  const app = createRixu({ storage, clock: () => now, host: {} });
  app.rewards.enable(true);
  const rewardId = app.rewards.save({ title: '耳机', targetUnits: 100000 });
  const plan = extra => app.plans.create({ title: '学习', date: '2026-11-06', start: '10:00', durationMin: 30, ...extra });
  let serial = 0;
  const grant = (planId, units = 2000, date = localDate(new Date(now)), requestId = 'grant_' + (++serial)) => app.plans.setDone(planId, true, date, { rewardId, units, requestId });
  return { app, map, rewardId, plan, grant, life: () => app.store.getState().life, fail: v => { fail = v; }, time: value => { now = +new Date(value); } };
}
test('rewarded completion, persistence failure, idempotent retry, reversal and reload stay atomic', () => {
  const f = fixture(), p = f.plan();
  f.fail(true); assert.throws(() => f.grant(p), /保存/);
  assert.equal(f.app.store.getState().plans[0].status, 'todo'); assert.equal(f.life().entries.length, 0);
  f.fail(false); f.grant(p); f.grant(p);
  assert.equal(rewardTotal(f.life(), f.rewardId), 2000); assert.equal(f.life().entries.length, 1);
  f.app.plans.setDone(p, false); assert.equal(rewardTotal(f.life(), f.rewardId), 0);
  f.grant(p); assert.equal(rewardTotal(f.life(), f.rewardId), 2000);
  assert.equal(parseBackup(exportBackup(f.app.store.getState())).life.entries.length, 3);
});
test('time windows use exclusive scoring tiers, midnight boundary and no early reward on backfill', () => {
  const rule = { baseUnits: 2000, mode: 'deadline', end: '12:00', early: '10:00' };
  assert.equal(score(rule, '2026-11-06', +new Date('2026-11-06T10:00:00')), 3000);
  assert.equal(score(rule, '2026-11-06', +new Date('2026-11-06T12:00:00')), 2000);
  assert.equal(score(rule, '2026-11-06', +new Date('2026-11-06T12:00:01')), 1000);
  assert.equal(score(rule, '2026-11-06', +new Date('2026-11-06T09:00:00'), true), 2000);
  const night = { baseUnits: 1000, mode: 'window', start: '22:30', end: '00:30' };
  assert.throws(() => score(night, '2026-11-06', +new Date('2026-11-06T22:29:00')), /还没到/);
  assert.equal(score(night, '2026-11-06', +new Date('2026-11-07T00:30:00')), 1500);
  assert.equal(score(night, '2026-11-06', +new Date('2026-11-07T00:15:00'), true), 1500);
  assert.equal(score(night, '2026-11-06', +new Date('2026-11-07T00:30:01')), 500);
});
test('daily parent and child share one award, even after deleting the parent', () => {
  const f = fixture();
  const parent = f.plan({ date: null, start: null, durationMin: null, dailyMin: 30 });
  const child = f.plan({ sourceGoalId: parent, goalDurationMin: 30 });
  f.grant(parent); f.grant(child);
  assert.equal(rewardTotal(f.life(), f.rewardId), 2000);
  f.app.plans.remove(parent); f.app.plans.setDone(child, false);
  assert.equal(rewardTotal(f.life(), f.rewardId), 0);
  f.grant(child); assert.equal(rewardTotal(f.life(), f.rewardId), 2000);
  f.time('2026-11-08T10:00:00'); f.app.plans.setDone(child, false);
  assert.equal(rewardTotal(f.life(), f.rewardId), 0, 'detached execution always uses its original date');
});
test('recurring completions retain older dates and never double-credit a changed template', () => {
  const f = fixture(), p = f.plan({ repeat: 'daily' });
  f.grant(p, 2000, '2026-11-06');
  f.time('2026-11-07T10:00:00'); f.grant(p, 2000, '2026-11-07');
  assert.equal(isDoneOn(f.app.store.getState().plans[0], '2026-11-06'), true);
  f.app.plans.setDone(p, false, '2026-11-06'); assert.equal(rewardTotal(f.life(), f.rewardId), 2000);
  f.grant(p, 2000, '2026-11-06'); assert.equal(rewardTotal(f.life(), f.rewardId), 4000);
});
test('self-check cadence is anchored, ordered steps and skip/undo use transactional rewards', () => {
  const f = fixture();
  const rt = f.app.routines.save({ title: '护肤', anchor: '2026-11-06', strict: true, items: [{ title: '洁面' }, { title: '面膜', interval: 3 }] });
  const items = f.life().routines[0].items;
  f.app.rewards.bind('routine', items[1].id, { rewardId: f.rewardId, baseUnits: 1000 });
  assert.equal(itemDue(items[1], '2026-11-08', '2026-11-06'), false);
  assert.equal(itemDue(items[1], '2026-11-09', '2026-11-06'), true);
  assert.throws(() => f.app.routines.complete(rt, '2026-11-06', items[1].id), /前面/);
  f.app.routines.complete(rt, '2026-11-06', items[0].id, 'skipped');
  f.app.routines.complete(rt, '2026-11-06', items[1].id); assert.equal(rewardTotal(f.life(), f.rewardId), 1000);
  assert.throws(() => f.app.routines.complete(rt, '2026-11-06', items[0].id, 'todo'), /后面/);
  f.app.routines.complete(rt, '2026-11-06', items[1].id, 'todo'); assert.equal(rewardTotal(f.life(), f.rewardId), 0);
  f.app.routines.move(rt, items[1].id, -1);
  assert.equal(f.life().occurrences[0].items[0].id, items[0].id, 'today snapshot survives reorder');
});
test('cross-midnight routine belongs to previous day and archived templates keep history', () => {
  const f = fixture(), rt = f.app.routines.save({ title: '睡前', anchor: '2026-11-06', start: '22:30', end: '00:30', items: [{ title: '收起手机' }] });
  f.time('2026-11-07T00:15:00');
  const o = routineToday(f.life(), new Date('2026-11-07T00:15:00'))[0]; assert.equal(o.date, '2026-11-06');
  f.app.routines.complete(rt, o.date, o.items[0].id);
  f.app.routines.remove(rt); assert.equal(f.life().occurrences.length, 1);
});
test('v2 migration keeps exact original before v3 commit; rejected backups cannot forge scores', () => {
  const old = emptyState(); old.schemaVersion = 2; delete old.life;
  const raw = JSON.stringify(old), map = new Map([[STORAGE_KEY, raw]]);
  const storage = createStorage(() => ({ getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) }));
  const app = createRixu({ storage, host: {} }); app.rewards.enable(true);
  assert.equal(map.get(STORAGE_KEY + '.before-v3'), raw);
  assert.equal(JSON.parse(map.get(STORAGE_KEY)).schemaVersion, 6);
  const f = fixture(), p = f.plan();  f.grant(p);
  const forged = JSON.parse(exportBackup(f.app.store.getState())); forged.life.entries[0].units++;
  assert.throws(() => parseBackup(JSON.stringify(forged)), /不一致/);
});
test('native projection includes overnight history and strips all AI credentials and unrelated content', () => {
  const f = fixture();
  f.app.routines.save({ title: '夜间', anchor: '2026-11-06', start: '22:30', end: '00:30', items: [{ title: '护肤', note: '不应进入投影的说明' }] });
  f.app.settings.update({ apiKey: 'SECRET-DO-NOT-EXPORT' });
  const p = lifeProjection(f.app.store.getState(), new Date('2026-11-07T00:10:00'), true);
  assert.equal(p.days.length, 8); assert.equal(p.days[0].date, '2026-11-06');
  assert.equal(p.days[0].routines[0].title, '夜间');
  assert.equal(JSON.stringify(p).includes('SECRET-DO-NOT-EXPORT'), false);
  assert.equal(JSON.stringify(p).includes('不应进入投影'), false);
});
test('manual redo uses its confirmed amount without revaluing earlier receipts; paused wishes allow zero completion', () => {
  const f = fixture(), p = f.plan();  f.grant(p);
  f.app.plans.setDone(p, false);
  f.grant(p, 4000); assert.equal(rewardTotal(f.life(), f.rewardId), 4000);
  assert.equal(f.life().completions[0].units, 2000);
  f.app.rewards.status(f.rewardId, 'paused'); f.app.plans.setDone(p, false);
  assert.equal(rewardTotal(f.life(), f.rewardId), 0);
  const second = f.plan();
  assert.throws(() => f.grant(second), /不可加分/);
  f.app.plans.setDone(second); assert.equal(rewardTotal(f.life(), f.rewardId), 0);
});
test('schema migration write failure keeps original bytes and no completed state', () => {
  const old = emptyState(); old.schemaVersion = 2; delete old.life;
  const raw = JSON.stringify(old), map = new Map([[STORAGE_KEY, raw]]);
  const app = createRixu({ host: {}, storage: createStorage(() => ({ getItem: k => map.get(k) ?? null, setItem: (k, v) => { if (k === STORAGE_KEY) throw Error('disk full'); map.set(k, v); } })) });
  assert.throws(() => app.rewards.enable(true), /保存/);
  assert.equal(map.get(STORAGE_KEY), raw); assert.equal(app.store.getState().life.enabled, false);
});
