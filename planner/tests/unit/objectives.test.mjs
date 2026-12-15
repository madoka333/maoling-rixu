import test from 'node:test';
import assert from 'node:assert/strict';
import {
  objectiveDefaults, validateObjectives, objectiveProgress, createProgressReader, effortContext,
  addEffortToState, createObjectives
} from '../../web/src/domain/objectives.js';
import { renderObjectives, renderObjectiveSheet } from '../../web/src/screens/objectives.js';

const T0 = 1_700_000_000_000;
const REF = { goalId: 'og_1', childId: 'oc_1' };

function goal(overrides = {}) {
  return {
    id: 'og_1', title: '阅读', note: '', metric: 'count', dueDate: null, status: 'active',
    createdAt: T0, updatedAt: T0, children: [], ...overrides
  };
}
function child(overrides = {}) {
  return { id: 'oc_1', title: '第一章', note: '', target: 10, createdAt: T0, updatedAt: T0, ...overrides };
}
function effort(overrides = {}) {
  return {
    id: 'oe_1', goalId: 'og_1', childId: 'oc_1', planId: 'pl_1', sourceId: 'pl_1',
    occurrenceDate: '2026-10-20', units: 1, note: '', active: true, at: T0, updatedAt: T0,
    metric: 'count', planTitle: '计划', goalTitle: '阅读', childTitle: '第一章', ...overrides
  };
}
function stateWith(objectives, plans = []) {
  return { objectives, plans, life: { enabled: false, entries: [], completions: [] } };
}
function plan(overrides = {}) {
  return {
    id: 'pl_1', title: '读书', note: '', date: '2026-10-20', start: '09:00', durationMin: 25,
    priority: 'medium', status: 'todo', repeat: 'none', repeatDays: [], repeatEndDate: null,
    lastDoneDate: null, aiPlanningDate: null, createdAt: T0, updatedAt: T0, ...overrides
  };
}
function fakeStore(initial) {
  let state = structuredClone(initial);
  const calls = [];
  let failNext = false;
  return {
    getState: () => state,
    update(mutator, options = {}) {
      calls.push(options);
      const draft = structuredClone(state);
      const result = mutator(draft);
      const next = { ...draft, objectives: validateObjectives(draft.objectives) };
      if (options.requirePersist && failNext) {
        failNext = false;
        throw Object.assign(new Error('模拟保存失败'), { code: 'PERSIST_FAILED' });
      }
      state = next;
      return result;
    },
    failNextSave() { failNext = true; },
    calls
  };
}

test('默认值、规范深克隆与完整校验', () => {
  assert.deepEqual(objectiveDefaults(), { primaryId: null, goals: [], efforts: [] });
  assert.deepEqual(validateObjectives(undefined), objectiveDefaults());

  const raw = {
    primaryId: 'og_1',
    goals: [goal({ children: [child()] })],
    efforts: [effort({ units: 15, occurrenceDate: null, planTitle: '已删除计划' })]
  };
  const normalized = validateObjectives(raw);
  assert.notEqual(normalized, raw);
  assert.notEqual(normalized.goals[0], raw.goals[0]);
  assert.equal(normalized.goals[0].children[0].target, 10);
  assert.equal(normalized.efforts[0].occurrenceDate, null);
  raw.goals[0].title = '外部修改';
  normalized.goals[0].children[0].target = 99;
  assert.equal(normalized.goals[0].title, '阅读');
  assert.equal(raw.goals[0].children[0].target, 10);

  assert.throws(() => validateObjectives({ goals: [goal({ metric: 'hours' })] }), /计量方式/);
  assert.throws(() => validateObjectives({ goals: [goal({ status: 'done' })] }), /状态/);
  assert.throws(() => validateObjectives({ goals: [goal({ dueDate: '2026-02-30' })] }), /截止日期/);
  assert.throws(() => validateObjectives({ goals: [goal({ createdAt: -1 })] }), /时间戳/);
  assert.throws(() => validateObjectives({ goals: [goal({ children: [child({ target: 0 })] })] }), /额度/);
  assert.throws(() => validateObjectives({
    goals: [goal({ children: [child()] }), goal({ id: 'og_2', children: [child()] })]
  }), /ID 无效或重复/);
  assert.throws(() => validateObjectives({ goals: [goal({ children: [child()] })], primaryId: 'missing' }), /主目标不存在/);
  assert.throws(() => validateObjectives({
    goals: [goal({ status: 'archived', children: [child()] })], primaryId: 'og_1'
  }), /归档/);

  assert.throws(() => validateObjectives({
    goals: [goal({ children: [child()] })],
    efforts: [effort({ metric: 'minutes' })]
  }), /计量方式/);
  assert.throws(() => validateObjectives({
    goals: [goal({ children: [child()] })], efforts: [effort({ goalId: 'missing' })]
  }), /目标不存在/);
  assert.throws(() => validateObjectives({
    goals: [goal({ children: [child()] })], efforts: [effort({ childId: 'missing' })]
  }), /小目标不存在/);
  assert.throws(() => validateObjectives({
    goals: [goal({ children: [child()] })], efforts: [effort({ occurrenceDate: '2026-13-01' })]
  }), /发生日期/);
  assert.throws(() => validateObjectives({
    goals: [goal({ metric: 'minutes', children: [child({ target: 2000 })] })],
    efforts: [effort({ metric: 'minutes', units: 1441 })]
  }), /1440/);
  assert.throws(() => validateObjectives({
    goals: [goal({ children: [child()] })], efforts: [effort({ units: 100001 })]
  }), /100000/);
  assert.throws(() => validateObjectives({
    goals: [goal({ children: [child()] })], efforts: [effort({ active: 1 })]
  }), /状态/);

  const oldPlan = validateObjectives({
    goals: [goal({ children: [child()] })],
    efforts: [effort({ planId: 'pl_deleted', sourceId: 'pl_deleted' })]
  });
  assert.equal(oldPlan.efforts[0].planTitle, '计划');
});

test('进度按实际、封顶有效量和分别达标计算', () => {
  const objectives = {
    ...objectiveDefaults(),
    goals: [goal({
      metric: 'count',
      children: [child({ id: 'oc_1', target: 10 }), child({ id: 'oc_2', title: '第二章', target: 10 })]
    })],
    efforts: [
      effort({ id: 'oe_1', childId: 'oc_1', units: 15 }),
      effort({ id: 'oe_2', childId: 'oc_2', units: 5 }),
      effort({ id: 'oe_3', childId: 'oc_1', units: 100, active: false })
    ]
  };
  let progress = objectiveProgress(objectives, 'og_1');
  assert.equal(progress.target, 20);
  assert.equal(progress.actual, 20);
  assert.equal(progress.effective, 15);
  assert.equal(progress.extra, 5);
  assert.equal(progress.percent, 75);
  assert.equal(progress.achieved, false);
  assert.deepEqual(progress.children.map(c => [c.id, c.actual, c.effective, c.extra, c.percent, c.achieved]), [
    ['oc_1', 15, 10, 5, 100, true],
    ['oc_2', 5, 5, 0, 50, false]
  ]);

  objectives.efforts.push(effort({ id: 'oe_4', childId: 'oc_2', units: 5 }));
  progress = objectiveProgress(objectives, 'og_1');
  assert.equal(progress.actual, 25);
  assert.equal(progress.effective, 20);
  assert.equal(progress.extra, 5);
  assert.equal(progress.percent, 100);
  assert.equal(progress.achieved, true);

  objectives.goals.push(goal({ id: 'og_empty', children: [] }));
  const empty = objectiveProgress(objectives, 'og_empty');
  assert.equal(empty.achieved, false);
  assert.equal(empty.percent, 0);
  assert.equal(objectiveProgress(objectives, 'missing'), null);
});

test('发生项上下文：父项回退、默认剩余、按 sourceId+occurrenceDate 汇总', () => {
  const objectives = {
    ...objectiveDefaults(),
    goals: [goal({ metric: 'minutes', children: [child({ target: 100 })], status: 'active' })]
  };
  const parent = plan({ id: 'pl_parent', dailyMin: 30, date: null, start: null, durationMin: null, objectiveRef: { ...REF } });
  const execution = plan({ id: 'pl_day', sourceGoalId: 'pl_parent', date: '2026-10-20', durationMin: 30 });
  const state = stateWith(objectives, [parent, execution]);

  const parentContext = effortContext(state, parent, '2026-10-20');
  assert.equal(parentContext.sourceId, 'pl_parent');
  assert.equal(parentContext.date, '2026-10-20');
  assert.equal(parentContext.defaultUnits, 30);
  assert.equal(parentContext.canRecord, true);
  assert.deepEqual(parentContext.ref, REF);

  const childContext = effortContext(state, execution, '2026-10-20');
  assert.equal(childContext.sourceId, 'pl_parent');
  assert.equal(childContext.date, '2026-10-20');
  assert.equal(childContext.defaultUnits, 30);

  const effortId = addEffortToState(state, parent, '2026-10-20', {
    units: 10, requestId: 'first', goalId: 'og_1', childId: 'oc_1'
  }, T0);
  assert.equal(effortId, 'oe_first');
  assert.equal(effortContext(state, parent, '2026-10-20').actual, 10);
  assert.equal(effortContext(state, execution, '2026-10-20').actual, 10);
  assert.equal(effortContext(state, execution, '2026-10-20').defaultUnits, 20);
  assert.equal(effortContext(state, execution, '2026-10-21').actual, 10,
    '固定日期执行项按其自身发生日期汇总');

  objectives.goals[0].status = 'paused';
  assert.equal(effortContext(state, parent, '2026-10-20').canRecord, false);
  assert.throws(() => addEffortToState(state, parent, '2026-10-20', {
    units: 1, requestId: 'paused', goalId: 'og_1', childId: 'oc_1'
  }, T0), /暂停|归档/);

  const countState = stateWith({
    ...objectiveDefaults(),
    goals: [goal({ metric: 'count', children: [child({ target: 1 })] })]
  }, [plan({ objectiveRef: { ...REF } })]);
  assert.equal(effortContext(countState, countState.plans[0], '2026-10-20').defaultUnits, 1);
  addEffortToState(countState, countState.plans[0], '2026-10-20', {
    units: 1, requestId: 'count', goalId: 'og_1', childId: 'oc_1'
  }, T0);
  const done = effortContext(countState, countState.plans[0], '2026-10-20');
  assert.equal(done.actual, 1);
  assert.equal(done.defaultUnits, 0);
  assert.equal(done.canRecord, true, '达标不阻止继续记录');
});

test('投入记录：幂等、撤销重放、额度上限、归属校验和快照', () => {
  const state = stateWith({
    ...objectiveDefaults(),
    goals: [goal({ metric: 'minutes', children: [child({ target: 5 })] })]
  }, [plan({ objectiveRef: { ...REF } })]);
  const p = state.plans[0];
  assert.equal(addEffortToState(state, p, '2026-10-20', { units: 0, requestId: 'zero' }, T0), null);
  assert.equal(state.objectives.efforts.length, 0);

  assert.throws(() => addEffortToState(state, p, '2026-10-20', {
    units: 1, requestId: 'bad token', goalId: 'og_1', childId: 'oc_1'
  }, T0), /确认标识/);
  assert.throws(() => addEffortToState(state, p, '2026-10-20', {
    units: 1, requestId: 'wrong', goalId: 'og_1', childId: 'other'
  }, T0), /归属/);
  assert.throws(() => addEffortToState(state, p, '2026-10-20', {
    units: 1441, requestId: 'too-many', goalId: 'og_1', childId: 'oc_1'
  }, T0), /1440/);

  const id = addEffortToState(state, p, '2026-10-20', {
    units: 20, requestId: 'over', goalId: 'og_1', childId: 'oc_1', note: ' 超额也记录 '
  }, T0);
  assert.equal(id, 'oe_over');
  assert.equal(state.objectives.efforts.length, 1);
  assert.equal(state.objectives.efforts[0].note, '超额也记录');
  assert.equal(state.objectives.efforts[0].metric, 'minutes');
  assert.equal(state.objectives.efforts[0].planId, 'pl_1');
  assert.equal(state.objectives.efforts[0].goalTitle, '阅读');
  assert.equal(state.objectives.efforts[0].childTitle, '第一章');
  assert.equal(state.objectives.efforts[0].units, 20, '超过目标额度仍可记录');
  assert.equal(p.status, 'todo');
  assert.deepEqual(state.life.entries, []);

  const count = state.objectives.efforts.length;
  assert.equal(addEffortToState(state, p, '2026-10-20', {
    units: 2, requestId: 'over', goalId: 'og_1', childId: 'oc_1'
  }, T0), id);
  assert.equal(state.objectives.efforts.length, count, '同 token 不重复创建');

  state.objectives.efforts[0].active = false;
  assert.throws(() => addEffortToState(state, p, '2026-10-20', {
    units: 1, requestId: 'over', goalId: 'og_1', childId: 'oc_1'
  }, T0), /撤销|重放/);
});

test('创建 API：增改、计量方式锁定、删除约束和必存事务', () => {
  const store = fakeStore(stateWith(objectiveDefaults(), [plan(), plan({ id: 'pl_2', title: '第二计划' })]));
  const api = createObjectives(store, () => T0);
  const goalId = api.saveGoal({ title: ' 阅读 ', note: ' 说明 ', metric: 'minutes', dueDate: '2026-12-31' });
  assert.match(goalId, /^og_[A-Za-z0-9_-]+$/);
  const childId = api.saveChild(goalId, { title: ' 第一章 ', target: 30 });
  assert.match(childId, /^oc_[A-Za-z0-9_-]+$/);
  let saved = store.getState().objectives.goals[0];
  assert.equal(saved.title, '阅读');
  assert.equal(saved.note, '说明');
  assert.equal(saved.children[0].title, '第一章');
  assert.equal(saved.children[0].target, 30);

  api.saveGoal({ title: '改标题', metric: 'minutes' }, goalId);
  assert.equal(store.getState().objectives.goals[0].title, '改标题');
  assert.throws(() => api.saveGoal({ title: '改计量', metric: 'count' }, goalId), /不能修改计量方式/);
  assert.throws(() => api.saveGoal({ title: '不存在', metric: 'minutes' }, 'og_missing'), /目标不存在/);
  assert.throws(() => api.saveChild(goalId, { title: '超额', target: 1_000_001 }), /额度/);
  assert.equal(store.getState().objectives.goals[0].children.length, 1);

  const freeId = api.saveChild(goalId, { title: '无引用', target: 5 });
  assert.equal(api.removeChild(goalId, freeId).id, freeId);
  assert.equal(store.getState().objectives.goals[0].children.length, 1);

  api.attachPlan('pl_1', { goalId, childId });
  api.recordEffort('pl_1', '2026-10-20', { units: 4, requestId: 'locked' });
  assert.throws(() => api.saveGoal({ title: '再改计量', metric: 'count' }, goalId), /不能修改计量方式/);
  assert.throws(() => api.removeChild(goalId, childId), /投入记录/);

  const secondGoal = api.saveGoal({ title: '第二目标', metric: 'minutes' });
  const usedChild = api.saveChild(secondGoal, { title: '已关联', target: 10 });
  const freeSecond = api.saveChild(secondGoal, { title: '待删除', target: 10 });
  api.attachPlan('pl_2', { goalId: secondGoal, childId: usedChild });
  assert.throws(() => api.removeChild(secondGoal, usedChild), /关联计划/);
  api.removeChild(secondGoal, freeSecond);

  assert.ok(store.calls.length > 0 && store.calls.every(call => call.requirePersist === true));
});

test('状态、主目标与计划归属传播、历史修正和归档拦截', () => {
  const parent = plan({ id: 'pl_parent', dailyMin: 30, date: null, start: null, durationMin: null });
  const day1 = plan({ id: 'pl_day1', sourceGoalId: 'pl_parent', date: '2026-10-20', durationMin: 30 });
  const day2 = plan({ id: 'pl_day2', sourceGoalId: 'pl_parent', date: '2026-10-21', durationMin: 30 });
  const independent = plan({ id: 'pl_ind', title: '独立' });
  const store = fakeStore(stateWith(objectiveDefaults(), [parent, day1, day2, independent]));
  const api = createObjectives(store, () => T0);
  const g1 = api.saveGoal({ title: '目标一', metric: 'minutes' });
  const g2 = api.saveGoal({ title: '目标二', metric: 'minutes' });
  const g3 = api.saveGoal({ title: '目标三', metric: 'minutes' });
  const c2 = api.saveChild(g2, { title: '小目标二', target: 60 });
  const c3 = api.saveChild(g3, { title: '小目标三', target: 60 });

  assert.equal(api.primary(g1), g1);
  assert.equal(store.getState().objectives.primaryId, g1);
  assert.equal(api.status(g1, 'archived'), 'archived');
  assert.equal(store.getState().objectives.primaryId, g2, '归档主目标后切下个 active');
  assert.throws(() => api.primary(g1), /归档/);
  assert.equal(api.primary(null), null);
  assert.equal(store.getState().objectives.primaryId, null);
  assert.equal(api.primary(g2), g2);

  api.attachPlan('pl_day1', { goalId: g2, childId: c2 });
  for (const p of store.getState().plans.filter(p => p.id !== 'pl_ind')) {
    assert.deepEqual(p.objectiveRef, { goalId: g2, childId: c2 });
  }
  const effortId = api.recordEffort('pl_day1', '2026-10-20', { units: 10, requestId: 'hist' });
  assert.match(effortId, /^oe_hist$/);
  assert.equal(api.editEffort(effortId, { units: 12, note: '修正', goalId: g3 }), effortId);
  let saved = store.getState().objectives.efforts[0];
  assert.equal(saved.units, 12);
  assert.equal(saved.note, '修正');
  assert.equal(saved.goalId, g2, '不能改归属');
  assert.equal(saved.childId, c2);
  assert.throws(() => api.editEffort(effortId, { units: 1441 }), /1440/);

  assert.throws(() => api.attachPlan('pl_day2', { goalId: g2, childId: null }), /归属|小目标/);
  assert.throws(() => api.attachPlan('pl_day2', { goalId: g3, childId: c3 }), /已有投入记录/);
  assert.throws(() => api.attachPlan('pl_day2', null), /已有投入记录/);
  assert.deepEqual(api.attachPlan('pl_day2', { goalId: g2, childId: c2 }), { goalId: g2, childId: c2 },
    '同一归属不算改关联');
  assert.throws(() => api.attachPlan('pl_ind', { goalId: g1, childId: null }), /归属|归档/);
  api.attachPlan('pl_ind', { goalId: g2, childId: c2 });
  api.attachPlan('pl_ind', null);
  assert.equal(store.getState().plans.find(p => p.id === 'pl_ind').objectiveRef, undefined);

  api.status(g2, 'paused');
  assert.throws(() => api.recordEffort('pl_day2', '2026-10-21', { units: 1, requestId: 'paused' }), /暂停|归档/);
  assert.equal(api.editEffort(effortId, { note: '暂停后修正' }), effortId, '历史可修正');
  assert.equal(api.voidEffort(effortId), effortId);
  assert.equal(store.getState().objectives.efforts[0].active, false);
  assert.equal(api.editEffort(effortId, { units: 3 }), effortId, '撤销后仍可修正历史');
  assert.equal(objectiveProgress(store.getState().objectives, g2).actual, 0);
  assert.equal(store.getState().plans.find(p => p.id === 'pl_day1').status, 'todo');
  assert.deepEqual(store.getState().life.entries, []);
});

test('失败不发布：校验失败和保存失败都保留旧状态', () => {
  const initial = stateWith({
    ...objectiveDefaults(),
    goals: [goal({ metric: 'minutes', children: [child()] })]
  }, [plan({ objectiveRef: { ...REF } })]);
  const store = fakeStore(initial);
  const api = createObjectives(store, () => T0);
  const before = JSON.stringify(store.getState());

  assert.throws(() => api.recordEffort('pl_1', '2026-10-20', {
    units: 1, requestId: 'wrong', goalId: 'og_1', childId: 'missing'
  }), /归属/);
  assert.equal(JSON.stringify(store.getState()), before);

  store.failNextSave();
  assert.throws(() => api.recordEffort('pl_1', '2026-10-20', {
    units: 1, requestId: 'disk', goalId: 'og_1', childId: 'oc_1'
  }), /保存失败/);
  assert.equal(JSON.stringify(store.getState()), before);
  assert.equal(store.getState().objectives.efforts.length, 0);

  const direct = structuredClone(initial);
  assert.throws(() => addEffortToState(direct, direct.plans[0], '2026-10-20', {
    units: 1, requestId: 'bad', goalId: 'og_1', childId: 'missing'
  }, T0));
  assert.equal(direct.objectives.efforts.length, 0);
});

test('目标列表共用本次投入汇总，撤销、超额和归档不串到其他目标', () => {
  const goals = [goal({ children: [child()] }),
    goal({ id: 'og_2', status: 'paused', children: [child({ id: 'oc_2' })] }),
    goal({ id: 'og_3', status: 'archived', children: [child({ id: 'oc_3' })] })];
  const efforts = [effort({ units: 12 }), effort({ units: 40, active: false }),
    effort({ goalId: 'og_2', childId: 'oc_2', units: 3 }), effort({ goalId: 'og_3', childId: 'oc_3', units: 4 })];
  const objectives = { goals, efforts, primaryId: goals[0].id };
  const read = createProgressReader(objectives);
  assert.deepEqual(goals.map(read), goals.map(g => objectiveProgress(objectives, g.id)));
  assert.deepEqual(goals.map(g => read(g).actual), [12, 3, 4]);
  assert.equal(read(goals[0]).extra, 2);
  efforts[0].active = false;
  assert.equal(createProgressReader(objectives)(goals[0]).actual, 0);
  assert.equal(read(goals[0]).actual, 12);
  let scans = 0;
  objectives.efforts = { *[Symbol.iterator]() { scans++; yield* efforts; } };
  renderObjectives({ state: stateWith(objectives), ui: {} });
  assert.equal(scans, 1);
  renderObjectives({ state: stateWith(objectives), ui: { objectiveArchive: true } });
  assert.equal(scans, 2);
});

test('目标详情和选择弹窗按原顺序列出关联计划，支持先出现的执行项及直接归属', () => {
  const objectives = { goals: [goal({ children: [child(), child({ id: 'oc_2' })] })], efforts: [] };
  const plans = [plan({ id: 'pl_child', sourceGoalId: 'pl_parent' }),
    plan({ id: 'pl_other', objectiveRef: { ...REF, goalId: 'other' }, sourceGoalId: 'pl_parent' }),
    plan({ id: 'pl_parent', objectiveRef: REF }), plan({ id: 'pl_missing', sourceGoalId: 'missing' }),
    plan({ id: 'pl_direct', objectiveRef: { ...REF, childId: 'oc_2' } })];
  const state = stateWith(objectives, plans);
  const detail = renderObjectives({ state, ui: {} });
  assert.deepEqual([...detail.matchAll(/data-action="open-plan" data-id="([^"]+)"/g)].map(m => m[1]),
    ['pl_child', 'pl_parent', 'pl_direct']);
  const picker = renderObjectiveSheet({ state, ui: { sheet: { type: 'objective-pick-plan', ...REF } } });
  assert.match(picker, /pl_child.*pl_parent/);
  assert.doesNotMatch(picker, /pl_other|pl_missing|pl_direct/);
});
