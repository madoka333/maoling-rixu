import { tr } from '../i18n/index.js';
import { renderDestination } from '../ui/ai-destination.js';
import { localDate, addDays, startMs, endMs, DEFAULT_COURSE_SCHEDULE } from '../index.js';
import { coursesForDate, weekNumberForDate, weeksLabel, dayLabel, courseDraftIssue, csvSelection } from '../domain/courses.js';
import { periodsLabel } from '../domain/course-schedule.js';
import { isTimetableEnabled } from '../domain/timetable-policy.js';
import { sheet, btn, esc, segmented } from '../ui/components.js';
import { icon } from '../ui/icons.js';

function mondayOf(date) {
  const [y, m, d] = date.split('-').map(Number);
  const dow = new Date(y, m - 1, d, 12).getDay();
  return addDays(date, -((dow + 6) % 7));
}
function endTime(start, min) {
  const [h, m] = start.split(':').map(Number);
  const t = (h * 60 + m + Number(min)) % 1440;
  return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
}
export function renderCourseBlock(ctx) {
  const { state, now } = ctx;
  if (!isTimetableEnabled(state)) return '';
  const term = state.term, courses = state.courses || [];
  const today = localDate(now);
  if (!term || !courses.length) {
    return '<a class="course-strip course-empty" data-action="open-courses"><span class="mono">COURSES</span>' +
      '<span>' + tr('还没有课表 · 设置学期并导入') + '</span><span>' + tr('去设置') + ' ' + icon('right', 13) + '</span></a>';
  }
  const week = weekNumberForDate(today, term);
  const todayCourses = coursesForDate(courses, today, term, state.courseSchedule);
  const started = today >= term.startDate;
  const ended = week === null && started;
  let head;
  if (week) head = tr('第 {0} 周 · 今日课程', week);
  else head = ended ? tr('学期已结束') : tr('学期未开始');
  let rows = '';
  const pending = courses.filter(c => c.timeMode === 'unscheduled');
  if (todayCourses.length) {
    const overlaps = [];
    for (let i = 0; i < todayCourses.length; i++) for (let j = i + 1; j < todayCourses.length; j++) {
      if (startMs(todayCourses[i]) < endMs(todayCourses[j]) && startMs(todayCourses[j]) < endMs(todayCourses[i])) overlaps.push(1);
    }
    rows = '<div class="course-rows">' + todayCourses.map(c =>
      '<div class="course-row"><span class="course-time mono">' + esc(c.start + '–' + endTime(c.start, c.durationMin)) + '</span>' +
      '<span class="course-title">' + esc(c.title) + '</span>' +
      (c.location ? '<span class="course-place">' + esc(c.location) + '</span>' : '') + '</div>'
    ).join('') + '</div>' + (overlaps.length ? '<p class="course-overlap">' + tr('该周有') + ' ' + overlaps.length + ' ' + tr('组课程重叠，均已保留。') + '</p>' : '');
  } else {
    rows = '<p class="course-none">' + (week ? tr('今天没课。') : tr('按当前学期，今天没有课程。')) + '</p>';
  }
  if (pending.length) rows += '<a class="course-pending" data-action="open-courses">' + tr('待排课 ·') + ' ' + pending.length + ' ' + tr('门 · 去补全') + '</a>';
  return '<section class="course-strip"><div class="course-head"><span class="mono">COURSES</span>' +
    '<span>' + esc(head) + '</span><span class="spacer"></span>' +
    btn(tr('管理课表'), { action: 'open-courses', size: 'sm', variant: 'ghost' }) + '</div>' + rows + '</section>';
}

function scheduleEditorHtml(schedule) {
  if (!schedule) return '';
  const source = schedule || DEFAULT_COURSE_SCHEDULE;
  return '<details class="course-schedule-editor"><summary>' + tr('作息节次设置') + '</summary>' +
    '<div class="course-schedule-mode"><label class="field"><span class="field-label">' + tr('模式') + '</span><select class="input" id="schedule-mode">' +
    [['auto',tr('自动冬夏')],['winter',tr('固定冬季')],['summer',tr('固定夏季')]].map(([key,label]) => '<option value="' + key + '"' + (schedule.mode === key ? ' selected' : '') + '>' + label + '</option>').join('') + '</select></label></div>' +
    '<div class="course-schedule-table">' +
    Array.from({ length: 11 }, (_, i) => i + 1).map(n => {
      const w = source.winter.find(p => p.period === n) || { start: '', end: '' };
      const su = source.summer.find(p => p.period === n) || { start: '', end: '' };
      return '<div class="course-schedule-period"><b>' + tr('第 {0} 节', n) + '</b>' +
        '<input class="input" id="schedule-winter-' + n + '-start" type="time" value="' + esc(w.start) + '">' +
        '<input class="input" id="schedule-winter-' + n + '-end" type="time" value="' + esc(w.end) + '">' +
        '<input class="input" id="schedule-summer-' + n + '-start" type="time" value="' + esc(su.start) + '">' +
        '<input class="input" id="schedule-summer-' + n + '-end" type="time" value="' + esc(su.end) + '">' +
        '</div>';
    }).join('') + '</div>' +
    '<div class="course-schedule-legend"><span>' + tr('冬开始') + '</span><span>' + tr('冬结束') + '</span><span>' + tr('夏开始') + '</span><span>' + tr('夏结束') + '</span></div>' +
    btn(tr('保存作息'), { action: 'save-schedule', variant: 'primary', size: 'sm' }) + '</details>';
}

function scheduleModeLabel(mode) {
  return mode === 'auto' ? tr('自动冬夏') : mode === 'winter' ? tr('固定冬季') : mode === 'summer' ? tr('固定夏季') : tr('未配置');
}
function scheduleDiffRows(current, candidate) {
  const rows = [];
  for (const [season, label] of [['winter', tr('冬季')], ['summer', tr('夏季')]]) {
    const before = new Map((current?.[season] || []).map(row => [row.period, row]));
    const after = new Map((candidate?.[season] || []).map(row => [row.period, row]));
    const periods = [...new Set([...before.keys(), ...after.keys()])].sort((a, b) => a - b);
    for (const period of periods) {
      const a = before.get(period), b = after.get(period);
      if (a && b && a.start === b.start && a.end === b.end) continue;
      rows.push({ season: label, period, before: a, after: b });
    }
  }
  return rows;
}
function scheduleDiffHtml(current, candidate) {
  const rows = scheduleDiffRows(current, candidate);
  const mode = tr('模式：') + (current ? scheduleModeLabel(current.mode) + ' → ' : '') + scheduleModeLabel(candidate.mode);
  const head = '<div class="course-schedule-diff"><b>' + tr('导入时一并保存的作息') + '</b><p>' + esc(mode) + (current ? '' : tr('（当前未配置）')) + '</p>';
  if (!rows.length) return head + '<p>' + tr('与当前作息各节次时间一致。') + '</p></div>';
  return head + '<div class="course-schedule-diff-list">' + rows.map(row => {
    const label = row.season + ' ' + tr('第 {0} 节', row.period);
    if (row.before && row.after) return '<div><span>' + esc(label) + '</span><span>' + esc(row.before.start + '–' + row.before.end) + ' → ' + esc(row.after.start + '–' + row.after.end) + '</span></div>';
    if (row.before) return '<div><span>' + esc(label) + '</span><span>' + esc(row.before.start + '–' + row.before.end) + ' ' + tr('→ 移除') + '</span></div>';
    return '<div><span>' + esc(label) + '</span><span>' + tr('新增') + ' ' + esc(row.after.start + '–' + row.after.end) + '</span></div>';
  }).join('') + '</div></div>';
}

function renderCsvPreview(sheetState, dirty) {
  const review = sheetState.coursePreview;
  if (!review) return '';
  const choice = csvSelection(review, sheetState.courseReplace);
  const { rows, issues, duplicates, notices, originalCount } = review;
  const matched = rows.filter(r => r.exists).length;
  const summary = choice.replacing ? tr('用') + ' ' + choice.drafts.length + ' ' + tr('门课程替换原来的') + ' ' + originalCount + ' ' + tr('门')
    : tr('新增') + ' ' + choice.drafts.length + ' ' + tr('门 · 保留原有') + ' ' + originalCount + ' ' + tr('门');
  const rowHtml = rows.map(({ line, course: c, exists }) => {
    const when = c.timeMode === 'fixed' ? c.start + ' · ' + c.durationMin + ' ' + tr('分钟') : periodsLabel(c.periods);
    return '<div class="csv-row"><small>' + tr('第 {0} 行', line) + (!choice.replacing && exists ? ' ' + tr('· 已有') : '') + '</small>' +
      '<strong>' + esc(c.title) + '</strong><div>' + esc([dayLabel(c.weekday), when, weeksLabel(c.weeks)].join(' · ')) + '</div>' +
      (c.location || c.note ? '<div>' + esc([c.location, c.note].filter(Boolean).join(' · ')) + '</div>' : '') + '</div>';
  }).join('');
  return '<section class="import-preview course-csv" tabindex="-1" aria-label="' + tr('课表预览') + '">' +
    '<h3 aria-live="polite">' + summary + '</h3>' +
    (duplicates ? '<p>' + tr('文件内有') + ' ' + duplicates + ' ' + tr('行重复，已合并。') + '</p>' : '') +
    (matched && !choice.replacing ? '<p>' + matched + ' ' + tr('门课程已存在，不重复新增。') + '</p>' : '') +
    notices.map(note => '<p>' + esc(note) + '</p>').join('') +
    (issues.length ? '<details open class="csv-problems"><summary>' + tr('跳过') + ' ' + issues.length + ' ' + tr('行，请核对') + '</summary>' +
      '<div tabindex="0">' + issues.map(text => '<p>' + esc(text) + '</p>').join('') + '</div>' +
      (originalCount ? '<p>' + tr('文件有错误，仅可追加有效课程。') + '</p>' : '') + '</details>' : '') +
    (rowHtml ? '<div class="csv-rows" tabindex="0" aria-label="' + tr('文件中的有效课程') + '">' + rowHtml + '</div>' : '') +
    (choice.canReplace ? '<label class="csv-replace"><input type="checkbox" id="replace-course-csv"' +
      (choice.replacing ? ' checked' : '') + '><span>' + tr('替换原有') + ' ' + originalCount + ' ' + tr('门课程') + '</span></label>' : '') +
    (choice.total > 200 ? '<p class="crit">' + tr('导入后超过 200 门，请减少课程后再试。') + '</p>'
      : choice.replacing ? '<p class="crit">' + tr('原课表将被移除，未在文件里的课程也会删除。') + '</p>'
        : choice.drafts.length ? '<p>' + tr('确认后共有') + ' ' + choice.total + ' ' + tr('门。下次修改前可从提示中撤回。') + '</p>' : '') +
    '<div class="settings-actions">' + btn(!choice.drafts.length ? tr('暂无可新增的课程')
      : (choice.replacing ? tr('确认替换为') + ' ' : tr('确认新增') + ' ') + choice.drafts.length + ' ' + tr('门'),
      { action: 'confirm-course-import', variant: choice.replacing ? 'danger' : 'primary', disabled: dirty || !choice.allowed }) + '</div></section>';
}

export function renderCoursesSheet(ctx) {
  const { state, ui, now } = ctx;
  const sheetState = ui.sheet || {};
  const term = state.term;
  const start = term?.startDate || mondayOf(localDate(now));
  const total = term?.totalWeeks || 20;
  const termDraft = sheetState.courseTermDraft || { startDate: start, totalWeeks: total };
  const dirty = Boolean(sheetState.courseTermDirty);
  const view = sheetState.courseView || 'csv';
  const err = sheetState.courseError ? '<div class="form-error show" role="alert" tabindex="-1">' + esc(sheetState.courseError) + '</div>' : '<div class="form-error"></div>';
  const termHtml = '<div class="course-term"><div class="course-term-head"><strong>' + tr('学期') + '</strong><span>' + tr('第 1 周从周一开始') + '</span></div>' +
    '<div class="course-term-grid"><label class="field"><span class="field-label">' + tr('第 1 周周一') + '</span>' +
    '<input class="input" id="course-term-start" type="date" value="' + esc(termDraft.startDate || '') + '"></label>' +
    '<label class="field"><span class="field-label">' + tr('总周数') + '</span><input class="input" id="course-term-weeks" type="number" min="1" max="30" value="' + esc(termDraft.totalWeeks || '') + '"></label>' +
    btn(term ? tr('更新学期') : tr('保存学期'), { action: 'save-term', variant: 'ghost' }) + '</div>' +
    '<p class="course-term-dirty" data-term-dirty' + (dirty ? '' : ' hidden') + '>' + tr('学期有未保存修改，先更新学期再识别或导入。') + '</p>' +
    '<div class="course-schedule-row"><span>' + tr('作息：') + (state.courseSchedule ? tr('自动冬夏 · 已配置') : tr('未配置')) + '</span>' +
    (state.courseSchedule ? '' : btn(tr('填入参考冬夏作息'), { action: 'use-default-schedule', variant: 'ghost', size: 'sm' })) + '</div>' + scheduleEditorHtml(state.courseSchedule) + '</div>';

  const tabs = segmented(tr('课表导入方式'), [{ key: 'csv', label: tr('CSV 文件') }, { key: 'manual', label: tr('手动添加') }, { key: 'image', label: tr('图片识别') }], view, 'course-view');
  let body;
  if (view === 'csv') {
    body = '<p class="confirm-copy">' + tr('CSV 或 TSV 文件最多 200 KB。表头示例为「课程,星期,开始,结束,地点,周次」。周次可填 1-16 或 1-16单周。含英文逗号的内容请用双引号包住。') + '</p>' +
      (term ? '' : '<div class="form-error show">' + tr('先保存学期，才能导入课程。') + '</div>') +
      '<label class="course-file-label"><span class="btn btn-ghost">' + icon('upload', 16) + '<span>' + tr('选择 CSV 文件') + '</span></span>' +
      '<input id="course-file" type="file" accept=".csv,.tsv,.txt,text/csv,text/plain,application/vnd.ms-excel"' + (term && !dirty ? '' : ' disabled') + '></label>' +
      (sheetState.courseFileName ? '<p class="course-file-name">' + esc(sheetState.courseFileName) + '</p>' : '') +
      renderCsvPreview(sheetState, dirty || !term);
  } else if (view === 'image') {
    const images = sheetState.courseImages || (sheetState.courseImage ? [sheetState.courseImage] : []);
    const drafts = sheetState.courseDrafts || [];
    const scheduleDraft = sheetState.courseScheduleDraft || null;
    const effectiveSchedule = scheduleDraft || state.courseSchedule;
    const issues = drafts.map(d => courseDraftIssue(d, { totalWeeks: total, schedule: effectiveSchedule }));
    const configured = Boolean(state.settings.apiBaseUrl && state.settings.model);
    const rows = drafts.map((d, i) => {
      const issue = issues[i];
      return '<div class="course-image-row' + (issue ? ' error' : '') + '" data-course-row="' + i + '">' +
        '<div class="course-image-row-head"><span>' + tr('第 {0} 行', (i + 1)) + '</span><button type="button" class="icon-btn" data-action="delete-course-draft" data-id="' + i + '" aria-label="' + tr('删除识别行') + '">' + icon('trash', 15) + '</button></div>' +
        '<input class="input" data-course-field="title" data-course-index="' + i + '" maxlength="80" value="' + esc(d.title || '') + '" placeholder="' + tr('课程名（必须补全）') + '">' +
        '<div class="course-image-grid"><label class="course-image-field"><span>' + tr('时间方式') + '</span><select class="input" data-course-field="timeMode" data-course-index="' + i + '">' +
        ['fixed','periods','unscheduled'].map(mode => '<option value="' + mode + '"' + (d.timeMode === mode ? ' selected' : '') + '>' + ({fixed:tr('固定时间'),periods:tr('按节次'),unscheduled:tr('待排课')})[mode] + '</option>').join('') + '</select></label>' +
        '<label class="course-image-field"><span>' + tr('星期') + '</span><select class="input" data-course-field="weekday" data-course-index="' + i + '"><option value="">' + tr('未识别') + '</option>' +
        [1,2,3,4,5,6,7].map(n => '<option value="' + n + '"' + (d.weekday === n ? ' selected' : '') + '>' + dayLabel(n) + '</option>').join('') + '</select></label>' +
        '<label class="course-image-field"><span>' + tr('地点') + '</span><input class="input" data-course-field="location" data-course-index="' + i + '" maxlength="100" value="' + esc(d.location || '') + '" placeholder="' + tr('地点') + '"></label></div>' +
        '<div class="course-image-grid"><label class="course-image-field"><span>' + tr('节次') + '</span><input class="input" data-course-field="periods" data-course-index="' + i + '" value="' + esc(d.periodsText || (d.periods || []).join(',')) + '" placeholder="5-8"></label>' +
        '<label class="course-image-field"><span>' + tr('固定开始') + '</span><input class="input" data-course-field="start" data-course-index="' + i + '" type="time" value="' + esc(d.start || '') + '"></label>' +
        '<label class="course-image-field"><span>' + tr('固定分钟') + '</span><input class="input" data-course-field="durationMin" data-course-index="' + i + '" type="number" min="5" max="480" value="' + (d.durationMin == null ? '' : esc(d.durationMin)) + '"></label></div>' +
        '<label class="course-image-field"><span>' + tr('教学周') + '</span><input class="input" data-course-field="weeks" data-course-index="' + i + '" value="' + esc(d.weeksText || (d.weeks || []).join(',')) + '" placeholder="1-16"></label>' +
        (issue ? '<div class="course-image-issue">' + esc(issue) + '</div>' : '') + '</div>';
    }).join('');
    const thumbs = images.length ? '<div class="course-image-batch">' + images.map((image, i) =>
      '<div class="course-image-card"><img class="course-image-preview" src="' + esc(image.previewUrl || image.dataUrl) + '" alt="' + tr('课表图片') + ' ' + (i + 1) + '">' +
      '<select class="input" data-course-image-role="role" data-course-image-index="' + i + '">' +
      [['auto',tr('自动判断')],['timetable',tr('课表页')],['schedule',tr('作息参考')]].map(([key,label]) => '<option value="' + key + '"' + ((image.role || 'auto') === key ? ' selected' : '') + '>' + label + '</option>').join('') + '</select>' +
      '<div class="course-image-actions"><button type="button" class="icon-btn" data-action="move-course-image" data-id="' + i + '" data-dir="-1" aria-label="' + tr('上移图片') + '">↑</button>' +
      '<button type="button" class="icon-btn" data-action="move-course-image" data-id="' + i + '" data-dir="1" aria-label="' + tr('下移图片') + '">↓</button>' +
      '<button type="button" class="icon-btn" data-action="remove-course-image" data-id="' + i + '" aria-label="' + tr('移除图片') + '">' + icon('trash', 15) + '</button></div></div>'
    ).join('') + '</div>' : '';
    body = renderDestination(state.settings) +
      '<p class="confirm-copy">' + tr('点击识别后，将发送所选图片及其用途、学期首个周一、总周数和是否已配置作息。不会附带已有课表、计划或备忘。最多 6 张，请先遮挡个人信息，核对草稿后再导入。') + '</p>' +
      (term ? '' : '<div class="form-error show">' + tr('先保存学期，才能识别。') + '</div>') +
      '<label class="course-file-label"><span class="btn btn-ghost">' + icon('upload', 16) + '<span>' + tr('选择课表图片') + '</span></span>' +
      '<input id="course-image" type="file" multiple accept="image/jpeg,image/png,image/webp"' + (term && !dirty ? '' : ' disabled') + '></label>' +
      thumbs +
      (sheetState.courseWarnings?.length ? '<div class="course-image-warnings">' + sheetState.courseWarnings.map(w => '<p>' + esc(w) + '</p>').join('') + '</div>' : '') +
      (sheetState.courseScheduleCandidate ? '<div class="course-schedule-candidate"><div><span>' + tr('识别到一份作息候选（') + scheduleModeLabel(sheetState.courseScheduleCandidate.mode) + '）。' +
        (scheduleDraft ? tr('已选择，导入课程时一并保存。') : tr('不会自动替换；先核对差异再采用。')) + '</span>' +
        scheduleDiffHtml(state.courseSchedule, scheduleDraft || sheetState.courseScheduleCandidate) + '</div>' +
        (scheduleDraft ? btn(tr('改用当前作息'), { action: 'clear-recognized-schedule', variant: 'ghost', size: 'sm' })
          : btn(tr('采用识别作息'), { action: 'use-recognized-schedule', variant: 'ghost', size: 'sm' })) + '</div>' : '') +
      (sheetState.courseUnresolved?.length ? '<details class="course-unresolved"><summary>' + tr('待核对文字') + ' ' + sheetState.courseUnresolved.length + ' ' + tr('条') + '</summary>' + sheetState.courseUnresolved.map(t => '<p>' + esc(t) + '</p>').join('') + '</details>' : '') +
      '<div class="settings-actions">' + btn(sheetState.courseBusy ? tr('识别中…') : tr('识别这') + ' ' + images.length + ' ' + tr('张图'), { action: 'start-course-recognition', variant: 'primary', disabled: !images.length || !term || !configured || sheetState.courseBusy || dirty }) +
      (sheetState.courseBusy ? btn(tr('取消识别'), { action: 'cancel-course-recognition', variant: 'ghost' }) : '') + '</div>' +
      (effectiveSchedule ? '' : '<p class="settings-note">' + tr('按节次课程需要先配置作息；可用上方「填入参考冬夏作息」。') + '</p>') +
      (rows ? '<div class="course-image-list">' + rows + '</div>' : '') +
      (drafts.length ? '<p class="settings-note">' + tr('将用') + ' ' + drafts.length + ' ' + tr('门课程替换现有') + ' ' + state.courses.length + ' ' + tr('门。确认后可从提示中撤回。') + '</p>' +
        '<div class="settings-actions">' + btn(scheduleDraft ? tr('替换课表并保存作息') : tr('替换课表并导入'), { action: 'confirm-course-image', variant: 'primary', disabled: sheetState.courseBusy || dirty || issues.some(Boolean) }) + '</div>' : '');
  } else {
    const course = sheetState.courseEdit || {};
    body = '<div class="form-stack"><label class="field"><span class="field-label">' + tr('时间方式') + '</span><select class="input" id="manual-course-mode">' +
      '<option value="fixed"' + ((course.timeMode || 'fixed') === 'fixed' ? ' selected' : '') + '>' + tr('固定时间') + '</option>' +
      '<option value="periods"' + (course.timeMode === 'periods' ? ' selected' : '') + '>' + tr('按节次') + '</option>' +
      '<option value="unscheduled"' + (course.timeMode === 'unscheduled' ? ' selected' : '') + '>' + tr('待排课') + '</option></select></label>' +
      '<label class="field"><span class="field-label">' + tr('课程名') + '</span>' +
      '<input class="input" id="manual-course-title" maxlength="80" value="' + esc(course.title || '') + '" placeholder="' + tr('高等数学') + '"></label>' +
      '<div class="course-term-grid"><label class="field"><span class="field-label">' + tr('星期') + '</span><select class="input" id="manual-course-day">' +
      [1, 2, 3, 4, 5, 6, 7].map(n => '<option value="' + n + '"' + ((course.weekday || 1) === n ? ' selected' : '') + '>' + dayLabel(n) + '</option>').join('') + '</select></label>' +
      '<label class="field"><span class="field-label">' + tr('地点') + '</span><input class="input" id="manual-course-place" maxlength="100" value="' + esc(course.location || '') + '"></label></div>' +
      '<label class="field"><span class="field-label">' + tr('节次') + ' <span class="hint">' + tr('按节次时填，如 5-8') + '</span></span><input class="input" id="manual-course-periods" value="' + esc((course.periods || []).join(',')) + '" placeholder="5-8"></label>' +
      '<div class="course-term-grid"><label class="field"><span class="field-label">' + tr('开始（固定）') + '</span><input class="input" id="manual-course-start" type="time" value="' + esc(course.start || '08:00') + '"></label>' +
      '<label class="field"><span class="field-label">' + tr('结束（固定）') + '</span><input class="input" id="manual-course-end" type="time" value="' + esc(course.end || '09:40') + '"></label></div>' +
      '<label class="field"><span class="field-label">' + tr('教学周') + ' <span class="hint">' + tr('待排课可留空；如 1-16、1-16单周') + '</span></span><input class="input" id="manual-course-weeks" value="' + esc(course.weeks || '1-' + total) + '"></label>' +
      btn(tr('加入课表'), { action: 'add-course', variant: 'primary', disabled: !term || dirty }) + '</div>';
  }
  const list = (state.courses || []).slice().sort((a, b) => a.weekday - b.weekday || String(a.start || '').localeCompare(String(b.start || ''))).map(c =>
    '<div class="course-edit-row"><span class="mono">' + (c.timeMode === 'unscheduled' ? tr('待排') : dayLabel(c.weekday) + ' ' + (c.timeMode === 'periods' ? periodsLabel(c.periods) : esc(c.start || ''))) + '</span>' +
    '<span class="course-edit-main"><b>' + esc(c.title) + '</b><span>' + esc(weeksLabel(c.weeks)) + (c.location ? ' · ' + esc(c.location) : '') + '</span></span>' +
    '<button type="button" class="icon-btn" data-action="delete-course" data-id="' + esc(c.id) + '" aria-label="' + tr('删除课程') + '">' + icon('trash', 17) + '</button></div>'
  ).join('');
  const clear = sheetState.courseClear
    ? '<div class="form-error show">' + tr('会清空全部') + ' ' + (state.courses || []).length + ' ' + tr('门课程，但保留学期设置。') + '</div>' +
      '<div class="settings-actions">' + btn(tr('取消'), { action: 'cancel-clear-courses', variant: 'ghost' }) + btn(tr('确认清空'), { action: 'clear-courses', variant: 'danger' }) + '</div>'
    : '<div class="settings-actions">' + btn(tr('清空课表'), { action: 'ask-clear-courses', variant: 'danger', disabled: !(state.courses || []).length }) + '</div>';
  return sheet({
    title: tr('课表'), sub: tr('TIMETABLE / 学期与课程'),
    body: termHtml + err + tabs + '<div class="course-sheet-body">' + body + '</div>' +
      '<div class="course-list-head"><strong>' + tr('当前课程') + '</strong><span>' + (state.courses || []).length + ' ' + tr('门') + '</span></div>' +
      '<div class="course-edit-list">' + (list || '<p class="muted small">' + tr('还没有课程。') + '</p>') + '</div>' + clear +
      '<p class="settings-note">' + tr('课表保存在本机。文件导入默认保留原课程。图片识别会生成草稿，确认后才替换课表。') + '</p>',
    footer: btn(tr('关闭'), { action: 'close-sheet', variant: 'ghost' })
  });
}
