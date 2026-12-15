import { tr } from '../i18n/index.js';
import { assert, AppError, text } from '../core/errors.js';
import { startMs, localDate } from '../core/date.js';
import { canAiReschedulePlan, isTodayTarget } from '../domain/plan-ai-policy.js';
import { assertGoalExecution, nextMidnightMs } from '../domain/plan-goals.js';
const object = v => v && typeof v === 'object' && !Array.isArray(v);
const duration = n => Number.isInteger(n) && n >= 5 && n <= 480;
export function normalizeResult(raw, plans = null, now = 0) {
  assert(object(raw), tr('AI 结果必须是对象'), 'AI_PARSE');
  const verdict = text(raw.verdict, 500, tr('结论')), summary = text(raw.summary, 3000, tr('分析'), true);
  assert(Array.isArray(raw.order) && raw.order.length <= 10000 &&
    Array.isArray(raw.warnings) && raw.warnings.length <= 100 &&
    Array.isArray(raw.defer) && raw.defer.length <= 10000, tr('AI 列表格式无效'), 'AI_PARSE');
  const moment = plans ? (now || Date.now()) : now;
  const today = plans ? localDate(new Date(moment)) : null;
  const allowed = plans && new Set(plans.filter(p => canAiReschedulePlan(p, today, plans)).map(p => p.id));
  const validId = v => typeof v === 'string' && v.startsWith('pl_') && v.length <= 100 && (!allowed || allowed.has(v));
  const order = [], rejected = [], used = new Set();
  for (const item of raw.order) {
    try {
      const target = plans?.find(p => p.id === item?.plan_id);
      assert(object(item) && validId(item.plan_id) && !used.has(item.plan_id),
        target && (target.repeat ?? 'none') !== 'none' ? tr('长期计划是固定节奏，不能调整')
          : tr('计划不存在、已完成或未纳入今天的 AI 规划'));
      assert(Number.isInteger(item.rank) && item.rank >= 1 && duration(item.duration_min), tr('排序或时长无效'));
      if (target?.dailyMin != null) assert(item.duration_min === target.dailyMin, tr('每日定量任务必须保留设定的完整时长'));
      const proposed = { date: item.suggested_date, start: item.suggested_start };
      assert(startMs(proposed) >= moment, tr('建议时间已经过去'));
      if (target?.sourceGoalId) assertGoalExecution({ ...target, ...proposed,
        durationMin: item.duration_min, goalDurationMin: target.goalDurationMin ?? target.durationMin }, target);
      if (target && isTodayTarget(target, today)) {
        assert(proposed.date === today, tr('「今天需要完成」只能安排在今天'));
        assert(startMs(proposed) + item.duration_min * 60000 <= nextMidnightMs(today), tr('「今天需要完成」不能跨到明天'));
      }
      order.push({ plan_id: item.plan_id, rank: item.rank, suggested_date: proposed.date,
        suggested_start: proposed.start, duration_min: item.duration_min, why: text(item.why, 1000, tr('理由'), true) });
      used.add(item.plan_id);
    } catch (e) { rejected.push({ planId: typeof item?.plan_id === 'string' ? item.plan_id : null, reason: e.message }); }
  }
  order.sort((a, b) => a.rank - b.rank);
  order.forEach((item, index) => { item.rank = index + 1; });
  const defer = [], deferred = new Set();
  for (const d of raw.defer) {
    if (object(d) && validId(d.plan_id) && !used.has(d.plan_id) && !deferred.has(d.plan_id)) {
      defer.push({ plan_id: d.plan_id, reason: text(d.reason, 1000, tr('延后理由'), true) });
      deferred.add(d.plan_id);
    }
  }
  let next_action = null;
  if (object(raw.next_action) && validId(raw.next_action.plan_id) && duration(raw.next_action.minutes))
    next_action = { plan_id: raw.next_action.plan_id, action: text(raw.next_action.action, 1000, tr('下一步')),
      minutes: raw.next_action.minutes };
  return { result: { verdict, summary, order, next_action,
    warnings: raw.warnings.map(w => text(w, 1000, tr('风险提示'))), defer }, rejected };
}
export function parseDecision(content, plans, now = Date.now()) {
  try {
    assert(typeof content === 'string' && content.length <= 1_000_000, tr('AI 响应为空或过大'));
    const start = content.indexOf('{'), end = content.lastIndexOf('}');
    assert(start >= 0 && end > start, tr('AI 未返回 JSON'));
    return normalizeResult(JSON.parse(content.slice(start, end + 1)), plans, now);
  } catch {
    // Raw text can contain user data. UI may explicitly offer a copy button; never log automatically.
    throw new AppError('AI_PARSE', tr('无法解析建议，请重试或复制原始响应检查。'), { raw: content });
  }
}
