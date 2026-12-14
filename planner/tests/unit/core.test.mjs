import test from 'node:test';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { createRixu, emptyState, createStorage, STORAGE_KEY, parseBackup, buildContext,
  parseDecision, normalizeEndpoint, createAiClient, browserPost, conflicts, conflictPairs, groupPlans,
  localDate, nextSlot, validDate, escapeHtml, occursOn, nextOccurrence, isDoneOn, isSeriesActive, isScheduled,
  parseCoursesCsv, parseCourseManual, parseWeeks, weekNumberForDate, courseOccursOn, coursesForDate, recognizeCoursesFromImage, courseDraftIssue,
  parseCourseCandidates, createCourseRecognizer, buildCourseVisionMessages,
  DEFAULT_COURSE_SCHEDULE, validateCourseSchedule, seasonForDate, resolveCourseTimes, SCHEMA_VERSION,
  selectAiContextPlans, isPlanInAiScope, canAiReschedulePlan, AI_POLICY_VERSION,
  isTimetableEnabled, getActiveTimetable, findManualPlanConflicts } from '../../web/src/index.js';
import { renderDestination, requestTarget, testTargetText } from '../../web/src/ui/ai-destination.js';
import { createNativeTransport } from '../../web/src/ai/bridge.js';
import { readImageHeaderDimensions } from '../../web/src/ui/course-image.js';
import { planConflictMessage } from '../../web/src/screens/plans.js';
import { renderCoursesSheet } from '../../web/src/screens/courses.js';
const NOW = +new Date(2026, 9, 20, 10, 0);
const fields = { title: '写报告', date: '2026-10-20', start: '11:00', durationMin: 45 };
function setup(extra = {}) {
  const data = new Map();
  const storage = createStorage(() => ({ getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) }));
  const app = createRixu({ storage, clock: () => NOW, ...extra });
  return { ...app, data, storage };
}
function enableTimetable(app) { app.settings.update({ timetableEnabled: true }); return app; }
function result(planId, overrides = {}) {
  return { verdict: '先写报告', summary: '留出休息', order: [{ plan_id: planId, rank: 1,
    suggested_date: '2026-10-20', suggested_start: '12:00', duration_min: 30, why: '优先' }],
    next_action: { plan_id: planId, action: '写提纲', minutes: 25 }, warnings: [], defer: [], ...overrides };
}
function save(app, planId) {
  return app.decisions.save({ result: result(planId), model: 'test',
    contextHash: buildContext(app.store.getState(), new Date(NOW)).contextHash });
}
test('计划和备忘 CRUD、置顶、刷新读回、完成时间', () => {
  const a = setup(), p = a.plans.create(fields), m = a.memos.create({ body: '备忘' });
  a.plans.setDone(p);
  a.memos.update(m, { pinned: true });
  const b = createRixu({ storage: a.storage });
  assert.equal(b.store.getState().plans[0].completedAt, NOW);
  assert.equal(b.store.getState().memos[0].pinned, true);
  const removed = a.plans.remove(p);
  a.plans.restore(removed);
  assert.equal(a.store.getState().plans.length, 1);
  a.memos.remove(m);
  assert.equal(a.store.getState().memos.length, 0);
});
test('课表开关：默认关闭、严格类型与本地备份偏好', () => {
  const a = setup();
  assert.equal(isTimetableEnabled(a.store.getState()), false);
  a.settings.update({ timetableEnabled: true });
  assert.equal(isTimetableEnabled(a.store.getState()), true);
  for (const bad of [null, 'false', 0, 1, [], {}]) {
    assert.throws(() => a.settings.update({ timetableEnabled: bad }), /课表开关/);
  }
  assert.equal(isTimetableEnabled(a.store.getState()), true);

  const old = { schemaVersion: 1, settings: { apiBaseUrl: '', apiKey: '', model: '', theme: 'system' }, plans: [], memos: [], decisions: [] };
  assert.equal(parseBackup(JSON.stringify(old)).settings.timetableEnabled, false);

  const b = enableTimetable(setup());
  b.courses.setTerm({ startDate: '2026-09-07', totalWeeks: 16 });
  b.courses.setSchedule(DEFAULT_COURSE_SCHEDULE);
  b.courses.add([{ title: '保留课程', weekday: 1, timeMode: 'periods', periods: [5, 6], weeks: [1] }]);
  const backup = JSON.parse(b.settings.export());
  assert.equal(backup.settings.timetableEnabled, true);
  assert.equal(backup.courses.length, 1);
  b.settings.setTimetableEnabled(false);
  assert.equal(b.store.getState().courses.length, 1);

  const c = setup();
  assert.equal(c.store.getState().settings.timetableEnabled, false);
  c.settings.import(JSON.stringify(backup));
  assert.equal(c.store.getState().settings.timetableEnabled, false);
  assert.equal(c.store.getState().courses.length, 1);
  assert.equal(getActiveTimetable(c.store.getState()).courses.length, 0);
  c.settings.setTimetableEnabled(true);
  assert.equal(getActiveTimetable(c.store.getState()).courses.length, 1);

  const d = enableTimetable(setup());
  const offBackup = JSON.parse(b.settings.export());
  assert.equal(offBackup.settings.timetableEnabled, false);
  d.settings.import(JSON.stringify(offBackup));
  assert.equal(d.store.getState().settings.timetableEnabled, true);
  assert.equal(d.store.getState().courses.length, 1);
  assert.equal(getActiveTimetable(d.store.getState()).courses.length, 1);
});

test('课表关闭不参与 AI/冲突，重新开启恢复', () => {
  const a = enableTimetable(setup()); a.settings.update(config);
  a.courses.setTerm({ startDate: '2026-09-07', totalWeeks: 16 });
  a.courses.setSchedule(DEFAULT_COURSE_SCHEDULE);
  a.courses.add([{ title: '固定课程', weekday: 2, timeMode: 'fixed', start: '12:00', durationMin: 60, weeks: [7] }]);
  const plan = a.plans.create({ ...fields, title: '已有计划', date: '2026-10-20', start: '12:15', durationMin: 30 });
  const builtOn = buildContext(a.store.getState(), new Date(NOW));
  assert.equal(builtOn.context.courses[0].title, '固定课程');
  assert.equal(builtOn.context.term.startDate, '2026-09-07');
  assert.equal(builtOn.stats.courseCount, 1);
  assert.match(planConflictMessage({ date: '2026-10-20', start: '12:20', durationMin: 30, repeat: 'none' }, a.store.getState(), new Date(NOW)), /固定课程/);
  const weekly = { date: '2026-10-19', start: '12:00', durationMin: 30, repeat: 'weekly', repeatDays: [2] };
  assert.match(planConflictMessage(weekly, a.store.getState(), new Date(NOW)), /固定课程/);

  a.settings.setTimetableEnabled(false);
  const off = a.store.getState();
  assert.equal(isTimetableEnabled(off), false);
  assert.deepEqual(getActiveTimetable(off), { courses: [], term: null, courseSchedule: null });
  assert.equal(off.courses.length, 1);
  assert.equal(off.term.startDate, '2026-09-07');
  const builtOff = buildContext(off, new Date(NOW));
  assert.deepEqual(builtOff.context.courses, []);
  assert.equal(builtOff.context.term, null);
  assert.equal(builtOff.context.schedule, null);
  assert.equal(builtOff.stats.courseCount, 0);
  assert.notEqual(builtOff.contextHash, builtOn.contextHash);
  assert.match(planConflictMessage({ date: '2026-10-20', start: '12:20', durationMin: 30, repeat: 'none' }, off, new Date(NOW)), /已有计划/);
  assert.doesNotMatch(planConflictMessage(weekly, off, new Date(NOW)), /固定课程/);
  assert.throws(() => a.courses.add([{ title: '关闭时新增', weekday: 1, timeMode: 'fixed', start: '08:00', durationMin: 30, weeks: [1] }]), { code: 'TIMETABLE_DISABLED' });
  assert.throws(() => a.recognizeTimetable({}), { code: 'TIMETABLE_DISABLED' });
  assert.throws(() => a.courses.setTerm({ startDate: '2026-09-07', totalWeeks: 16 }), { code: 'TIMETABLE_DISABLED' });
  assert.equal(off.courses.length, 1);

  a.settings.setTimetableEnabled(true);
  const builtAgain = buildContext(a.store.getState(), new Date(NOW));
  assert.equal(builtAgain.context.courses[0].title, '固定课程');
  assert.equal(plan, a.store.getState().plans[0].id);
});

test('课表开关保存失败不生效，不提前关闭', () => {
  const data = new Map(); let fail = false;
  const storage = createStorage(() => ({
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => { if (fail) throw Error('quota'); data.set(key, value); }
  }));
  const a = createRixu({ storage });
  a.settings.setTimetableEnabled(true);
  fail = true;
  assert.throws(() => a.settings.setTimetableEnabled(false), { code: 'PERSIST_FAILED' });
  assert.equal(a.store.getState().settings.timetableEnabled, true);
  assert.equal(JSON.parse(data.get(STORAGE_KEY)).settings.timetableEnabled, true);
  fail = false;
  a.settings.setTimetableEnabled(false);
  assert.equal(a.store.getState().settings.timetableEnabled, false);
  assert.equal(JSON.parse(data.get(STORAGE_KEY)).settings.timetableEnabled, false);
});

test('失败校验无部分写入，外部快照不可修改内部状态', () => {
  const a = setup(); a.plans.create(fields);
  assert.throws(() => a.plans.create({ ...fields, durationMin: 0 }));
  assert.throws(() => a.plans.create({ ...fields, date: '2026-02-30' }));
  assert.throws(() => { a.store.getState().plans[0].title = 'tampered'; }, TypeError);
  assert.equal(a.store.getState().plans[0].title, fields.title);
});
test('存储满保留内存；损坏存储不被自动覆盖', () => {
  const raw = '{broken';
  let writes = 0;
  const storage = createStorage(() => ({ getItem: () => raw, setItem: () => { writes++; } }));
  const a = createRixu({ storage });
  a.plans.create(fields);
  assert.equal(writes, 0);
  assert.equal(a.store.getStatus().persistenceBlocked, true);
  assert.throws(() => a.store.retrySave(), { code: 'RECOVERY_REQUIRED' });
  a.store.retrySave({ replaceUnreadable: true });
  assert.equal(writes, 1);
  const b = createRixu({ storage: createStorage(() => ({
    getItem: () => null, setItem: () => { throw Error('quota'); }
  })) });
  b.plans.create(fields);
  assert.equal(b.store.getState().plans.length, 1);
  assert.match(b.store.getStatus().error, /无法保存/);
});
test('导出排除 Key；导入不改本机 AI 设置、校验重复 ID、版本、损坏历史', () => {
  const a = setup(); a.plans.create(fields);
  a.settings.update({ apiKey: 'secret', apiBaseUrl: 'https://local.example/v1', model: 'local-model', theme: 'dark' });
  assert.ok(!a.settings.export().includes('secret'));
  const imported = JSON.parse(a.settings.export());
  imported.settings.apiKey = 'foreign';
  imported.settings.apiBaseUrl = 'https://evil.example/v1';
  imported.settings.model = 'evil';
  imported.settings.theme = 'light';
  a.settings.import(JSON.stringify(imported));
  const after = a.store.getState().settings;
  assert.equal(after.apiKey, 'secret');
  assert.equal(after.apiBaseUrl, 'https://local.example/v1');
  assert.equal(after.model, 'local-model');
  assert.equal(after.theme, 'dark');
  imported.plans.push(imported.plans[0]);
  assert.throws(() => parseBackup(JSON.stringify(imported)));
  assert.throws(() => parseBackup('{"schemaVersion":2}'));
  const history = { ...emptyState(), decisions: [{ id: 'de_x', createdAt: NOW, contextHash: 'x',
    model: 'x', result: {}, appliedAt: null }] };
  assert.throws(() => parseBackup(JSON.stringify(history)));
});
test('导入/清空撤回不覆盖后续编辑', () => {
  const a = setup(); a.plans.create(fields);
  const undo = a.settings.clearContents(); undo();
  assert.equal(a.store.getState().plans.length, 1);
  const other = a.settings.clearContents(); a.memos.create({ body: '新记录' });
  assert.throws(other, { code: 'UNDO_CONFLICT' });
});
test('跨午夜冲突和相邻边界、闰年、下一刻度', () => {
  const plans = [{ id: 'a', ...fields, start: '23:30', durationMin: 60, status: 'todo' },
    { id: 'b', ...fields, date: '2026-10-21', start: '00:15', status: 'todo' }];
  assert.deepEqual(conflicts(plans), [['a', 'b']]);
  plans[1].start = '00:30'; assert.deepEqual(conflicts(plans), []);
  assert.equal(validDate('2024-02-29'), true); assert.equal(validDate('2025-02-29'), false);
  assert.deepEqual(nextSlot(new Date(2026, 9, 20, 23, 59)), { date: '2026-10-21', start: '00:00' });
  plans[0].start = '09:00'; assert.equal(groupPlans(plans, new Date(NOW)).overdue.length, 1);
});
test('冲突检查展开重复计划与跨午夜占用', () => {
  const daily = { ...fields, id: 'd', date: '2026-10-19', start: '10:00', durationMin: 60, status: 'todo', repeat: 'daily', repeatDays: [], repeatEndDate: null };
  const normal = { ...fields, id: 'n', date: '2026-10-21', start: '10:15', durationMin: 30, status: 'todo', repeat: 'none' };
  assert.deepEqual(conflictPairs([daily, normal], ['2026-10-21']), [['d', 'n']]);
  const monday = { ...daily, id: 'm', repeat: 'weekly', repeatDays: [1] };
  assert.deepEqual(conflictPairs([monday, normal], ['2026-10-21']), []);
  const night = { ...daily, id: 'night', date: '2026-10-19', start: '23:30', durationMin: 60 };
  const early = { ...normal, id: 'early', date: '2026-10-21', start: '00:15' };
  assert.deepEqual(conflictPairs([night, early], ['2026-10-21']), [['night', 'early']]);
});

test('AI 冲突预览展开重复计划并阻止未确认应用', () => {
  const a = setup(); a.settings.update(config);
  a.plans.create({ ...fields, title: '每日固定会议', date: '2026-10-19', start: '10:00', durationMin: 60, repeat: 'daily' });
  const normal = a.plans.create({ ...fields, title: '普通计划', date: '2026-10-21', start: '11:00', durationMin: 30 });
  const r = result(normal);
  r.order[0].suggested_date = '2026-10-21';
  r.order[0].suggested_start = '10:15';
  r.order[0].duration_min = 30;
  const d = a.decisions.save({ result: r, model: 'mock',
    contextHash: buildContext(a.store.getState(), new Date(NOW)).contextHash });
  const preview = a.decisions.preview(d);
  assert.equal(preview.changes.length, 1);
  assert.equal(preview.conflicts.length, 1);
  assert.throws(() => a.decisions.apply(d), { code: 'CONFLICT' });
  a.decisions.apply(d, { allowConflicts: true });
});

test('跨时区 DST 缺口历史不导致整库读取失败', () => {
  const url = new URL('../../web/src/index.js', import.meta.url).href;
  const script = 'import { createRixu, createStorage, STORAGE_KEY } from ' + JSON.stringify(url) + ';' +
    'const plan={id:"pl_gap",title:"春令时",note:"",date:"2026-03-08",start:"02:30",durationMin:30,priority:"medium",status:"todo",repeat:"none",repeatDays:[],repeatEndDate:null,lastDoneDate:null,createdAt:1,updatedAt:1,completedAt:null};' +
    'const state={schemaVersion:1,settings:{apiBaseUrl:"",apiKey:"",model:"",theme:"system"},plans:[plan],memos:[],decisions:[]};' +
    'const data=new Map([[STORAGE_KEY,JSON.stringify(state)]]);' +
    'const storage=createStorage(()=>({getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)}));' +
    'const app=createRixu({storage});' +
    'console.log(JSON.stringify({plans:app.store.getState().plans.length,error:app.store.getStatus().error,blocked:app.store.getStatus().persistenceBlocked}));';
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    env: { ...process.env, TZ: 'America/New_York' }, encoding: 'utf8'
  });
  assert.deepEqual(JSON.parse(out.trim()), { plans: 1, error: null, blocked: false });
});

test('手动长期计划冲突按 occurrence 判断', () => {
  const a = setup();
  a.plans.create({ ...fields, title: '周三会议', date: '2026-10-21', start: '10:00', durationMin: 30 });
  const monday = { date: '2026-10-21', start: '10:00', durationMin: 30, repeat: 'weekly', repeatDays: [1] };
  assert.equal(planConflictMessage(monday, a.store.getState(), new Date(NOW)), '');

  const b = setup();
  b.plans.create({ ...fields, title: '周五会议', date: '2026-10-23', start: '10:00', durationMin: 30 });
  const daily = { date: '2026-10-21', start: '10:00', durationMin: 30, repeat: 'daily' };
  assert.match(planConflictMessage(daily, b.store.getState(), new Date(NOW)), /重叠/);
});

test('教学周课程：CSV 解析、周次与日期', () => {
  const csv = '课程,星期,开始,结束,地点,周次\n高等数学,周一,08:00,09:40,教三-201,1-16\n英语,周三,10:00,11:40,外语楼,1-16单周';
  const drafts = parseCoursesCsv(csv, { totalWeeks: 16 });
  assert.equal(drafts.length, 2);
  assert.equal(drafts[0].durationMin, 100);
  assert.deepEqual(drafts[1].weeks, [1, 3, 5, 7, 9, 11, 13, 15]);
  assert.deepEqual(parseWeeks('1-4,8', 16), [1, 2, 3, 4, 8]);
  assert.deepEqual(parseWeeks('1-16双周', 16), [2, 4, 6, 8, 10, 12, 14, 16]);
  const term = { startDate: '2026-09-07', totalWeeks: 16 };
  assert.equal(weekNumberForDate('2026-09-07', term), 1);
  assert.equal(weekNumberForDate('2026-09-14', term), 2);
  assert.equal(weekNumberForDate('2026-08-31', term), null);
  const course = { ...drafts[1], weekday: 3 };
  assert.equal(courseOccursOn(course, '2026-09-09', term), true);
  assert.equal(courseOccursOn(course, '2026-09-16', term), false);
  assert.equal(coursesForDate([...drafts], '2026-09-07', term).length, 1);
  assert.throws(() => parseCoursesCsv('课程,星期,开始,结束,周次\n数学,周一,08:00,09:00,1-99', { totalWeeks: 16 }), /超出/);
  assert.throws(() => parseCourseManual({ title: '数学', weekday: 1, start: '08:00', end: '09:00', weeks: '1-99' }, { totalWeeks: 16 }), /超出/);
});

test('教学周课程：持久化、上下文与 AI 冲突门槛', () => {
  const a = enableTimetable(setup());
  a.courses.setTerm({ startDate: '2026-09-07', totalWeeks: 16 });
  a.plans.create(fields);
  a.courses.add([parseCourseManual({ title: '固定课程', weekday: 2, start: '12:00', end: '13:00', weeks: '1-16', location: 'A101' }, { totalWeeks: 16 })]);
  const state = a.store.getState();
  assert.equal(state.courses.length, 1);
  assert.equal(state.term.startDate, '2026-09-07');
  const context = buildContext(state, new Date(2026, 9, 20, 10));
  assert.equal(context.context.courses.length, 1);
  assert.equal(context.context.term.currentWeek, 7);
  const saved = a.decisions.save({ result: result(state.plans[0].id), model: 'test', contextHash: context.contextHash });
  const preview = a.decisions.preview(saved);
  assert.equal(preview.conflicts.length, 1);
  assert.throws(() => a.decisions.apply(saved), { code: 'CONFLICT' });
  a.decisions.apply(saved, { allowConflicts: true });
  const reloaded = createRixu({ storage: a.storage });
  assert.equal(reloaded.store.getState().courses.length, 1);
  const backup = reloaded.settings.export();
  assert.equal(parseBackup(backup).courses.length, 1);
});

test('AI 跨午夜建议也会撞到次日课程', () => {
  const a = enableTimetable(setup());
  a.courses.setTerm({ startDate: '2026-10-19', totalWeeks: 16 });
  const p = a.plans.create({ ...fields, title: '晚间计划', date: '2026-10-22', start: '20:00', durationMin: 30 });
  a.courses.add([parseCourseManual({ title: '午夜课程', weekday: 5, start: '00:15', end: '00:45', weeks: '1' }, { totalWeeks: 16 })]);
  const r = result(p, { order: [{ plan_id: p, rank: 1, suggested_date: '2026-10-22',
    suggested_start: '23:30', duration_min: 120, why: '跨日' }] });
  const d = a.decisions.save({ result: r, model: 'test',
    contextHash: buildContext(a.store.getState(), new Date(NOW)).contextHash });
  const preview = a.decisions.preview(d);
  assert.equal(preview.conflicts.length, 1);
  assert.throws(() => a.decisions.apply(d), { code: 'CONFLICT' });
  a.decisions.apply(d, { allowConflicts: true });
});

test('手动冲突检查跨星期跨午夜系列', () => {
  const a = setup();
  a.plans.create({ ...fields, title: '周二凌晨', date: '2026-11-04', start: '00:15', durationMin: 30,
    repeat: 'weekly', repeatDays: [2] });
  const mondayNight = { date: '2026-10-19', start: '23:30', durationMin: 120, repeat: 'weekly', repeatDays: [1] };
  assert.match(planConflictMessage(mondayNight, a.store.getState(), new Date(NOW)), /周二凌晨/);

  const b = setup();
  b.plans.create({ ...fields, title: '周一深夜', date: '2026-11-04', start: '23:30', durationMin: 120,
    repeat: 'weekly', repeatDays: [1] });
  const tuesdayEarly = { date: '2026-10-20', start: '00:15', durationMin: 30, repeat: 'weekly', repeatDays: [2] };
  assert.match(planConflictMessage(tuesdayEarly, b.store.getState(), new Date(NOW)), /周一深夜/);
});

test('手动冲突检查较晚开始的重复系列与后续周课程', () => {
  const a = enableTimetable(setup());
  const existing = a.plans.create({ ...fields, title: '较晚的周一课', date: '2026-11-04', start: '10:00', durationMin: 60,
    repeat: 'weekly', repeatDays: [1] });
  const values = { date: '2026-10-19', start: '10:00', durationMin: 60, repeat: 'weekly', repeatDays: [1] };
  assert.match(planConflictMessage(values, a.store.getState(), new Date(NOW)), /较晚的周一课/);

  const b = enableTimetable(setup());
  b.courses.setTerm({ startDate: '2026-09-07', totalWeeks: 16 });
  b.courses.add([parseCourseManual({ title: '第八周课', weekday: 1, start: '10:00', end: '11:00', weeks: '8' }, { totalWeeks: 16 })]);
  const laterCourse = { date: '2026-09-07', start: '10:00', durationMin: 60, repeat: 'weekly', repeatDays: [1] };
  assert.match(planConflictMessage(laterCourse, b.store.getState(), new Date(NOW)), /第八周课/);

  const c = enableTimetable(setup());
  c.courses.setTerm({ startDate: '2026-10-19', totalWeeks: 16 });
  c.courses.add([parseCourseManual({ title: '午夜课程', weekday: 5, start: '00:15', end: '00:45', weeks: '1' }, { totalWeeks: 16 })]);
  const overnight = { date: '2026-10-22', start: '23:30', durationMin: 120, repeat: 'none' };
  assert.match(planConflictMessage(overnight, c.store.getState(), new Date(NOW)), /午夜课程/);
});

test('手动冲突：节次课程与普通计划同时检查', () => {
  const a = enableTimetable(setup());
  a.courses.setTerm({ startDate: '2026-10-19', totalWeeks: 16 });
  a.courses.setSchedule(DEFAULT_COURSE_SCHEDULE);
  a.courses.add([{ title: '节次冲突课', weekday: 1, timeMode: 'periods', periods: [5, 6], weeks: [1] }]);
  const values = { date: '2026-10-19', start: '13:30', durationMin: 30, repeat: 'none' };
  let found = findManualPlanConflicts(values, a.store.getState().plans, getActiveTimetable(a.store.getState()));
  assert.equal(found.status, 'conflict');
  assert.ok(found.conflicts.some(c => c.kind === 'course' && c.title === '节次冲突课'));
  a.plans.create({ title: '同一时段计划', date: '2026-10-19', start: '13:30', durationMin: 30 });
  found = findManualPlanConflicts(values, a.store.getState().plans, getActiveTimetable(a.store.getState()));
  assert.ok(found.conflicts.some(c => c.kind === 'course' && c.title === '节次冲突课'));
  assert.ok(found.conflicts.some(c => c.kind === 'plan' && c.title === '同一时段计划'));
  assert.match(planConflictMessage(values, a.store.getState(), new Date(NOW)), /重叠/);
  a.settings.setTimetableEnabled(false);
  found = findManualPlanConflicts(values, a.store.getState().plans, getActiveTimetable(a.store.getState()));
  assert.equal(found.conflicts.some(c => c.kind === 'course'), false);
  assert.equal(found.conflicts.some(c => c.kind === 'plan'), true);
});

test('课程参与手动冲突提示', () => {
  const a = enableTimetable(setup());
  a.courses.setTerm({ startDate: '2026-09-07', totalWeeks: 16 });
  a.courses.add([parseCourseManual({ title: '固定课程', weekday: 2, start: '12:00', end: '13:00', weeks: '1-16' }, { totalWeeks: 16 })]);
  const message = planConflictMessage({ date: '2026-10-20', start: '12:15', durationMin: 30, repeat: 'none' }, a.store.getState(), new Date(NOW));
  assert.match(message, /固定课程/);
});

test('OCR 接口预留但未接入', async () => {
  await assert.rejects(recognizeCoursesFromImage({}, {}), { code: 'UNSUPPORTED' });
  const drafts = await recognizeCoursesFromImage({}, { totalWeeks: 16, recognizer: async () => [
    { title: '图片课程', weekday: 1, start: '08:00', durationMin: 90, weeks: [1, 2] }
  ] });
  assert.equal(drafts.length, 1);
  assert.deepEqual(drafts[0].weeks, [1, 2]);
});

test('课表图片候选解析：不完整行保留、周次字符串和截断拒绝', () => {
  const parsed = parseCourseCandidates(JSON.stringify({ courses: [
    { title: '高数', weekday: '周一', start: '08:00', end: '09:40', location: 'A101', weeks: '1-16单周' },
    { title: '未完整', weekday: null, start: null, end: null, weeks: null }
  ], warnings: ['第二节时间模糊'] }), 16);
  assert.equal(parsed.courses.length, 2);
  assert.deepEqual(parsed.courses[0].weeks, [1, 3, 5, 7, 9, 11, 13, 15]);
  assert.equal(parsed.courses[0].durationMin, 100);
  assert.equal(parsed.courses[1].weekday, null);
  assert.equal(parsed.courses[1].start, '');
  assert.deepEqual(parsed.warnings, ['第二节时间模糊']);
  const badWeeks = parseCourseCandidates(JSON.stringify({ courses: [{ title: '越界', weekday: 1, start: '08:00', durationMin: 90, weeks: [1, 17] }] }), 16);
  assert.deepEqual(badWeeks.courses[0].weeks, [1, 17]);
  assert.match(courseDraftIssue(badWeeks.courses[0], { totalWeeks: 16 }), /超出/);
  const compact = parseCourseCandidates(JSON.stringify({ courses: [{ title: '全周', weekday: 1, start: '08:00', durationMin: 90, weeks: Array.from({ length: 16 }, (_, i) => i + 1) }] }), 16);
  assert.equal(compact.courses[0].weeksText, '1–16 周');
  assert.throws(() => parseCourseCandidates('not json', 16), { code: 'AI_RESPONSE' });
  assert.throws(() => parseCourseCandidates('{"courses":[]}', 16), { code: 'AI_RESPONSE' });
});

test('课表图片识别器只发送图片与学期，不发送计划/备忘', async () => {
  let captured;
  const client = { request: async (config, messages, options) => {
    captured = { config, messages, options };
    return { content: JSON.stringify({ courses: [{ title: '英语', weekday: 3, start: '10:00', durationMin: 100, location: 'B201', weeks: [1, 2, 3] }], warnings: [] }) };
  } };
  const recognize = createCourseRecognizer(client, () => ({ apiBaseUrl: 'https://example.com/v1', model: 'vision' }));
  const result = await recognize({ imageDataUrl: 'data:image/png;base64,AAAA', term: { startDate: '2026-09-07', totalWeeks: 16 } });
  assert.equal(result.courses.length, 1);
  assert.equal(captured.options.maxTokens, 6000);
  assert.equal(captured.messages[1].content[2].type, 'image_url');
  assert.match(captured.messages[1].content[2].image_url.url, /^data:image\/png/);
  assert.equal(JSON.stringify(captured.messages).includes('写报告'), false);
  const messages = buildCourseVisionMessages({ imageDataUrl: 'data:image/png;base64,AAAA', term: { startDate: '2026-09-07', totalWeeks: 16 } });
  assert.ok(messages[1].content[0].text.includes('总周数：16'));
  assert.match(messages[0].content, /scheduleCandidate/);
});

test('AI 请求体上限 2 MB', async () => {
  const client = createAiClient({ post: async () => { throw new Error('should not post'); } });
  await assert.rejects(client.request({ apiBaseUrl: 'https://example.com/v1', model: 'm' },
    [{ role: 'user', content: 'x'.repeat(2 * 1024 * 1024 + 100) }]), { code: 'REQUEST_TOO_LARGE' });
});

test('图片头尺寸在完整解码前可读取并拒绝超像素', async () => {
  const png = Buffer.alloc(33);
  Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]).copy(png,0);
  png.writeUInt32BE(5000,16); png.writeUInt32BE(5000,20);
  const file = new File([png], 'huge.png', { type: 'image/png' });
  const size = await readImageHeaderDimensions(file);
  assert.deepEqual(size, { width: 5000, height: 5000 });
  assert.ok(size.width * size.height > 16_000_000);
});

test('冬夏作息、节次解析与旧固定课程迁移', () => {
  const schedule = validateCourseSchedule(DEFAULT_COURSE_SCHEDULE);
  assert.equal(seasonForDate('2026-04-30', schedule), 'winter');
  assert.equal(seasonForDate('2026-05-01', schedule), 'summer');
  assert.equal(seasonForDate('2026-09-30', schedule), 'summer');
  assert.equal(seasonForDate('2026-10-01', schedule), 'winter');
  assert.equal(seasonForDate('2026-12-31', schedule), 'winter');
  assert.equal(seasonForDate('2027-01-01', schedule), 'winter');
  const winter = resolveCourseTimes({ timeMode: 'periods', periods: [5,6,7,8] }, '2026-11-02', schedule);
  assert.deepEqual(winter, [{ start: '13:30', durationMin: 210, periods: [5,6,7,8], season: 'winter' }]);
  const summer = resolveCourseTimes({ timeMode: 'periods', periods: [5,6,7,8] }, '2026-06-01', schedule);
  assert.deepEqual(summer, [{ start: '14:00', durationMin: 210, periods: [5,6,7,8], season: 'summer' }]);
  const split = resolveCourseTimes({ timeMode: 'periods', periods: [1,2,5,6] }, '2026-11-02', schedule);
  assert.equal(split.length, 2);
  assert.equal(split[0].start, '08:00');
  assert.equal(split[1].start, '13:30');
  const fixed = resolveCourseTimes({ timeMode: 'fixed', start: '07:30', durationMin: 45 }, '2026-06-01', schedule);
  assert.deepEqual(fixed, [{ start: '07:30', durationMin: 45 }]);

  const a = enableTimetable(setup());
  a.courses.setTerm({ startDate: '2026-09-07', totalWeeks: 16 });
  a.courses.setSchedule(DEFAULT_COURSE_SCHEDULE);
  a.courses.add([{ title: '节次课', weekday: 1, timeMode: 'periods', periods: [5,6], weeks: [1] },
    { title: '固定课', weekday: 1, timeMode: 'fixed', start: '07:30', durationMin: 45, weeks: [1] }]);
  assert.equal(a.store.getState().courses.length, 2);
  const occurrences = coursesForDate(a.store.getState().courses, '2026-09-07', a.store.getState().term, a.store.getState().courseSchedule);
  assert.equal(occurrences.length, 2);
  assert.equal(occurrences.some(o => o.start === '14:00' && o.title === '节次课'), true);
  assert.equal(occurrences.some(o => o.start === '07:30' && o.title === '固定课'), true);
  const reloaded = createRixu({ storage: a.storage });
  assert.equal(reloaded.store.getState().courses.length, 2);
  assert.equal(reloaded.store.getState().courseSchedule.mode, 'auto');
  assert.equal(validateCourseSchedule(DEFAULT_COURSE_SCHEDULE).winter[10].end, '20:55');
});

test('作息顺序校验、节次课程列表与学期更新', () => {
  const bad = structuredClone(DEFAULT_COURSE_SCHEDULE);
  const period5 = bad.winter.find(p => p.period === 5);
  period5.start = '16:00'; period5.end = '16:45';
  assert.throws(() => validateCourseSchedule(bad), /重叠|顺序/);

  const a = enableTimetable(setup());
  a.courses.setTerm({ startDate: '2026-09-07', totalWeeks: 16 });
  a.courses.setSchedule(DEFAULT_COURSE_SCHEDULE);
  a.courses.add([
    { title: '周一节次甲', weekday: 1, timeMode: 'periods', periods: [5, 6], weeks: [16] },
    { title: '周一节次乙', weekday: 1, timeMode: 'periods', periods: [5, 6], weeks: [1] },
    { title: '周一固定', weekday: 1, timeMode: 'fixed', start: '07:30', durationMin: 45, weeks: [1] },
    { title: '待排甲', timeMode: 'unscheduled', weeks: [] },
    { title: '待排乙', timeMode: 'unscheduled', weeks: [] }
  ]);
  const state = a.store.getState();
  const html = renderCoursesSheet({ state, ui: { sheet: { courseView: 'manual' } }, now: new Date(2026, 8, 7, 12) });
  for (const title of ['周一节次甲', '周一节次乙', '周一固定', '待排甲', '待排乙']) assert.match(html, new RegExp(title));

  const beforeSchedule = state.courseSchedule;
  assert.throws(() => a.courses.setSchedule(bad), /重叠|顺序/);
  assert.deepEqual(a.store.getState().courseSchedule, beforeSchedule);

  a.courses.setTerm({ startDate: '2026-09-14', totalWeeks: 16 });
  assert.equal(a.store.getState().term.startDate, '2026-09-14');
  assert.throws(() => a.courses.setTerm({ startDate: '2026-09-14', totalWeeks: 15 }), /教学周/);
  assert.equal(a.store.getState().term.totalWeeks, 16);

  const removed = a.store.getState().courses.find(c => c.title === '周一节次乙');
  a.courses.remove(removed.id);
  assert.equal(a.store.getState().courses.length, 4);
  assert.equal(createRixu({ storage: a.storage }).store.getState().courses.length, 4);
});

test('v1 迁移到 v2 且作息/节次备份往返', () => {
  const old = { schemaVersion: 1, settings: emptyState().settings, plans: [], memos: [], decisions: [] };
  const migrated = parseBackup(JSON.stringify(old));
  assert.equal(migrated.schemaVersion, SCHEMA_VERSION);
  assert.equal(migrated.courseSchedule, null);
  assert.deepEqual(migrated.courses, []);
  const a = enableTimetable(setup());
  a.courses.setTerm({ startDate: '2026-09-07', totalWeeks: 16 });
  a.courses.setSchedule(DEFAULT_COURSE_SCHEDULE);
  a.courses.add([{ title: '节次课', weekday: 1, timeMode: 'periods', periods: [5,6], weeks: [1] },
    { title: '重叠课', weekday: 1, timeMode: 'periods', periods: [5,6], weeks: [1] }]);
  assert.equal(a.store.getState().courses.length, 2);
  const restored = parseBackup(a.settings.export());
  assert.equal(restored.courses.length, 2);
  assert.equal(restored.courseSchedule.mode, 'auto');
  assert.deepEqual(restored.courses[0].periods, [5,6]);
});

test('识别节次字符串不静默丢错，巨量范围不展开', () => {
  const raw = JSON.stringify({ courses: [
    { title: '混合非法', weekday: 1, timeMode: 'periods', periods: '3,无法辨认', weeks: [1] },
    { title: '逆序', weekday: 1, timeMode: 'periods', periods: '3-2,4', weeks: [1] },
    { title: '超界', weekday: 1, timeMode: 'periods', periods: '1-21', weeks: [1] },
    { title: '巨量', weekday: 1, timeMode: 'periods', periods: '1-999999999999999999999', weeks: [1] },
    { title: '合法', weekday: 1, timeMode: 'periods', periods: '3-4', weeks: [1] },
    { title: '数组非法', weekday: 1, timeMode: 'periods', periods: [3, 'x'], weeks: [1] }
  ] });
  const courses = parseCourseCandidates(raw, 20).courses;
  assert.deepEqual(courses.find(c => c.title === '合法').periods, [3, 4]);
  assert.equal(courses.find(c => c.title === '合法').periodsText, '3-4');
  for (const title of ['混合非法', '逆序', '超界', '巨量', '数组非法']) {
    const row = courses.find(c => c.title === title);
    assert.deepEqual(row.periods, []);
    assert.notEqual(courseDraftIssue(row, { totalWeeks: 20, schedule: DEFAULT_COURSE_SCHEDULE }), '');
  }
  assert.equal(courses.find(c => c.title === '混合非法').periodsText, '3,无法辨认');
  assert.equal(courses.find(c => c.title === '逆序').periodsText, '3-2,4');
});

test('课程与作息原子替换，失败不写任何一侧', () => {
  const a = enableTimetable(setup());
  a.courses.setTerm({ startDate: '2026-09-07', totalWeeks: 16 });
  a.courses.setSchedule(DEFAULT_COURSE_SCHEDULE);
  a.courses.add([{ title: '旧节次课', weekday: 1, timeMode: 'periods', periods: [5, 6], weeks: [1] }]);
  const beforeCourses = a.store.getState().courses;
  const beforeSchedule = a.store.getState().courseSchedule;
  const slim = { mode: 'winter', summerStart: '05-01', winterStart: '10-01',
    winter: [{ period: 5, start: '15:00', end: '15:45' }, { period: 6, start: '15:50', end: '16:35' }],
    summer: [{ period: 5, start: '15:00', end: '15:45' }, { period: 6, start: '15:50', end: '16:35' }] };
  assert.throws(() => a.courses.replaceWithSchedule(
    [{ title: '越界节次', weekday: 1, timeMode: 'periods', periods: [9], weeks: [1] }], slim), /节次/);
  assert.deepEqual(a.store.getState().courses, beforeCourses);
  assert.deepEqual(a.store.getState().courseSchedule, beforeSchedule);
  const revision = a.store.getStatus().revision;
  const count = a.courses.replaceWithSchedule(
    [{ title: '新节次课', weekday: 1, timeMode: 'periods', periods: [5, 6], weeks: [1] }], slim);
  assert.equal(count, 1);
  assert.equal(a.store.getStatus().revision, revision + 1);
  assert.equal(a.store.getState().courseSchedule.mode, 'winter');
  assert.equal(a.store.getState().courseSchedule.winter.find(p => p.period === 5).start, '15:00');
  assert.deepEqual(a.store.getState().courses.map(c => c.title), ['新节次课']);
  assert.throws(() => a.courses.replaceWithSchedule([{ title: '坏课', weekday: 1, timeMode: 'periods', periods: [5], weeks: [1] }], { mode: 'winter' }), /季节|作息/);
  assert.equal(a.store.getState().courseSchedule.mode, 'winter');
  assert.deepEqual(a.store.getState().courses.map(c => c.title), ['新节次课']);
});

test('课程+作息严格提交：存储失败不改内存/不通知，恢复后可重试', () => {
  const data = new Map(); let fail = false;
  const storage = createStorage(() => ({
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => { if (fail) throw Error('quota'); data.set(key, value); }
  }));
  const a = createRixu({ storage, clock: () => NOW });
  enableTimetable(a);
  a.courses.setTerm({ startDate: '2026-09-07', totalWeeks: 16 });
  a.courses.setSchedule(DEFAULT_COURSE_SCHEDULE);
  a.courses.add([{ title: '旧课', weekday: 1, timeMode: 'periods', periods: [5, 6], weeks: [1] }]);
  const beforeCourses = a.store.getState().courses;
  const beforeSchedule = a.store.getState().courseSchedule;
  const revision = a.store.getStatus().revision;
  let events = 0; a.store.subscribe(() => { events++; });
  const slim = { mode: 'summer', summerStart: '05-01', winterStart: '10-01',
    winter: [{ period: 5, start: '15:00', end: '15:45' }, { period: 6, start: '15:50', end: '16:35' }],
    summer: [{ period: 5, start: '15:00', end: '15:45' }, { period: 6, start: '15:50', end: '16:35' }] };
  fail = true;
  assert.throws(() => a.courses.replaceWithSchedule(
    [{ title: '新课', weekday: 1, timeMode: 'periods', periods: [5, 6], weeks: [1] }], slim), { code: 'PERSIST_FAILED' });
  assert.deepEqual(a.store.getState().courses, beforeCourses);
  assert.deepEqual(a.store.getState().courseSchedule, beforeSchedule);
  assert.equal(a.store.getStatus().revision, revision);
  assert.equal(events, 0);
  assert.match(a.store.getStatus().error, /无法保存/);
  assert.deepEqual(createRixu({ storage }).store.getState().courses.map(c => c.title), ['旧课']);

  fail = false;
  const count = a.courses.replaceWithSchedule([{ title: '新课', weekday: 1, timeMode: 'periods', periods: [5, 6], weeks: [1] }], slim);
  assert.equal(count, 1);
  assert.equal(events, 1);
  assert.equal(a.store.getStatus().revision, revision + 1);
  assert.equal(a.store.getState().courseSchedule.mode, 'summer');
  const reloaded = createRixu({ storage }).store.getState();
  assert.equal(reloaded.courseSchedule.mode, 'summer');
  assert.deepEqual(reloaded.courses.map(c => c.title), ['新课']);
});

test('节次 CSV 与识别作息候选', () => {
  const schedule = validateCourseSchedule(DEFAULT_COURSE_SCHEDULE);
  const drafts = parseCoursesCsv('课程,星期,节次,周次\n节次课,周一,5-6,1-16', { totalWeeks: 16, schedule });
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].timeMode, 'periods');
  assert.deepEqual(drafts[0].periods, [5,6]);
  assert.throws(() => parseCoursesCsv('课程,星期,节次,周次\n节次课,周一,5-6,1-16', { totalWeeks: 16 }), /作息/);
  const parsed = parseCourseCandidates(JSON.stringify({ courses: [{ title: '课', weekday: 1, timeMode: 'periods', periods: [5,6], weeks: [1] }], scheduleCandidate: DEFAULT_COURSE_SCHEDULE }), 16);
  assert.equal(parsed.scheduleCandidate.mode, 'auto');
  assert.equal(parsed.scheduleCandidate.winter[4].start, '13:30');
});

test('长期计划：重复字段、结束日期、按天完成与 AI 固定节奏', () => {
  const a = setup();
  const daily = a.plans.create({ ...fields, repeat: 'daily', repeatEndDate: '2026-10-22' });
  const d = a.store.getState().plans.find(p => p.id === daily);
  assert.equal(d.repeat, 'daily');
  assert.deepEqual(d.repeatDays, []);
  assert.equal(d.repeatEndDate, '2026-10-22');
  assert.equal(d.lastDoneDate, null);
  assert.equal(occursOn(d, '2026-10-20'), true);
  assert.equal(occursOn(d, '2026-10-22'), true);
  assert.equal(occursOn(d, '2026-10-23'), false);
  assert.equal(nextOccurrence(d, '2026-10-21'), '2026-10-21');
  assert.equal(nextOccurrence(d, '2026-10-23'), null);
  a.plans.setDone(daily, true, '2026-10-20');
  const done = a.store.getState().plans.find(p => p.id === daily);
  assert.equal(isDoneOn(done, '2026-10-20'), true);
  assert.equal(done.status, 'todo');
  assert.equal(done.completedAt, null);
  a.plans.setDone(daily, false, '2026-10-20');
  assert.equal(a.store.getState().plans.find(p => p.id === daily).lastDoneDate, null);
  assert.throws(() => a.plans.setDone(daily, true, '2026-10-23'), { code: 'NOT_OCCURRENCE' });

  const weekly = a.plans.create({ ...fields, repeat: 'weekly', repeatDays: [2, 4], repeatEndDate: '2026-10-30' });
  const w = a.store.getState().plans.find(p => p.id === weekly);
  assert.deepEqual(w.repeatDays, [2, 4]);
  assert.equal(occursOn(w, '2026-10-20'), true);
  assert.equal(occursOn(w, '2026-10-21'), false);
  assert.equal(occursOn(w, '2026-10-22'), true);
  assert.equal(nextOccurrence(w, '2026-10-21'), '2026-10-22');

  assert.throws(() => a.plans.create({ ...fields, repeat: 'weekly', repeatDays: [] }), /每周至少/);
  assert.throws(() => a.plans.create({ ...fields, repeat: 'daily', repeatEndDate: '2026-10-19' }), /结束日期/);
  assert.throws(() => a.plans.create({ ...fields, repeat: 'weekly', repeatDays: [3], repeatEndDate: '2026-10-20' }), /没有可执行/);
});

test('长期计划结束日期：当天有效，次日结束；不填则持续', () => {
  const a = setup();
  const p = a.plans.create({ ...fields, repeat: 'daily', repeatEndDate: '2026-10-20' });
  const plan = a.store.getState().plans.find(x => x.id === p);
  assert.equal(occursOn(plan, '2026-10-20'), true);
  assert.equal(occursOn(plan, '2026-10-21'), false);
  assert.equal(nextOccurrence(plan, '2026-10-21'), null);
  assert.equal(isSeriesActive(plan, '2026-10-21'), false);
  const endless = a.plans.create({ ...fields, repeat: 'daily' });
  const e = a.store.getState().plans.find(x => x.id === endless);
  assert.equal(nextOccurrence(e, '2030-01-01'), '2030-01-01');
  assert.equal(isSeriesActive(e, '2030-01-01'), true);
});
test('无规划计划：空时间、完成、分组与今日 AI 排期', () => {
  const a = setup();
  assert.throws(() => a.plans.create({ ...fields, durationMin: null }), /同时填写/);
  assert.throws(() => a.plans.create({ ...fields, date: null, start: null, durationMin: null, repeat: 'daily' }), /不能设置重复/);
  const id = a.plans.create({ ...fields, date: null, start: null, durationMin: null });
  const plan = a.store.getState().plans.find(p => p.id === id);
  assert.equal(plan.date, null);
  assert.equal(plan.start, null);
  assert.equal(plan.durationMin, null);
  assert.equal(plan.repeat, 'none');
  assert.equal(plan.aiPlanningDate, null);
  assert.equal(isScheduled(plan), false);
  assert.doesNotThrow(() => groupPlans([plan], new Date(NOW)));
  assert.deepEqual(conflicts([plan]), []);
  a.plans.setDone(id, true);
  assert.equal(a.store.getState().plans[0].status, 'done');
  a.plans.setDone(id, false);
  assert.equal(a.store.getState().plans[0].status, 'todo');

  const b = setup(); b.settings.update(config);
  const unscheduledId = b.plans.create({ ...fields, date: null, start: null, durationMin: null,
    aiPlanningDate: localDate(new Date(NOW)) });
  const built = buildContext(b.store.getState(), new Date(NOW));
  assert.equal(built.context.plans[0].scheduled, false);
  assert.equal(built.context.plans[0].date, null);
  const d = save(b, unscheduledId);
  const preview = b.decisions.preview(d);
  assert.equal(preview.changes.length, 1);
  assert.equal(preview.changes[0].before.start, null);
  const token = b.decisions.apply(d);
  const scheduled = b.store.getState().plans[0];
  assert.equal(scheduled.date, '2026-10-20');
  assert.equal(scheduled.start, '12:00');
  assert.equal(scheduled.durationMin, 30);
  assert.equal(scheduled.aiPlanningDate, null);
  b.decisions.undo(token);
  assert.equal(b.store.getState().plans[0].date, null);
  assert.equal(b.store.getState().plans[0].aiPlanningDate, '2026-10-20');
});
test('无规划今日 AI：字段、范围、统计与持久化', () => {
  const today = localDate(new Date(NOW));
  const a = setup(); a.settings.update(config);
  const selected = a.plans.create({ ...fields, title: '今日目标', date: null, start: null, durationMin: null, aiPlanningDate: today });
  const old = a.plans.create({ ...fields, title: '旧目标', date: null, start: null, durationMin: null, aiPlanningDate: '2026-10-19' });
  const omitted = a.plans.create({ ...fields, title: '未纳入', date: null, start: null, durationMin: null });
  const scheduled = a.plans.create(fields);
  const plans = a.store.getState().plans;
  const built = buildContext(a.store.getState(), new Date(NOW));
  assert.deepEqual(built.context.plans.map(p => p.id).sort(), [selected, scheduled].sort());
  assert.equal(JSON.stringify(built).includes('旧目标'), false);
  assert.equal(JSON.stringify(built).includes('未纳入'), false);
  assert.equal(built.stats.planCount, 2);
  assert.equal(built.stats.todoCount, 2);
  assert.equal(built.stats.completedTodayCount, 0);
  assert.equal(built.stats.omittedUnscheduled, 2);
  assert.equal(built.stats.allTodoCount, 4);
  assert.equal(built.context.plans.find(p => p.id === selected).scheduled, false);
  assert.equal(built.context.plans.find(p => p.id === selected).aiPlanningDate, today);
  assert.equal(isPlanInAiScope(plans.find(p => p.id === selected), today), true);
  assert.equal(isPlanInAiScope(plans.find(p => p.id === old), today), false);
  assert.equal(canAiReschedulePlan(plans.find(p => p.id === scheduled), today), true);
  assert.equal(canAiReschedulePlan(plans.find(p => p.id === old), today), false);
  assert.equal(AI_POLICY_VERSION, 3);

  a.plans.update(old, { title: '旧目标改名' });
  assert.equal(a.store.getState().plans.find(p => p.id === old).aiPlanningDate, '2026-10-19');
  a.plans.setDone(old, true);
  assert.equal(a.store.getState().plans.find(p => p.id === old).aiPlanningDate, '2026-10-19');
  a.plans.setDone(old, false);
  assert.equal(a.store.getState().plans.find(p => p.id === old).aiPlanningDate, '2026-10-19');
  a.plans.update(selected, { date: '2026-10-21', start: '09:00', durationMin: 30 });
  assert.equal(a.store.getState().plans.find(p => p.id === selected).aiPlanningDate, null);
  a.plans.update(selected, { date: null, start: null, durationMin: null });
  assert.equal(a.store.getState().plans.find(p => p.id === selected).aiPlanningDate, null);
  assert.throws(() => a.plans.update(old, { aiPlanningDate: '2026-02-30' }), /AI 规划日期/);
  assert.throws(() => a.plans.update(old, { aiPlanningDate: true }), /AI 规划日期/);
  const removed = a.plans.remove(old);
  a.plans.restore(removed);
  assert.equal(a.store.getState().plans.find(p => p.id === old).aiPlanningDate, '2026-10-19');

  const restored = parseBackup(a.settings.export());
  assert.equal(restored.plans.find(p => p.id === old).aiPlanningDate, '2026-10-19');
  const raw = JSON.parse(a.settings.export());
  raw.schemaVersion = 1;
  raw.plans.find(p => p.id === old).aiPlanningDate = undefined;
  assert.equal(parseBackup(JSON.stringify(raw)).plans.find(p => p.id === old).aiPlanningDate, null);
});

test('今日 AI 目标只能安排在今天且不能跨午夜，未纳入 ID 被拒绝', () => {
  const a = setup(); a.settings.update(config);
  const today = localDate(new Date(NOW));
  const selected = a.plans.create({ ...fields, title: '今日目标', date: null, start: null, durationMin: null, aiPlanningDate: today });
  const omitted = a.plans.create({ ...fields, title: '未纳入', date: null, start: null, durationMin: null });
  const plans = a.store.getState().plans;
  const base = { plan_id: selected, rank: 1, suggested_date: today, suggested_start: '12:00', duration_min: 30, why: 'x' };
  const parse = patch => parseDecision(JSON.stringify({ verdict: 'v', summary: '',
    order: [{ ...base, ...patch }], next_action: null, warnings: [], defer: [] }), plans, NOW);
  assert.equal(parse({}).result.order.length, 1);
  assert.match(parse({ suggested_date: '2026-10-21' }).rejected[0].reason, /今天/);
  assert.match(parse({ suggested_start: '23:50' }).rejected[0].reason, /跨到明天|明天/);
  const rejected = parseDecision(JSON.stringify({ verdict: 'v', summary: '',
    order: [{ ...base, plan_id: omitted }], next_action: { plan_id: omitted, action: 'x', minutes: 10 },
    warnings: [], defer: [{ plan_id: omitted, reason: 'x' }] }), plans, NOW);
  assert.equal(rejected.result.order.length, 0);
  assert.equal(rejected.result.defer.length, 0);
  assert.equal(rejected.result.next_action, null);
  assert.equal(a.store.getState().plans.find(p => p.id === selected).date, null);
});

test('取消今日纳入使旧建议 STALE；今日完成只作背景不可再排', () => {
  const a = setup(); a.settings.update(config);
  const today = localDate(new Date(NOW));
  const target = a.plans.create({ ...fields, date: null, start: null, durationMin: null, aiPlanningDate: today });
  assert.equal(a.decisions.save({ result: result(target), model: 'test',
    contextHash: buildContext(a.store.getState(), new Date(NOW)).contextHash }).length > 0, true);
  a.plans.update(target, { aiPlanningDate: null });
  assert.throws(() => a.decisions.preview(a.store.getState().decisions[0].id), { code: 'STALE' });

  const b = setup(); b.settings.update(config);
  const done = b.plans.create({ ...fields, title: '今日完成', date: null, start: null, durationMin: null, aiPlanningDate: today });
  const quietDone = b.plans.create({ ...fields, title: '未勾选但完成', date: null, start: null, durationMin: null });
  b.plans.create({ ...fields, title: '排时保留' });
  b.plans.setDone(done);
  b.plans.setDone(quietDone);
  const built = buildContext(b.store.getState(), new Date(NOW));
  const doneRow = built.context.plans.find(p => p.id === done);
  assert.equal(doneRow.status, 'done');
  assert.equal(built.context.plans.some(p => p.id === quietDone), false);
  assert.equal(built.stats.completedTodayCount, 1);
  assert.equal(canAiReschedulePlan(b.store.getState().plans.find(p => p.id === done), today), false);
  const parsed = parseDecision(JSON.stringify(result(done)), b.store.getState().plans, NOW);
  assert.equal(parsed.result.order.length, 0);
});

test('长期计划 AI 上下文：固定节奏字段，拒绝进入 order', () => {
  const a = setup(); a.settings.update(config);
  const p = a.plans.create({ ...fields, repeat: 'daily', repeatEndDate: '2026-10-22' });
  a.plans.setDone(p, true, '2026-10-20');
  const built = buildContext(a.store.getState(), new Date(NOW));
  assert.equal(built.context.plans[0].repeat, 'daily');
  assert.equal(built.context.plans[0].repeatEndDate, '2026-10-22');
  assert.equal(built.context.plans[0].doneToday, true);
  const parsed = parseDecision(JSON.stringify(result(p)), a.store.getState().plans, NOW);
  assert.equal(parsed.result.order.length, 0);
  assert.match(parsed.rejected[0].reason, /长期计划/);
});
test('上下文全部待办 + 今日完成；预算明确拒绝；Key 不发送', () => {
  const a = setup(); const p = a.plans.create(fields);
  a.plans.create({ ...fields, title: '第二件' }); a.plans.setDone(p);
  a.settings.update({ apiKey: 'secret' });
  const built = buildContext(a.store.getState(), new Date(NOW));
  assert.equal(built.context.plans.length, 2);
  assert.ok(!JSON.stringify(built).includes('secret'));
  assert.throws(() => buildContext(a.store.getState(), new Date(NOW), 5), { code: 'CONTEXT_TOO_LARGE' });
  assert.equal(localDate(new Date(NOW)), '2026-10-20');
});
test('AI 解析：围栏、未知/重复 ID、过去/非法时间过滤', () => {
  const a = setup(); const p = a.plans.create(fields), r = result(p);
  r.order.push({ ...r.order[0] }, { ...r.order[0], plan_id: 'pl_missing' });
  const parsed = parseDecision('```json\n' + JSON.stringify(r) + '\n```', a.store.getState().plans, NOW);
  assert.equal(parsed.result.order.length, 1); assert.equal(parsed.rejected.length, 2);
  r.order = r.order.slice(0, 1);
  r.order[0].suggested_start = '09:00';
  assert.equal(parseDecision(JSON.stringify(r), a.store.getState().plans, NOW).result.order.length, 0);
  assert.throws(() => parseDecision('not json', [], NOW), { code: 'AI_PARSE' });
});
test('应用/撤回持久化，拒绝重复应用和覆盖后来编辑', () => {
  const a = setup(); const p = a.plans.create(fields), d = save(a, p);
  const token = a.decisions.apply(d);
  assert.equal(a.store.getState().plans[0].start, '12:00');
  assert.throws(() => a.decisions.apply(d), { code: 'ALREADY_APPLIED' });
  a.decisions.undo(token);
  assert.equal(a.store.getState().plans[0].start, '11:00');
  const token2 = a.decisions.apply(d);
  a.plans.update(p, { title: '改过' });
  assert.throws(() => a.decisions.undo(token2), { code: 'UNDO_CONFLICT' });
  assert.equal(JSON.parse(a.data.get(STORAGE_KEY)).plans[0].title, '改过');
});
test('应用前检查上下文变化，冲突须显式允许', () => {
  const a = setup(); const p = a.plans.create(fields), d = save(a, p);
  a.memos.create({ body: '新条件' });
  assert.throws(() => a.decisions.apply(d), { code: 'STALE' });
  a.plans.create({ ...fields, start: '12:00' });
  const fresh = save(a, p);
  assert.equal(a.decisions.preview(fresh).conflicts.length, 1);
  assert.throws(() => a.decisions.apply(fresh), { code: 'CONFLICT' });
  a.decisions.apply(fresh, { allowConflicts: true });
});
test('端点归一化、拒绝带凭据/查询的地址', () => {
  assert.equal(normalizeEndpoint('https://example.com/v1/'), 'https://example.com/v1/chat/completions');
  assert.equal(normalizeEndpoint('https://localhost:11434/v1/chat/completions/'), 'https://localhost:11434/v1/chat/completions');
  for (const url of ['http://localhost/v1', 'http://example.org/v1', 'file:///x', 'https://u:p@example.com', 'https://example.com?key=x'])
    assert.throws(() => normalizeEndpoint(url));
});
const config = { apiBaseUrl: 'https://example.com/v1', model: 'mock' };
test('AI 请求协议、错误映射、超时和取消（含不响应 signal 的传输）', async () => {
  let seen;
  const client = createAiClient({ post: async (url, headers, body) => {
    seen = { url, headers, body };
    return { ok: true, status: 200, body: JSON.stringify({ choices: [{ message: { content: 'OK' } }] }) };
  } });
  const ok = await client.request(config, [{ role: 'user', content: 'hi' }]);
  assert.equal(ok.content, 'OK');
  assert.equal(seen.url, 'https://example.com/v1/chat/completions');
  assert.equal(seen.headers.Authorization, undefined);
  assert.equal(JSON.parse(seen.body).stream, false);
  await assert.rejects(createAiClient({ post: async () => ({ ok: false, status: 401, body: '' }) })
    .request({ ...config, apiKey: 'x' }, []), { code: 'AUTH' });
  await assert.rejects(createAiClient({ post: () => new Promise(() => {}), timeoutMs: 10 })
    .request(config, []), { code: 'TIMEOUT' });
  const c = new AbortController();
  const pending = createAiClient({ post: () => new Promise(() => {}) }).request(config, [], { signal: c.signal });
  c.abort();
  await assert.rejects(pending, { code: 'CANCELLED' });
});

test('浏览器响应大小按字节限制', async () => {
  await assert.rejects(browserPost('http://test', {}, '', undefined,
    async () => new Response('中'.repeat(400000))), { code: 'RESPONSE_TOO_LARGE' });
});

test('原生桥路由、取消、迟到回调，保留 back', async () => {
  let call;
  const back = () => true;
  const host = { RixuBridge: { back }, RixuNative: { postJson: (...args) => { call = args; } } };
  const native = createNativeTransport(host);
  const p = native.post('http://test', {}, '{}');
  host.RixuBridge.resolve(call[0], { ok: true, status: 200, body: 'OK' });
  assert.equal((await p).body, 'OK'); assert.equal(host.RixuBridge.back, back);
  const c = new AbortController(), cancelled = native.post('http://test', {}, '{}', c.signal);
  c.abort(); await assert.rejects(cancelled, { code: 'CANCELLED' });
  host.RixuBridge.resolve(call[0], { ok: true });
  native.dispose(); assert.equal(host.RixuBridge.resolve, undefined);
});

test('发送预览不含凭证、未选入备忘或课程私密字段，勾选只影响这次构造', () => {
  let clock = NOW - 8 * 86400000;
  const a = enableTimetable(setup({ clock: () => clock }));
  a.settings.update({ ...config, apiKey: 'local-test-value' });
  a.memos.create({ body: '旧备忘', pinned: false });
  a.memos.create({ body: '置顶备忘', pinned: true });
  clock = NOW;
  a.memos.create({ body: '最近更新' });
  a.plans.create(fields);
  a.courses.setTerm({ startDate: '2026-09-07', totalWeeks: 20 });
  a.courses.add([{ title: '课程', weekday: 2, timeMode: 'fixed', start: '12:00', durationMin: 60, weeks: [7],
    location: '教室地址', note: '课程备注' }]);
  const normal = a.ai.previewContext();
  assert.deepEqual(normal.context.memos, []);
  assert.equal(normal.stats.memoCount, 0);
  assert.equal(normal.stats.omittedMemos, 0);
  assert.equal(normal.context.courses[0].title, '课程');
  assert.doesNotMatch(JSON.stringify(normal), /教室地址|课程备注|旧备忘|置顶备忘|最近更新|local-test-value/);
  const extra = a.ai.previewContext({ includeMemos: true });
  assert.deepEqual(extra.context.memos.map(m => m.body), ['置顶备忘', '最近更新']);
  assert.doesNotMatch(extra.review, /旧备忘|教室地址|课程备注|local-test-value/);
  assert.notEqual(extra.review, normal.review);
  assert.equal(normal.review, a.ai.previewContext().review);
  assert.equal(a.ai.previewContext({ includeMemos: 'true' }).stats.memoCount, 0);
});

test('确认前地址、模型、备忘范围、内容或本地日期变化均不发请求', async () => {
  let clock = NOW, sent = 0;
  const a = setup({ clock: () => clock, post: () => { sent++; throw new Error('unexpected'); } });
  a.settings.update(config);
  const p = a.plans.create(fields);
  a.memos.create({ body: '注意隐私' });
  const { review } = a.ai.previewContext();
  clock += 65000;
  assert.equal(review, a.ai.previewContext().review);
  await assert.rejects(a.ai.generate({ review, includeMemos: true }), { code: 'REVIEW_CHANGED' });
  a.settings.update({ model: 'different' });
  await assert.rejects(a.ai.generate({ review }), { code: 'REVIEW_CHANGED' });
  a.settings.update({ ...config, apiBaseUrl: 'https://example.com/other' });
  await assert.rejects(a.ai.generate({ review }), { code: 'REVIEW_CHANGED' });
  a.settings.update(config);
  a.plans.update(p, { note: '内容有变' });
  await assert.rejects(a.ai.generate({ review }), { code: 'REVIEW_CHANGED' });
  const next = a.ai.previewContext();
  clock += 86400000;
  await assert.rejects(a.ai.generate({ review: next.review }), { code: 'REVIEW_CHANGED' });
  assert.equal(a.ai.busy, false);
  assert.equal(sent, 0);
});

test('目标地址显示实际路径，转义模型名且不回显无效地址里的敏感片段', () => {
  const safe = { apiBaseUrl: 'https://example.invalid:9443/team/v1/', model: '<demo>', apiKey: 'do-not-display' };
  assert.equal(requestTarget(safe).url, 'https://example.invalid:9443/team/v1/chat/completions');
  assert.match(renderDestination(safe), /&lt;demo&gt;/);
  assert.doesNotMatch(renderDestination(safe), /do-not-display|<demo>/);
  for (const url of ['https://hidden@example.com', 'https://example.com/?hidden', 'https://example.com/#hidden', 'http://hidden']) {
    const input = { ...safe, apiBaseUrl: url };
    assert.equal(requestTarget(input), null);
    assert.doesNotMatch(testTargetText(input) + renderDestination(input), /hidden|do-not-display/);
  }
});

test('生成全链路；请求期间编辑拒绝落库', async () => {
  let resolve;
  const a = setup({ post: () => new Promise(r => { resolve = r; }) });
  a.settings.update(config); const p = a.plans.create(fields);
  const generate = a.ai.generate();
  assert.equal(a.ai.busy, true);
  await assert.rejects(a.ai.generate(), { code: 'BUSY' });
  a.memos.create({ body: '新条件' });
  resolve({ ok: true, status: 200, body: JSON.stringify({ choices: [{ message: { content: JSON.stringify(result(p)) } }] }) });
  await assert.rejects(generate, { code: 'STALE' });
  assert.equal(a.store.getState().decisions.length, 0);
  const second = a.ai.generate();
  resolve({ ok: true, status: 200, body: JSON.stringify({ choices: [{ message: { content: JSON.stringify(result(p)) } }] }) });
  const output = await second;
  const token = a.decisions.apply(output.decisionId); a.decisions.undo(token);
  assert.equal(a.ai.busy, false);
});

test('请求期间取消今日纳入使响应 STALE，不落库', async () => {
  let resolve;
  const a = setup({ post: () => new Promise(r => { resolve = r; }) });
  a.settings.update(config);
  const p = a.plans.create({ ...fields, date: null, start: null, durationMin: null,
    aiPlanningDate: localDate(new Date(NOW)) });
  const generate = a.ai.generate();
  a.plans.update(p, { aiPlanningDate: null });
  resolve({ ok: true, status: 200, body: JSON.stringify({ choices: [{ message: { content: JSON.stringify(result(p)) } }] }) });
  await assert.rejects(generate, { code: 'STALE' });
  assert.equal(a.store.getState().decisions.length, 0);
});

test('取消不会将迟到 AI 结果写入历史；HTML 转义', async () => {
  let resolve;
  const a = setup({ post: () => new Promise(r => { resolve = r; }) });
  a.settings.update(config); a.plans.create(fields);
  const pending = a.ai.generate(); a.ai.cancel();
  await assert.rejects(pending, { code: 'CANCELLED' });
  resolve({ ok: true, status: 200, body: '{}' });
  assert.equal(a.store.getState().decisions.length, 0);
  assert.equal(escapeHtml('<img onerror="x">'), '&lt;img onerror=&quot;x&quot;&gt;');
});

test('上下文备忘预算公开遗漏数，不丢任何待办；完成时间而非计划时间决定今日完成', () => {
  const a = setup(), p = a.plans.create({ ...fields, date: '2026-10-01' });
  a.plans.setDone(p);
  a.plans.create(fields);
  const minimum = buildContext(a.store.getState(), new Date(NOW)).stats.chars;
  a.memos.create({ body: '字'.repeat(500), pinned: true });
  const context = buildContext(a.store.getState(), new Date(NOW), minimum + 10, { includeMemos: true });
  assert.equal(context.stats.planCount, 2);
  assert.equal(context.stats.omittedMemos, 1);
  assert.equal(context.stats.memoCount, 0);
});

test('今日 AI 目标预览后跨日，apply 拒绝', () => {
  let time = NOW;
  const a = setup({ clock: () => time }); a.settings.update(config);
  const p = a.plans.create({ ...fields, date: null, start: null, durationMin: null,
    aiPlanningDate: localDate(new Date(NOW)) });
  const d = a.decisions.save({ result: result(p), model: 'test',
    contextHash: buildContext(a.store.getState(), new Date(NOW)).contextHash });
  assert.equal(a.decisions.preview(d).changes.length, 1);
  time = +new Date(2026, 9, 21, 0, 1);
  assert.throws(() => a.decisions.apply(d), { code: 'STALE' });
  assert.equal(a.store.getState().plans[0].date, null);
});

test('时间流逝后建议重新校验；跨日历史过期', () => {
  let time = NOW;
  const a = setup({ clock: () => time }), p = a.plans.create(fields), d = save(a, p);
  time = +new Date(2026, 9, 20, 13);
  assert.equal(a.decisions.preview(d).changes.length, 0);
  assert.throws(() => a.decisions.apply(d), { code: 'NO_CHANGES' });
  time = +new Date(2026, 9, 21, 1);
  assert.equal(a.decisions.isStale(a.store.getState().decisions[0]), true);
  assert.throws(() => a.decisions.preview(d), { code: 'STALE' });
});

test('批量撤回遇到任一后续编辑时整体拒绝，不撤回另一项', () => {
  const a = setup(), p = a.plans.create(fields), p2 = a.plans.create({ ...fields, start: '14:00' });
  const r = result(p);
  r.order.push({ ...r.order[0], plan_id: p2, rank: 2, suggested_start: '15:00' });
  const d = a.decisions.save({ result: r, model: 'mock',
    contextHash: buildContext(a.store.getState(), new Date(NOW)).contextHash });
  const token = a.decisions.apply(d);
  a.plans.update(p2, { note: '后改' });
  assert.throws(() => a.decisions.undo(token), { code: 'UNDO_CONFLICT' });
  assert.equal(a.store.getState().plans.find(row => row.id === p).start, '12:00');
});
