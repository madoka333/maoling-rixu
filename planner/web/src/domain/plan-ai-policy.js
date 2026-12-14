import { isScheduled, localDate, nextOccurrence } from '../core/date.js';
import { isDailyGoalDone, isDailyGoalPlanned } from './plan-goals.js';
export { isDailyGoalDone, isDailyGoalPlanned } from './plan-goals.js';

// Bumped when AI inclusion semantics change, so old decisions cannot bypass new rules.
export const AI_POLICY_VERSION = 3;

export function isPlanInAiScope(plan, today, plans = []) {
  if (!plan) return false;
  if (plan.dailyMin != null) return !isDailyGoalDone(plan, today) && !isDailyGoalPlanned(plan, today, plans);
  if (isScheduled(plan)) return true;
  if ((plan.repeat ?? 'none') !== 'none') return false;
  return plan.aiPlanningDate === today;
}

export function canAiReschedulePlan(plan, today, plans = []) {
  return Boolean(plan) && plan.status === 'todo' && (plan.repeat ?? 'none') === 'none'
    && isPlanInAiScope(plan, today, plans);
}

export function selectAiContextPlans(plans, now = new Date()) {
  const today = localDate(now);
  const source = Array.isArray(plans) ? plans : [];
  const selected = [];
  let allTodoCount = 0, omittedUnscheduled = 0;
  for (const plan of source) {
    const todo = plan.status === 'todo';
    const completedToday = plan.completedAt != null && localDate(new Date(plan.completedAt)) === today;
    if (todo) allTodoCount++;
    if (!todo && !completedToday) continue;
    if (!isPlanInAiScope(plan, today, source)) {
      if (todo && !isScheduled(plan) && (plan.repeat ?? 'none') === 'none') omittedUnscheduled++;
      continue;
    }
    if ((plan.repeat ?? 'none') !== 'none' && nextOccurrence(plan, today) === null) continue;
    selected.push(plan);
  }
  return {
    plans: selected,
    stats: {
      allTodoCount,
      omittedUnscheduled,
      planCount: selected.length,
      todoCount: selected.filter(p => p.status === 'todo').length,
      completedTodayCount: selected.filter(p => p.status !== 'todo').length
    }
  };
}

export function isTodayTarget(plan, today) {
  return Boolean(plan) && !isScheduled(plan) && (plan.repeat ?? 'none') === 'none'
    && (plan.dailyMin != null || plan.aiPlanningDate === today);
}
