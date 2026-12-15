import { tr } from '../i18n/index.js';
import { assert } from '../core/errors.js';
import { localDate, occursOn } from '../core/date.js';
import { id } from '../core/id.js';
import { planFields } from './validation.js';
import { assertGoalExecution, setDailyGoalDone } from './plan-goals.js';
import { settlePlan, completionRequiresPersist } from './completions.js';
export { conflicts, groupPlans } from '../core/date.js';
export function searchPlans(plans, query = '') {
  const q = query.trim().toLocaleLowerCase();
  return q ? plans.filter(p => (p.title + '\n' + (p.note || '')).toLocaleLowerCase().includes(q)) : plans;
}
export function createPlans(store, clock = Date.now) {
  const today = () => localDate(new Date(clock()));
  function detach(plan) {
    plan.rewardSourceId ??= plan.sourceGoalId;
    plan.rewardDaily = true;
    delete plan.sourceGoalId;
    delete plan.goalDurationMin;
  }
  function detachChildren(plans, goalId, now) {
    for (const child of plans.filter(p => p.sourceGoalId === goalId)) {
      detach(child);
      child.updatedAt = now;
    }
  }
  function refreshPlanned(plans, goal, now) {
    if (!goal || goal.dailyMin == null) return;
    goal.dailyPlannedDate = plans.filter(p => p.sourceGoalId === goal.id).map(p => p.date).sort().at(-1) ?? null;
    goal.updatedAt = now;
  }
  function prepareExecution(plans, plan, previous = null) {
    if (!plan.sourceGoalId) return;
    const goal = plans.find(p => p.id === plan.sourceGoalId && p.dailyMin != null);
    assert(goal, tr('每日定量任务来源已不存在'));
    if (goal.objectiveRef) plan.objectiveRef = { ...goal.objectiveRef };
    else assert(!plan.objectiveRef, tr('请从每日定量任务设置目标归属'));
    plan.goalDurationMin ??= previous?.sourceGoalId ? (previous.goalDurationMin ?? previous.durationMin) : goal.dailyMin;
    if (!previous?.sourceGoalId) assert(plan.goalDurationMin === goal.dailyMin, tr('新执行项必须使用当前目标时长快照'));
    assertGoalExecution(plan, previous);
    assert(!plans.some(p => p.id !== plan.id && p.sourceGoalId === plan.sourceGoalId && p.date === plan.date),
      tr('该目标当天已有执行项，不能重复创建或恢复'));
  }
  function syncDone(plans, plan, done, date, now) {
    const goal = plan.dailyMin != null ? plan : plans.find(p => p.id === plan.sourceGoalId && p.dailyMin != null);
    if (!goal) return;
    setDailyGoalDone(goal, date, done);
    goal.updatedAt = now;
    for (const child of plans.filter(p => p.sourceGoalId === goal.id && p.date === date)) {
      assertGoalExecution(child);
      child.status = done ? 'done' : 'todo';
      child.completedAt = done ? (child.completedAt ?? now) : null;
      child.updatedAt = now;
    }
  }
  return {
    create(input) {
      const fields = planFields(input), now = clock();
      const p = { id: id('pl'), ...fields, createdAt: now, updatedAt: now,
        completedAt: fields.status === 'done' ? now : null };
      store.update(s => {
        prepareExecution(s.plans, p);
        s.plans.push(p);
        if (p.sourceGoalId) {
          syncDone(s.plans, p, p.status === 'done', p.date, now);
          refreshPlanned(s.plans, s.plans.find(row => row.id === p.sourceGoalId), now);
        }
      }, { requirePersist: Boolean(p.objectiveRef || p.sourceGoalId && store.getState().plans.find(g => g.id === p.sourceGoalId)?.objectiveRef) });
      return p.id;
    },
    update(planId, patch, options) {
      store.update(s => {
        const p = s.plans.find(p => p.id === planId);
        assert(p, tr('计划已不存在'), 'NOT_FOUND');
        const fields = planFields({ ...p, ...patch }), now = clock();
        if (JSON.stringify(p.objectiveRef ?? null) !== JSON.stringify(fields.objectiveRef ?? null)) {
          assert(!s.objectives.efforts.some(e => e.sourceId === (p.rewardSourceId ?? p.sourceGoalId ?? p.id)), tr('已有投入记录，不能更换目标归属'));
          if (p.sourceGoalId) assert(JSON.stringify(fields.objectiveRef ?? null) === JSON.stringify(s.plans.find(g => g.id === p.sourceGoalId)?.objectiveRef ?? null), tr('请从每日定量任务修改目标归属'));
        }
        // Even an explicit detach cannot smuggle in an invalid execution conversion.
        if (p.sourceGoalId && !fields.sourceGoalId) assertGoalExecution({ ...fields,
          sourceGoalId: p.sourceGoalId, goalDurationMin: p.goalDurationMin ?? p.durationMin }, p);
        const execution = { ...fields, id: p.id };
        prepareExecution(s.plans, execution, p);
        const source = row => row.rewardSourceId ?? row.sourceGoalId ?? row.id;
        if (source(p) !== source(execution)) assert(!s.objectives.efforts.some(e => e.sourceId === source(p)), tr('已有投入记录，不能更换执行来源'));
        if (execution.sourceGoalId) fields.goalDurationMin = execution.goalDurationMin;
        if ((fields.repeat ?? 'none') !== 'none' && fields.lastDoneDate && fields.lastDoneDate < fields.date) fields.lastDoneDate = null;
        const wasGoal = p.dailyMin != null, previousSource = p.sourceGoalId;
        if (wasGoal && fields.dailyMin == null) detachChildren(s.plans, p.id, now);
        for (const key of ['dailyMin', 'dailyPlannedDate', 'dailyDoneDates', 'sourceGoalId', 'goalDurationMin', 'objectiveRef']) delete p[key];
        Object.assign(p, fields, { updatedAt: now,
          completedAt: fields.status === 'done' ? (p.completedAt ?? now) : null });
        if (p.dailyMin != null) for (const child of s.plans.filter(c => c.sourceGoalId === p.id)) { if (p.objectiveRef) child.objectiveRef = { ...p.objectiveRef }; else delete child.objectiveRef; }
        if (previousSource !== p.sourceGoalId) {
          refreshPlanned(s.plans, s.plans.find(row => row.id === previousSource), now);
          refreshPlanned(s.plans, s.plans.find(row => row.id === p.sourceGoalId), now);
        }
        if ((patch.status !== undefined || !previousSource && p.sourceGoalId) && (p.sourceGoalId || wasGoal && p.dailyMin != null)) {
          const status = patch.status ?? p.status;
          assert(['todo', 'done'].includes(status), tr('计划状态无效'));
          syncDone(s.plans, p, status === 'done', p.sourceGoalId ? p.date : today(), now);
        }
        if (patch.status !== undefined) settlePlan(s, p, patch.status === 'done', p.sourceGoalId ? p.date : today(), now, options?.completionAward);
      }, { ...options, requirePersist: patch.status !== undefined || options?.requirePersist || completionRequiresPersist(store.getState()) || Boolean(patch.objectiveRef || store.getState().plans.find(p => p.id === planId)?.objectiveRef) });
    },
    setDone(planId, done = true, date = today(), award = null) {
      const plan = store.getState().plans.find(p => p.id === planId);
      assert(plan, tr('计划已不存在'), 'NOT_FOUND');
      if (plan.dailyMin != null || plan.sourceGoalId) {
        store.update(s => {
          const p = s.plans.find(p => p.id === planId), now = clock();
          prepareExecution(s.plans, p, p.sourceGoalId ? plan : null);
          syncDone(s.plans, p, done, p.sourceGoalId ? p.date : date, now);
          settlePlan(s, p, done, p.sourceGoalId ? p.date : date, now, award);
        }, { requirePersist: true });
        return;
      }
      if ((plan.repeat ?? 'none') !== 'none') {
        assert(occursOn(plan, date), tr('这一天没有这项长期计划或已经结束'), 'NOT_OCCURRENCE');
        store.update(s => {
          const p = s.plans.find(p => p.id === planId);
          const dates = new Set(p.occurrenceDoneDates ?? (p.lastDoneDate ? [p.lastDoneDate] : []));
          if (done) dates.add(date); else dates.delete(date);
          p.occurrenceDoneDates = [...dates].sort();
          p.lastDoneDate = p.occurrenceDoneDates.at(-1) ?? null;
          p.updatedAt = clock();
          settlePlan(s, p, done, date, clock(), award);
        }, { requirePersist: true });
        return;
      }
      this.update(planId, { status: done ? 'done' : 'todo' }, { completionAward: award });
    },
    remove(planId) {
      let removed;
      store.update(s => {
        const index = s.plans.findIndex(p => p.id === planId);
        assert(index >= 0, tr('计划已不存在'), 'NOT_FOUND');
        [removed] = s.plans.splice(index, 1);
        const now = clock();
        if (removed.dailyMin != null) detachChildren(s.plans, planId, now);
        refreshPlanned(s.plans, s.plans.find(p => p.id === removed.sourceGoalId), now);
      }, { requirePersist: Boolean(store.getState().plans.find(p => p.id === planId)?.objectiveRef) });
      return removed;
    },
    restore(plan) {
      store.update(s => {
        assert(!s.plans.some(p => p.id === plan.id), tr('计划已经存在'));
        const fields = planFields(plan), now = clock();
        const restored = { ...structuredClone(plan), ...fields };
        for (const key of ['dailyMin', 'dailyPlannedDate', 'dailyDoneDates', 'sourceGoalId', 'goalDurationMin']) {
          if (!Object.hasOwn(fields, key)) delete restored[key];
        }
        if (restored.dailyMin != null) restored.completedAt = null;
        if (restored.sourceGoalId) {
          restored.goalDurationMin ??= plan.durationMin;
          assertGoalExecution(restored, plan);
          if (!s.plans.some(p => p.id === restored.sourceGoalId && p.dailyMin != null)) detach(restored);
        }
        prepareExecution(s.plans, restored, restored.sourceGoalId ? plan : null);
        s.plans.push(restored);
        if (restored.sourceGoalId) {
          syncDone(s.plans, restored, restored.status === 'done', restored.date, now);
          refreshPlanned(s.plans, s.plans.find(p => p.id === restored.sourceGoalId), now);
        } else if (restored.dailyMin != null) refreshPlanned(s.plans, restored, now);
      }, { requirePersist: Boolean(plan.objectiveRef) });
    }
  };
}
