import { tr } from '../i18n/index.js';
import { assert } from '../core/errors.js';
import { validDate, validTime } from '../core/date.js';

export const DEFAULT_COURSE_SCHEDULE = {
  mode: 'auto', summerStart: '05-01', winterStart: '10-01',
  winter: [
    [1,'08:00','08:45'],[2,'08:50','09:35'],[3,'09:55','10:40'],[4,'10:45','11:30'],
    [5,'13:30','14:15'],[6,'14:20','15:05'],[7,'15:25','16:10'],[8,'16:15','17:00'],
    [9,'18:30','19:15'],[10,'19:20','20:05'],[11,'20:10','20:55']
  ].map(([period,start,end]) => ({ period, start, end })),
  summer: [
    [1,'08:00','08:45'],[2,'08:50','09:35'],[3,'09:55','10:40'],[4,'10:45','11:30'],
    [5,'14:00','14:45'],[6,'14:50','15:35'],[7,'15:55','16:40'],[8,'16:45','17:30'],
    [9,'19:00','19:45'],[10,'19:50','20:35'],[11,'20:40','21:25']
  ].map(([period,start,end]) => ({ period, start, end }))
};
const md = value => /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value);
function minutes(time) { const [h,m] = time.split(':').map(Number); return h*60+m; }
function normalizeSeason(rows, label) {
  assert(Array.isArray(rows) && rows.length > 0 && rows.length <= 20, label + ' · ' + tr('节次表无效'));
  const periods = new Set();
  return rows.map(row => {
    const period = Number(row?.period);
    assert(Number.isInteger(period) && period >= 1 && period <= 20 && !periods.has(period), label + ' · ' + tr('节次编号无效或重复'));
    periods.add(period);
    assert(validTime(row.start) && validTime(row.end) && minutes(row.end) > minutes(row.start), tr('{0}第{1}节时间无效', label, period));
    return { period, start: row.start, end: row.end };
  }).sort((a,b) => a.period - b.period).map((row, i, sorted) => {
    if (i > 0) assert(minutes(row.start) >= minutes(sorted[i-1].end),
      tr('{0}第{1}节与第{2}节时间重叠或顺序错误', label, sorted[i-1].period, row.period));
    return row;
  });
}
export function validateCourseSchedule(input) {
  if (input == null) return null;
  assert(input && typeof input === 'object', tr('作息配置无效'));
  const mode = input.mode ?? 'auto';
  assert(['auto','winter','summer'].includes(mode), tr('作息模式无效'));
  assert(md(input.summerStart ?? '') && md(input.winterStart ?? ''), tr('季节分界日无效'));
  return { mode, summerStart: input.summerStart, winterStart: input.winterStart,
    winter: normalizeSeason(input.winter, tr('冬季')), summer: normalizeSeason(input.summer, tr('夏季')) };
}
export function seasonForDate(date, schedule) {
  assert(validDate(date), tr('日期无效'));
  if (!schedule) return null;
  if (schedule.mode === 'winter' || schedule.mode === 'summer') return schedule.mode;
  const day = date.slice(5);
  const summerStart = schedule.summerStart, winterStart = schedule.winterStart;
  if (winterStart <= summerStart) return day >= winterStart || day < summerStart ? 'winter' : 'summer';
  return day >= summerStart && day < winterStart ? 'summer' : 'winter';
}
function runs(periods) {
  const sorted = [...new Set(periods)].sort((a,b) => a-b), out = [];
  let current = [];
  for (const p of sorted) {
    if (!current.length || p === current[current.length-1] + 1) current.push(p);
    else { out.push(current); current = [p]; }
  }
  if (current.length) out.push(current);
  return out;
}
export function resolveCourseTimes(course, date, schedule) {
  if (!course) return [];
  if (course.timeMode === 'fixed') {
    return validTime(course.start) && Number.isInteger(course.durationMin) ? [{ start: course.start, durationMin: course.durationMin }] : [];
  }
  if (course.timeMode !== 'periods' || !schedule || !validDate(date)) return [];
  const season = seasonForDate(date, schedule);
  const table = schedule[season];
  const byPeriod = new Map(table.map(row => [row.period, row]));
  const groups = runs((course.periods || []).map(Number));
  return groups.flatMap(group => {
    if (!group.length || !group.every(p => byPeriod.has(p))) return [];
    const first = byPeriod.get(group[0]), last = byPeriod.get(group[group.length-1]);
    const durationMin = minutes(last.end) - minutes(first.start);
    return durationMin >= 5 ? [{ start: first.start, durationMin, periods: group, season }] : [];
  });
}
export function periodsLabel(periods) {
  const sorted = [...new Set((periods || []).map(Number))].sort((a,b) => a-b);
  if (!sorted.length) return '';
  return tr('第 {0} 节', sorted.join(','));
}
