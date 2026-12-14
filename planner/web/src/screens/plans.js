import { isDailyGoalPlanned } from '../domain/plan-goals.js';
import { draftNotice } from '../ui/draft-notice.js';
import { planType } from '../ui/plan-form.js';
import { searchPlans } from '../domain/plans.js';
import { groupPlans, nextSlot, localDate, occursOn, nextOccurrence, isDoneOn, isSeriesActive, isScheduled, getActiveTimetable, findManualPlanConflicts } from '../index.js';
import { icon } from '../ui/icons.js';
import { pageHead, panel, empty, btn, chip, segmented, sheet, field, esc, statStrip } from '../ui/components.js';
import { humanDuration, dateCn, monthDay, weekday, priorityLabel, planWhen, repeatLabel, repeatRange } from '../ui/format.js';
import { listLimit, moreRows } from '../ui/list-window.js';

const GROUP_LABEL = { overdue: '已过', today: '今天', tomorrow: '明天', week: '本周', later: '更远', done: '已完成' };

function planRow(p, now, showDate) {
  const done = p.status === 'done';
  return '<div class="plan-row' + (done ? ' done' : '') + '">' +
    '<div class="plan-time">' + esc(p.start) + '<span>' + humanDuration(p.durationMin) + '</span></div>' +
    '<button type="button" class="plan-main" data-action="open-plan" data-id="' + esc(p.id) + '">' +
    '<div class="plan-title">' + esc(p.title) + '</div>' +
    '<div class="plan-meta"><span class="dot ' + p.priority + '"></span><span>' + priorityLabel(p.priority) + '优先</span>' +
    (showDate ? '<span>· ' + esc(dateCn(p.date)) + '</span>' : '') +
    (p.note ? '<span class="plan-note-preview">· ' + esc(p.note) + '</span>' : '') +
    (planWhen(p, +now) ? '<span>· ' + planWhen(p, +now) + '</span>' : '') +
    '</div></button>' +
    '<button type="button" class="plan-check' + (done ? ' done' : '') + '" data-action="toggle-plan" data-id="' + esc(p.id) + '" aria-label="' + (done ? '标记未完成' : '标记完成') + '">' + icon('check', 15) + '</button>' +
    '</div>';
}

function longTermRow(p, now) {
  const today = localDate(now);
  const due = occursOn(p, today);
  const done = isDoneOn(p, today);
  const active = isSeriesActive(p, today);
  const next = nextOccurrence(p, today);
  const when = due ? planWhen({ ...p, date: today }, +now) : '';
  const stateText = !active ? '已结束 · 结束于 ' + monthDay(p.repeatEndDate)
    : due ? (done ? '今天已完成' : (when || '今天'))
      : next ? '下次 ' + dateCn(next) : '已结束';
  return '<div class="plan-row' + (done ? ' done' : '') + '">' +
    '<div class="plan-time">' + esc(p.start) + '<span>' + humanDuration(p.durationMin) + '</span></div>' +
    '<button type="button" class="plan-main" data-action="open-plan" data-id="' + esc(p.id) + '">' +
    '<div class="plan-title">' + esc(p.title) + '</div>' +
    '<div class="plan-meta"><span class="chip repeat-chip">' + esc(repeatLabel(p)) + '</span>' +
    '<span class="dot ' + p.priority + '"></span><span>' + priorityLabel(p.priority) + '优先</span>' +
    (p.repeatEndDate ? '<span>· 至 ' + esc(monthDay(p.repeatEndDate)) + '</span>' : '') +
    (p.note ? '<span class="plan-note-preview">· ' + esc(p.note) + '</span>' : '') +
    '<span>· ' + esc(stateText) + '</span></div></button>' +
    (due && active
      ? '<button type="button" class="plan-check' + (done ? ' done' : '') + '" data-action="toggle-plan" data-id="' + esc(p.id) + '" aria-label="' + (done ? '取消今天完成' : '完成今天') + '">' + icon('check', 15) + '</button>'
      : '<span class="plan-check-spacer" aria-hidden="true"></span>') +
    '</div>';
}

function longTermGroup(items, now, ui) {
  if (!items.length) return '';
  return '<section class="plan-group longterm">' +
    '<div class="group-head"><h2>长期</h2><span class="mono">重复计划</span><span class="count">' + items.length + ' 件</span></div>' +
    '<div class="plan-list">' + items.slice(0, listLimit(ui, 'longterm')).map(p => longTermRow(p, now)).join('') + '</div>' + moreRows(items.length, listLimit(ui, 'longterm'), 'longterm') + '</section>';
}

function unscheduledRow(p, now, plans) {
  const today = localDate(now);
  const done = p.dailyMin != null ? isDoneOn(p, today) : p.status === 'done';
  const aiToday = p.aiPlanningDate === today;
  const aiLabel = p.dailyMin != null ? (done ? '今天已完成' : isDailyGoalPlanned(p, today, plans) ? '今天已安排 · 明天继续' : '每天投入 ' + humanDuration(p.dailyMin) + ' · AI 安排钟点') : done ? (p.aiPlanningDate ? (aiToday ? '今天已完成' : '上次安排 ' + monthDay(p.aiPlanningDate)) : '已完成')
    : aiToday ? '今天需要完成'
      : p.aiPlanningDate ? '上次安排 ' + monthDay(p.aiPlanningDate) + '，未完成'
        : '未加入今日 AI';
  const sub = done ? '已完成' : aiToday ? '今日 AI' : p.aiPlanningDate ? monthDay(p.aiPlanningDate) : '待安排';
  return '<div class="plan-row' + (done ? ' done' : '') + '">' +
    '<div class="plan-time plan-time-none">' + (p.dailyMin != null ? '每日定量任务' : '无规划') + '<span>' + esc(p.dailyMin != null ? humanDuration(p.dailyMin) : sub) + '</span></div>' +
    '<button type="button" class="plan-main" data-action="open-plan" data-id="' + esc(p.id) + '">' +
    '<div class="plan-title">' + esc(p.title) + '</div>' +
    '<div class="plan-meta"><span class="dot ' + p.priority + '"></span><span>' + priorityLabel(p.priority) + '优先</span>' +
    (p.note ? '<span class="plan-note-preview">· ' + esc(p.note) + '</span>' : '') +
    '<span>· ' + esc(aiLabel) + '</span></div></button>' +
    '<button type="button" class="plan-check' + (done ? ' done' : '') + '" data-action="toggle-plan" data-id="' + esc(p.id) + '" aria-label="' + (done ? '标记未完成' : '标记完成') + '">' + icon('check', 15) + '</button>' +
    '</div>';
}

function unscheduledGroup(items, now, ui, plans) {
  if (!items.length) return '';
  return '<section class="plan-group unscheduled">' +
    '<div class="group-head"><h2>无规划</h2><span class="mono">无日期与时间</span><span class="count">' + items.length + ' 件</span></div>' +
    '<div class="plan-list">' + items.slice(0, listLimit(ui, 'unscheduled')).map(p => unscheduledRow(p, now, plans)).join('') + '</div>' + moreRows(items.length, listLimit(ui, 'unscheduled'), 'unscheduled') + '</section>';
}

function groupHtml(key, items, now, ui) {
  if (!items.length) return '';
  const date = items[0].date;
  const dates = [...new Set(items.map(p => p.date))];
  const multiDay = dates.length > 1;
  const label = key === 'done' ? '已完成' : key === 'week' ? '本周' : key === 'later' ? '更远' :
    key === 'overdue' ? '已过' : key === 'today' ? '今天' : '明天';
  const headDate = multiDay ? dates.length + ' 天' : weekday(date) + ' · ' + monthDay(date);
  return '<section class="plan-group ' + key + '">' +
    '<div class="group-head ' + (key === 'overdue' ? 'overdue' : '') + '"><h2>' + label + '</h2>' +
    '<span class="mono">' + esc(headDate) + '</span><span class="count">' + items.length + ' 件</span></div>' +
    '<div class="plan-list">' + items.slice(0, listLimit(ui, key)).map(p => planRow(p, now, multiDay)).join('') + '</div>' + moreRows(items.length, listLimit(ui, key), key) + '</section>';
}

export function renderPlans(ctx) {
  const { state, ui, now } = ctx;
  const today = localDate(now);
  const filter = ui.planFilter || 'all';
  const open = state.plans.filter(p => p.status === 'todo' && ((p.repeat ?? 'none') === 'none' || isSeriesActive(p, today)));
  const counts = { todo: open.length, done: state.plans.filter(p => p.status === 'done').length };
  const todayOpen = open.filter(p => p.dailyMin != null ? !isDoneOn(p, today) && !isDailyGoalPlanned(p, today, state.plans) : isScheduled(p) && ((p.repeat ?? 'none') !== 'none' ? occursOn(p, today) && !isDoneOn(p, today) : p.date === today));
  const totalMin = open.reduce((sum, p) => sum + (isScheduled(p) ? p.durationMin : p.dailyMin != null && !isDailyGoalPlanned(p, today, state.plans) && !isDoneOn(p, today) ? p.dailyMin : 0), 0);
  const header = pageHead({
    title: '所有要发生的事。',
    lede: state.plans.length ? counts.todo + ' 项待办 · ' + counts.done + ' 项完成 · 预计 ' + humanDuration(totalMin) : '先把下一件写下来，再谈顺序。',
    actions: btn('新建', { action: 'new-plan', variant: 'primary', size: 'sm', iconName: 'plus' })
  });

  return '<div class="page-enter">' + header +
    '<div class="memo-search plan-search">' + icon('search', 17, 'search-icon') +
    '<input class="input" id="plan-search" type="search" data-plan-search placeholder="搜索计划标题或备注…" value="' + esc(ui.planQuery || '') + '" aria-label="搜索计划标题或备注"></div>' +
    '<div class="plans-toolbar">' + segmented('计划筛选', [
      { key: 'all', label: '全部' },
      { key: 'todo', label: '待办', count: counts.todo },
      { key: 'done', label: '已完成', count: counts.done }
    ], filter, 'set-plan-filter') + '</div>' +
    (state.plans.length ? statStrip([
      { value: open.length, label: '待办' },
      { value: todayOpen.length, label: '今日' },
      { value: totalMin, unit: '分', label: '预计时长' }
    ]) : '') +
    '<div id="plan-results">' + renderPlanResults(ctx) + '</div>' +
    (state.plans.length ? '<p class="plans-hint">时间不是唯一的计划方式；无规划计划先放在最上面。每日定量任务每天进入 AI；一次性无规划勾选「今天需要完成」后纳入，其余留在待办池。有时间的相邻计划不算冲突，真正重叠时表单会提醒你。</p>' : '') +
    '</div>';
}

export function renderPlanResults(ctx) {
  const { state, ui, now } = ctx;
  const today = localDate(now);
  const matched = searchPlans(state.plans, ui.planQuery || '');
  const scheduledOneOff = matched.filter(p => (p.repeat ?? 'none') === 'none' && isScheduled(p));
  const unscheduled = matched.filter(p => !isScheduled(p));
  const recurring = matched.filter(p => (p.repeat ?? 'none') !== 'none' && isScheduled(p));
  const groups = groupPlans(scheduledOneOff, now);
  const filter = ui.planFilter || 'all';
  const unscheduledItems = unscheduled.filter(p => filter === 'all' || (filter === 'todo' ? !isDoneOn(p, today) : isDoneOn(p, today)));
  const longtermItems = filter === 'done' ? [] : recurring.filter(p => filter === 'todo' ? isSeriesActive(p, today) : true);

  let body = '';
  if (!state.plans.length) {
    body = empty({
      iconName: 'plans', title: '还没有计划',
      body: '写下一件今天必须发生的事。有了时间和顺序，AI 才能替你判断哪件更值得先做。',
      action: btn('写第一个计划', { action: 'new-plan', variant: 'primary', iconName: 'plus' })
    });
  } else {
    const chunks = [];
    if (unscheduledItems.length) chunks.push(unscheduledGroup(unscheduledItems, now, ui, state.plans));
    if (filter !== 'done') {
      for (const key of ['overdue', 'today', 'tomorrow', 'week', 'later']) {
        const chunk = groupHtml(key, groups[key] || [], now, ui);
        if (chunk) chunks.push(chunk);
      }
      if (longtermItems.length) chunks.push(longTermGroup(longtermItems, now, ui));
    }
    if (filter === 'all' || filter === 'done') {
      const done = groupHtml('done', groups.done || [], now, ui);
      if (done) chunks.push(done);
    }
    body = chunks.join('') || empty({
      iconName: 'search', title: ui.planQuery?.trim() ? '没有找到匹配的计划' : '这个筛选下没有计划',
      body: '换个关键词或筛选条件试试。',
      action: ui.planQuery?.trim() ? btn('清空搜索', { action: 'clear-plan-search', size: 'sm' }) : btn('新建计划', { action: 'new-plan', size: 'sm', iconName: 'plus' })
    });
  }

  return (ui.planQuery?.trim() ? '<p class="plans-hint" data-plan-count>搜索匹配 ' + matched.length + ' 项 · 下方按当前筛选显示</p>' : '') + '<div class="plan-groups">' + body + '</div>';
}

export function renderPlanSheet(ctx) {
  const { state, now, ui } = ctx;
  const sheetMode = ui.sheet?.mode || 'create';
  const plan = ui.sheet?.plan || null;
  const defaults = ui.sheet?.objectiveSeed ? { ...nextSlot(now), durationMin: 45, priority: 'medium', repeat: 'none', ...ui.sheet.objectiveSeed } : sheetMode === 'edit' && plan ? plan : ui.sheet?.draft || { ...nextSlot(now), durationMin: 45, priority: 'medium', title: '', note: '', repeat: 'none', repeatDays: [], repeatEndDate: null, lastDoneDate: null, aiPlanningDate: null };
  const title = sheetMode === 'edit' ? '编辑计划' : '新建计划';
  const unscheduled = sheetMode === 'create' && ui.sheet?.draft
    ? defaults.unscheduled === true : !defaults.date || !defaults.start || defaults.durationMin == null;
  const today = localDate(now);
  const type = planType(defaults);
  const child = Boolean(plan?.sourceGoalId);
  const daily = defaults.dailyEnabled ?? defaults.dailyMin != null;
  const dailyHours = defaults.dailyHours ?? String(Math.floor((defaults.dailyMin ?? 60) / 60));
  const dailyMinutes = defaults.dailyMinutes ?? String((defaults.dailyMin ?? 60) % 60);
  const aiChecked = unscheduled && defaults.aiPlanningDate === today;
  const lastAi = unscheduled && defaults.aiPlanningDate && defaults.aiPlanningDate !== today ? defaults.aiPlanningDate : null;
  const repeatOn = (defaults.repeat ?? 'none') !== 'none';
  const repeatMode = defaults.repeat === 'weekly' ? 'weekly' : 'daily';
  const dayOrder = [1, 2, 3, 4, 5, 6, 0];
  const dayLabels = { 1: '一', 2: '二', 3: '三', 4: '四', 5: '五', 6: '六', 0: '日' };
  const error = ui.sheet?.error ? '<div class="form-error show" data-form-error>' + esc(ui.sheet.error) + '</div>' : '<div class="form-error" data-form-error></div>';
  const durationOptions = [15, 30, 45, 60, 90, 120];
  const body =
    '<form id="plan-form" class="form-stack sheet-form" data-form="plan" novalidate data-mode="' + sheetMode + '" data-plan-type="' + type + '" data-goal-child="' + child + '" data-id="' + esc(plan?.id || '') + '" data-ai-original="' + esc(defaults.aiPlanningDate || '') + '" data-ai-target="' + esc(today) + '">' +
    error + (sheetMode === 'create' && !ui.sheet?.objectiveSeed ? draftNotice(ui, 'plan') : '') +
    field({ label: '标题', name: 'title', value: defaults.title, placeholder: '例如：写课程报告提纲', required: true, extra: 'maxlength="80" autofocus', id: 'plan-title' }) +
    '<label class="field"><span class="field-label">关联小目标（可不选）</span><select class="input" name="objectiveRef"' + (child || state.objectives.efforts.some(e => e.sourceId === (plan?.rewardSourceId ?? plan?.sourceGoalId ?? plan?.id)) ? ' disabled' : '') + '><option value="">独立计划</option>' + state.objectives.goals.filter(g => g.status !== 'archived' || g.id === defaults.objectiveRef?.goalId).flatMap(g => g.children.map(c => { const value = JSON.stringify({ goalId: g.id, childId: c.id }); return '<option value="' + esc(value) + '"' + (defaults.objectiveRef?.goalId === g.id && defaults.objectiveRef?.childId === c.id ? ' selected' : '') + '>' + esc(g.title + ' / ' + c.title) + '</option>'; })).join('') + '</select><span class="form-hint">已有投入的计划保留原归属；每日定量执行项从来源任务继承。关联不会自动增加目标进度。</span></label>' +
    '<div class="field"><span class="field-label">如何安排</span><div class="plan-type-options" role="group" aria-label="计划安排方式">' +
    [['scheduled', '指定时间', '自己安排钟点，可固定重复'], ['ai', '交给 AI', '今天完成一次，或每天定量投入'], ['backlog', '先记下来', '暂不排期，也不参与 AI']].map(([key, label, hint]) => '<button type="button" class="choice plan-type-choice' + (type === key ? ' selected' : '') + '" data-plan-type="' + key + '" aria-pressed="' + (type === key) + '"' + (child ? ' disabled' : '') + '><b>' + label + '</b><span>' + hint + '</span></button>').join('') + '</div></div>' +
    '<input type="checkbox" id="plan-unscheduled" hidden' + (unscheduled ? ' checked' : '') + '>' +
    '<p class="form-hint" data-backlog-hint' + (type === 'backlog' ? '' : ' hidden') + '>保存在待办池。需要时可改为指定时间，或交给 AI。</p>' +
    (plan?.dailyMin != null ? '<p class="form-hint">改为其他类型后，已有执行项会保留为独立计划。</p>' : '') +
    '<div class="ai-plan-target" data-ai-plan-target' + (type === 'ai' ? '' : ' hidden') + '>' +
    '<div class="choice-row" role="group" aria-label="AI 安排频率"><button type="button" class="choice" data-ai-kind="once">今天完成一次</button><button type="button" class="choice" data-ai-kind="daily">每天投入固定时长</button></div>' +
    '<input type="checkbox" id="plan-daily" hidden' + (daily ? ' checked' : '') + '>' +
    '<div data-daily-fields><div class="form-grid">' +
    '<label class="field"><span class="field-label">每天投入 · 小时</span><input class="input" id="plan-daily-hours" type="number" min="0" max="8" step="1" inputmode="numeric" value="' + esc(dailyHours) + '"></label>' +
    '<label class="field"><span class="field-label">分钟 <span class="hint">合计 5–480 分钟</span></span><input class="input" id="plan-daily-minutes" type="number" min="0" max="59" step="1" inputmode="numeric" value="' + esc(dailyMinutes) + '"></label></div>' +
    '<div class="choice-row" aria-label="每日时长快捷选项">' + [30, 60, 120].map(m => '<button type="button" class="choice" data-daily-duration="' + m + '">' + humanDuration(m) + '</button>').join('') + '</div></div>' +
    '<label class="toggle-row"><input type="checkbox" id="plan-ai-today" data-ai-today' + (aiChecked ? ' checked' : '') + '><span>今天需要完成 <span class="hint">勾选后加入今天的 AI 规划；未勾选仅保存在待办池</span></span></label>' +
    (lastAi ? '<p class="form-hint" data-ai-plan-last>上次安排：' + esc(monthDay(lastAi)) + '，' + (defaults.status === 'done' ? '已完成' : '未完成') + '</p>' : '') +
    '</div>' +
    '<div class="schedule-fields" data-schedule-fields' + (unscheduled ? ' hidden' : '') + '>' +
    '<div class="form-grid">' +
    '<label class="field"><span class="field-label" data-repeat-date-label>' + (repeatOn ? '开始日期' : '日期') + '</span><input class="input" id="plan-date" name="date" type="date" value="' + esc(defaults.date || '') + '" required></label>' +
    '<label class="field"><span class="field-label">开始时间</span><input class="input" id="plan-start" name="start" type="time" value="' + esc(defaults.start || '') + '" required></label>' +
    '</div>' +
    '<div class="choice-row" data-date-shortcuts aria-label="日期快捷选项"><button type="button" class="choice" data-date-shortcut="0">今天</button><button type="button" class="choice" data-date-shortcut="1">明天</button><button type="button" class="choice" data-date-shortcut="2">后天</button></div>' +
    '<label class="toggle-row"><input type="checkbox" id="plan-longterm" data-repeat-toggle' + (repeatOn ? ' checked' : '') + '><span>长期计划 <span class="hint">每天或每周固定重复</span></span></label>' +
    '<div class="repeat-panel" data-repeat-panel' + (repeatOn ? '' : ' hidden') + '>' +
    '<div class="field-label">重复方式</div>' +
    '<div class="choice-row" role="group" aria-label="重复方式">' +
    '<button type="button" class="choice' + (repeatMode === 'daily' ? ' selected' : '') + '" data-repeat-mode="daily" aria-pressed="' + (repeatMode === 'daily') + '">每天</button>' +
    '<button type="button" class="choice' + (repeatMode === 'weekly' ? ' selected' : '') + '" data-repeat-mode="weekly" aria-pressed="' + (repeatMode === 'weekly') + '">每周</button></div>' +
    '<div class="repeat-days" data-repeat-days' + (repeatMode === 'weekly' ? '' : ' hidden') + ' role="group" aria-label="每周重复的星期">' +
    dayOrder.map(d => '<button type="button" class="choice' + ((defaults.repeatDays || []).includes(d) ? ' selected' : '') + '" data-repeat-day="' + d + '" aria-pressed="' + ((defaults.repeatDays || []).includes(d)) + '" aria-label="周' + dayLabels[d] + '">' + dayLabels[d] + '</button>').join('') + '</div>' +
    '<label class="field"><span class="field-label">结束日期 <span class="hint">可选 · 含当天</span></span><input class="input" id="plan-repeat-end" name="repeatEndDate" type="date" value="' + esc(defaults.repeatEndDate || '') + '"></label>' +
    '<p class="repeat-summary" data-repeat-summary></p>' +
    '</div>' +
    '<label class="field"><span class="field-label">时长 <span class="hint">5–480 分钟</span></span><input class="input" id="plan-duration" name="durationMin" type="number" min="5" max="480" step="5" value="' + esc(defaults.durationMin ?? '') + '" required inputmode="numeric"></label>' +
    '<div class="choice-row" data-duration-shortcuts aria-label="时长快捷选项">' + durationOptions.map(m => '<button type="button" class="choice' + (m === defaults.durationMin ? ' selected' : '') + '" data-duration="' + m + '">' + humanDuration(m) + '</button>').join('') + '</div>' +
    '</div>' +
    '<label class="field"><span class="field-label">备注 <span class="hint">可选</span></span><textarea class="textarea" id="plan-note" name="note" maxlength="1000" placeholder="补充一点上下文，AI 决策时会读。">' + esc(defaults.note || '') + '</textarea></label>' +
    '<div class="field"><span class="field-label">优先级</span><div class="priority-group">' +
    [['high', '高', 'crit'], ['medium', '中', 'warn'], ['low', '低', 'neutral']].map(([v, label, tone]) =>
      '<label><input type="radio" name="priority" value="' + v + '"' + (defaults.priority === v ? ' checked' : '') + '><span class="dot ' + (tone === 'crit' ? 'high' : tone === 'warn' ? 'medium' : 'low') + '"></span>' + label + '</label>'
    ).join('') + '</div></div>' +
    '<p class="form-hint plan-form-summary" data-plan-summary aria-live="polite"></p>' +
    '<div class="conflict-hint" id="plan-conflict"></div>' +
    '</form>';
  const footer = (sheetMode === 'edit' ? '<button type="button" class="btn btn-danger" data-action="delete-plan" data-id="' + esc(plan.id) + '">删除</button>' : '') +
    '<button type="submit" form="plan-form" class="btn btn-primary">' + (sheetMode === 'edit' ? '保存修改' : '记下计划') + '</button>';
  return sheet({ title, sub: sheetMode === 'edit' ? 'PLAN / 编辑' : 'PLAN / 新记录', body, footer });
}

export function planConflictMessage(values, state, now) {
  const timetable = getActiveTimetable(state);
  const found = findManualPlanConflicts(values, state.plans, timetable);
  if (found.status !== 'conflict' || !found.conflicts.length) return '';
  const conflict = found.conflicts[0];
  return conflict.kind === 'course'
    ? '这段时间和课程「' + conflict.title + '」重叠。可以保存，但最好确认一下。'
    : '这段时间和「' + conflict.title + '」重叠。可以保存，但最好确认一下。';
}
