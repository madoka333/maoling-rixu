import { addDays, expandOccurrences, endMs, isScheduled, occursOn, startMs, validDate, validTime } from '../core/date.js';
import { courseOccurrenceBlocks } from './courses.js';

function draftCandidate(draft) {
  return {
    id: 'draft-plan', date: draft.date, start: draft.start,
    durationMin: Number(draft.durationMin), status: 'todo', priority: 'medium', title: 'draft',
    repeat: draft.repeat ?? 'none',
    repeatDays: draft.repeatDays ?? [],
    repeatEndDate: draft.repeatEndDate ?? null
  };
}

export function findManualPlanConflicts(draft, plans = [], timetable = {}) {
  if (!draft?.date || !draft?.start || !draft?.durationMin) return { status: 'incomplete', conflicts: [] };
  if (!validDate(draft.date) || !validTime(draft.start) || !Number.isFinite(Number(draft.durationMin))) {
    return { status: 'invalid', conflicts: [] };
  }
  const candidate = draftCandidate(draft);
  const draftOn = date => occursOn(candidate, date);
  const courses = timetable.courses || [];
  const term = timetable.term || null;
  const courseSchedule = timetable.courseSchedule || null;
  const recurringDraft = (candidate.repeat ?? 'none') !== 'none';
  // 只有草稿在前后一天内出现的日期才可能与它重叠；不再把全部历史计划日期都展开。
  const nearDraft = date => draftOn(date) || draftOn(addDays(date, -1)) || draftOn(addDays(date, 1));
  const dates = new Set([draft.date]);
  for (const p of plans) {
    if (p.id === draft.id || !isScheduled(p)) continue;
    if (nearDraft(p.date)) dates.add(p.date);
    if ((p.repeat ?? 'none') !== 'none' && recurringDraft) {
      const later = candidate.date > p.date ? candidate.date : p.date;
      for (let i = -1; i < 9; i++) dates.add(addDays(later, i));
    }
  }
  if (term && courses.length) {
    // 先求草稿在学期内（含前后一天）出现的日子，再一次性展开这些日子的课程块。
    const near = new Set();
    const addNear = day => { near.add(addDays(day, -1)); near.add(day); near.add(addDays(day, 1)); };
    if (!recurringDraft) addNear(candidate.date);
    else {
      const last = addDays(term.startDate, term.totalWeeks * 7);
      let day = candidate.date > term.startDate ? addDays(candidate.date, -1) : addDays(term.startDate, -1);
      for (; day <= last; day = addDays(day, 1)) {
        if (candidate.repeatEndDate && day > candidate.repeatEndDate) break;
        if (draftOn(day)) addNear(day);
      }
    }
    for (const block of courseOccurrenceBlocks(courses, [...near], term, courseSchedule)) {
      const overlaps = [0, -1, 1].some(offset => {
        const day = addDays(block.date, offset);
        if (!draftOn(day)) return false;
        const candidateOnDay = { ...candidate, date: day };
        return startMs(candidateOnDay) < endMs(block) && startMs(block) < endMs(candidateOnDay);
      });
      if (overlaps) dates.add(block.date);
    }
  }
  const courseBlocks = term ? courseOccurrenceBlocks(courses, [...dates], term, courseSchedule) : [];
  // Only draft-versus-existing overlaps matter here. Building every existing
  // pair first can allocate millions of pairs for a dense imported schedule.
  const ranges = expandOccurrences([candidate], [...dates])
    .map(p => { const start = startMs(p); return { start, end: start + p.durationMin * 60000 }; })
    .sort((a, b) => a.start - b.start);
  const overlapsDraft = ({ start, end }) => {
    let lo = 0, hi = ranges.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (ranges[mid].end <= start) lo = mid + 1;
      else hi = mid;
    }
    return lo < ranges.length && ranges[lo].start < end;
  };
  const existing = expandOccurrences([...plans.filter(p => p.id !== draft.id), ...courseBlocks], [...dates])
    .map(p => { const start = startMs(p); return { id: p.id, start, end: start + p.durationMin * 60000 }; })
    .sort((a, b) => a.start - b.start);
  const planById = new Map(plans.map(p => [p.id, p]));
  const conflicts = [];
  const seen = new Set();
  for (const occurrence of existing) {
    if (!overlapsDraft(occurrence)) continue;
    const otherId = occurrence.id;
    const plan = planById.get(otherId);
    if (plan) {
      const key = 'plan:' + plan.id;
      if (!seen.has(key)) { seen.add(key); conflicts.push({ kind: 'plan', id: plan.id, title: plan.title }); }
      continue;
    }
    const course = courses.find(c => otherId === 'course_' + c.id || otherId.startsWith('course_' + c.id + '_'));
    if (course) {
      const key = 'course:' + course.id;
      if (!seen.has(key)) { seen.add(key); conflicts.push({ kind: 'course', id: course.id, title: course.title }); }
    }
  }
  return { status: conflicts.length ? 'conflict' : 'none', conflicts };
}
