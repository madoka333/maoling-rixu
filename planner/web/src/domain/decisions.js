import { tr } from '../i18n/index.js';
import { assert } from '../core/errors.js';
import { id } from '../core/id.js';
import { conflictPairs, addDays } from '../core/date.js';
import { courseOccurrenceBlocks } from './courses.js';
import { getActiveTimetable } from './timetable-policy.js';
import { contextHash } from '../ai/context.js';
import { normalizeResult } from '../ai/parse.js';
import { assertGoalExecution } from './plan-goals.js';
export function createDecisions(store, clock = Date.now) {
  const undoTokens = new Map();
  const hash = s => contextHash(s, new Date(clock()));
  function preview(decisionId, state = store.getState()) {
    const d = state.decisions.find(d => d.id === decisionId);
    assert(d, tr('建议已不存在'), 'NOT_FOUND');
    assert(d.appliedAt == null, tr('该建议已应用，请重新生成建议'), 'ALREADY_APPLIED');
    assert(d.contextHash === hash(state), tr('计划或备忘已变化，请重新生成建议'), 'STALE');
    const { result, rejected } = normalizeResult(d.result, state.plans, clock());
    const changes = result.order.flatMap(item => {
      const p = state.plans.find(p => p.id === item.plan_id);
      const after = { date: item.suggested_date, start: item.suggested_start, durationMin: item.duration_min };
      return p.date === after.date && p.start === after.start && p.durationMin === after.durationMin ? []
        : [{ id: p.id, title: p.title, before: { date: p.date, start: p.start, durationMin: p.durationMin }, after }];
    });
    if (!changes.length) return { changes, rejected, conflicts: [] };
    const changed = new Map(changes.map(c => [c.id, c.after]));
    const proposed = state.plans.map(p => changed.has(p.id) ? { ...p, ...changed.get(p.id) } : p);
    const dates = [...new Set(changes.flatMap(c => [addDays(c.after.date, -1), c.after.date, addDays(c.after.date, 1)]))].filter(Boolean);
    const timetable = getActiveTimetable(state);
    const courseBlocks = timetable.term
      ? courseOccurrenceBlocks(timetable.courses, dates, timetable.term, timetable.courseSchedule) : [];
    return { changes, rejected,
      conflicts: conflictPairs([...proposed, ...courseBlocks], dates, changed) };
  }
  return {
    isStale: d => d.contextHash !== hash(store.getState()),
    save({ result, contextHash: inputHash, model }) {
      const state = store.getState();
      assert(inputHash === hash(state), tr('请求期间计划或备忘发生变化，请重新生成建议'), 'STALE');
      const parsed = normalizeResult(result, state.plans, clock());
      const decisionId = id('de');
      store.update(s => {
        s.decisions.unshift({ id: decisionId, createdAt: clock(), contextHash: inputHash,
          model, result: parsed.result, appliedAt: null });
        s.decisions = s.decisions.slice(0, 20);
      });
      return decisionId;
    },
    preview,
    apply(decisionId, { allowConflicts = false } = {}) {
      let undo;
      store.update(s => {
        const proposed = preview(decisionId, s);
        assert(proposed.changes.length > 0, tr('没有可应用的时间改动'), 'NO_CHANGES');
        assert(allowConflicts || proposed.conflicts.length === 0, tr('建议存在时间冲突，请核对后确认'), 'CONFLICT');
        const before = [], after = [], now = clock();
        for (const change of proposed.changes) {
          const p = s.plans.find(p => p.id === change.id);
          before.push(structuredClone(p));
          if (p.dailyMin != null) {
            assert(!s.plans.some(row => row.sourceGoalId === p.id && row.date === change.after.date), tr('今天已有该目标的执行项，请编辑执行项'));
            const child = { ...structuredClone(p), ...change.after, id: id('pl'), sourceGoalId: p.id,
              goalDurationMin: p.dailyMin,
              status: 'todo', lastDoneDate: null, aiPlanningDate: null, createdAt: now, updatedAt: now, completedAt: null };
            delete child.dailyMin; delete child.dailyPlannedDate; delete child.dailyDoneDates;
            assertGoalExecution(child);
            p.dailyPlannedDate = change.after.date; p.updatedAt = now;
            s.plans.push(child);
            after.push(structuredClone(child));
          } else {
            const fields = { ...change.after, ...(p.sourceGoalId ? { goalDurationMin: p.goalDurationMin ?? p.durationMin } : {}) };
            assertGoalExecution({ ...p, ...fields }, p);
            Object.assign(p, fields, { aiPlanningDate: null, updatedAt: now });
          }
          after.push(structuredClone(p));
        }
        s.decisions.find(d => d.id === decisionId).appliedAt = now;
        undo = { before, after, decisionId, appliedAt: now };
      }, { requirePersist: true });
      undo.after = undo.after.map(p => structuredClone(store.getState().plans.find(row => row.id === p.id)));
      const token = id('undo');
      undoTokens.set(token, undo);
      if (undoTokens.size > 20) undoTokens.delete(undoTokens.keys().next().value);
      return token;
    },
    undo(token) {
      const u = undoTokens.get(token);
      assert(u, tr('撤回记录已失效（重启后不可用）'), 'UNDO_EXPIRED');
      store.update(s => {
        const decision = s.decisions.find(d => d.id === u.decisionId);
        assert(decision?.appliedAt === u.appliedAt, tr('建议记录已变化，不能撤回'), 'UNDO_CONFLICT');
        for (const p of u.after)
          assert(JSON.stringify(s.plans.find(row => row.id === p.id)) === JSON.stringify(p),
            tr('相关计划已被编辑，撤回会覆盖新修改'), 'UNDO_CONFLICT');
        const originals = new Set(u.before.map(p => p.id));
        const added = new Set(u.after.filter(p => !originals.has(p.id)).map(p => p.id));
        s.plans = s.plans.filter(p => !added.has(p.id));
        for (const p of u.before) {
          assertGoalExecution(p);
          s.plans[s.plans.findIndex(row => row.id === p.id)] = p;
        }
        decision.appliedAt = null;
      }, { requirePersist: true });
      undoTokens.delete(token);
    }
  };
}
