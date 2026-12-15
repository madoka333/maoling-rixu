import { language, tr } from '../i18n/index.js';
import { localDate, addDays } from '../core/date.js';
import { currentReward, rewardTotal } from './rewards.js';
import { resolveRewardId } from './life-identity.js';

const names = { plan: '计划', routine: '日常', step: '小步' };
export function rewardStats(life, { rewardId = 'current', group = 'source', range = 'all', now = new Date() } = {}) {
  const reward = rewardId === 'all' ? null : rewardId === 'current' ? currentReward(life) : life.rewards.find(r => r.id === rewardId && !r.mergedInto);
  const roots = rewardId === 'all' ? life.rewards.filter(r => !r.mergedInto) : reward ? [reward] : [];
  const ids = new Set(roots.map(r => r.id)), today = localDate(now);
  const start = range === 'today' ? today : range === '7' ? addDays(today, -6) : range === '30' ? addDays(today, -29) : null;
  const completions = new Map(life.completions.map(c => [c.id, c]));
  const entries = life.entries.filter(e => {
    const date = localDate(new Date(e.at));
    return ids.has(resolveRewardId(life, e.rewardId)) && (!start || date >= start && date <= today);
  }).map(e => {
    const c = completions.get(e.completionId);
    return { ...e, kind: c.kind, sourceId: c.sourceId, title: c.title };
  }).sort((a, b) => b.at - a.at);
  const buckets = new Map();
  for (const e of entries) {
    const key = group === 'kind' ? e.kind : `${e.kind}:${e.sourceId}`;
    if (!buckets.has(key)) buckets.set(key, { key, kind: e.kind, sourceId: group === 'kind' ? e.kind : e.sourceId, title: group === 'kind' ? tr(names[e.kind]) : e.title, units: 0, count: 0, entries: [] });
    const row = buckets.get(key); row.units += e.units; row.count += e.units > 0 ? 1 : e.units < 0 ? -1 : 0; row.entries.push(e);
  }
  // The donut represents all-time progress; range filters only the contribution list.
  const earned = roots.reduce((n, r) => n + rewardTotal(life, r.id), 0), targetUnits = roots.reduce((n, r) => n + r.targetUnits, 0);
  return { reward, title: rewardId === 'all' ? tr('全部心愿') : reward?.title ?? tr('还没有心愿'), earned, targetUnits,
    percent: targetUnits ? Math.max(0, Math.min(100, earned / targetUnits * 100)) : 0,
    rows: [...buckets.values()].sort((a, b) => b.units - a.units || a.title.localeCompare(b.title, language())), entries };
}
