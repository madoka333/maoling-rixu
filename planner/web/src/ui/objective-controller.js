import { tr } from '../i18n/index.js';
import { localDate } from '../core/date.js';
import { id } from '../core/id.js';
import { effortContext } from '../domain/objectives.js';

export function createObjectiveController({ getApp, getState, ui, openSheet, closeSheet, renderSheet, render, navigate, toast, schedule }) {
  const open = (type, fields = {}) => openSheet({ type, ...fields });
  function record(planId, date) {
    const state = getState(), plan = state.plans.find(p => p.id === planId);
    if (!plan) throw Error(tr('计划已不存在'));
    date ||= plan.sourceGoalId || plan.rewardDaily ? plan.date : localDate();
    const c = effortContext(state, plan, date); if (!c?.canRecord) throw Error(tr('请先关联一个正在推进的小目标'));
    closeSheet(); open('objective-record', { planId, date, goalId: c.goal.id, childId: c.child.id, requestId: id('eff') });
  }
  const integer = (v, max = 1000000) => { if (!/^\d+$/.test(String(v)) || !Number.isSafeInteger(Number(v)) || Number(v) > max) throw Error(tr('请输入范围内的整数')); return Number(v); };
  return {
    click(target) {
      const a = target.dataset.action; if (!a?.startsWith('objective-')) return false;
      const app = getApp(), state = getState(), goalId = target.dataset.goal, childId = target.dataset.child, pid = target.dataset.id;
      try {
        if (a === 'objective-open' || a === 'objective-select') { ui.objectiveId = goalId; if (a === 'objective-open') navigate('goals'); render(); }
        else if (a === 'objective-new') open('objective-goal');
        else if (a === 'objective-edit') open('objective-goal', { goalId });
        else if (a === 'objective-child-new') open('objective-child', { goalId });
        else if (a === 'objective-child-edit') open('objective-child', { goalId, childId });
        else if (a === 'objective-primary') { app.objectives.primary(goalId); render(); toast(tr('已设为首页重点')); }
        else if (a === 'objective-status') { app.objectives.status(goalId, target.dataset.value); render(); }
        else if (a === 'objective-archives') { ui.objectiveArchive = !ui.objectiveArchive; ui.objectiveId = null; render(); }
        else if (a === 'objective-child-remove') { if (confirm(tr('仅可删除没有投入和关联计划的小目标。确认删除？'))) { app.objectives.removeChild(goalId, childId); render(); } }
        else if (a === 'objective-schedule') schedule(goalId, childId);
        else if (a === 'objective-attach') open('objective-attach', { goalId, childId });
        else if (a === 'objective-attach-confirm') { app.objectives.attachPlan(pid, { goalId, childId }); closeSheet(); render(); toast(tr('计划已关联，不补记旧完成')); }
        else if (a === 'objective-record') record(pid, target.dataset.date);
        else if (a === 'objective-record-child') {
          const plans = state.plans.filter(p => p.objectiveRef?.goalId === goalId && p.objectiveRef.childId === childId && !p.sourceGoalId);
          if (!plans.length) throw Error(tr('先安排或关联一项计划，再记录投入'));
          if (plans.length === 1) record(plans[0].id); else open('objective-pick-plan', { goalId, childId });
        } else if (a === 'objective-log') open('objective-log', { goalId, childId });
        else if (a === 'objective-log-more') { ui.sheet.limit = (ui.sheet.limit ?? 50) + 50; renderSheet(); }
        else if (a === 'objective-effort-edit') open('objective-effort-edit', { effortId: pid });
        else if (a === 'objective-effort-void') { if (confirm(tr('撤销这条投入？计划完成状态和心愿积分保持原样。'))) { app.objectives.voidEffort(pid); renderSheet(); render(); } }
      } catch (e) { toast(e.message); }
      return true;
    },
    submit(form) {
      if (!form.dataset.form?.startsWith('objective-')) return false;
      const app = getApp(), state = getState(), d = ui.sheet, v = Object.fromEntries(new FormData(form));
      try {
        if (d.type === 'objective-goal') {
          const old = state.objectives.goals.find(g => g.id === d.goalId);
          ui.objectiveId = app.objectives.saveGoal({ title: v.title, note: v.note, dueDate: v.dueDate || null, metric: v.metric ?? old?.metric ?? 'minutes' }, d.goalId ?? null);
          ui.objectiveArchive = false;
        } else if (d.type === 'objective-child') {
          const g = state.objectives.goals.find(g => g.id === d.goalId);
          const target = g.metric === 'minutes' ? integer(v.hours, 16666) * 60 + integer(v.minutes, 59) : integer(v.target);
          app.objectives.saveChild(d.goalId, { title: v.title, note: v.note, target }, d.childId ?? null);
          ui.objectiveId = d.goalId;
        } else if (d.type === 'objective-record') { const units = integer(v.effortUnits); if (!units) throw Error(tr('本次新增投入需大于 0；已有记录不会重复加入')); app.objectives.recordEffort(d.planId, d.date, { units, requestId: d.requestId, goalId: d.goalId, childId: d.childId, note: v.note }); }
        else if (d.type === 'objective-effort-edit') app.objectives.editEffort(d.effortId, { units: integer(v.units), note: v.note });
        closeSheet(); render(); toast(tr('目标记录已保存'));
      } catch (e) { const error = form.querySelector('[data-objective-error]'); if (error) { error.textContent = e.message; error.classList.add('show'); } }
      return true;
    }
  };
}
