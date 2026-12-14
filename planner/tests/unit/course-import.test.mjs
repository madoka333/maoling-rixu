import test from 'node:test';
import assert from 'node:assert/strict';
import { createRixu, createStorage, DEFAULT_COURSE_SCHEDULE, previewCoursesCsv,
  parseCoursesCsv, csvSelection, parseWeeks, parsePeriodText } from '../../web/src/index.js';

const term = { startDate: '2026-09-07', totalWeeks: 16 };
const header = '课程,星期,开始,结束,地点,周次,备注';
const row = '读书会,周一,08:00,09:30,图书馆,1-16单,带书签';
const csv = header + '\n' + row;

function setup() {
  const data = new Map();
  let fail = false;
  const storage = createStorage(() => ({
    getItem: key => data.get(key) ?? null,
    setItem(key, value) { if (fail) throw new Error('quota'); data.set(key, value); }
  }));
  const app = createRixu({ storage });
  app.settings.setTimetableEnabled(true);
  app.courses.setTerm(term);
  app.courses.add(parseCoursesCsv(csv, term));
  return { ...app, storage, fail: value => { fail = value; } };
}

test('CSV keeps physical lines and quoted fields including a multiline note', () => {
  const p = previewCoursesCsv('\uFEFF' + header + '\r\n\r\n"剧场,艺术",Wed,08:00,09:00,礼堂,"1,3,5","带""书""\r\n和笔"\r\n' + row, term);
  assert.deepEqual(p.rows.map(r => r.line), [3, 5]);
  const first = p.rows[0].course;
  assert.equal(first.title, '剧场,艺术');
  assert.equal(first.weekday, 3);
  assert.deepEqual(first.weeks, [1, 3, 5]);
  assert.equal(first.note, '带"书"\n和笔');
  assert.deepEqual(p.issues, []);
});

test('CSV blocks broken quoting, invalid encoding and repeated header aliases', () => {
  for (const malformed of ['"无法解析,周二', 'a"b,周三', '"a"b,周四']) {
    assert.throws(() => previewCoursesCsv(csv + '\n' + malformed, term), /第 3 行引号/);
  }
  assert.throws(() => previewCoursesCsv(csv + '\0', term), /编码/);
  assert.throws(() => previewCoursesCsv('课'.repeat(69000), term), /200 KB/);
  assert.throws(() => previewCoursesCsv('课程,星期,名称,周次,节次\nA,1,B,1,1', term), /表头重复/);
});

test('CSV skips shifted cells and never permits partial replacement', () => {
  const p = previewCoursesCsv(csv + '\n\nA,周三,10:00,11:30,教室,1,3,5,带笔\nB,周三,10:00,11:30,教室,1',
    { ...term, existing: [{ title: '已有课' }] });
  assert.equal(p.rows.length, 1);
  assert.equal(p.issues.length, 2);
  assert.match(p.issues[0], /第 4 行/);
  assert.match(p.issues[1], /第 5 行/);
  const choice = csvSelection(p, true);
  assert.equal(choice.canReplace, false);
  assert.equal(choice.replacing, false);
  assert.equal(choice.total, 2);
  assert.throws(() => parseCoursesCsv(csv + '\nA,周一', term), /列数/);
});

test('CSV validates weekday, clock, duration, week and period without guessing', () => {
  const cols = '课程,星期,节次,开始,结束,时长,周次\n';
  for (const line of ['A,周一,,08:00,09:80,,1', 'A,周一,,08:00,09:00,95,1', 'A,周一,,08:00,,1e2,1',
    'A,周一,,23:55,,10,1', 'A,大一,,08:00,09:40,,1', 'A,MondayX,,08:00,09:40,,1',
    'A,周三,3-4,,12:00,,1', 'A,周三,3-4,,,95,1', 'A,周三,1--3,,,,1', 'A,周三,5-6,,,,1-16单双']) {
    assert.throws(() => parseCoursesCsv(cols + line, { ...term, schedule: DEFAULT_COURSE_SCHEDULE }), /第 2 行/);
  }
  assert.deepEqual(parseWeeks('第1周至第4周（单周）', 16), [1, 3]);
  assert.deepEqual(parseWeeks('双周', 4), [2, 4]);
  assert.deepEqual(parsePeriodText('第 3 节 至 第 4 节, 6'), [3, 4, 6]);
  for (const bad of ['-2', '1--4', '1,,3', '1 2', '周', '1-8单周,9-16双周', '双单']) assert.throws(() => parseWeeks(bad, 16));
  for (const bad of ['1,,2', '1--3', '1节2', '1,', '3-2', '21']) assert.throws(() => parsePeriodText(bad));
});

test('TSV keeps distinct meetings, identifies exact matches and respects the course limit', () => {
  const existing = parseCoursesCsv(csv, term);
  const data = [header, row, row, row.replace('图书馆', '南楼'), row.replace('带书签', '带笔')].join('\n').replaceAll(',', '\t');
  const p = previewCoursesCsv(data, { ...term, existing });
  assert.equal(p.duplicates, 1);
  assert.equal(p.rows.length, 3);
  assert.equal(csvSelection(p).drafts.length, 2);
  assert.equal(csvSelection(p, true).drafts.length, 3);
  assert.equal(csvSelection(previewCoursesCsv(csv, { ...term, existing })).allowed, false);
  const full = previewCoursesCsv(csv, { ...term, existing: Array.from({ length: 200 }, () => ({})) });
  assert.equal(csvSelection(full).allowed, false);
  assert.equal(csvSelection(full, true).allowed, true);
});

test('append and replace use the reviewed table, with exact undo for courses and schedule', () => {
  const a = setup();
  const first = a.store.getState();
  const incoming = parseCoursesCsv(csv.replace('图书馆', '南楼'), term);
  const expected = a.courses.importVersion();
  const appended = a.courses.importBatch(incoming, { expected });
  assert.equal(appended.value, 1);
  assert.deepEqual(a.store.getState().courses[0], first.courses[0]);
  assert.equal(a.store.getState().courses.length, 2);
  assert.throws(() => a.courses.importBatch(incoming, { expected, replaceAll: true }), { code: 'STALE' });
  appended.undo();
  assert.deepEqual(a.store.getState(), first);
  assert.throws(() => appended.undo(), { code: 'STALE' });
  const replaced = a.courses.importBatch(incoming, { expected, replaceAll: true, schedule: DEFAULT_COURSE_SCHEDULE });
  assert.equal(a.store.getState().courses.length, 1);
  assert.equal(a.store.getState().courses[0].location, '南楼');
  assert.equal(a.store.getState().courseSchedule.mode, 'auto');
  replaced.undo();
  assert.deepEqual(createRixu({ storage: a.storage }).store.getState(), first);
});

test('disk failure during course import and undo keeps both memory and storage retryable', () => {
  const a = setup();
  const first = a.store.getState();
  const incoming = parseCoursesCsv(csv.replace('图书馆', '北楼'), term);
  const expected = a.courses.importVersion();
  a.fail(true);
  assert.throws(() => a.courses.importBatch(incoming, { expected }), { code: 'PERSIST_FAILED' });
  assert.deepEqual(a.store.getState(), first);
  a.fail(false);
  const receipt = a.courses.importBatch(incoming, { expected });
  a.fail(true);
  assert.throws(() => receipt.undo(), { code: 'PERSIST_FAILED' });
  assert.equal(a.store.getState().courses.length, 2);
  assert.equal(createRixu({ storage: a.storage }).store.getState().courses.length, 2);
  a.fail(false);
  receipt.undo();
  assert.deepEqual(a.store.getState(), first);
});

test('course removal and clearing preserve identifiers and reject late undo', () => {
  const a = setup();
  const first = a.store.getState();
  const removed = a.courses.removeWithUndo(first.courses[0].id);
  assert.equal(a.store.getState().courses.length, 0);
  removed.undo();
  assert.deepEqual(a.store.getState().courses, first.courses);
  const cleared = a.courses.clearWithUndo();
  a.courses.add(parseCoursesCsv(csv.replace('读书会', '陶艺'), term));
  assert.throws(() => cleared.undo(), { code: 'STALE' });
  assert.equal(a.store.getState().courses[0].title, '陶艺');
});
