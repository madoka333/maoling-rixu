import { isDailyGoalPlanned } from '../domain/plan-goals.js';
import { localDate, startMs, endMs, occursOn, isDoneOn, isSeriesActive, isScheduled, nextOccurrence, addDays, coursesForDate, selectAiContextPlans, isTimetableEnabled } from '../index.js';
import { icon } from '../ui/icons.js';
import { pageHead, panel, empty, btn, chip, esc } from '../ui/components.js';
import { renderCourseBlock } from './courses.js';
import { listLimit, moreRows } from '../ui/list-window.js';
import {
  greeting, humanDuration, planWhen, priorityLabel, priorityTone, dateCn,
  monthDay, weekday, relativeDayLabel, nowTime, shortDateTime, timeAgo, repeatLabel
} from '../ui/format.js';

function recurringNext(p, now) {
  let from = localDate(now);
  for (let guard = 0; guard < 400; guard++) {
    const date = nextOccurrence(p, from);
    if (!date) return null;
    const occurrence = { ...p, date };
    if (isDoneOn(p, date) || endMs(occurrence) <= +now) {
      from = addDays(date, 1);
      continue;
    }
    return occurrence;
  }
  return null;
}

function nextPlan(plans, now) {
  let next = null;
  let nextStart = Infinity;
  for (const p of plans) {
    if (p.status !== 'todo' || !isScheduled(p)) continue;
    const candidate = (p.repeat ?? 'none') !== 'none' ? recurringNext(p, now) : p;
    if (!candidate) continue;
    const start = startMs(candidate);
    if (start + candidate.durationMin * 60000 <= +now) continue;
    if (start < nextStart) { next = candidate; nextStart = start; }
  }
  return next;
}

function latestDecisionForToday(decisions, now) {
  const today = localDate(now);
  return decisions.find(d => localDate(new Date(d.createdAt)) === today) || null;
}

function todayPlansFor(plans, today) {
  return plans.filter(p => isScheduled(p) && ((p.repeat ?? 'none') !== 'none' ? occursOn(p, today) : p.date === today))
    .map(p => (p.repeat ?? 'none') !== 'none' ? { ...p, date: today } : p)
    .map(p => ({ p, start: startMs(p) }))
    .sort((a, b) => a.start - b.start)
    .map(({ p }) => p);
}

function timelineRows(plans, nowTimeValue, limit) {
  const rows = [];
  let inserted = false;
  const today = localDate(nowTimeValue);
  const visible = plans.slice(0, limit);
  for (const p of visible) {
    const start = startMs(p);
    if (!inserted && start > +nowTimeValue) {
      rows.push('<div class="now-row"><span class="line"></span><span class="label">现在 ' + nowTime(nowTimeValue) + '</span><span class="line"></span></div>');
      inserted = true;
    }
    const done = isDoneOn(p, today);
    const active = start <= +nowTimeValue && start + p.durationMin * 60000 > +nowTimeValue && !done;
    const when = planWhen(p, +nowTimeValue);
    rows.push(
      '<div class="tl-row' + (active ? ' active' : '') + (done ? ' done' : '') + '">' +
      '<div class="tl-time">' + esc(p.start) + '</div>' +
      '<div class="tl-rail"><span class="tl-dot"></span></div>' +
      '<div class="tl-main"><div class="tl-title-row">' +
      '<button type="button" class="tl-title" data-action="open-plan" data-id="' + esc(p.id) + '">' + esc(p.title) + '</button>' +
      '<button type="button" class="tl-check' + (done ? ' done' : '') + '" data-action="toggle-plan" data-id="' + esc(p.id) + '" aria-label="' + (done ? '标记未完成' : '标记完成') + '">' +
      (done ? icon('check', 15) : '') + '</button></div>' +
      '<div class="tl-meta"><span>' + humanDuration(p.durationMin) + '</span>' +
      ((p.repeat ?? 'none') !== 'none' ? '<span class="chip repeat-chip">' + esc(repeatLabel(p)) + '</span>' : '') +
      '<span class="dot ' + p.priority + '"></span><span>' + priorityLabel(p.priority) + '优先</span>' +
      (when ? '<span>' + when + '</span>' : '') +
      '</div></div></div>'
    );
  }
  // Do not place "now" before hidden rows that still precede the current time.
  if (!inserted && visible.length === plans.length && plans.length) {
    rows.push('<div class="now-row"><span class="line"></span><span class="label">现在 ' + nowTime(nowTimeValue) + '</span><span class="line"></span></div>');
  }
  return rows.join('');
}

export function renderTodayTimeline(ctx, plans = todayPlansFor(ctx.state.plans, localDate(ctx.now))) {
  if (!plans.length) {
    return '<div class="tl-empty"><span class="tl-empty-icon">' + icon('calendar', 22) + '</span>' +
      '<div class="empty-title">今天没有计划安排</div>' +
      '<p>空白不是问题。写下一件今天必须发生的事，再从那里开始。</p>' +
      btn('写一个计划', { action: 'new-plan', size: 'sm', iconName: 'plus' }) + '</div>';
  }
  const limit = listLimit(ctx.ui, 'timeline');
  return '<div class="timeline">' + timelineRows(plans, ctx.now, limit) + '</div>' +
    (plans.length > limit ? '<p class="plans-hint" data-timeline-count>已显示 ' + limit + ' / ' + plans.length + ' 项，按时间先后排列。</p>' : '') +
    moreRows(plans.length, limit, 'timeline');
}

export function renderToday(ctx) {
  const { state, ui, now, app } = ctx;
  const today = localDate(now);
  const todayPlans = todayPlansFor(state.plans, today);
  const openPlans = state.plans.filter(p => p.status === 'todo'
    && ((p.repeat ?? 'none') === 'none' || isSeriesActive(p, today)));
  const unscheduledActive = state.plans.filter(p => p.status === 'todo' && !isScheduled(p) && !isDoneOn(p, today));
  const aiScope = selectAiContextPlans(state.plans, now);
  const aiTodo = aiScope.plans.filter(p => p.status === 'todo');
  const unscheduledTodayAi = unscheduledActive.filter(p => p.dailyMin != null ? !isDailyGoalPlanned(p, today, state.plans) : p.aiPlanningDate === today).length;
  const openToday = todayPlans.filter(p => !isDoneOn(p, today));
  const totalMin = openToday.reduce((sum, p) => sum + p.durationMin, 0);
  const next = nextPlan(state.plans, now);
  const decision = latestDecisionForToday(state.decisions, now);
  const pinned = state.memos.filter(m => m.pinned).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 2);
  const configured = Boolean(state.settings.apiBaseUrl && state.settings.model);
  const timetableOn = isTimetableEnabled(state);
  const todayCourseCount = timetableOn && state.term
    ? coursesForDate(state.courses || [], today, state.term, state.courseSchedule).length : 0;
  const courseBlock = timetableOn ? renderCourseBlock(ctx) : '';

  const headlineMain = greeting(now) + '。';
  let headlineSub;
  if (!openPlans.length && !todayPlans.length) headlineSub = todayCourseCount ? '今天按课表走。' : '今天还没有安排。';
  else if (!openPlans.length) headlineSub = '今天都做完了。';
  else if (openToday.length) headlineSub = '今天还剩 ' + openToday.length + ' 件。';
  else if (next) headlineSub = '下一件在' + (relativeDayLabel(next.date, now) || dateCn(next.date)) + '。';
  else if (unscheduledActive.length) headlineSub = '还有 ' + unscheduledActive.length + ' 项待安排' +
    (unscheduledTodayAi ? '，今日 AI 纳入 ' + unscheduledTodayAi + ' 项' : '') + '。';
  else headlineSub = '今天的事已经收尾。';

  const ledeBits = [];
  ledeBits.push(openPlans.length + ' 项待办');
  if (todayCourseCount) ledeBits.push('今日 ' + todayCourseCount + ' 节课');
  if (openToday.length) ledeBits.push('今日 ' + humanDuration(totalMin));
  if (pinned.length) ledeBits.push(pinned.length + ' 条置顶');
  const overdue = state.plans.filter(p => p.status === 'todo' && isScheduled(p) && endMs(p) < +now).length;
  const nowMeta = [openToday.length ? openToday.length + ' 件待办' : '没有待办', totalMin ? humanDuration(totalMin) : ''].filter(Boolean).join(' · ');
  const nowHtml = '<section class="today-now" aria-label="现在 ' + nowTime(now) + '">' +
    '<div class="now-clock-wrap"><span class="now-clock">' + nowTime(now) + '</span>' +
    '<span class="now-caption"><i class="now-pulse" aria-hidden="true"></i>NOW / 现在</span></div>' +
    '<div class="now-side"><div class="now-facts"><b>' + esc(nowMeta) + '</b>' +
    (overdue ? '<span class="now-risk">' + overdue + ' 项逾期</span>' : '') + '</div></div>' +
    '</section>';

  let nextHtml;
  if (next) {
    const when = planWhen(next, +now);
    const relDay = relativeDayLabel(next.date, now);
    nextHtml = '<section class="next-card"><div class="next-inner">' +
      '<div class="next-time"><b>' + esc(next.start) + '</b><span>' + humanDuration(next.durationMin) + '</span></div>' +
      '<div class="next-main"><div class="next-label">NEXT / 下一件' + (relDay ? ' · ' + relDay : '') + '</div>' +
      '<button type="button" class="next-title" data-action="open-plan" data-id="' + esc(next.id) + '">' + esc(next.title) + '</button>' +
      '<div class="next-meta"><span class="mono">' + planTimeLabelSafe(next) + '</span>' +
      ((next.repeat ?? 'none') !== 'none' ? '<span class="chip repeat-chip">' + esc(repeatLabel(next)) + '</span>' : '') +
      (when ? '<span>' + when + '</span>' : '') +
      '<span class="tag-row"><span class="dot ' + next.priority + '"></span>' + priorityLabel(next.priority) + '优先</span></div>' +
      (next.note ? '<div class="plan-note">' + esc(next.note) + '</div>' : '') +
      '</div><div class="next-side"><button type="button" class="complete-btn' + (next.status === 'done' ? ' done' : '') + '" data-action="toggle-plan" data-id="' + esc(next.id) + '" data-date="' + esc(next.date) + '" aria-label="完成 ' + esc(next.date) + ' 的计划"><span class="complete-mark">' + icon('check', 18) + '</span></button></div>' +
      '</div></section>';
  } else {
    nextHtml = '<section class="next-card next-empty"><div class="next-label">NEXT / 下一件</div>' +
      '<div class="row" style="margin-top:4px"><div class="next-title" style="font-size:16px">没有排到未来的计划</div></div>' +
      '<p class="muted small" style="margin-top:3px">给下一件事留一段时间，也可以只记下标题。</p>' +
      '<div style="margin-top:10px">' + btn('写一个计划', { action: 'new-plan', variant: 'primary', iconName: 'plus' }) + '</div></section>';
  }

  let aiHtml;
  if (decision) {
    const fresh = !app.decisions.isStale(decision);
    aiHtml = '<a class="ai-strip" href="#/ai"><div class="ai-strip-head"><span>' + icon('ai', 14) + '</span><span>AI 裁决</span><span class="spacer"></span><time>' + shortDateTime(decision.createdAt) + '</time></div>' +
      '<div class="ai-strip-body"><div class="verdict">' + esc(decision.result.verdict) + '</div>' +
      '<div class="ai-strip-foot">' + (decision.appliedAt ? '已应用时间建议' : fresh ? '查看完整裁决' : '计划已变，建议重新裁决') + ' ' + icon('right', 14) + '</div></div></a>';
  } else if (!configured) {
    aiHtml = '<a class="ai-strip dashed" href="#/ai"><div class="ai-strip-head"><span>' + icon('ai', 14) + '</span><span>AI 裁决</span></div>' +
      '<div class="ai-strip-body"><div class="prompt">先接通一个 AI 服务，再让猫铃日序替你决定今晚先做什么。</div>' +
      '<div class="ai-strip-foot">去配置 ' + icon('right', 14) + '</div></div></a>';
  } else if (!aiTodo.length) {
    aiHtml = openPlans.length
      ? '<a class="ai-strip dashed" href="#/plans"><div class="ai-strip-head"><span>' + icon('ai', 14) + '</span><span>AI 裁决</span></div>' +
        '<div class="ai-strip-body"><div class="prompt">有 ' + openPlans.length + ' 项待办，但还没有无规划计划被纳入今天。</div>' +
        '<div class="ai-strip-foot">去勾选「今天需要完成」 ' + icon('right', 14) + '</div></div></a>'
      : '';
  } else {
    aiHtml = '<a class="ai-strip dashed" href="#/ai"><div class="ai-strip-head"><span>' + icon('ai', 14) + '</span><span>AI 裁决</span></div>' +
      '<div class="ai-strip-body"><div class="prompt">让 AI 读完本次纳入的 ' + aiTodo.length + ' 项待办，决定先做什么、哪件可以放下。</div>' +
      '<div class="ai-strip-foot">生成今日裁决 ' + icon('right', 14) + '</div></div></a>';
  }

  let unscheduledHtml = '';
  if (unscheduledActive.length) {
    unscheduledHtml = '<a class="unscheduled-strip" href="#/plans"><span class="mono">BACKLOG</span>' +
      '<span>无规划 · ' + unscheduledActive.length + ' 项' +
      (unscheduledTodayAi ? ' · 今日 AI ' + unscheduledTodayAi : '') + '</span><span>去安排 ' + icon('right', 13) + '</span></a>';
  }

  let pinnedHtml = '';
  if (pinned.length) {
    pinnedHtml = '<section class="section"><div class="section-head"><h2>置顶备忘</h2><span class="sub">PINNED</span><div class="section-action"><a href="#/memos">全部</a></div></div>' +
      '<div class="pinned-memos">' + pinned.map(m =>
        '<button type="button" class="pinned-memo" data-action="open-memo" data-id="' + esc(m.id) + '">' +
        '<span class="pin">' + icon('pin', 14) + '</span><p>' + esc(m.body) + '</p><time>' + timeAgo(m.updatedAt, +now) + '</time></button>'
      ).join('') + '</div></section>';
  }

  return '<div class="page-enter">' +
    pageHead({
      eyebrow: dateCn(today).toUpperCase() + ' / TODAY',
      titleHtml: esc(headlineMain) + '<br>' + esc(headlineSub),
      lede: ledeBits.join(' · '),
      date: now,
      className: 'today-head'
    }) + nowHtml +
    courseBlock + nextHtml + aiHtml + unscheduledHtml + pinnedHtml +
    '<section class="section">' + panel({
      title: '今天的时间线', sub: openToday.length ? openToday.length + ' 项待办' : 'TODAY',
      action: '<a class="panel-link" href="#/plans">全部计划 ' + icon('right', 13) + '</a>',
      body: '<div id="today-timeline">' + renderTodayTimeline(ctx, todayPlans) + '</div>'
    }) + '</section>' +
    '</div>';
}

function planTimeLabelSafe(plan) {
  return plan.start + '–' + addMinutesSafe(plan.start, plan.durationMin);
}
function addMinutesSafe(time, minutes) {
  const [h, m] = time.split(':').map(Number);
  const total = (h * 60 + m + minutes) % 1440;
  return String(Math.floor(total / 60)).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0');
}
