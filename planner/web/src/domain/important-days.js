import { tr } from '../i18n/index.js';
import { assert, text } from '../core/errors.js';
import { localDate, validDate } from '../core/date.js';
import { id } from '../core/id.js';

export const IMPORTANT_DAYS_LIMIT = 500;
const stamp = value => Number.isSafeInteger(value) && value >= 0;
const keys = new Set(['id', 'title', 'note', 'date', 'repeat', 'leapDayRule', 'createdAt', 'updatedAt']);
function fields(input) {
  assert(input && typeof input === 'object' && !Array.isArray(input), tr('重要日期无效'));
  assert(Object.keys(input).every(key => keys.has(key)), tr('重要日期包含未知字段'));
  assert(validDate(input.date), tr('重要日期的日期无效'));
  const repeat = input.repeat === undefined ? 'none' : input.repeat;
  const leapDayRule = input.leapDayRule === undefined ? 'feb28' : input.leapDayRule;
  assert(['none', 'yearly'].includes(repeat), tr('重要日期重复方式无效'));
  assert(['feb28', 'mar1', 'skip'].includes(leapDayRule), tr('2 月 29 日规则无效'));
  return { title: text(input.title, 80, tr('标题')), note: text(input.note === undefined ? '' : input.note, 1000, tr('备注'), true),
    date: input.date, repeat, leapDayRule };
}

/** Strict state/backup boundary: no coercion, duplicate IDs, extra fields or invalid timestamps. */
export function validateImportantDays(input) {
  assert(Array.isArray(input) && input.length <= IMPORTANT_DAYS_LIMIT, tr('重要日期列表无效或超过 500 条'));
  const seen = new Set();
  return input.map(row => {
    const value = fields(row);
    assert(typeof row.id === 'string' && /^im_[A-Za-z0-9_-]{1,96}$/.test(row.id) && !seen.has(row.id), tr('重要日期 ID 无效或重复'));
    assert(stamp(row.createdAt) && stamp(row.updatedAt) && row.updatedAt >= row.createdAt, tr('重要日期时间戳无效'));
    seen.add(row.id);
    return { id: row.id, ...value, createdAt: row.createdAt, updatedAt: row.updatedAt };
  });
}

// Calendar ordinals deliberately ignore local DST offsets and time of day.
const ordinal = date => { const [y, m, d] = date.split('-').map(Number); return Date.UTC(y, m - 1, d) / 86400000; };
function anniversary(day, year) {
  let date = String(year).padStart(4, '0') + day.date.slice(4);
  if (validDate(date)) return date;
  if (!day.date.endsWith('-02-29') || day.leapDayRule === 'skip') return null;
  date = String(year).padStart(4, '0') + (day.leapDayRule === 'mar1' ? '-03-01' : '-02-28');
  return validDate(date) ? date : null;
}

/** days < 0 means elapsed; yearly entries select the next occurrence, including today. */
export function importantDayCountdown(input, now = new Date()) {
  const day = fields(input), today = localDate(new Date(now));
  assert(validDate(today), tr('当前日期无效'));
  let date = day.date;
  if (day.repeat === 'yearly') {
    date = null;
    for (let year = Math.max(Number(today.slice(0, 4)), Number(day.date.slice(0, 4))); year <= 9999; year++) {
      const candidate = anniversary(day, year);
      if (candidate && candidate >= today && candidate >= day.date) { date = candidate; break; }
    }
  }
  if (!date) return { date: null, days: null, label: tr('没有后续日期') };
  const days = ordinal(date) - ordinal(today);
  return { date, days, label: days === 0 ? tr('就是今天') : days > 0 ? tr('还有 {0} 天', days) : tr('已过 {0} 天', -days) };
}

/** Host store must preserve and validate state.importantDays before enabling this module. */
export function createImportantDays(store, clock = Date.now) {
  const read = () => {
    const value = store.getState().importantDays;
    assert(Array.isArray(value), tr('存储尚未接入 importantDays，无法保存重要日期'), 'INTEGRATION_REQUIRED');
    return validateImportantDays(value);
  };
  const commit = mutate => {
    read();
    return store.update(state => {
      state.importantDays = validateImportantDays(state.importantDays);
      const result = mutate(state.importantDays);
      state.importantDays = validateImportantDays(state.importantDays);
      return result;
    }, { requirePersist: true });
  };
  const timestamp = () => { const now = clock(); assert(stamp(now), tr('当前时间戳无效')); return now; };
  return {
    list: read,
    get(dayId) { return read().find(day => day.id === dayId) ?? null; },
    create(input) {
      const value = fields(input), now = timestamp(), dayId = id('im');
      commit(rows => { rows.push({ id: dayId, ...value, createdAt: now, updatedAt: now }); });
      return dayId;
    },
    update(dayId, patch) {
      assert(patch && typeof patch === 'object' && !Array.isArray(patch)
        && Object.keys(patch).every(key => ['title', 'note', 'date', 'repeat', 'leapDayRule'].includes(key)), tr('重要日期修改字段无效'));
      commit(rows => {
        const day = rows.find(row => row.id === dayId);
        assert(day, tr('重要日期已不存在'), 'NOT_FOUND');
        Object.assign(day, fields({ ...day, ...patch }), { updatedAt: Math.max(day.createdAt, timestamp()) });
      });
    },
    remove(dayId) {
      let removed;
      commit(rows => {
        const index = rows.findIndex(row => row.id === dayId);
        assert(index >= 0, tr('重要日期已不存在'), 'NOT_FOUND');
        [removed] = rows.splice(index, 1);
      });
      return removed;
    },
    restore(input) {
      const [day] = validateImportantDays([input]);
      commit(rows => { assert(!rows.some(row => row.id === day.id), tr('重要日期已经存在')); rows.push(day); });
    }
  };
}
