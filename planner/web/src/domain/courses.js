import { tr } from '../i18n/index.js';
import { assert, AppError } from '../core/errors.js';
import { id } from '../core/id.js';
import { validDate } from '../core/date.js';
import { termFields, courseFields } from './validation.js';
import { resolveCourseTimes, validateCourseSchedule } from './course-schedule.js';
import { requireTimetable } from './timetable-policy.js';

import { parseWeeks, parsePeriodText, minutesBetween } from './course-text.js';
export { parseWeeks, parsePeriodText } from './course-text.js';
export { parseCoursesCsv, previewCoursesCsv, csvSelection } from './course-csv.js';

const DAY_NAMES = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];

export function normalizeCourseDrafts(drafts, { totalWeeks, schedule = null } = {}) {
  assert(Number.isInteger(totalWeeks) && totalWeeks >= 1, tr('先设置学期总周数'));
  assert(Array.isArray(drafts) && drafts.length > 0, tr('没有可导入的课程'));
  const out = [];
  for (const raw of drafts) out.push(courseFields(raw, { totalWeeks }, schedule));
  assert(out.length <= 200, tr('课程不能超过 200 门'));
  return out;
}

export function parseCourseManual(fields, { totalWeeks, schedule = null } = {}) {
  const timeMode = fields.timeMode ?? 'fixed';
  const start = String(fields.start || '').trim(), end = String(fields.end || '').trim();
  const durationMin = timeMode === 'fixed' && end ? minutesBetween(start, end) : Number(fields.durationMin);
  const weeks = fields.weeksText === '' || fields.weeks == null ? [] : parseWeeks(fields.weeks, totalWeeks);
  const periods = timeMode === 'periods' ? parsePeriodText(fields.periods) : [];
  return normalizeCourseDrafts([{ title: fields.title, location: fields.location, note: fields.note ?? '',
    weekday: timeMode === 'unscheduled' ? null : fields.weekday, timeMode, periods,
    start: timeMode === 'fixed' ? start : null, durationMin: timeMode === 'fixed' ? durationMin : null, weeks }], { totalWeeks, schedule })[0];
}

function utcDay(date) {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}
export function weekNumberForDate(date, term) {
  if (!term || !validDate(date)) return null;
  const diff = Math.floor((utcDay(date) - utcDay(term.startDate)) / 86400000);
  const week = Math.floor(diff / 7) + 1;
  return week >= 1 && week <= term.totalWeeks ? week : null;
}
export function courseOccursOn(course, date, term) {
  if (!course || !validDate(date) || !term || course.timeMode === 'unscheduled') return false;
  const [y, m, d] = date.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  if ((dow === 0 ? 7 : dow) !== course.weekday) return false;
  const week = weekNumberForDate(date, term);
  return week != null && Array.isArray(course.weeks) && course.weeks.includes(week);
}
export function coursesForDate(courses, date, term, schedule = null) {
  const out = [];
  for (const course of courses || []) {
    if (!courseOccursOn(course, date, term)) continue;
    for (const [index, segment] of resolveCourseTimes(course, date, schedule).entries()) {
      out.push({ ...course, date, start: segment.start, durationMin: segment.durationMin,
        periods: segment.periods || course.periods, segmentIndex: index });
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
}
export function courseOccurrenceBlocks(courses, dates, term, schedule = null) {
  const days = [...new Set(dates)].filter(validDate), out = [];
  for (const course of courses || []) for (const date of days) {
    if (!courseOccursOn(course, date, term)) continue;
    resolveCourseTimes(course, date, schedule).forEach((segment, index) => {
      out.push({ id: 'course_' + course.id + '_' + index, title: course.title,
        date, start: segment.start, durationMin: segment.durationMin, status: 'todo', repeat: 'none' });
    });
  }
  return out;
}
export function weeksLabel(weeks) {
  const sorted = [...weeks].sort((a, b) => a - b);
  if (!sorted.length) return '';
  if (sorted.every((n, i) => n === i + 1)) return '1–' + sorted.length + ' ' + tr('周');
  const odd = sorted.every(n => n % 2 === 1), even = sorted.every(n => n % 2 === 0);
  if ((odd || even) && sorted.length > 1 && sorted[sorted.length - 1] === sorted.length * 2 - (odd ? 1 : 0))
    return '1–' + sorted[sorted.length - 1] + (odd ? ' ' + tr('单周') : ' ' + tr('双周'));
  return sorted.join(',') + ' ' + tr('周');
}
export function dayLabel(weekday) { return tr(DAY_NAMES[weekday] || ''); }

export async function recognizeCoursesFromImage(input, { recognizer, totalWeeks } = {}) {
  if (typeof recognizer !== 'function') {
    throw new AppError('UNSUPPORTED', tr('图片识别尚未接入'));
  }
  const drafts = await recognizer(input);
  return normalizeCourseDrafts(drafts, { totalWeeks });
}

export function courseDraftIssue(draft, { totalWeeks, schedule = null } = {}) {
  try { courseFields(draft, { totalWeeks }, schedule); return ''; }
  catch (e) { return e.message || tr('课程信息不完整'); }
}

export function createCourses(store, clock = Date.now, { imageRecognizer } = {}) {
  const currentTerm = () => store.getState().term;
  const currentSchedule = () => store.getState().courseSchedule || null;
  function setTerm(value) {
    requireTimetable(store.getState());
    const term = termFields(value);
    const courses = store.getState().courses || [];
    for (const c of courses) courseFields(c, term, currentSchedule());
    store.update(s => { s.term = term; }, { requirePersist: true });
    return term;
  }
  function writeCourses(drafts, { append = false, schedule = null, requirePersist = false } = {}) {
    requireTimetable(store.getState());
    const term = currentTerm();
    assert(term, tr('先设置学期'), 'NO_TERM');
    assert(!append || !schedule, tr('追加时请使用现有作息'));
    const clean = schedule ?? currentSchedule();
    const fields = normalizeCourseDrafts(drafts, { totalWeeks: term.totalWeeks, schedule: clean });
    const now = clock();
    const rows = fields.map((f, i) => ({ id: id('co'), ...f, createdAt: now + i, updatedAt: now + i }));
    store.update(s => {
      if (schedule) s.courseSchedule = clean;
      s.courses = append ? [...s.courses, ...rows] : rows;
    }, { requirePersist });
    return rows.length;
  }
  const replace = (drafts, { requirePersist = false } = {}) => writeCourses(drafts, { requirePersist });
  const replaceWithSchedule = (drafts, schedule) =>
    writeCourses(drafts, { schedule: validateCourseSchedule(schedule), requirePersist: true });
  const add = drafts => writeCourses(drafts, { append: true, requirePersist: true });

  function importVersion() {
    const { term, courseSchedule, courses } = store.getState();
    return JSON.stringify([term, courseSchedule, courses]);
  }

  function withUndo(commit) {
    const { courses, courseSchedule } = store.getState();
    const value = commit();
    const revision = store.getStatus().revision;
    return { value, undo() {
      assert(revision === store.getStatus().revision, tr('数据已经变化，无法撤回这次课表修改'), 'STALE');
      store.update(s => {
        s.courses = courses;
        s.courseSchedule = courseSchedule;
      }, { requirePersist: true });
    } };
  }

  function importBatch(drafts, { expected, replaceAll = false, schedule = null } = {}) {
    assert(expected === importVersion(), tr('课程、学期或作息已经变化，请重新核对后导入'), 'STALE');
    const clean = schedule == null ? null : validateCourseSchedule(schedule);
    return withUndo(() => writeCourses(drafts, { append: replaceAll !== true, schedule: clean, requirePersist: true }));
  }
  function remove(courseId) {
    requireTimetable(store.getState());
    const found = (store.getState().courses || []).find(c => c.id === courseId);
    assert(found, tr('课程已不存在'), 'NOT_FOUND');
    store.update(s => { s.courses = s.courses.filter(c => c.id !== courseId); }, { requirePersist: true });
    return found;
  }
  function clear() {
    requireTimetable(store.getState());
    const before = store.getState().courses || [];
    store.update(s => { s.courses = []; }, { requirePersist: true });
    return before;
  }
  return {
    setTerm, replace, replaceWithSchedule, add, remove, clear, importVersion, importBatch,
    removeWithUndo: courseId => withUndo(() => remove(courseId)),
    clearWithUndo: () => withUndo(clear),
    setSchedule(schedule) {
      requireTimetable(store.getState());
      const clean = validateCourseSchedule(schedule);
      for (const c of store.getState().courses || []) if (c.timeMode === 'periods') courseFields(c, currentTerm(), clean);
      store.update(s => { s.courseSchedule = clean; }, { requirePersist: true });
      return clean;
    },
    restore: drafts => replace(drafts),
    recognizeImage: (input) => {
      requireTimetable(store.getState());
      return recognizeCoursesFromImage(input, { recognizer: imageRecognizer, totalWeeks: currentTerm()?.totalWeeks });
    }
  };
}
