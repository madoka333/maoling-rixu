import { tr } from '../i18n/index.js';
import { assert } from '../core/errors.js';
import { id } from '../core/id.js';
import { validDate, localDate, addDays } from '../core/date.js';
import { resolveRewardId } from './life-identity.js';
import { routineFields } from './life-state.js';
import { settle, currentReward, completionKey } from './rewards.js';

const dayNumber = date => { const [y, m, d] = date.split('-').map(Number); return Date.UTC(y, m - 1, d) / 86400000; };
export function itemDue(item, date, anchor) {
  if (date < anchor) return false;
  return item.cadence === 'weekdays' ? item.weekdays.includes(new Date(`${date}T12:00:00`).getDay()) : (dayNumber(date) - dayNumber(anchor)) % item.interval === 0;
}
export function buildOccurrence(life, routine, date) {
  const key = `${routine.id}:${date}`;
  const existing = life.occurrences.find(o => o.id === key);
  if (existing) return existing;
  if (!routine.active || date < routine.anchor) return null;
  const items = routine.items.filter(i => itemDue(i, date, routine.anchor)).map(i => {
    const policy = life.policies.find(p => p.kind === 'routine' && p.sourceId === i.id)?.rule;
    const reward = currentReward(life);
    const rule = i.pointsUnits === 0 ? null : i.pointsUnits != null && reward ? { ...(policy ?? { mode: 'none', start: null, end: null, early: null, anchorDate: null }), rewardId: reward.id, baseUnits: i.pointsUnits } : policy ?? null;
    return { ...structuredClone(i), status: 'todo', rule: structuredClone(rule) };
  });
  if (!items.length) return null;
  const startAt = +new Date(`${date}T${routine.start ?? '00:00'}:00`);
  const endDate = routine.end && routine.start && routine.end < routine.start ? addDays(date, 1) : date;
  return { id: key, routineId: routine.id, date, title: routine.title, strict: routine.strict, startAt,
    endAt: +new Date(`${endDate}T${routine.end ?? '23:59'}:${routine.end ? '00' : '59'}`), items, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone };
}
export function routineToday(life, now = new Date()) {
  const date = localDate(now), yesterday = addDays(date, -1);
  return life.routines.filter(r => r.active).flatMap(r => {
    const previous = buildOccurrence(life, r, yesterday);
    if (r.start && r.end && r.end < r.start && previous && +now <= previous.endAt) return [previous];
    const current = buildOccurrence(life, r, date); return current ? [current] : [];
  });
}
// Share the exact saved occurrence/receipt decision between rendering and completion.
export function routineCompletionIssue(life, item, date) {
  if (!life.enabled) return tr('请先开启心愿与日常');
  const completion = life.completions.find(c => c.id === completionKey('routine', item.id, date));
  if (completion) {
    // Restoring a recorded fact keeps its original value and wish, including history.
    if (!completion.active && completion.units && life.rewards.find(r => r.id === resolveRewardId(life, completion.rule?.rewardId))?.status === 'paused') return tr('这次奖励所属心愿已暂停，请先恢复心愿');
    return null;
  }
  const rewarded = item.rule ? item.rule.baseUnits > 0 : (item.pointsUnits ?? 0) > 0;
  if (!rewarded || currentReward(life)?.status === 'active') return null;
  const status = currentReward(life)?.status;
  if (!status) return tr('这项日常有奖励积分，请先设置当前心愿');
  if (status === 'paused') return tr('当前心愿已暂停，请先恢复心愿再完成这项日常');
  return tr('当前心愿已达成或实现，请先修改心愿或开启下一个心愿');
}
export function createRoutines(store, clock = Date.now) {
  const update = fn => store.update(s => fn(s.life), { requirePersist: true });
  function freezeToday(l) {
    for (const o of routineToday(l, new Date(clock()))) if (!l.occurrences.some(row => row.id === o.id)) l.occurrences.push(structuredClone(o));
  }
  return {
    materialize() {
      const life = store.getState().life;
      if (life.enabled && routineToday(life, new Date(clock())).some(o => !life.occurrences.some(row => row.id === o.id))) update(freezeToday);
    },
    save(input, routineId = null) {
      const rid = routineId ?? id('rt');
      const fields = routineFields({ ...input, items: input.items.map(i => ({ ...i, id: i.id || id('ri') })) });
      update(l => { if (routineId) freezeToday(l); const old = l.routines.find(r => r.id === rid);
        if (old) {
          const activeOccurrences = new Set(routineToday(l, new Date(clock())).map(o => o.id));
          Object.assign(old, fields);
          for (const o of l.occurrences.filter(o => o.routineId === rid && activeOccurrences.has(o.id))) for (const item of o.items) {
            const changed = fields.items.find(i => i.id === item.id);
            if (!changed || changed.pointsUnits == null || item.status !== 'todo' || l.completions.some(c => c.kind === 'routine' && c.sourceId === item.id && c.date === o.date)) continue;
            item.pointsUnits = changed.pointsUnits;
            const reward = currentReward(l), policy = l.policies.find(p => p.kind === 'routine' && p.sourceId === item.id)?.rule;
            item.rule = changed.pointsUnits && reward ? { ...(policy ?? { mode: 'none', start: null, end: null, early: null, anchorDate: null }), rewardId: reward.id, baseUnits: changed.pointsUnits } : null;
          }
        } else l.routines.push({ id: rid, ...fields }); });
      return rid;
    },
    active(routineId, active) { update(l => { freezeToday(l); const r = l.routines.find(r => r.id === routineId); assert(r, tr('日常清单不存在')); r.active = Boolean(active); }); },
    move(routineId, itemId, direction) { update(l => { freezeToday(l); const r = l.routines.find(r => r.id === routineId); assert(r, tr('日常清单不存在'));
      const i = r.items.findIndex(i => i.id === itemId), j = i + direction; assert(i >= 0 && j >= 0 && j < r.items.length, tr('不能继续移动')); [r.items[i], r.items[j]] = [r.items[j], r.items[i]]; }); },
    moveTable(routineId, direction) { update(l => { const i = l.routines.findIndex(r => r.id === routineId), j = i + direction;
      assert(i >= 0 && j >= 0 && j < l.routines.length, tr('不能继续移动')); [l.routines[i], l.routines[j]] = [l.routines[j], l.routines[i]]; }); },
    remove(routineId) { update(l => { freezeToday(l); l.routines = l.routines.filter(r => r.id !== routineId); }); },
    complete(routineId, date, itemId, status = 'done') {
      assert(validDate(date) && date <= localDate(new Date(clock())), tr('不能完成未来日常'));
      assert(['todo', 'done', 'skipped'].includes(status), tr('完成状态无效'));
      update(l => {
        assert(l.enabled, tr('请先开启心愿与日常'));
        let o = l.occurrences.find(o => o.id === `${routineId}:${date}`);
        if (!o) { const r = l.routines.find(r => r.id === routineId); assert(r?.active, tr('日常清单已暂停或删除')); o = buildOccurrence(l, r, date); assert(o, tr('这一天没有日常项目')); l.occurrences.push(o); }
        const i = o.items.findIndex(i => i.id === itemId); assert(i >= 0, tr('日常项目不存在'));
        if (status !== 'todo' && o.strict) assert(o.items.slice(0, i).every(i => i.status !== 'todo'), tr('请先完成或跳过前面的项目'));
        if (status === 'todo' && o.strict) assert(o.items.slice(i + 1).every(i => i.status === 'todo'), tr('请先撤销后面的步骤'));
        const item = o.items[i];
        if (status === 'done') { const issue = routineCompletionIssue(l, item, date); assert(!issue, issue); }
        if (status === 'done' && item.pointsUnits > 0 && !item.rule) {
          const reward = currentReward(l); assert(reward?.status === 'active', tr('请先设置可积累积分的当前心愿'));
          item.rule = { rewardId: reward.id, baseUnits: item.pointsUnits, mode: 'none', start: null, end: null, early: null, anchorDate: null };
        }
        settle(l, { kind: 'routine', sourceId: item.id, date, title: item.title, done: status === 'done', now: clock(), rule: item.rule });
        item.status = status; item.recordedAt = clock();
      });
    }
  };
}
