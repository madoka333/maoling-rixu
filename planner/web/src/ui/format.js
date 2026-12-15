import { tr, dateLabel, language } from '../i18n/index.js';
import { startMs, endMs, localDate, validDate } from '../index.js';
import { escapeHtml } from '../core/dom.js';

export const escape = escapeHtml;
const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const pad = n => String(n).padStart(2, '0');

export function parseLocalDate(date) {
  if (!validDate(date)) return null;
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
}
export function weekday(date) {
  const d = parseLocalDate(date);
  return d ? tr(WEEK[d.getDay()]) : '';
}
export function monthDay(date) {
  const d = parseLocalDate(date);
  return d ? dateLabel(d, 'day') : date;
}
export function monthCn(date) {
  const d = parseLocalDate(date);
  return d ? dateLabel(d, 'month') : '';
}
export function dateCn(date) {
  const d = parseLocalDate(date);
  return d && language() !== 'zh-CN' ? dateLabel(d, 'weekday') : monthDay(date) + ' ' + weekday(date);
}
export function stampDate(date) {
  return date.replaceAll('-', '.');
}
export function dayNumber(date) {
  const d = parseLocalDate(date);
  return d ? String(d.getDate()).padStart(2, '0') : '--';
}
export function dateInputValue(now = new Date()) {
  return localDate(now);
}
export function humanDuration(minutes) {
  const m = Math.max(0, Math.round(Number(minutes) || 0));
  if (m < 60) return tr('{0} 分钟', m);
  const h = Math.floor(m / 60), rest = m % 60;
  return rest ? tr('{0} 小时 {1} 分', h, rest) : tr('{0} 小时', h);
}
export function humanSpan(ms) {
  const mins = Math.max(1, Math.round(Math.abs(ms) / 60000));
  if (mins < 60) return tr('{0} 分钟', mins);
  const h = Math.floor(mins / 60);
  if (h < 24) return humanDuration(mins);
  const d = Math.floor(h / 24), rh = h % 24;
  return rh ? tr('{0} 天 {1} 小时', d, rh) : tr('{0} 天', d);
}
export function planWhen(plan, now = Date.now()) {
  if (!plan || !plan.date || !plan.start || !Number.isInteger(plan.durationMin)) return '';
  try {
    const start = startMs(plan), end = endMs(plan);
    if (plan.status === 'done') return tr('已完成');
    if (now < start) return tr('还有 {0}', humanSpan(start - now));
    if (now < end) return tr('进行中');
    return tr('已过 {0}', humanSpan(end - now));
  } catch { return ''; }
}
export function planTimeLabel(plan) {
  if (!plan || !plan.start || !Number.isInteger(plan.durationMin)) return '';
  return plan.start + '–' + addMinutes(plan.start, plan.durationMin);
}
export function addMinutes(time, minutes) {
  const [h, m] = time.split(':').map(Number);
  const total = (h * 60 + m + minutes) % 1440;
  return pad(Math.floor(total / 60)) + ':' + pad(total % 60);
}
export function greeting(now) {
  const h = now.getHours();
  if (h < 6) return tr('夜深了');
  if (h < 12) return tr('早上好');
  if (h < 17) return tr('下午好');
  return tr('晚上好');
}
export function relativeDayLabel(date, now = new Date()) {
  const today = localDate(now);
  if (date === today) return tr('今天');
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  if (date === localDate(tomorrow)) return tr('明天');
  return '';
}
export function timeAgo(t, now = Date.now()) {
  const n = Math.max(0, now - t);
  if (n < 60000) return tr('刚刚');
  if (n < 3600000) return tr('{0} 分钟前', Math.floor(n / 60000));
  if (n < 86400000) return tr('{0} 小时前', Math.floor(n / 3600000));
  if (n < 604800000) return tr('{0} 天前', Math.floor(n / 86400000));
  const d = new Date(t);
  return dateLabel(d, 'day');
}
export function shortDateTime(t) {
  const d = new Date(t);
  return (d.getMonth() + 1) + '.' + d.getDate() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}
export function nowTime(t = new Date()) {
  return pad(t.getHours()) + ':' + pad(t.getMinutes());
}
export function decisionWhen(t) {
  const d = new Date(t);
  return dateLabel(d, 'day') + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}
export function priorityLabel(p) {
  return p === 'high' ? tr('高') : p === 'low' ? tr('低') : tr('中');
}
export function priorityText(p) {
  return p === 'high' ? tr('高优先') : p === 'low' ? tr('低优先') : tr('中优先');
}
export function priorityTone(p) {
  return p === 'high' ? 'crit' : p === 'low' ? 'neutral' : 'warn';
}
const REPEAT_DAY_LABELS = ['日', '一', '二', '三', '四', '五', '六'];
const REPEAT_DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
export function repeatLabel(plan) {
  const repeat = plan?.repeat ?? 'none';
  if (repeat === 'daily') return tr('每天');
  if (repeat !== 'weekly') return '';
  const days = REPEAT_DAY_ORDER.filter(d => (plan.repeatDays || []).includes(d));
  if (days.length === 7) return tr('每天');
  return tr('每周{0}', days.map(d => tr(REPEAT_DAY_LABELS[d])).join(['zh-CN', 'ja'].includes(language()) ? '、' : ', '));
}
export function repeatRange(plan) {
  if (!plan || (plan.repeat ?? 'none') === 'none') return '';
  return plan.repeatEndDate ? monthDay(plan.date) + '—' + monthDay(plan.repeatEndDate) : tr('从 {0} 开始', monthDay(plan.date));
}
