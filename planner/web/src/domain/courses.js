import { assert, text, AppError } from '../core/errors.js';
import { id } from '../core/id.js';
import { validDate } from '../core/date.js';
import { termFields, courseFields } from './validation.js';
import { resolveCourseTimes, validateCourseSchedule } from './course-schedule.js';
import { requireTimetable } from './timetable-policy.js';

const DAY_NAMES = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const HEADER = {
  title: ['课程', '课程名', '名称', 'title', 'course', 'name'],
  location: ['地点', '教室', 'location', 'room'],
  weekday: ['星期', '周几', 'weekday', 'day'],
  start: ['开始', '开始时间', 'start'],
  end: ['结束', '结束时间', 'end'],
  duration: ['时长', '分钟', 'duration', 'durationmin'],
  weeks: ['周次', '教学周', '周数', 'weeks', 'week'],
  periods: ['节次', '课程节次', 'periods', 'period']
};
const norm = s => String(s || '').trim().toLowerCase().replace(/\s+/g, '').replace(/：/g, ':');

export function parseWeeks(spec, totalWeeks) {
  assert(Number.isInteger(totalWeeks) && totalWeeks >= 1 && totalWeeks <= 30, '先设置有效的总周数');
  let s = norm(spec).replace(/第/g, '').replace(/周/g, '').replace(/星期/g, '');
  let parity = 'all';
  if (/单|odd/.test(s)) parity = 'odd';
  if (/双|even/.test(s)) parity = 'even';
  s = s.replace(/\(?(单|双|odd|even)\)?/g, '').replace(/[\[\]()]/g, '');
  const nums = [];
  if (!s || s === '全' || s === 'all') {
    for (let i = 1; i <= totalWeeks; i++) nums.push(i);
  } else {
    for (const part of s.split(/[,，、]/)) {
      if (!part) continue;
      const m = part.match(/^(\d+)[-~—–至](\d+)$/);
      if (m) {
        const a = Number(m[1]), b = Number(m[2]);
        assert(a >= 1 && b <= totalWeeks && a <= b, '教学周超出范围');
        for (let i = a; i <= b; i++) nums.push(i);
      } else {
        assert(/^\d+$/.test(part), '教学周格式无效');
        nums.push(Number(part));
      }
    }
  }
  const uniq = [...new Set(nums)].sort((a, b) => a - b);
  assert(uniq.length > 0, '教学周不能为空');
  assert(uniq.every(n => n >= 1 && n <= totalWeeks), '教学周超出学期范围');
  const filtered = uniq.filter(n => parity === 'odd' ? n % 2 === 1 : parity === 'even' ? n % 2 === 0 : true);
  assert(filtered.length > 0, '这个区间没有匹配的单双周');
  return filtered;
}

function splitLine(line, delimiter) {
  const out = []; let cell = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') { cell += '"'; i++; }
      else quoted = !quoted;
    } else if (ch === delimiter && !quoted) { out.push(cell); cell = ''; }
    else cell += ch;
  }
  out.push(cell);
  return out;
}

function parseDay(value) {
  const s = norm(value);
  if (/^[1-7]$/.test(s)) return Number(s);
  const cn = s.replace(/星期|礼拜|周/g, '');
  const map = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 };
  if (map[cn]) return map[cn];
  const en = { mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 7 };
  const key = s.slice(0, 3);
  return en[key] || null;
}

function minutesBetween(start, end) {
  const [h1, m1] = start.split(':').map(Number), [h2, m2] = end.split(':').map(Number);
  return h2 * 60 + m2 - (h1 * 60 + m1);
}

export function normalizeCourseDrafts(drafts, { totalWeeks, schedule = null } = {}) {
  assert(Number.isInteger(totalWeeks) && totalWeeks >= 1, '先设置学期总周数');
  assert(Array.isArray(drafts) && drafts.length > 0, '没有可导入的课程');
  const out = [];
  for (const raw of drafts) out.push(courseFields(raw, { totalWeeks }, schedule));
  assert(out.length <= 200, '课程不能超过 200 门');
  return out;
}

export function parseCoursesCsv(textValue, { totalWeeks, schedule = null } = {}) {
  assert(typeof textValue === 'string' && textValue.trim().length > 0, 'CSV 文件是空的');
  assert(textValue.length <= 200000, 'CSV 文件超过 200 KB');
  const clean = textValue.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = clean.split('\n').filter(line => line.trim().length > 0);
  assert(lines.length >= 2, 'CSV 至少需要表头和一行课程');
  const delimiter = (lines[0].match(/\t/g) || []).length > (lines[0].match(/,/g) || []).length ? '\t' : ',';
  const headers = splitLine(lines[0], delimiter).map(norm);
  const col = name => headers.findIndex(h => HEADER[name].includes(h));
  const titleCol = col('title'), dayCol = col('weekday'), startCol = col('start');
  const endCol = col('end'), durationCol = col('duration'), weeksCol = col('weeks'), locationCol = col('location'), periodsCol = col('periods');
  assert(titleCol >= 0 && dayCol >= 0, '缺少课程或星期列');
  assert(periodsCol >= 0 || (startCol >= 0 && (endCol >= 0 || durationCol >= 0)), '缺少节次列，或开始与结束/时长列');
  assert(weeksCol >= 0, '缺少教学周/周次列');
  const drafts = [];
  for (let i = 1; i < lines.length; i++) {
    const cells = splitLine(lines[i], delimiter);
    try {
      const title = cells[titleCol], day = parseDay(cells[dayCol]);
      const periodCell = periodsCol >= 0 ? String(cells[periodsCol] || '').trim() : '';
      const start = startCol >= 0 ? String(cells[startCol] || '').trim() : '';
      assert(title && title.trim(), '课程名为空');
      assert(day, '星期无效');
      const weeks = parseWeeks(cells[weeksCol], totalWeeks);
      if (periodCell) {
        assert(!start, '节次与固定开始时间不能同时填写');
        drafts.push({ title: title.trim(), location: (cells[locationCol] || '').trim(), weekday: day,
          timeMode: 'periods', periods: parsePeriodText(periodCell), start: null, durationMin: null, weeks });
      } else {
        assert(/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(start), '开始时间无效');
        let duration = durationCol >= 0 ? Number(cells[durationCol]) : NaN;
        if (endCol >= 0 && cells[endCol]) duration = minutesBetween(start, String(cells[endCol]).trim());
        assert(Number.isInteger(duration) && duration >= 5 && duration <= 480, '结束时间或时长无效');
        drafts.push({ title: title.trim(), location: (cells[locationCol] || '').trim(), weekday: day,
          timeMode: 'fixed', periods: [], start, durationMin: duration, weeks });
      }
    } catch (e) {
      throw new AppError(e.code || 'CSV', '第 ' + (i + 1) + ' 行：' + (e.message || '格式无效'));
    }
  }
  return normalizeCourseDrafts(drafts, { totalWeeks, schedule });
}

export function parsePeriodText(value) {
  const text = String(value || '').trim();
  assert(text, '节次不能为空');
  const out = [];
  for (const part of text.split(/[,，、\s]+/)) {
    if (!part) continue;
    const m = part.match(/^(\d+)[-~—–至](\d+)$/);
    if (m) {
      const a = Number(m[1]), b = Number(m[2]);
      assert(Number.isSafeInteger(a) && Number.isSafeInteger(b) && a >= 1 && b <= 20 && a <= b, '节次超出范围');
      for (let i = a; i <= b; i++) out.push(i);
    } else {
      assert(/^\d+$/.test(part), '节次格式无效');
      const n = Number(part);
      assert(Number.isSafeInteger(n), '节次超出范围');
      out.push(n);
    }
  }
  const uniq = [...new Set(out)].sort((a,b) => a-b);
  assert(uniq.length > 0 && uniq.every(n => Number.isSafeInteger(n) && n >= 1 && n <= 20), '节次无效');
  return uniq;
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
  if (sorted.every((n, i) => n === i + 1)) return '1–' + sorted.length + ' 周';
  const odd = sorted.every(n => n % 2 === 1), even = sorted.every(n => n % 2 === 0);
  if ((odd || even) && sorted.length > 1 && sorted[sorted.length - 1] === sorted.length * 2 - (odd ? 1 : 0))
    return '1–' + sorted[sorted.length - 1] + (odd ? ' 单周' : ' 双周');
  return sorted.join(',') + ' 周';
}
export function dayLabel(weekday) { return DAY_NAMES[weekday] || ''; }

export async function recognizeCoursesFromImage(input, { recognizer, totalWeeks } = {}) {
  if (typeof recognizer !== 'function') {
    throw new AppError('UNSUPPORTED', '图片识别尚未接入');
  }
  const drafts = await recognizer(input);
  return normalizeCourseDrafts(drafts, { totalWeeks });
}

export function courseDraftIssue(draft, { totalWeeks, schedule = null } = {}) {
  try { courseFields(draft, { totalWeeks }, schedule); return ''; }
  catch (e) { return e.message || '课程信息不完整'; }
}

export function createCourses(store, clock = Date.now, { imageRecognizer } = {}) {
  const stamps = () => ({ createdAt: clock(), updatedAt: clock() });
  const currentTerm = () => store.getState().term;
  const currentSchedule = () => store.getState().courseSchedule || null;
  function setTerm(value) {
    requireTimetable(store.getState());
    const term = termFields(value);
    const courses = store.getState().courses || [];
    for (const c of courses) courseFields(c, term, currentSchedule());
    store.update(s => { s.term = term; });
    return term;
  }
  function replace(drafts, { requirePersist = false } = {}) {
    requireTimetable(store.getState());
    const term = currentTerm();
    assert(term, '先设置学期', 'NO_TERM');
    const fields = normalizeCourseDrafts(drafts, { totalWeeks: term?.totalWeeks, schedule: currentSchedule() });
    writeCourses(fields, requirePersist);
    return fields.length;
  }
  function writeCourses(fields, requirePersist = false) {
    const now = clock();
    const rows = fields.map((f, i) => ({ id: id('co'), ...f, createdAt: now + i, updatedAt: now + i }));
    store.update(s => { s.courses = rows; }, { requirePersist });
    return rows.length;
  }
  function replaceWithSchedule(drafts, schedule) {
    requireTimetable(store.getState());
    const term = currentTerm();
    assert(term, '先设置学期', 'NO_TERM');
    const clean = validateCourseSchedule(schedule);
    const fields = normalizeCourseDrafts(drafts, { totalWeeks: term?.totalWeeks, schedule: clean });
    const now = clock();
    const rows = fields.map((f, i) => ({ id: id('co'), ...f, createdAt: now + i, updatedAt: now + i }));
    store.update(s => { s.courseSchedule = clean; s.courses = rows; }, { requirePersist: true });
    return rows.length;
  }
  function add(drafts) {
    requireTimetable(store.getState());
    const term = currentTerm();
    assert(term, '先设置学期', 'NO_TERM');
    const fields = normalizeCourseDrafts(drafts, { totalWeeks: term?.totalWeeks, schedule: currentSchedule() });
    const existing = store.getState().courses || [];
    const now = clock();
    const rows = fields.map((f, i) => ({ id: id('co'), ...f, createdAt: now + i, updatedAt: now + i }));
    store.update(s => { s.courses = [...(s.courses || []), ...rows]; });
    return rows.length;
  }
  function remove(courseId) {
    requireTimetable(store.getState());
    const found = (store.getState().courses || []).find(c => c.id === courseId);
    assert(found, '课程已不存在', 'NOT_FOUND');
    store.update(s => { s.courses = s.courses.filter(c => c.id !== courseId); });
    return found;
  }
  function clear() {
    requireTimetable(store.getState());
    const before = store.getState().courses || [];
    store.update(s => { s.courses = []; });
    return before;
  }
  return {
    setTerm, replace, replaceWithSchedule, add, remove, clear,
    setSchedule(schedule) {
      requireTimetable(store.getState());
      const clean = validateCourseSchedule(schedule);
      for (const c of store.getState().courses || []) if (c.timeMode === 'periods') courseFields(c, currentTerm(), clean);
      store.update(s => { s.courseSchedule = clean; });
      return clean;
    },
    restore: drafts => replace(drafts),
    recognizeImage: (input) => {
      requireTimetable(store.getState());
      return recognizeCoursesFromImage(input, { recognizer: imageRecognizer, totalWeeks: currentTerm()?.totalWeeks });
    }
  };
}
