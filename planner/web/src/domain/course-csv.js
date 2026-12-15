import { tr } from '../i18n/index.js';
import { AppError, assert } from '../core/errors.js';
import { validTime } from '../core/date.js';
import { parseWeeks, parsePeriodText, minutesBetween } from './course-text.js';
import { courseFields } from './validation.js';

export const COURSE_FILE_BYTES = 200 * 1024;
const HEADER = {
  title: ['课程', '课程名', '课程名称', '名称', 'title', 'course', 'name'],
  location: ['地点', '教室', 'location', 'room'],
  note: ['备注', 'note', 'notes'],
  weekday: ['星期', '周几', '星期几', 'weekday', 'day'],
  start: ['开始', '开始时间', 'start'],
  end: ['结束', '结束时间', 'end'],
  duration: ['时长', '分钟', 'duration', 'durationmin'],
  weeks: ['周次', '教学周', '周数', 'weeks', 'week'],
  periods: ['节次', '课程节次', 'periods', 'period']
};

function* readRows(text) {
  let delimiter, quoted = false, closed = false, cells = [], field = '', first = 0;
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const badQuotes = () => new AppError('CSV', tr('第 {0} 行引号有误，请检查成对的英文双引号。', first));
  for (let i = 0; i < lines.length; i++) {
    const row = lines[i];
    if (!quoted) {
      if (!row.trim()) continue;
      first = i + 1;
      delimiter ||= (row.match(/\t/g) || []).length > (row.match(/,/g) || []).length ? '\t' : ',';
    } else field += '\n';
    for (let j = 0; j < row.length; j++) {
      const ch = row[j];
      if (quoted) {
        if (ch !== '"') field += ch;
        else if (row[j + 1] === '"') { field += '"'; j++; }
        else { closed = true; quoted = false; }
      } else if (ch === delimiter) {
        assert(cells.length < 127, tr('列数超过 128，请只保留课表相关列。'));
        cells.push(field.trim());
        field = '';
        closed = false;
      } else if (closed) {
        if (ch.trim()) throw badQuotes();
      } else if (ch === '"') {
        if (field.length) throw badQuotes();
        quoted = true;
      } else if (field.length || ch.trim()) field += ch;
    }
    if (quoted) continue;
    cells.push(field.trim());
    yield { line: first, cells };
    cells = [];
    field = '';
    closed = false;
  }
  if (quoted) throw badQuotes();
}

function parseHeader(cells, notices) {
  const columns = new Map();
  cells.forEach((cell, i) => {
    const value = cell.toLowerCase().replace(/\s+/g, '');
    const name = Object.keys(HEADER).find(key => HEADER[key].includes(value));
    if (!name) { notices.push(tr('第 {0} 列表头无法识别，该列不会导入。', i + 1)); return; }
    assert(!columns.has(name), tr('表头重复，请为每个字段只保留一列。'));
    columns.set(name, i);
  });
  assert(columns.has('title') && columns.has('weekday'), tr('缺少课程或星期列'));
  assert(columns.has('periods') || (columns.has('start') && (columns.has('end') || columns.has('duration'))),
    tr('缺少节次列，或开始与结束/时长列'));
  assert(columns.has('weeks'), tr('缺少教学周/周次列'));
  return columns;
}

function parseDay(value) {
  const s = value.toLowerCase();
  const cn = s.match(/^(?:周|星期|礼拜)?\s*([一二三四五六日天1-7])$/);
  if (cn) return Number(cn[1]) || ('一二三四五六日'.indexOf(cn[1].replace('天', '日')) + 1);
  const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
  return days.findIndex(day => day === s || day.slice(0, 3) === s) + 1;
}

function parseRow(cell, totalWeeks, schedule) {
  const weekday = parseDay(cell('weekday'));
  assert(weekday, tr('星期应为周一至周日或数字 1–7'));
  const base = { title: cell('title'), location: cell('location'), note: cell('note'), weekday,
    weeks: parseWeeks(cell('weeks'), totalWeeks) };
  const period = cell('periods'), start = cell('start'), end = cell('end'), minutes = cell('duration');
  if (period) {
    assert(!start && !end && !minutes, tr('节次和固定时间只能选一种'));
    return courseFields({ ...base, timeMode: 'periods', periods: parsePeriodText(period) }, { totalWeeks }, schedule);
  }
  assert(validTime(start), tr('开始时间应为 HH:mm'));
  assert(end || minutes, tr('请填写结束时间或时长'));
  if (minutes) assert(/^[0-9]+$/.test(minutes), tr('时长应为整数分钟'));
  const durationMin = end ? minutesBetween(start, end) : Number(minutes);
  if (minutes && end) assert(Number(minutes) === durationMin, tr('时长与起止时间不一致'));
  assert(durationMin >= 5 && durationMin <= 480, tr('课程时长应为 5–480 分钟'));
  assert(minutesBetween('00:00', start) + durationMin <= 1440, tr('结束时间不能跨到下一天'));
  return courseFields({ ...base, timeMode: 'fixed', start, durationMin }, { totalWeeks }, schedule);
}

function courseKey(c) {
  return JSON.stringify([c.title, c.location || '', c.note || '', c.weekday, c.timeMode, c.start ?? null,
    c.durationMin ?? null, c.periods || [], c.weeks]);
}

export function previewCoursesCsv(text, { totalWeeks, schedule = null, existing = [] } = {}) {
  assert(typeof text === 'string' && text.trim(), tr('CSV 文件是空的'));
  assert(new TextEncoder().encode(text).length <= COURSE_FILE_BYTES, tr('CSV 文件超过 200 KB'));
  assert(!text.includes('\0'), tr('文件编码有误，请另存为 UTF-8'));
  const records = readRows(text);
  const header = records.next().value;
  assert(header, tr('缺少 CSV 表头'));
  const rows = [], issues = [], notices = [];
  const columns = parseHeader(header.cells, notices);
  const current = new Set(existing.map(courseKey)), seen = new Set();
  let count = 0, duplicates = 0;
  for (const { line, cells } of records) {
    assert(++count <= 5000, tr('课表超过 5000 行，请分成多个文件'));
    try {
      assert(cells.length === header.cells.length, tr('列数与表头不符，含逗号的单元格请加双引号'));
      const course = parseRow(name => cells[columns.get(name)] || '', totalWeeks, schedule);
      const key = courseKey(course);
      if (seen.has(key)) { duplicates++; continue; }
      seen.add(key);
      rows.push({ line, course, exists: current.has(key) });
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      issues.push(tr('第 {0} 行', line) + ' · ' + error.message);
    }
  }
  assert(count, tr('CSV 至少需要表头和一行课程'));
  assert(rows.length <= 200, tr('课表不能超过 200 门，请拆分文件'));
  return { rows, issues, notices, duplicates, originalCount: existing.length };
}

export function csvSelection(review, replace = false) {
  const canReplace = review.originalCount > 0 && review.issues.length === 0 && review.rows.length > 0;
  const replacing = replace === true && canReplace;
  const drafts = review.rows.filter(row => replacing || !row.exists).map(row => row.course);
  const total = drafts.length + (replacing ? 0 : review.originalCount);
  return { drafts, total, canReplace, replacing, allowed: drafts.length > 0 && total <= 200 };
}

// Non-interactive callers get a complete import or a precise error, never a silent partial result.
export function parseCoursesCsv(text, options = {}) {
  const preview = previewCoursesCsv(text, options);
  if (preview.issues.length) throw new AppError('CSV', preview.issues[0]);
  return preview.rows.map(row => row.course);
}
