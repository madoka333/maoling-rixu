import { tr } from '../i18n/index.js';
export class AppError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.details = details;
  }
}
export function assert(condition, message, code = 'VALIDATION') {
  if (!condition) throw new AppError(code, message);
}
export function text(value, max, label, allowEmpty = false) {
  assert(typeof value === 'string', tr('{0}必须是文字', label));
  const result = value.trim();
  assert((allowEmpty || result.length > 0) && [...result].length <= max,
    tr(allowEmpty ? '{0}需不超过{1}字' : '{0}需为 1–{1}字', label, max));
  return result;
}
