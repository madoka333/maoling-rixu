import { tr } from '../i18n/index.js';
import { objectiveSummary } from './objectives.js';
import { lifeSummary } from './life.js';
import { importantDayCountdown } from '../domain/important-days.js';
import { isDailyGoalPlanned } from '../domain/plan-goals.js';
import { localDate, startMs, endMs, occursOn, isDoneOn, isScheduled, nextOccurrence, addDays, coursesForDate, selectAiContextPlans, isTimetableEnabled } from '../index.js';
import { icon } from '../ui/icons.js';
import { panel, btn, esc } from '../ui/components.js';
import { renderCourseBlock } from './courses.js';
import { listLimit, moreRows } from '../ui/list-window.js';
import {
  humanDuration, planWhen, planTimeLabel, priorityText, dateCn,
  relativeDayLabel, nowTime, shortDateTime, timeAgo, repeatLabel
} from '../ui/format.js';

function recurringNext(p, now) {
  let from = addDays(localDate(now), -1);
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

// A plan can still be active after midnight. Keep its original occurrence
// date for completion, even when today's repeat is visible in the same list.
function todayPlansFor(plans, now) {
  const today = localDate(now);
  const yesterday = addDays(today, -1);
  const entries = [];
  for (const plan of plans) {
    if (!isScheduled(plan)) continue;
    for (const date of [yesterday, today]) {
      if (!occursOn(plan, date)) continue;
      const p = date === plan.date ? plan : { ...plan, date };
      if (date === yesterday && endMs(p) <= +now) continue;
      entries.push({ p, start: startMs(p) });
    }
  }
  return entries.sort((a, b) => a.start - b.start).map(({ p }) => p);
}

function timelineRows(plans, nowTimeValue, limit) {
  const rows = [];
  let inserted = false;
  const today = localDate(nowTimeValue);
  const visible = plans.slice(0, limit);
  for (const p of visible) {
    const start = startMs(p);
    if (!inserted && start > +nowTimeValue) {
      rows.push('<div class="now-row"><span class="line"></span><span class="label">' + tr('现在') + ' ' + nowTime(nowTimeValue) + '</span><span class="line"></span></div>');
      inserted = true;
    }
    const done = isDoneOn(p, p.date);
    const active = start <= +nowTimeValue && start + p.durationMin * 60000 > +nowTimeValue && !done;
    const when = done ? tr('已完成') : planWhen(p, +nowTimeValue);
    rows.push(
      '<div class="tl-row' + (active ? ' active' : '') + (done ? ' done' : '') + '">' +
      '<div class="tl-time">' + (p.date < today ? tr('昨晚') + '<br>' : '') + esc(p.start) + '</div>' +
      '<div class="tl-rail"><span class="tl-dot"></span></div>' +
      '<div class="tl-main"><div class="tl-title-row">' +
      '<button type="button" class="tl-title" data-action="open-plan" data-id="' + esc(p.id) + '">' + esc(p.title) + '</button>' +
      '<button type="button" class="tl-check' + (done ? ' done' : '') + '" data-action="toggle-plan" data-id="' + esc(p.id) +
      '" data-date="' + esc(p.date) + '" aria-label="' + (done ? tr('恢复') + ' ' : tr('完成') + ' ') + esc(p.title) + '，' + esc(p.date) + '">' +
      (done ? icon('check', 15) : '') + '</button></div>' +
      '<div class="tl-meta"><span>' + humanDuration(p.durationMin) + '</span>' +
      ((p.repeat ?? 'none') !== 'none' ? '<span class="chip repeat-chip">' + esc(repeatLabel(p)) + '</span>' : '') +
      '<span class="tl-priority"><span class="dot ' + p.priority + '"></span>' + priorityText(p.priority) + '</span>' +
      (when ? '<span>' + when + '</span>' : '') +
      '</div></div></div>'
    );
  }
  // Do not place "now" before hidden rows that still precede the current time.
  if (!inserted && visible.length === plans.length && plans.length) {
    rows.push('<div class="now-row"><span class="line"></span><span class="label">' + tr('现在') + ' ' + nowTime(nowTimeValue) + '</span><span class="line"></span></div>');
  }
  return rows.join('');
}

export function renderTodayTimeline(ctx, plans = todayPlansFor(ctx.state.plans, ctx.now)) {
  if (!plans.length) {
    return '<div class="tl-empty"><span class="tl-empty-icon">' + icon('calendar', 22) + '</span>' +
      '<div class="empty-title">' + tr('今天没有计划安排') + '</div>' +
      '<p>' + tr('先写下今天想做的一件事。') + '</p>' +
      btn(tr('写一个计划'), { action: 'new-plan', size: 'sm', iconName: 'plus' }) + '</div>';
  }
  const limit = listLimit(ctx.ui, 'timeline');
  return '<div class="timeline">' + timelineRows(plans, ctx.now, limit) + '</div>' +
    (plans.length > limit ? '<p class="plans-hint" data-timeline-count>' + tr('已显示') + ' ' + limit + ' / ' + plans.length + ' ' + tr('项，按时间先后排列。') + '</p>' : '') +
    moreRows(plans.length, limit, 'timeline');
}

function nextCard(next, now, finished) {
  if (!next) {
    return '<section class="next-card next-empty">' +
      '<div class="next-label">' + (finished ? tr('已完成今日安排') : tr('下一件事')) + '</div>' +
      '<h2>' + (finished ? tr('留点时间给自己') : tr('想先做点什么？')) + '</h2>' +
      '<div class="home-start">' +
        btn(tr('新建计划'), { action: 'new-plan', variant: 'primary', iconName: 'plus' }) +
        btn(tr('写备忘'), { action: 'new-memo', iconName: 'edit' }) +
      '</div></section>';
  }
  const when = planWhen(next, +now);
  const day = relativeDayLabel(next.date, now) || dateCn(next.date);
  const ongoing = startMs(next) <= +now;
  const label = ongoing ? (next.date < localDate(now) ? tr('正在进行 · 昨晚开始') : tr('正在进行')) : tr('下一件事 ·') + ' ' + day;
  const repeat = (next.repeat ?? 'none') !== 'none' ? repeatLabel(next) : '';
  return '<section class="next-card" aria-label="' + esc(label) + '"><div class="next-inner">' +
    '<div class="next-main"><div class="next-label">' + icon(ongoing ? 'clock' : 'calendar', 16) + esc(label) + '</div>' +
    '<button type="button" class="next-title" data-action="open-plan" data-id="' + esc(next.id) + '">' + esc(next.title) + '</button>' +
    '<div class="next-meta"><span class="mono">' + planTimeLabel(next) + '</span>' +
    '<span>' + humanDuration(next.durationMin) + '</span>' +
    (when ? '<span>' + when + '</span>' : '') +
    (repeat ? '<span>' + esc(repeat) + '</span>' : '') + '</div>' +
    (next.note ? '<div class="plan-note">' + esc(next.note) + '</div>' : '') +
    '</div><button type="button" class="complete-btn" data-action="toggle-plan" data-id="' + esc(next.id) +
    '" data-date="' + esc(next.date) + '" aria-label="' + tr('完成') + ' ' + esc(next.title) + '，' + esc(next.date) +
    '"><span class="complete-mark">' + icon('check', 22) + '</span></button></div></section>';
}

function upcomingDays(state, now) {
  const dates = state.importantDays
    .map(day => ({ day, countdown: importantDayCountdown(day, now) }))
    .sort((a, b) => Math.abs(a.countdown.days ?? Infinity) - Math.abs(b.countdown.days ?? Infinity)).slice(0, 2);
  if (!dates.length) return '';
  return '<a class="home-dates" href="#/important-days"><span class="home-detail-label">' + tr('重要日') + '</span>' +
    dates.map(({ day, countdown }) => '<span>' + esc(day.title + ' · ' + countdown.label) + '</span>').join('') + '</a>';
}

function notesPanel(memos, now) {
  const pinned = memos.filter(m => m.pinned).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 3);
  if (!pinned.length) return '';
  return panel({ title: tr('置顶备忘'), action: '<a class="panel-link" href="#/memos">' + tr('查看全部') + '</a>',
    body: '<div class="pinned-memos">' + pinned.map(m =>
      '<button type="button" class="pinned-memo" data-action="open-memo" data-id="' + esc(m.id) + '">' +
      '<span class="pin">' + icon('pin', 15) + '</span><p>' + esc(m.body) + '</p><time>' + timeAgo(m.updatedAt, +now) + '</time></button>'
    ).join('') + '</div>' });
}

function dailySuggestion({ state, app, now }) {
  const decision = latestDecisionForToday(state.decisions, now);
  const configured = Boolean(state.settings.apiBaseUrl && state.settings.model);
  if (!decision && (!configured || !selectAiContextPlans(state.plans, now).stats.todoCount)) return '';
  const prompt = !decision ? tr('核对要发送的内容，查看安排建议。')
    : decision.appliedAt ? tr('已应用时间建议') : app.decisions.isStale(decision) ? tr('计划已变化，请重新检查') : tr('查看完整建议');
  return '<a class="home-suggestion" href="#/ai"><span class="home-detail-label">' + icon('ai', 16) + ' ' + tr('AI 建议') + '</span>' +
    (decision ? '<strong>' + esc(decision.result.verdict) + '</strong><time>' + shortDateTime(decision.createdAt) + '</time>' : '') +
    '<span>' + prompt + ' ' + icon('right', 14) + '</span></a>';
}

function shortcuts() {
  const links = [['goals', tr('目标'), 'plans'], ['steps', tr('小步'), 'spark'],
    ['routines', tr('日常'), 'check'], ['ledger', tr('记账'), 'inbox']];
  return '<nav class="home-tools" aria-label="' + tr('常用工具') + '">' + links.map(([key, title, glyph]) =>
    '<a href="#/' + key + '">' + icon(glyph, 18) + '<span>' + title + '</span></a>').join('') +
    '</nav>';
}

export function renderToday(ctx) {
  const { state, now } = ctx;
  const today = localDate(now);
  const plans = todayPlansFor(state.plans, now);
  const pending = plans.filter(p => !isDoneOn(p, p.date));
  const minutes = pending.reduce((sum, p) => sum + p.durationMin, 0);
  const next = nextPlan(state.plans, now);
  const completed = plans.length - pending.length;
  const backlog = state.plans.filter(p => p.status === 'todo' && !isScheduled(p) && !isDoneOn(p, today));
  const included = backlog.filter(p => p.dailyMin != null ? !isDailyGoalPlanned(p, today, state.plans) : p.aiPlanningDate === today).length;
  const overdue = pending.filter(p => endMs(p) <= +now).length;
  const earlier = state.plans.filter(p => p.status === 'todo' && (p.repeat ?? 'none') === 'none' && isScheduled(p) && p.date < today && endMs(p) <= +now).length;
  const count = isTimetableEnabled(state) && state.term
    ? coursesForDate(state.courses || [], today, state.term, state.courseSchedule).length : 0;
  const headline = pending.length ? tr('今天还剩 {0} 件', pending.length) : completed ? tr('今天的计划都完成了')
    : count ? tr('今天有 {0} 节课', count) : tr('今天还没有安排');
  const details = [];
  if (minutes) details.push(tr('今日') + ' ' + humanDuration(minutes));
  if (count && plans.length) details.push(count + ' ' + tr('节课'));
  const header = '<header class="home-head"><div><div class="home-date">' + esc(dateCn(today)) + '</div>' +
    '<h1>' + headline + '</h1></div><div class="home-clock"><time class="now-clock">' + nowTime(now) + '</time>' +
    (details.length ? '<span>' + esc(details.join(' · ')) + '</span>' : '') + '</div></header>';
  const inbox = (backlog.length ? '<a class="unscheduled-strip" href="#/plans"><span>' + tr('待安排 · {0} 项', backlog.length) +
    (included ? ' ' + tr('· 今日 AI {0} 项', included) : '') + '</span><span>' + tr('去安排') + ' ' + icon('right', 14) + '</span></a>' : '') +
    (earlier + overdue ? '<a class="home-late" href="#/plans">' + icon('clock', 16) + tr('{0} 项已逾期，查看计划', earlier + overdue) + icon('right', 14) + '</a>' : '');
  const timeline = plans.length ? panel({ title: tr('今日安排'), className: 'home-timeline', sub: completed ? tr('已完成 {0}/{1}', completed, plans.length) : '',
    action: '<a class="panel-link" href="#/plans">' + tr('全部计划') + ' ' + icon('right', 13) + '</a>',
    body: '<div id="today-timeline">' + renderTodayTimeline(ctx, plans) + '</div>' }) : '';
  const side = notesPanel(state.memos, now) + upcomingDays(state, now) + objectiveSummary(state) +
    (state.life.enabled ? lifeSummary(state, now) : '') + dailySuggestion(ctx);
  return '<div class="page-enter home-page">' + header +
    '<div class="home-agenda">' + nextCard(next, now, completed > 0 && !pending.length) +
    (isTimetableEnabled(state) ? renderCourseBlock(ctx) : '') + inbox + timeline + '</div>' +
    '<aside class="home-extras" aria-label="' + tr('今日补充') + '">' + shortcuts() + side + '</aside></div>';
}
