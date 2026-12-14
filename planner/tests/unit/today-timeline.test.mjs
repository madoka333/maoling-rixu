import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyState, startMs } from '../../web/src/index.js';
import { renderToday, renderTodayTimeline } from '../../web/src/screens/today.js';

const date = '2026-10-28';
const plan = (i, extra = {}) => ({ id: 'pl_' + i, title: '计划 ' + i, note: '', date,
  start: String(Math.floor(i / 60)).padStart(2, '0') + ':' + String(i % 60).padStart(2, '0'),
  durationMin: 5, status: 'todo', priority: 'medium', repeat: 'none', ...extra });
const context = (plans, hour = 12, minute = 0, limit = 50) => ({
  state: { ...emptyState(), plans }, now: new Date(2026, 9, 28, hour, minute),
  ui: { listLimits: { timeline: limit } }, app: {}
});
const rowIds = html => [...html.matchAll(/class="tl-title" data-action="open-plan" data-id="([^"]+)"/g)].map(m => m[1]);

test('today timeline batches in stable timestamp order without changing stored records', () => {
  const plans = Array.from({ length: 120 }, (_, i) => plan(i)).reverse();
  plans.push(plan('tie', { start: '00:10' }));
  const before = structuredClone(plans);
  const expected = plans.slice().sort((a, b) => startMs(a) - startMs(b)).map(p => p.id);
  const html = renderTodayTimeline(context(plans));
  assert.deepEqual(rowIds(html), expected.slice(0, 50));
  assert.match(html, /已显示 50 \/ 121 项/);
  assert.match(html, /data-value="timeline"/);
  assert.deepEqual(rowIds(renderTodayTimeline(context(plans, 12, 0, 100))), expected.slice(0, 100));
  const full = renderTodayTimeline(context(plans, 12, 0, 150));
  assert.deepEqual(rowIds(full), expected);
  assert.doesNotMatch(full, /data-action="more-rows"/);
  assert.deepEqual(plans, before);
});

test('today now marker is not placed before hidden earlier plans', () => {
  const plans = Array.from({ length: 120 }, (_, i) => plan(i));
  assert.doesNotMatch(renderTodayTimeline(context(plans)), /class="now-row"/);
  const full = renderTodayTimeline(context(plans, 12, 0, 150));
  assert.equal((full.match(/class="now-row"/g) || []).length, 1);
  assert.ok(full.lastIndexOf('class="now-row"') > full.lastIndexOf('data-id="pl_119"'));
  const during = renderTodayTimeline(context(plans, 0, 10));
  const mark = during.indexOf('class="now-row"');
  assert.ok(mark > during.indexOf('data-id="pl_10"') && mark < during.indexOf('data-id="pl_11"'));
});

test('today summary and next use hidden rows and keep stable ties', () => {
  const plans = Array.from({ length: 60 }, (_, i) => plan(i, { start: i < 55 ? '08:00' : '18:00' }));
  const ctx = context(plans);
  const html = renderToday(ctx);
  assert.equal(rowIds(html).length, 50);
  assert.match(html, /今天还剩 60 件/);
  assert.match(html, /今日 5 小时/);
  assert.match(html, /class="next-title" data-action="open-plan" data-id="pl_55"/);
  assert.doesNotMatch(renderTodayTimeline(ctx), /data-id="pl_55"/);
  plans[55].status = 'done';
  assert.match(renderToday(ctx), /class="next-title" data-action="open-plan" data-id="pl_56"/);
});

test('next occurrence skips completed days and ended recurring plans', () => {
  const plans = [plan('ended', { start: '13:00', repeat: 'daily', repeatEndDate: '2026-10-27' }),
    plan('daily', { start: '09:00', repeat: 'daily', lastDoneDate: date }),
    plan('future', { date: '2026-10-30', start: '08:00' })];
  const html = renderToday(context(plans));
  assert.match(html, /class="next-title" data-action="open-plan" data-id="pl_daily"/);
  assert.match(html, /data-id="pl_daily" data-date="2026-10-29"/);
});

test('empty today prioritizes direct capture and keeps optional features secondary', () => {
  const html = renderToday(context([]));
  assert.equal((html.match(/data-action="new-plan"/g) ?? []).length, 1);
  assert.match(html, /data-action="new-memo"/);
  assert.ok(html.indexOf('new-plan') < html.indexOf('home-tools'));
  assert.doesNotMatch(html, /life-enable|home-suggestion|AI 未配置/);
});

test('today separates finished, upcoming, overdue and undated work', () => {
  const ctx = context([
    plan(1, { status: 'done' }), plan(2, { start: '07:00' }),
    plan(3, { date: '2026-10-29', start: '16:00' }),
    plan(4, { date: null, start: null, durationMin: null }),
    plan(5, { date: '2026-10-27', start: '19:00' })
  ]);
  const html = renderToday(ctx);
  assert.match(html, /今天还剩 1 件/);
  assert.match(html, /2 项已逾期/);
  assert.match(html, /待安排 · 1 项/);
  assert.match(html, /下一件事 · 明天/);
  assert.match(html, /已完成 1\/2/);
  assert.deepEqual(rowIds(html), ['pl_1', 'pl_2']);
});

test('a previous-night occurrence stays actionable separately from today until its end', () => {
  const plans = [plan('repeat', { date: '2026-10-26', start: '23:30', durationMin: 60, repeat: 'daily' })];
  const now = context(plans, 0, 10);
  const html = renderToday(now);
  assert.match(html, /正在进行 · 昨晚开始/);
  assert.deepEqual(rowIds(html), ['pl_repeat', 'pl_repeat']);
  assert.match(html, /data-id="pl_repeat" data-date="2026-10-27"/);
  assert.match(html, /data-id="pl_repeat" data-date="2026-10-28"/);
  plans[0].occurrenceDoneDates = ['2026-10-27'];
  assert.match(renderToday(now), /已完成 1\/2/);
  assert.deepEqual(rowIds(renderToday(context(plans, 0, 30))), ['pl_repeat']);
});

test('a plan that crosses midnight is neither lost nor counted twice as overdue', () => {
  const plans = [plan('late', { date: '2026-10-27', start: '23:40', durationMin: 30 })];
  assert.match(renderToday(context(plans, 0, 9)), /今天还剩 1 件/);
  const after = renderToday(context(plans, 0, 10));
  assert.match(after, /1 项已逾期/);
  assert.doesNotMatch(after, /正在进行/);
});
