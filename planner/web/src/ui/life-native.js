import { tr } from '../i18n/index.js';
import { addDays, localDate } from '../core/date.js';
import { rewardTotal } from '../domain/rewards.js';
import { buildOccurrence } from '../domain/routines.js';

export const LIFE_REMINDERS_KEY = 'maolingrixu.life-reminders.enabled.v1';
export function lifeProjection(state, now = new Date(), reminderEnabled = false) {
  const life = state.life, date = localDate(now), days = [];
  for (let n = -1; n < 7; n++) {
    const day = addDays(date, n);
    days.push({ date: day, routines: life.enabled ? life.routines.filter(r => r.active).flatMap(r => {
      const o = buildOccurrence(life, r, day); if (!o) return [];
      return [{ id: r.id, title: o.title, date: day, startAt: o.startAt, endAt: o.endAt, notify: Boolean(r.start), total: o.items.length,
        done: o.items.filter(i => i.status === 'done').length, remaining: o.items.filter(i => i.status === 'todo').length,
        nextTitle: o.items.find(i => i.status === 'todo')?.title ?? tr('今日流程已结束') }];
    }) : [] });
  }
  return { version: 1, enabled: life.enabled, reminderEnabled, generatedAt: +now, day: date, primaryRewardId: life.primaryRewardId,
    wishes: life.enabled ? life.rewards.filter(r => r.id === life.primaryRewardId && !r.mergedInto).map(r => ({ id: r.id, title: r.title, target: r.targetUnits, earned: rewardTotal(life, r.id), status: r.status })) : [], days };
}
export function createLifeNative({ getState, navigate, toast, native = () => globalThis.RixuNative, storage = () => globalThis.localStorage }) {
  let previous = '', busy = false;
  const enabled = () => { try { return storage().getItem(LIFE_REMINDERS_KEY) === 'true'; } catch { return false; } };
  const seen = new Set();
  function sync() {
    if (getState()?.schemaVersion !== 6) return;
    try {
      const payload = lifeProjection(getState(), new Date(), enabled());
      // The date participates in the signature, while generatedAt does not force a write each tick.
      const signature = JSON.stringify({ ...payload, generatedAt: 0 });
      if (signature === previous) return;
      const bridge = native();
      if (typeof bridge?.syncLifeProjection !== 'function') return;
      const result = JSON.parse(bridge.syncLifeProjection(JSON.stringify(payload)));
      if (!result.ok) throw Error(result.error || tr('同步失败'));
      previous = signature;
    } catch (e) { if (!busy) toast(tr('桌面摘要未更新：') + e.message); }
  }
  async function check() {
    if (!enabled() || !getState()?.life.enabled || globalThis.document?.hidden || globalThis.document?.querySelector('dialog[open]') || busy) return;
    const payload = lifeProjection(getState(), new Date(), true), now = Date.now();
    const due = payload.days.flatMap(d => d.routines).find(r => r.notify && r.remaining && now >= r.startAt && now <= r.endAt && !seen.has(r.id + ':' + r.date));
    if (!due) return;
    const key = due.id + ':' + due.date;
    try { if (JSON.parse(native()?.deliveredLifeReminders?.() ?? '[]').includes(key)) { seen.add(key); return; } } catch { /* Browser fallback */ }
    busy = true;
    try {
      const dialog = document.createElement('dialog'); dialog.className = 'panel';
      const heading = document.createElement('h2'); heading.textContent = tr('到日常时间了');
      const title = document.createElement('p'); title.textContent = due.title + ' · ' + due.remaining + ' ' + tr('项待做');
      dialog.append(heading, title);
      await new Promise(resolve => {
        for (const [label, open] of [[tr('开始日常'), true], [tr('稍后 10 分钟'), false], [tr('今天略过提醒'), null]]) {
          const button = document.createElement('button'); button.className = 'btn'; button.textContent = label;
          button.onclick = () => {
            if (open === false) { setTimeout(() => { seen.delete(key); void check(); }, 600000); try { native()?.snoozeLifeReminder?.(key); } catch { /* fallback */ } }
            else { try { native()?.ackLifeReminder?.(key); } catch { /* fallback */ } }
            if (open) navigate('routines');
            dialog.close();
          };
          dialog.append(button);
        }
        dialog.addEventListener('close', () => { dialog.remove(); resolve(); }, { once: true });
        document.body.append(dialog); dialog.showModal(); seen.add(key);
      });
    } finally { busy = false; }
  }
  return { sync, check, enabled,
    toggle() {
      const value = !enabled(); storage().setItem(LIFE_REMINDERS_KEY, String(value));
      if (value) { const result = native()?.requestReminderPermission?.(); if (!result) toast(tr('已开启前台提醒；网页关闭后不能提醒')); }
      previous = ''; sync(); void check(); return value;
    },
    reset() { previous = ''; seen.clear(); try { native()?.resetLifeReminders?.(); } catch { /* older bridge */ } sync(); }
  };
}
