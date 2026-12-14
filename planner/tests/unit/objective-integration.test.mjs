import test from 'node:test';
import assert from 'node:assert/strict';
import { createRixu, createStorage, STORAGE_KEY, exportBackup, parseBackup, emptyState } from '../../web/src/index.js';
import { objectiveProgress, effortContext } from '../../web/src/domain/objectives.js';

function setup(raw) {
  const map = new Map(raw ? [[STORAGE_KEY, raw]] : []); let failed = '';
  const app = createRixu({ host: {}, clock: () => +new Date('2026-11-11T10:00:00'), storage: createStorage(() => ({ getItem: k => map.get(k) ?? null, setItem(k, v) { if (k === failed) throw Error('quota'); map.set(k, v); } })) });
  const goal = app.objectives.saveGoal({ title: '英语学习', metric: 'minutes' });
  const child = app.objectives.saveChild(goal, { title: '阅读', target: 60 });
  const ref = { goalId: goal, childId: child };
  const plan = app.plans.create({ title: '读一章', date: '2026-11-11', start: '10:00', durationMin: 30, objectiveRef: ref });
  return { app, map, goal, child, ref, plan, state: () => app.store.getState(), fail: k => { failed = k; } };
}
test('real store: independent effort, atomic completion+points+effort, undo and redo stay separate', () => {
  const f = setup(), a = f.app; a.rewards.enable(true); const wish = a.rewards.save({ title: '旅行', targetUnits: 10000 });
  a.objectives.recordEffort(f.plan, '2026-11-11', { units: 10, requestId: 'separate', ...f.ref });
  assert.equal(f.state().plans[0].status, 'todo'); assert.equal(f.state().life.entries.length, 0);
  assert.equal(effortContext(f.state(), f.state().plans[0], '2026-11-11').defaultUnits, 20);
  const award = { units: 125, rewardId: wish, requestId: 'done', effort: { units: 20, ...f.ref } };
  const before = f.state(); f.fail(STORAGE_KEY);
  assert.throws(() => a.plans.setDone(f.plan, true, '2026-11-11', award), /保存/);
  assert.equal(f.state(), before); f.fail(''); a.plans.setDone(f.plan, true, '2026-11-11', award);
  a.plans.setDone(f.plan, true, '2026-11-11', award);
  assert.equal(f.state().plans[0].status, 'done'); assert.equal(f.state().objectives.efforts.length, 2);
  assert.equal(objectiveProgress(f.state().objectives, f.goal).actual, 30);
  a.plans.setDone(f.plan, false); assert.equal(f.state().life.entries.reduce((n, e) => n + e.units, 0), 0);
  assert.equal(objectiveProgress(f.state().objectives, f.goal).actual, 30);
  assert.equal(effortContext(f.state(), f.state().plans[0], '2026-11-11').defaultUnits, 0);
  a.plans.setDone(f.plan, true, '2026-11-11', { ...award, requestId: 'redo', effort: { units: 0, ...f.ref } });
  assert.equal(f.state().objectives.efforts.length, 2);
  assert.equal(f.state().life.entries.reduce((n, e) => n + e.units, 0), 125);
});
test('real store: quota caps, history corrections and deletion survive backup roundtrip', () => {
  const f = setup(), a = f.app; a.objectives.saveChild(f.goal, { target: 600 }, f.child);
  const c2 = a.objectives.saveChild(f.goal, { title: '听力', target: 600 });
  const p2 = a.plans.create({ title: '听力计划', date: '2026-11-11', start: '11:00', durationMin: 20, objectiveRef: { goalId: f.goal, childId: c2 } });
  const e = a.objectives.recordEffort(f.plan, null, { units: 900, requestId: 'a' });
  a.objectives.recordEffort(p2, null, { units: 300, requestId: 'b' });
  let p = objectiveProgress(f.state().objectives, f.goal);
  assert.deepEqual([p.actual, p.effective, p.extra, p.percent, p.achieved], [1200, 900, 300, 75, false]);
  a.objectives.status(f.goal, 'archived');
  assert.throws(() => a.objectives.recordEffort(f.plan, null, { units: 1, requestId: 'blocked' }), /暂停|归档/);
  a.objectives.editEffort(e, { units: 600 }); a.objectives.voidEffort(e); a.plans.remove(f.plan);
  assert.deepEqual(parseBackup(exportBackup(f.state())).objectives, f.state().objectives);
  p = objectiveProgress(f.state().objectives, f.goal); assert.equal(p.actual, 300);
});
test('real store: daily parent and AI execution share the same effort occurrence', () => {
  const f = setup(), a = f.app;
  const parent = a.plans.create({ title: '每日阅读', dailyMin: 30, objectiveRef: f.ref });
  const execution = a.plans.create({ title: '今天阅读', date: '2026-11-11', start: '11:00', durationMin: 30, sourceGoalId: parent, goalDurationMin: 30 });
  a.objectives.recordEffort(parent, '2026-11-11', { units: 10, requestId: 'parent' });
  let p = f.state().plans.find(p => p.id === execution);
  assert.deepEqual(p.objectiveRef, f.ref); assert.equal(effortContext(f.state(), p, '2026-11-11').defaultUnits, 20);
  a.plans.setDone(execution, true, '2026-11-11', { units: 0, requestId: 'day', effort: { units: 20, ...f.ref } });
  a.plans.setDone(parent, true, '2026-11-11', { units: 0, requestId: 'parent-done', effort: { units: 30, ...f.ref } });
  assert.equal(f.state().objectives.efforts.reduce((n, e) => n + e.units, 0), 30);
  a.plans.remove(parent); p = f.state().plans.find(p => p.id === execution);
  assert.equal(effortContext(f.state(), p, '2026-11-12').actual, 30);
});
test('v5 upgrade stores exact raw bytes; backup failure prevents the first goal commit', () => {
  const old = emptyState(); old.schemaVersion = 5; delete old.objectives;
  const raw = JSON.stringify(old), map = new Map([[STORAGE_KEY, raw]]); let fail = true;
  const app = createRixu({ host: {}, storage: createStorage(() => ({ getItem: k => map.get(k) ?? null, setItem(k, v) { if (fail && k.endsWith('before-v6')) throw Error('quota'); map.set(k, v); } })) });
  assert.throws(() => app.objectives.saveGoal({ title: '新目标', metric: 'count' }), /保存/);
  assert.equal(app.store.getState().objectives.goals.length, 0); assert.equal(map.get(STORAGE_KEY), raw);
  fail = false; app.objectives.saveGoal({ title: '新目标', metric: 'count' });
  assert.equal(map.get(STORAGE_KEY + '.before-v6'), raw); assert.equal(JSON.parse(map.get(STORAGE_KEY)).schemaVersion, 6);
});
test('first goal pins atomically, linked edits require persistence, and effort identity cannot move', () => {
  const f = setup(), a = f.app; assert.equal(f.state().objectives.primaryId, f.goal);
  f.fail(STORAGE_KEY); const before = f.state();
  assert.throws(() => a.plans.update(f.plan, { title: '未保存' }), /保存/); assert.equal(f.state(), before);
  f.fail(''); a.objectives.recordEffort(f.plan, null, { units: 1, requestId: 'locked' });
  const parent = a.plans.create({ title: '每日阅读', dailyMin: 30, objectiveRef: f.ref });
  assert.throws(() => a.plans.update(f.plan, { sourceGoalId: parent, goalDurationMin: 30 }), /执行来源/);
  const second = a.plans.create({ title: '独立阅读', date: '2026-11-11', start: '12:00', durationMin: 30, objectiveRef: f.ref });
  assert.throws(() => a.objectives.recordEffort(second, null, { units: 1, requestId: 'locked' }), /其他投入/);
  for (const units of [-1, 1.5, NaN]) assert.throws(() => a.plans.setDone(second, true, '2026-11-11', { units: 0, requestId: 'bad', effort: { units, ...f.ref } }), /投入/);
  assert.equal(f.state().plans.find(p => p.id === second).status, 'todo');
  a.plans.setDone(second, true, '2026-11-11', { units: 0, requestId: 'a'.repeat(100), effort: { units: 1, ...f.ref } });
  assert.equal(f.state().objectives.efforts.length, 2);
});
