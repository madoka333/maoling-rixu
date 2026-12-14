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
  assert(typeof value === 'string', `${label}必须是文字`);
  const result = value.trim();
  assert((allowEmpty || result.length > 0) && [...result].length <= max,
    `${label}需${allowEmpty ? '不超过' : '为 1–'}${max}字`);
  return result;
}
