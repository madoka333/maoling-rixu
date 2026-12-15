import { tr } from '../i18n/index.js';
import { assert } from '../core/errors.js';
import { validTime } from '../core/date.js';

export function parseWeeks(spec, totalWeeks) {
  assert(Number.isInteger(totalWeeks) && totalWeeks >= 1 && totalWeeks <= 30, tr('先设置有效的总周数'));
  let value = String(spec ?? '').trim().toLowerCase().replace(/（/g, '(').replace(/）/g, ')');
  assert(value.length <= 512, tr('教学周格式无效'));
  const suffix = value.match(/(?:\(\s*(?:单周?|双周?|odd|even)\s*\)|\[\s*(?:单周?|双周?|odd|even)\s*\]|单周?|双周?|odd|even)$/);
  const parity = suffix || value.match(/^(?:单周?|双周?|odd|even)/);
  if (parity) value = (suffix ? value.slice(0, parity.index) : value.slice(parity[0].length)).trim();
  const weeks = new Set();
  if (['', '全', '全周', '全学期', 'all'].includes(value)) {
    for (let i = 1; i <= totalWeeks; i++) weeks.add(i);
  } else {
    for (const part of value.split(/[,，、]/)) {
      const m = part.trim().match(/^(?:第\s*)?([0-9]{1,2})(?:\s*周)?(?:\s*[-~—–至]\s*(?:第\s*)?([0-9]{1,2})(?:\s*周)?)?$/);
      assert(m, tr('教学周格式无效'));
      const from = Number(m[1]), to = Number(m[2] ?? m[1]);
      assert(from >= 1 && to <= totalWeeks && from <= to, tr('教学周超出学期范围'));
      for (let i = from; i <= to; i++) weeks.add(i);
    }
  }
  const selected = [...weeks].sort((a, b) => a - b)
    .filter(n => !parity || n % 2 === (/单|odd/.test(parity[0]) ? 1 : 0));
  assert(selected.length > 0, tr('这个区间没有匹配的单双周'));
  return selected;
}

export function minutesBetween(start, end) {
  assert(validTime(start) && validTime(end), tr('起止时间应为 HH:mm'));
  const [h1, m1] = start.split(':').map(Number), [h2, m2] = end.split(':').map(Number);
  return h2 * 60 + m2 - (h1 * 60 + m1);
}

export function parsePeriodText(value) {
  const text = String(value || '').trim();
  assert(text, tr('节次不能为空'));
  assert(text.length <= 128 && !/(^[,，、]|[,，、]\s*[,，、]|[,，、]$)/.test(text), tr('节次格式无效'));
  const compact = text.replace(/第\s+/g, '第').replace(/\s+节/g, '节').replace(/\s*([-~—–至])\s*/g, '$1');
  const periods = new Set();
  for (const part of compact.split(/[,，、\s]+/)) {
    const match = part.match(/^第?([0-9]{1,2})节?(?:[-~—–至]第?([0-9]{1,2})节?)?$/);
    assert(match, tr('节次格式无效'));
    const from = Number(match[1]), to = Number(match[2] ?? match[1]);
    assert(from >= 1 && to <= 20 && from <= to, tr('节次超出范围'));
    for (let i = from; i <= to; i++) periods.add(i);
  }
  return [...periods].sort((a, b) => a - b);
}
