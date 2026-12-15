import { tr } from '../i18n/index.js';
import { assert, text } from '../core/errors.js';
import { id } from '../core/id.js';
import { localDate } from '../core/date.js';
import { safeInt } from './life-state.js';
import { currentReward, settle } from './rewards.js';

export function stepToday(life, stepId, now = new Date()) {
  const date = localDate(now), step = life.steps.find(s => s.id === stepId);
  const rows = life.completions.filter(c => c.kind === 'step' && c.sourceId === stepId && c.date === date && c.active);
  const last = rows.reduce((a, c) => !a || c.recordedAt >= a.recordedAt ? c : a, null);
  return { count: rows.length, units: rows.reduce((n, c) => n + c.units, 0), lastId: last?.id ?? null, limitReached: step?.dailyLimit != null && rows.length >= step.dailyLimit };
}
export function createSmallSteps(store, clock = Date.now) {
  const update = fn => store.update(s => fn(s.life), { requirePersist: true });
  return {
    save(input, stepId = null) {
      const sid = stepId ?? id('ss');
      const title = text(input.title, 80, tr('小步目标')), pointsUnits = input.pointsUnits ?? 100, dailyLimit = input.dailyLimit ?? null;
      assert(safeInt(pointsUnits, 0, 10_000_000), tr('积分应为 0–100000 分，最多两位小数'));
      assert(dailyLimit == null || safeInt(dailyLimit, 1, 100000), tr('每日上限应为 1–100000 次，留空为不限'));
      assert(input.haptics == null || typeof input.haptics === 'boolean', tr('触感设置无效'));
      update(l => {
        const step = l.steps.find(s => s.id === sid);
        if (step) Object.assign(step, { title, pointsUnits, dailyLimit, updatedAt: clock() });
        else { assert(l.steps.length < 200, tr('小步目标最多 200 个')); l.steps.push({ id: sid, title, pointsUnits, dailyLimit, active: true, createdAt: clock(), updatedAt: clock() }); }
        l.selectedStepId = sid;
        if (input.haptics != null) l.haptics = input.haptics;
      });
      return sid;
    },
    select(sid) { update(l => { assert(l.steps.some(s => s.id === sid && s.active), tr('小步目标不存在或已暂停')); l.selectedStepId = sid; }); },
    active(sid, active) { update(l => { const step = l.steps.find(s => s.id === sid); assert(step, tr('小步目标不存在')); step.active = Boolean(active); if (!active && l.selectedStepId === sid) l.selectedStepId = l.steps.find(s => s.active)?.id ?? null; }); },
    remove(sid) { update(l => { assert(l.steps.some(s => s.id === sid), tr('小步目标不存在')); l.steps = l.steps.filter(s => s.id !== sid); if (l.selectedStepId === sid) l.selectedStepId = l.steps.find(s => s.active)?.id ?? null; }); },
    haptics(enabled) { update(l => { l.haptics = Boolean(enabled); }); },
    complete(sid, { requestId = id('tap') } = {}) {
      assert(typeof requestId === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(requestId), tr('点击标识无效'));
      let result;
      update(l => {
        const existing = l.completions.find(c => c.id === `step:${sid}:${requestId}`);
        if (existing) { result = existing.id; return; } // An exact request retry never grants twice.
        assert(l.enabled, tr('请先开启心愿与日常'));
        const step = l.steps.find(s => s.id === sid); assert(step?.active, tr('请先选择一个小步目标'));
        const reward = currentReward(l); assert(reward?.status === 'active', tr('心愿已达成或尚未设置，请先修改心愿或开启下一个心愿'));
        assert(!stepToday(l, sid, new Date(clock())).limitReached, tr('今天已达到这个小步的上限'));
        const c = settle(l, { kind: 'step', sourceId: sid, eventId: requestId, date: localDate(new Date(clock())), title: step.title, done: true, now: clock(),
          rule: step.pointsUnits ? { rewardId: reward.id, baseUnits: step.pointsUnits, mode: 'none', start: null, end: null, early: null, anchorDate: null } : null });
        result = c.id;
      });
      return result;
    },
    undoLast(sid) {
      let undone;
      update(l => {
        const lastId = stepToday(l, sid, new Date(clock())).lastId;
        const c = l.completions.find(c => c.id === lastId); assert(c, tr('今天没有可以撤销的这项小步'));
        settle(l, { kind: 'step', sourceId: sid, eventId: c.eventId, date: c.date, title: c.title, done: false, now: clock() });
        undone = c.id;
      });
      return undone;
    }
  };
}
