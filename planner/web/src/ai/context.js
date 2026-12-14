import { compareMemos } from '../domain/memos.js';
import { assert } from '../core/errors.js';
import { localDate, isDoneOn } from '../core/date.js';
import { weekNumberForDate } from '../domain/courses.js';
import { AI_POLICY_VERSION, selectAiContextPlans } from '../domain/plan-ai-policy.js';
import { getActiveTimetable, isTimetableEnabled } from '../domain/timetable-policy.js';
export function contextHash(state, now = new Date()) {
  // Non-security fingerprint; IDs, timestamps, local date and policy version detect changes.
  // One-off plans omit recurrence defaults; aiPlanningDate stays in the remaining fields.
  const stablePlans = [...state.plans].sort((a, b) => a.id.localeCompare(b.id)).map(p => {
    const { repeat, repeatDays, repeatEndDate, lastDoneDate, ...rest } = p;
    return repeat && repeat !== 'none' ? p : rest;
  });
  const timetableEnabled = isTimetableEnabled(state);
  const active = getActiveTimetable(state);
  const courses = [...active.courses].sort((a, b) => a.id.localeCompare(b.id)).map(c => ({
    id: c.id, title: c.title, location: c.location, weekday: c.weekday, timeMode: c.timeMode,
    periods: c.periods, start: c.start, durationMin: c.durationMin, weeks: c.weeks
  }));
  const term = active.term ? { startDate: active.term.startDate, totalWeeks: active.term.totalWeeks } : null;
  const schedule = active.courseSchedule ? { mode: active.courseSchedule.mode,
    summerStart: active.courseSchedule.summerStart, winterStart: active.courseSchedule.winterStart,
    winter: active.courseSchedule.winter, summer: active.courseSchedule.summer } : null;
  const input = JSON.stringify([AI_POLICY_VERSION, timetableEnabled, localDate(now), stablePlans,
    [...state.memos].sort((a, b) => a.id.localeCompare(b.id)),
    ...(term || courses.length || schedule ? [term, schedule, courses] : [])]);
  let hash = 14695981039346656037n;
  for (let i = 0; i < input.length; i++) {
    hash ^= BigInt(input.charCodeAt(i));
    hash = BigInt.asUintN(64, hash * 1099511628211n);
  }
  return hash.toString(16).padStart(16, '0');
}
export function buildContext(state, now = new Date(), maxChars = 24000, { includeMemos = false } = {}) {
  const today = localDate(now);
  const selected = selectAiContextPlans(state.plans, now);
  const plans = selected.plans.map(p => {
    const base = { id: p.id, title: p.title, note: p.note, date: p.date, start: p.start,
      durationMin: p.durationMin, priority: p.priority, status: p.status,
      ...(p.sourceGoalId ? { sourceGoalId: p.sourceGoalId, goalDurationMin: p.goalDurationMin ?? p.durationMin } : {}) };
    if ((p.repeat ?? 'none') === 'none') {
      return p.date == null && p.start == null && p.durationMin == null
        ? { ...base, scheduled: false, aiPlanningDate: p.dailyMin != null ? today : p.aiPlanningDate,
          ...(p.dailyMin != null ? { dailyMin: p.dailyMin, dailyGoal: true } : {}) }
        : base;
    }
    return { ...base, repeat: p.repeat, repeatDays: p.repeatDays,
      repeatEndDate: p.repeatEndDate, doneToday: isDoneOn(p, today) };
  });
  assert(plans.some(p => p.status === 'todo'),
    '暂无参与 AI 规划的待办，可在无规划计划中勾选「今天需要完成」', 'NO_PLANS');
  const active = getActiveTimetable(state);
  const courses = active.courses.map(c => ({ id: c.id, title: c.title,
    weekday: c.weekday, timeMode: c.timeMode, periods: c.periods, start: c.start,
    durationMin: c.durationMin, weeks: c.weeks }));
  const schedule = active.courseSchedule ? { mode: active.courseSchedule.mode,
    summerStart: active.courseSchedule.summerStart, winterStart: active.courseSchedule.winterStart,
    winter: active.courseSchedule.winter, summer: active.courseSchedule.summer } : null;
  const term = active.term ? { startDate: active.term.startDate, totalWeeks: active.term.totalWeeks,
    currentWeek: weekNumberForDate(today, active.term) } : null;
  const context = { now: now.toISOString(), localDate: today, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    term, schedule, courses, plans, memos: [] };
  // Only selected plans are serialized. If they exceed budget, fail explicitly.
  assert(JSON.stringify(context).length <= maxChars, '发送内容过长，请精简计划备注或减少纳入的计划。', 'CONTEXT_TOO_LARGE');
  // Only an explicit per-request selection can add memos. A new request defaults to none.
  const candidates = includeMemos === true
    ? state.memos.filter(m => m.pinned || m.updatedAt >= +now - 7 * 86400000).sort(compareMemos) : [];
  for (const m of candidates) {
    context.memos.push({ id: m.id, body: m.body, pinned: m.pinned });
    if (JSON.stringify(context).length > maxChars) context.memos.pop();
  }
  return { context, contextHash: contextHash(state, now), stats: {
    planCount: plans.length, todoCount: selected.stats.todoCount,
    completedTodayCount: selected.stats.completedTodayCount,
    allTodoCount: selected.stats.allTodoCount, omittedUnscheduled: selected.stats.omittedUnscheduled,
    courseCount: courses.length, memoCount: context.memos.length,
    omittedMemos: candidates.length - context.memos.length, chars: JSON.stringify(context).length
  } };
}

// Compare the actual destination and selected rows again at send time. "now" may
// move within a day. A changed date, budget or memo eligibility requires a new look.
export function reviewStamp(settings, built) {
  const { now, ...content } = built.context;
  return JSON.stringify([settings.apiBaseUrl, settings.model, content]);
}
