import { tr } from '../i18n/index.js';
import { assert, text } from '../core/errors.js';
import { validDate } from '../core/date.js';
import { id } from '../core/id.js';
import { planRewardSource, planRewardDate } from './rewards.js';

const MAX_STAMP = Number.MAX_SAFE_INTEGER;
const ID_RE = /^[A-Za-z0-9_-]{1,120}$/;
const SOURCE_RE = /^[A-Za-z0-9_:/.-]{1,180}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{1,105}$/;
const METRICS = ['minutes', 'count'];
const STATUSES = ['active', 'paused', 'archived'];
const stamp = value => Number.isSafeInteger(value) && value >= 0 && value <= MAX_STAMP;
const cleanId = value => typeof value === 'string' && ID_RE.test(value);
const cleanSource = value => typeof value === 'string' && SOURCE_RE.test(value);
const dueDateOf = value => {
  assert(value == null || value === '' || validDate(value), tr('目标截止日期无效'));
  return value == null || value === '' ? null : value;
};
const noteOf = value => text(value ?? '', 1000, tr('说明'), true);
const sameRef = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export function objectiveDefaults() {
  return { primaryId: null, goals: [], efforts: [] };
}

function effectiveRef(state, plan) {
  if (!plan) return null;
  if (plan.objectiveRef != null) return plan.objectiveRef;
  if (!plan.sourceGoalId) return null;
  return state.plans?.find(row => row.id === plan.sourceGoalId)?.objectiveRef ?? null;
}

function normalizeRef(state, ref) {
  assert(ref && typeof ref === 'object' && !Array.isArray(ref), tr('目标归属无效'));
  assert(cleanId(ref.goalId) && cleanId(ref.childId), tr('目标归属无效'));
  const goal = state.objectives?.goals?.find(goal => goal.id === ref.goalId);
  assert(goal, tr('目标不存在'));
  assert(goal.status !== 'archived', tr('已归档目标不能关联计划'));
  assert(goal.children.some(child => child.id === ref.childId), tr('小目标不存在'));
  return { goalId: ref.goalId, childId: ref.childId };
}

function effortKey(goalId, childId) {
  return `${goalId}\u0000${childId}`;
}

function childProgress(child, actualById) {
  const actual = actualById.get(effortKey(child.goalId, child.id)) ?? 0;
  const effective = Math.min(actual, child.target);
  return {
    ...child,
    actual,
    effective,
    extra: actual - effective,
    percent: child.target ? effective * 100 / child.target : 0,
    achieved: actual >= child.target
  };
}

export function objectiveProgress(objectives, goalId) {
  const goal = objectives?.goals?.find(goal => goal.id === goalId);
  return goal ? progressFromTotals(goal, effortTotals(objectives, goalId)) : null;
}

function effortTotals(objectives, onlyGoalId = null) {
  const actualById = new Map();
  for (const effort of objectives.efforts ?? []) {
    if (effort.active !== true || (onlyGoalId != null && effort.goalId !== onlyGoalId)) continue;
    const key = effortKey(effort.goalId, effort.childId);
    actualById.set(key, (actualById.get(key) ?? 0) + effort.units);
  }
  return actualById;
}

// Scope totals to one render. Never reuse them after a write or an undo.
export function createProgressReader(objectives) {
  const actualById = effortTotals(objectives);
  return goal => progressFromTotals(goal, actualById);
}

function progressFromTotals(goal, actualById) {
  const children = (goal.children ?? []).map(child => childProgress({ ...child, goalId: goal.id }, actualById));
  const target = children.reduce((sum, child) => sum + child.target, 0);
  const actual = children.reduce((sum, child) => sum + child.actual, 0);
  const effective = children.reduce((sum, child) => sum + child.effective, 0);
  return {
    goal,
    children: children.map(({ goalId: _goalId, ...child }) => child),
    target,
    actual,
    effective,
    extra: actual - effective,
    percent: target ? effective * 100 / target : 0,
    achieved: children.length > 0 && children.every(child => child.achieved)
  };
}

export function validateObjectives(raw) {
  if (raw == null) return objectiveDefaults();
  assert(typeof raw === 'object' && !Array.isArray(raw), tr('目标数据无效'));
  const rawGoals = raw.goals ?? [];
  const rawEfforts = raw.efforts ?? [];
  assert(Array.isArray(rawGoals) && rawGoals.length <= 200, tr('目标不能超过 200 个'));
  assert(Array.isArray(rawEfforts) && rawEfforts.length <= 20000, tr('投入记录不能超过 20000 条'));
  const ids = new Set();
  const goals = rawGoals.map(goal => {
    assert(goal && typeof goal === 'object' && !Array.isArray(goal), tr('目标无效'));
    assert(cleanId(goal.id) && !ids.has(goal.id), tr('目标 ID 无效或重复'));
    ids.add(goal.id);
    const metric = goal.metric;
    const status = goal.status;
    assert(METRICS.includes(metric), tr('计量方式无效'));
    assert(STATUSES.includes(status), tr('目标状态无效'));
    assert(stamp(goal.createdAt) && stamp(goal.updatedAt), tr('目标时间戳无效'));
    const rawChildren = goal.children ?? [];
    assert(Array.isArray(rawChildren) && rawChildren.length <= 100, tr('每个目标的小目标不能超过 100 个'));
    const children = rawChildren.map(child => {
      assert(child && typeof child === 'object' && !Array.isArray(child), tr('小目标无效'));
      assert(cleanId(child.id) && !ids.has(child.id), tr('小目标 ID 无效或重复'));
      ids.add(child.id);
      assert(Number.isSafeInteger(child.target) && child.target >= 1 && child.target <= 1_000_000,
        tr('小目标额度应为 1–1000000 的整数'));
      assert(stamp(child.createdAt) && stamp(child.updatedAt), tr('小目标时间戳无效'));
      return {
        id: child.id,
        title: text(child.title, 80, tr('小目标名称')),
        note: noteOf(child.note),
        target: child.target,
        createdAt: child.createdAt,
        updatedAt: child.updatedAt
      };
    });
    return {
      id: goal.id,
      title: text(goal.title, 80, tr('目标名称')),
      note: noteOf(goal.note),
      metric,
      dueDate: dueDateOf(goal.dueDate),
      status,
      createdAt: goal.createdAt,
      updatedAt: goal.updatedAt,
      children
    };
  });
  const goalsById = new Map(goals.map(goal => [goal.id, goal]));
  const efforts = rawEfforts.map(effort => {
    assert(effort && typeof effort === 'object' && !Array.isArray(effort), tr('投入记录无效'));
    assert(cleanId(effort.id) && !ids.has(effort.id), tr('投入记录 ID 无效或重复'));
    ids.add(effort.id);
    const goal = goalsById.get(effort.goalId);
    assert(goal, tr('投入记录关联的目标不存在'));
    assert(goal.children.some(child => child.id === effort.childId), tr('投入记录关联的小目标不存在'));
    assert(effort.metric === goal.metric, tr('投入记录计量方式与目标不一致'));
    assert(typeof effort.active === 'boolean', tr('投入记录状态无效'));
    assert(Number.isSafeInteger(effort.units) && effort.units > 0, tr('投入量应为正整数'));
    assert(goal.metric === 'minutes' ? effort.units <= 1440 : effort.units <= 100000,
      goal.metric === 'minutes' ? tr('单次投入不能超过 1440 分钟') : tr('单次投入不能超过 100000 次'));
    assert(cleanSource(effort.planId), tr('投入记录的计划来源无效'));
    assert(cleanSource(effort.sourceId), tr('投入记录的奖励来源无效'));
    assert(effort.occurrenceDate == null || validDate(effort.occurrenceDate), tr('投入发生日期无效'));
    assert(stamp(effort.at) && stamp(effort.updatedAt), tr('投入记录时间戳无效'));
    return {
      id: effort.id,
      goalId: effort.goalId,
      childId: effort.childId,
      planId: effort.planId,
      sourceId: effort.sourceId,
      occurrenceDate: effort.occurrenceDate ?? null,
      units: effort.units,
      note: noteOf(effort.note),
      active: effort.active,
      at: effort.at,
      updatedAt: effort.updatedAt,
      metric: effort.metric,
      planTitle: text(effort.planTitle, 80, tr('计划标题')),
      goalTitle: text(effort.goalTitle, 80, tr('目标标题')),
      childTitle: text(effort.childTitle, 80, tr('小目标标题'))
    };
  });
  const primaryId = raw.primaryId ?? null;
  if (primaryId != null) {
    assert(cleanId(primaryId), tr('主目标 ID 无效'));
    const primary = goalsById.get(primaryId);
    assert(primary, tr('主目标不存在'));
    assert(primary.status !== 'archived', tr('已归档目标不能设为主目标'));
  }
  return { primaryId, goals, efforts };
}

export function effortContext(state, plan, date) {
  if (!state?.objectives || !plan) return null;
  const ref = effectiveRef(state, plan);
  if (!ref) return null;
  const goal = state.objectives.goals.find(goal => goal.id === ref.goalId);
  const child = goal?.children.find(child => child.id === ref.childId);
  if (!goal || !child) return null;
  const sourceId = planRewardSource(plan);
  const occurrenceDate = planRewardDate(plan, date) ?? null;
  if (occurrenceDate != null && !validDate(occurrenceDate)) return null;
  const actual = state.objectives.efforts
    .filter(effort => effort.active === true && effort.sourceId === sourceId && effort.occurrenceDate === occurrenceDate)
    .reduce((sum, effort) => sum + effort.units, 0);
  const parent = plan.sourceGoalId ? state.plans?.find(row => row.id === plan.sourceGoalId) : null;
  const defaultUnits = goal.metric === 'minutes'
    ? Math.max(0, (plan.durationMin ?? plan.dailyMin ?? parent?.dailyMin ?? 0) - actual)
    : actual > 0 ? 0 : 1;
  return {
    goal,
    child,
    ref: { goalId: goal.id, childId: child.id },
    sourceId,
    date: occurrenceDate,
    actual,
    defaultUnits,
    canRecord: goal.status === 'active'
  };
}

export function addEffortToState(state, plan, date, input, now) {
  assert(state && typeof state === 'object', tr('目标数据无效'));
  const units = input?.units;
  if (units === 0) return null;
  assert(Number.isSafeInteger(units) && units > 0, tr('投入量应为正整数'));
  assert(typeof input?.requestId === 'string' && TOKEN_RE.test(input.requestId), tr('确认标识无效'));
  if (state.objectives == null) state.objectives = objectiveDefaults();
  const efforts = state.objectives.efforts;
  const effortId = `oe_${input.requestId}`;
  const existing = efforts.find(effort => effort.id === effortId);
  if (existing) {
    assert(existing.active, tr('这次投入已撤销，不能重放'));
    assert(existing.sourceId === planRewardSource(plan) && existing.occurrenceDate === (planRewardDate(plan, date) ?? null)
      && existing.goalId === input.goalId && existing.childId === input.childId, tr('确认标识已用于其他投入，请重新打开记录'));
    return existing.id;
  }
  const context = effortContext(state, plan, date);
  assert(context, tr('计划尚未关联目标，不能记录投入'));
  assert(context.canRecord, tr('目标已暂停或归档，不能记录新的投入'));
  assert(efforts.length < 20000, tr('投入记录不能超过 20000 条'));
  const goalId = input.goalId;
  const childId = input.childId;
  assert(goalId === context.ref.goalId && childId === context.ref.childId, tr('目标归属已变化，请重新选择'));
  assert(context.goal.metric === 'minutes' ? units <= 1440 : units <= 100000,
    context.goal.metric === 'minutes' ? tr('单次投入不能超过 1440 分钟') : tr('单次投入不能超过 100000 次'));
  const at = now ?? Date.now();
  assert(stamp(at), tr('投入时间无效'));
  const effort = {
    id: effortId,
    goalId,
    childId,
    planId: plan.id,
    sourceId: context.sourceId,
    occurrenceDate: context.date,
    units,
    note: noteOf(input.note),
    active: true,
    at,
    updatedAt: at,
    metric: context.goal.metric,
    planTitle: text(plan.title, 80, tr('计划标题')),
    goalTitle: text(context.goal.title, 80, tr('目标标题')),
    childTitle: text(context.child.title, 80, tr('小目标标题'))
  };
  efforts.push(effort);
  return effort.id;
}

export function createObjectives(store, clock = Date.now) {
  const update = fn => store.update(fn, { requirePersist: true });
  const now = () => {
    const value = clock();
    assert(stamp(value), tr('当前时间无效'));
    return value;
  };
  const objectivesOf = state => (state.objectives ??= objectiveDefaults());
  const goalOf = (state, goalId, code = 'VALIDATION') => {
    const goal = objectivesOf(state).goals.find(goal => goal.id === goalId);
    assert(goal, tr('目标不存在'), code);
    return goal;
  };
  return {
    saveGoal(input, goalId = null) {
      assert(input && typeof input === 'object' && !Array.isArray(input), tr('目标无效'));
      let result;
      update(state => {
        const objectives = objectivesOf(state), at = now();
        const existing = goalId == null ? null : objectives.goals.find(goal => goal.id === goalId);
        assert(goalId == null || existing, tr('目标不存在'));
        const title = text(input.title ?? existing?.title, 80, tr('目标名称'));
        const note = noteOf(input.note ?? existing?.note);
        const metric = input.metric ?? existing?.metric ?? 'minutes';
        assert(METRICS.includes(metric), tr('计量方式无效'));
        const dueDate = Object.hasOwn(input, 'dueDate') ? dueDateOf(input.dueDate) : existing?.dueDate ?? null;
        if (!existing) {
          assert(objectives.goals.length < 200, tr('目标不能超过 200 个'));
          const goal = {
            id: id('og'), title, note, metric, dueDate, status: 'active',
            createdAt: at, updatedAt: at, children: []
          };
          objectives.goals.push(goal);
          if (objectives.primaryId == null) objectives.primaryId = goal.id;
          result = goal.id;
          return;
        }
        if (metric !== existing.metric) {
          assert(existing.children.length === 0 && !objectives.efforts.some(effort => effort.goalId === existing.id),
            tr('已有小目标或投入记录，不能修改计量方式'));
        }
        Object.assign(existing, { title, note, metric, dueDate, updatedAt: at });
        result = existing.id;
      });
      return result;
    },
    saveChild(goalId, input, childId = null) {
      assert(input && typeof input === 'object' && !Array.isArray(input), tr('小目标无效'));
      let result;
      update(state => {
        const goal = goalOf(state, goalId), at = now();
        const existing = childId == null ? null : goal.children.find(child => child.id === childId);
        assert(childId == null || existing, tr('小目标不存在'));
        const title = text(input.title ?? existing?.title, 80, tr('小目标名称'));
        const note = noteOf(input.note ?? existing?.note);
        const target = input.target ?? existing?.target;
        assert(Number.isSafeInteger(target) && target >= 1 && target <= 1_000_000,
          tr('小目标额度应为 1–1000000 的整数'));
        if (!existing) {
          assert(goal.children.length < 100, tr('每个目标的小目标不能超过 100 个'));
          const child = { id: id('oc'), title, note, target, createdAt: at, updatedAt: at };
          goal.children.push(child);
          result = child.id;
        } else {
          Object.assign(existing, { title, note, target, updatedAt: at });
          result = existing.id;
        }
        goal.updatedAt = at;
      });
      return result;
    },
    removeChild(goalId, childId) {
      let result;
      update(state => {
        const goal = goalOf(state, goalId), at = now();
        const index = goal.children.findIndex(child => child.id === childId);
        assert(index >= 0, tr('小目标不存在'));
        const objectives = objectivesOf(state);
        assert(!objectives.efforts.some(effort => effort.goalId === goalId && effort.childId === childId),
          tr('这个小目标已有投入记录，不能删除'));
        assert(!(state.plans ?? []).some(plan => {
          const ref = effectiveRef(state, plan);
          return ref?.goalId === goalId && ref?.childId === childId;
        }), tr('这个小目标已关联计划，不能删除'));
        [result] = goal.children.splice(index, 1);
        goal.updatedAt = at;
      });
      return result;
    },
    status(goalId, status) {
      assert(STATUSES.includes(status), tr('目标状态无效'));
      let result;
      update(state => {
        const objectives = objectivesOf(state), goal = goalOf(state, goalId), at = now();
        goal.status = status;
        goal.updatedAt = at;
        if (status === 'archived' && objectives.primaryId === goal.id) {
          objectives.primaryId = objectives.goals.find(row => row.status === 'active')?.id ?? null;
        }
        result = goal.status;
      });
      return result;
    },
    primary(goalId = null) {
      let result;
      update(state => {
        const objectives = objectivesOf(state);
        if (goalId == null) {
          objectives.primaryId = null;
          result = null;
          return;
        }
        const goal = goalOf(state, goalId);
        assert(goal.status !== 'archived', tr('已归档目标不能设为主目标'));
        objectives.primaryId = goal.id;
        result = goal.id;
      });
      return result;
    },
    attachPlan(planId, ref = null) {
      let result;
      update(state => {
        const at = now(), plans = state.plans ?? [];
        const target = plans.find(plan => plan.id === planId);
        assert(target, tr('计划已不存在'), 'NOT_FOUND');
        const root = target.sourceGoalId ? plans.find(plan => plan.id === target.sourceGoalId) ?? target : target;
        const series = plans.filter(plan => plan.id === root.id || plan.sourceGoalId === root.id);
        const normalized = ref == null ? null : normalizeRef(state, ref);
        const current = root.objectiveRef ?? effectiveRef(state, target);
        if (!sameRef(current, normalized)) {
          const sources = new Set(series.map(planRewardSource));
          assert(!objectivesOf(state).efforts.some(effort => sources.has(effort.sourceId)),
            tr('已有投入记录，不能更换目标归属'));
        }
        for (const plan of series) {
          if (normalized) plan.objectiveRef = { ...normalized };
          else delete plan.objectiveRef;
          plan.updatedAt = at;
        }
        result = normalized ? { ...normalized } : null;
      });
      return result;
    },
    recordEffort(planId, date, input) {
      let result;
      update(state => {
        const plans = state.plans ?? [];
        const plan = plans.find(plan => plan.id === planId);
        assert(plan, tr('计划已不存在'), 'NOT_FOUND');
        if (input?.units === 0) {
          result = null;
          return;
        }
        const context = effortContext(state, plan, date);
        assert(context, tr('计划尚未关联目标，不能记录投入'));
        result = addEffortToState(state, plan, date, {
          ...input,
          goalId: input.goalId ?? context.ref.goalId,
          childId: input.childId ?? context.ref.childId
        }, now());
      });
      return result;
    },
    editEffort(effortId, patch = {}) {
      let result;
      update(state => {
        const objectives = objectivesOf(state), at = now();
        const effort = objectives.efforts.find(effort => effort.id === effortId);
        assert(effort, tr('投入记录不存在'));
        if (patch.units !== undefined) {
          assert(Number.isSafeInteger(patch.units) && patch.units > 0, tr('投入量应为正整数'));
          assert(effort.metric === 'minutes' ? patch.units <= 1440 : patch.units <= 100000,
            effort.metric === 'minutes' ? tr('单次投入不能超过 1440 分钟') : tr('单次投入不能超过 100000 次'));
          effort.units = patch.units;
        }
        if (patch.note !== undefined) effort.note = noteOf(patch.note);
        effort.updatedAt = at;
        result = effort.id;
      });
      return result;
    },
    voidEffort(effortId) {
      let result;
      update(state => {
        const objectives = objectivesOf(state), at = now();
        const effort = objectives.efforts.find(effort => effort.id === effortId);
        assert(effort, tr('投入记录不存在'));
        effort.active = false;
        effort.updatedAt = at;
        result = effort.id;
      });
      return result;
    }
  };
}
