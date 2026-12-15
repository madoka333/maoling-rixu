import { paletteFor } from './palettes.js';
import { keyLimit } from '../core/credentials.js';
import { assert, text } from '../core/errors.js';
import { startMs, validDate, validTime, nextOccurrence } from '../core/date.js';
import { validateCourseSchedule } from './course-schedule.js';
export function planFields(input) {
  assert(input && typeof input === 'object', '计划无效');
  const empty = v => v == null || v === '';
  const dateEmpty = empty(input.date), startEmpty = empty(input.start), durationEmpty = empty(input.durationMin);
  const unscheduled = dateEmpty && startEmpty && durationEmpty;
  assert(unscheduled || !dateEmpty && !startEmpty && !durationEmpty,
    '日期、开始时间和时长需同时填写，或勾选无规划计划');
  if (unscheduled) assert((input.repeat ?? 'none') === 'none', '无规划计划不能设置重复');
  const repeat = unscheduled ? 'none' : (input.repeat ?? 'none');
  assert(unscheduled || ['none', 'daily', 'weekly'].includes(repeat), '重复方式无效');
  let repeatDays = [];
  if (repeat === 'weekly') {
    assert(Array.isArray(input.repeatDays) && input.repeatDays.length > 0
      && input.repeatDays.every(n => Number.isInteger(n) && n >= 0 && n <= 6), '每周至少选择一天');
    repeatDays = [...new Set(input.repeatDays)].sort((a, b) => a - b);
  }
  let aiPlanningDate = null;
  if (unscheduled && input.aiPlanningDate != null && input.aiPlanningDate !== '') {
    assert(validDate(input.aiPlanningDate), 'AI 规划日期无效');
    aiPlanningDate = input.aiPlanningDate;
  }
  const dailyMin = input.dailyMin == null || input.dailyMin === '' ? null : input.dailyMin;
  assert(dailyMin == null || unscheduled && Number.isInteger(dailyMin) && dailyMin >= 5 && dailyMin <= 480, '每日定量任务应为 5–480 分钟，且不能预排时间');
  for (const key of ['lastDoneDate', 'dailyPlannedDate']) if (dailyMin != null) assert(input[key] == null || validDate(input[key]), '每日定量任务日期无效');
  assert(empty(input.sourceGoalId) || typeof input.sourceGoalId === 'string' && /^pl_[A-Za-z0-9_-]{1,96}$/.test(input.sourceGoalId), '目标来源无效');
  if (dailyMin != null && input.dailyDoneDates != null) assert(Array.isArray(input.dailyDoneDates)
    && input.dailyDoneDates.every(validDate), '每日定量任务完成日期无效');
  if (input.objectiveRef != null) assert(input.objectiveRef && typeof input.objectiveRef.goalId === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(input.objectiveRef.goalId) && typeof input.objectiveRef.childId === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(input.objectiveRef.childId), '目标归属无效');
  const p = {
    ...(input.objectiveRef ? { objectiveRef: { goalId: input.objectiveRef.goalId, childId: input.objectiveRef.childId } } : {}),
    ...(input.rewardSourceId ? { rewardSourceId: text(input.rewardSourceId, 100, '奖励来源'), rewardDaily: input.rewardDaily === true } : {}),
    ...(input.occurrenceDoneDates ? { occurrenceDoneDates: [...new Set(input.occurrenceDoneDates)].sort() } : {}),
    ...(dailyMin != null ? { dailyMin, dailyPlannedDate: input.dailyPlannedDate ?? null,
      ...(input.dailyDoneDates != null ? { dailyDoneDates: [...new Set(input.dailyDoneDates)].sort() } : {}) } : {}),
    ...(input.sourceGoalId ? { sourceGoalId: input.sourceGoalId,
      ...(input.goalDurationMin != null ? { goalDurationMin: input.goalDurationMin } : {}) } : {}),
    title: text(input.title, 80, '标题'), note: text(input.note ?? '', 1000, '备注', true),
    date: unscheduled ? null : input.date,
    start: unscheduled ? null : input.start,
    durationMin: unscheduled ? null : input.durationMin,
    priority: input.priority ?? 'medium',
    status: dailyMin != null || repeat !== 'none' ? 'todo' : (input.status ?? 'todo'),
    repeat,
    repeatDays,
    repeatEndDate: null,
    lastDoneDate: dailyMin != null ? (input.lastDoneDate ?? null) : null,
    aiPlanningDate
  };
  assert(['high', 'medium', 'low'].includes(p.priority), '优先级无效');
  assert(!input.rewardSourceId || /^pl_[A-Za-z0-9_-]{1,96}$/.test(input.rewardSourceId), '奖励来源无效');
  assert(input.occurrenceDoneDates == null || Array.isArray(input.occurrenceDoneDates) && input.occurrenceDoneDates.length <= 20000 && input.occurrenceDoneDates.every(validDate), '完成日期列表无效');
  assert(['todo', 'done'].includes(p.status), '计划状态无效');
  if (!unscheduled) {
    if (repeat !== 'none') {
      assert(input.repeatEndDate == null || validDate(input.repeatEndDate), '结束日期无效');
      assert(input.repeatEndDate == null || input.repeatEndDate >= input.date, '结束日期不能早于开始日期');
      assert(input.lastDoneDate == null || validDate(input.lastDoneDate), '完成日期无效');
      p.repeatEndDate = input.repeatEndDate ?? null;
      p.lastDoneDate = input.lastDoneDate ?? null;
    }
    startMs(p);
    assert(Number.isInteger(p.durationMin) && p.durationMin >= 5 && p.durationMin <= 480, '时长应为 5–480 分钟整数');
    if (repeat !== 'none') assert(nextOccurrence(p, p.date) !== null, '这个日期范围内没有可执行的日期');
  }
  return p;
}

export function termFields(input) {
  assert(input && typeof input === 'object', '学期设置无效');
  assert(validDate(input.startDate), '学期开始日期无效');
  const [y, m, d] = input.startDate.split('-').map(Number);
  assert(new Date(y, m - 1, d, 12).getDay() === 1, '学期开始日期必须是周一');
  const totalWeeks = Number(input.totalWeeks);
  assert(Number.isInteger(totalWeeks) && totalWeeks >= 1 && totalWeeks <= 30, '总周数应为 1–30');
  return { startDate: input.startDate, totalWeeks };
}
export function courseFields(input, term, schedule) {
  assert(input && typeof input === 'object', '课程无效');
  const mode = input.timeMode ?? (input.start || input.durationMin ? 'fixed' : 'unscheduled');
  assert(['fixed', 'periods', 'unscheduled'].includes(mode), '课程时间方式无效');
  const rawWeekday = input.weekday == null || input.weekday === '' ? null : Number(input.weekday);
  const weeksInput = input.weeks == null ? [] : input.weeks;
  assert(Array.isArray(weeksInput), '教学周无效');
  const weeks = [...new Set(weeksInput.map(Number))].filter(n => Number.isInteger(n)).sort((a, b) => a - b);
  assert(weeks.length === weeksInput.length, '教学周必须为整数');
  assert(weeks.length <= 30, '教学周过多');
  if (term) assert(weeks.every(n => n >= 1 && n <= term.totalWeeks), '教学周超出学期总周数');
  const base = {
    title: text(input.title, 80, '课程名'),
    location: text(input.location ?? '', 100, '地点', true),
    note: text(input.note ?? '', 300, '课程备注', true),
    weekday: rawWeekday, timeMode: mode, periods: [], start: null, durationMin: null, weeks
  };
  if (mode === 'unscheduled') {
    assert(rawWeekday == null, '待排课程不能设置星期');
    assert(!input.start && !input.durationMin, '待排课程不能设置时间');
    return base;
  }
  assert(weeks.length > 0, '排时课程需要教学周');
  assert(Number.isInteger(rawWeekday) && rawWeekday >= 1 && rawWeekday <= 7, '星期无效');
  if (mode === 'fixed') {
    assert(validTime(input.start), '开始时间无效');
    const durationMin = Number(input.durationMin);
    assert(Number.isInteger(durationMin) && durationMin >= 5 && durationMin <= 480, '课程时长应为 5–480 分钟');
    return { ...base, start: input.start, durationMin };
  }
  assert(Array.isArray(input.periods) && input.periods.length > 0, '节次无效');
  const periods = [...new Set(input.periods.map(Number))].sort((a, b) => a - b);
  assert(periods.length === input.periods.length && periods.every(n => Number.isInteger(n) && n >= 1 && n <= 20), '节次无效');
  assert(schedule, '按节次课程需要先配置作息');
  for (const season of ['winter', 'summer']) {
    const known = new Set(schedule[season].map(r => r.period));
    assert(periods.every(n => known.has(n)), '节次不在' + (season === 'winter' ? '冬季' : '夏季') + '作息表中');
  }
  return { ...base, periods };
}
export function memoFields(input) {
  assert(input && typeof input === 'object', '备忘无效');
  assert(input.pinned === undefined || typeof input.pinned === 'boolean', '置顶值无效');
  return { body: text(input.body, 2000, '备忘'), pinned: input.pinned ?? false };
}
export function settingsFields(input) {
  assert(input && typeof input === 'object', '设置无效');
  const timetableEnabled = input.timetableEnabled === undefined ? false : input.timetableEnabled;
  assert(typeof timetableEnabled === 'boolean', '课表开关无效');
  const s = {
    apiBaseUrl: text(input.apiBaseUrl ?? '', 2048, '服务地址', true),
    apiKey: text(input.apiKey ?? '', keyLimit(input.apiKey), 'Key', true),
    model: text(input.model ?? '', 200, '模型', true), theme: input.theme ?? 'system',
    palette: paletteFor(input.palette).id,
    timetableEnabled,
    reminderEnabled: input.reminderEnabled ?? false,
    reminderLeadMin: input.reminderLeadMin ?? 5
  };
  assert(typeof s.reminderEnabled === 'boolean', '提醒开关无效');
  assert(Number.isInteger(s.reminderLeadMin) && s.reminderLeadMin >= 0 && s.reminderLeadMin <= 1440, '提前提醒应为 0–1440 分钟整数');
  assert(['system', 'light', 'dark'].includes(s.theme), '主题无效');
  if (s.apiBaseUrl) {
    let u;
    try { u = new URL(s.apiBaseUrl); } catch { assert(false, '服务地址无效'); }
    assert(u.protocol === 'https:' && /^https:\/\/[^/\s]/i.test(s.apiBaseUrl)
      && !/[\\?#\s]/.test(s.apiBaseUrl) && !u.username && !u.password && !u.href.split('/')[2].includes('@'),
      '仅支持无账号、查询参数和片段的 HTTPS 地址');
  }
  assert(!/[\r\n]/.test(s.apiKey), 'Key 不能包含换行');
  return s;
}
