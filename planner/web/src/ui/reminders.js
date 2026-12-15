import { tr } from '../i18n/index.js';
import { addDays, localDate, occursOn, isDoneOn, isScheduled, startMs, validDate } from '../core/date.js';
import { assert } from '../core/errors.js';
import { planFields } from '../domain/validation.js';
import { btn, esc } from './components.js';

export const REMINDER_STORAGE_KEY = 'maolingrixu.plan-reminders.seen.v1';
export const REMINDER_SEEN_LIMIT = 512;
export const NATIVE_REMINDER_LIMIT = 256;
const MAX_LEAD_MIN = 1440;
function timing(now, leadMin) {
  const ms = +new Date(now);
  assert(Number.isFinite(ms) && validDate(localDate(new Date(ms))), tr('提醒时间无效'));
  assert(Number.isInteger(leadMin) && leadMin >= 0 && leadMin <= MAX_LEAD_MIN, tr('提前提醒应为 0–1440 分钟整数'));
  return ms;
}
function validPlans(plans) {
  assert(Array.isArray(plans), tr('提醒计划列表无效'));
  return plans.flatMap(plan => {
    try {
      if (!plan || typeof plan.id !== 'string' || !/^pl_[A-Za-z0-9_-]{1,96}$/.test(plan.id)
        || plan.status !== 'todo' || !isScheduled(plan)) return [];
      return [{ ...planFields(plan), id: plan.id }];
    } catch { return []; } // 一条损坏的导入计划不能阻断其他有效提醒。
  });
}
function occurrences(plans, now, leadMin, until) {
  const result = new Map(), first = localDate(new Date(now)), last = localDate(new Date(until));
  for (let date = first; date <= last; date = addDays(date, 1)) {
    for (const plan of plans) {
      if (!occursOn(plan, date) || isDoneOn(plan, date)) continue;
      const startAt = startMs({ ...plan, date }), triggerAt = startAt - leadMin * 60000;
      if (startAt < now || startAt > until) continue;
      const key = `${plan.id}/${date}/${plan.start}`;
      result.set(key, { key, id: plan.id, title: plan.title, date, start: plan.start, startAt, triggerAt });
    }
    if (date === last) break;
  }
  return [...result.values()].sort((a, b) => a.startAt - b.startAt || a.key.localeCompare(b.key));
}

/** 返回 [开始前 leadMin 分钟, 开始时刻] 内的候选提醒；跨轮询去重由控制器负责。 */
export function duePlanReminders(plans, now = new Date(), leadMin = 5) {
  const ms = timing(now, leadMin);
  // 给前台轮询留 60 秒补发窗口，避免 0 分钟提前时必须命中整分钟毫秒。
  return occurrences(validPlans(plans), ms - 60000, leadMin, ms + leadMin * 60000)
    .filter(reminder => reminder.triggerAt <= ms);
}

/** 最小化原生桥数据，不传整个应用状态；最多展开 30 个本地日历日。
 * 每次计划变更、启动或恢复前台时，都应重新同步完整快照。
 */
export function buildNativePlanReminders(plans, now = new Date(), leadMin = 5, horizonDays = 30) {
  const ms = timing(now, leadMin);
  assert(Number.isInteger(horizonDays) && horizonDays >= 1 && horizonDays <= 30, tr('原生提醒范围应为 1–30 天'));
  const end = addDays(localDate(new Date(ms)), horizonDays);
  const [y, m, d] = end.split('-').map(Number);
  const reminders = occurrences(validPlans(plans), ms, leadMin, +new Date(y, m - 1, d) - 1);
  assert(reminders.length <= NATIVE_REMINDER_LIMIT, tr('原生提醒超过 256 条，请缩短同步天数'));
  return { version: 1, reminders };
}

/** 不自动申请权限或启动后台轮询；主线程在前台定时器或恢复时调用 check。
 * onReminder(reminder) 可以返回 Promise，仅成功完成的回调会记入已提醒列表。
 * 原生方法同步返回 JSON 状态，异步权限结果通过 window 事件通知：
 * CustomEvent('maolingrixu:reminder-permission', {detail:{granted,enabled}})。
 */
export function createPlanReminderController({ onReminder, storage = () => globalThis.localStorage,
  isForeground = () => globalThis.document?.visibilityState === 'visible', native = () => globalThis.RixuNative } = {}) {
  assert(typeof onReminder === 'function', tr('需要提供前台提醒回调'));
  const seen = new Map(), pending = new Set();
  try {
    const rows = JSON.parse(storage()?.getItem(REMINDER_STORAGE_KEY) ?? '[]');
    if (Array.isArray(rows)) for (const row of rows.slice(-REMINDER_SEEN_LIMIT)) {
      if (Array.isArray(row) && typeof row[0] === 'string' && /^pl_[A-Za-z0-9_-]{1,96}\/\d{4}-\d{2}-\d{2}\/(?:[01]\d|2[0-3]):[0-5]\d$/.test(row[0])
        && Number.isSafeInteger(row[1]) && row[1] >= 0) seen.set(row[0], row[1]);
    }
  } catch { /* 隐私模式或提醒缓存损坏时，使用有容量上限的内存缓存。 */ }
  const mark = reminder => {
    seen.set(reminder.key, reminder.startAt);
    while (seen.size > REMINDER_SEEN_LIMIT) seen.delete(seen.keys().next().value);
    try { storage()?.setItem(REMINDER_STORAGE_KEY, JSON.stringify([...seen])); } catch { /* 内存仍会去重。 */ }
  };
  return {
    async check(plans, now = new Date(), leadMin = 5) {
      if (!isForeground()) return [];
      const delivered = [], nativeSeen = new Set();
      // 返回前台时，系统已经展示的提醒不再弹一次；仅接收有界的去重键。
      try {
        const bridge = native();
        if (typeof bridge?.getDeliveredReminderKeys === 'function') {
          const keys = JSON.parse(bridge.getDeliveredReminderKeys());
          if (Array.isArray(keys)) for (const key of keys.slice(-REMINDER_SEEN_LIMIT)) {
            if (typeof key === 'string' && key.length <= 128) nativeSeen.add(key);
          }
        }
      } catch { /* 旧版桥或服务不可用时保留前台提醒能力。 */ }
      for (const reminder of duePlanReminders(plans, now, leadMin)) {
        if (!isForeground()) break;
        if (seen.has(reminder.key) || pending.has(reminder.key) || nativeSeen.has(reminder.key)) continue;
        pending.add(reminder.key);
        try {
          await onReminder(reminder);
          mark(reminder);
          // 前台成功后让原生确认并取消同键闹钟，切后台也不重复。
          try { native()?.ackPlanReminder?.(reminder.key); } catch { /* 兼容旧版原生桥。 */ }
          delivered.push(reminder);
        }
        finally { pending.delete(reminder.key); }
      }
      return delivered;
    },
    syncNative(plans, now = new Date(), leadMin = 5, horizonDays = 30) {
      const bridge = native();
      if (typeof bridge?.syncPlanReminders !== 'function') return { ok: false, error: 'UNSUPPORTED' };
      return JSON.parse(bridge.syncPlanReminders(JSON.stringify(buildNativePlanReminders(plans, now, leadMin, horizonDays))));
    },
    // 只能由用户主动点击「开启通知」按钮的处理函数调用。
    acknowledge(reminder) {
      if (!reminder?.id || !reminder.key) return;
      mark(reminder);
      try { native()?.ackPlanReminder?.(reminder.key); } catch { /* 本地仍去重 */ }
    },
    requestPermission() {
      const bridge = native();
      if (typeof bridge?.requestReminderPermission !== 'function') return { ok: false, error: 'UNSUPPORTED' };
      return JSON.parse(bridge.requestReminderPermission());
    },
    // 测试按钮可直接调用，不新增计划，也不写入去重状态。
    test(now = new Date()) {
      const ms = timing(now, 0);
      return onReminder({ key: 'preview', id: null, title: tr('提醒弹窗测试'), date: localDate(new Date(ms)),
        start: null, startAt: ms, triggerAt: ms, preview: true });
    }
  };
}

/** 可选的前台对话框回调适配器，关闭后才完成 Promise。
 * onOpen 接收 {id,date,start,key}，由主线程决定路由；无需浏览器通知权限。
 */
export function showPlanReminderDialog(reminder, { document = globalThis.document, onOpen } = {}) {
  assert(document?.body, tr('前台对话框需要文档'));
  const dialog = document.createElement('dialog'), previous = document.activeElement;
  dialog.className = 'panel';
  dialog.setAttribute('aria-label', tr('计划提醒'));
  dialog.innerHTML = '<div class="panel-body"><h2>' + tr('计划提醒') + '</h2><p>' + esc(reminder.title) + '</p><p class="sub">' +
    esc(reminder.preview ? tr('前台提醒可以正常显示。') : tr('{0} {1} 开始', reminder.date, reminder.start)) + '</p>' +
    (reminder.id && onOpen ? btn(tr('查看计划'), { action: 'open-reminder-plan', variant: 'primary' }) : '') +
    btn(tr('知道了'), { action: 'dismiss-plan-reminder' }) + '</div>';
  return new Promise((resolve, reject) => {
    const close = () => { dialog.remove(); if (previous?.isConnected) previous.focus(); resolve(); };
    dialog.addEventListener('close', close, { once: true });
    dialog.addEventListener('click', event => {
      const action = event.target.closest('[data-action]')?.dataset.action;
      if (!action) return;
      event.preventDefault();
      event.stopPropagation();
      if (action === 'open-reminder-plan') {
        try { onOpen({ id: reminder.id, date: reminder.date, start: reminder.start, key: reminder.key }); }
        finally { dialog.close(); }
      } else if (action === 'dismiss-plan-reminder') dialog.close();
    });
    document.body.append(dialog);
    try { dialog.showModal(); dialog.querySelector('[data-action]')?.focus(); }
    catch (error) { dialog.remove(); reject(error); }
  });
}
