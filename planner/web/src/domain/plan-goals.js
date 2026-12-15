import { tr } from '../i18n/index.js';
import { assert } from '../core/errors.js';
import { isScheduled, startMs, validDate } from '../core/date.js';

export function isDailyGoalPlanned(plan, date, plans) {
  return Boolean(plan && plan.dailyMin != null && validDate(date)
    && plans?.some(row => row.sourceGoalId === plan.id && row.date === date));
}

export function isDailyGoalDone(plan, date) {
  return Boolean(plan && plan.dailyMin != null && validDate(date)
    && (Array.isArray(plan.dailyDoneDates) ? plan.dailyDoneDates.includes(date) : plan.lastDoneDate === date));
}

export function nextMidnightMs(date) {
  const [y, m, d] = date.split('-').map(Number);
  return +new Date(y, m - 1, d + 1, 0, 0, 0, 0);
}

// Write-time validation only: old execution items must remain readable.
export function assertGoalExecution(plan, previous = null) {
  if (!plan.sourceGoalId) return;
  assert(plan.dailyMin == null && isScheduled(plan) && (plan.repeat ?? 'none') === 'none',
    tr('每日定量任务执行项必须保留日期和时间，不能切换重复、待安排或每日定量任务'));
  if (previous?.sourceGoalId) {
    assert(plan.sourceGoalId === previous.sourceGoalId, tr('每日定量任务执行项不能更换目标来源'));
    assert(plan.date === previous.date, tr('每日定量任务执行项只能在原日期调整钟点；其他日期请安排当天目标'));
    assert(plan.goalDurationMin === (previous.goalDurationMin ?? previous.durationMin), tr('每日定量任务执行项不能修改目标时长快照'));
  }
  const minimum = plan.goalDurationMin ?? plan.durationMin;
  assert(Number.isInteger(minimum) && minimum >= 5 && minimum <= 480 && plan.durationMin >= minimum,
    tr('每日定量任务执行项不能缩短目标时长'));
  assert(startMs(plan) + plan.durationMin * 60000 <= nextMidnightMs(plan.date), tr('每日定量任务执行项不能跨本地午夜'));
}

export function setDailyGoalDone(goal, date, done) {
  assert(validDate(date), tr('每日定量任务日期无效'));
  const dates = new Set(goal.dailyDoneDates ?? (goal.lastDoneDate ? [goal.lastDoneDate] : []));
  if (done) dates.add(date); else dates.delete(date);
  goal.dailyDoneDates = [...dates].sort();
  goal.lastDoneDate = goal.dailyDoneDates.at(-1) ?? null;
  goal.status = 'todo';
  goal.completedAt = null;
}
