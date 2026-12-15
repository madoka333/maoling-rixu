import { tr } from '../i18n/index.js';
import { assert } from '../core/errors.js';

export function isTimetableEnabled(state) {
  return state?.settings?.timetableEnabled === true;
}

export function getActiveTimetable(state) {
  return isTimetableEnabled(state)
    ? { courses: state.courses ?? [], term: state.term ?? null, courseSchedule: state.courseSchedule ?? null }
    : { courses: [], term: null, courseSchedule: null };
}

export function requireTimetable(state) {
  assert(isTimetableEnabled(state), tr('课表功能未开启，请先在设置中启用'), 'TIMETABLE_DISABLED');
}
