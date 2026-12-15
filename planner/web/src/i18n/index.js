import catalog from './catalog.js';
import { languageOf } from './language.js';

// The source strings are also the Simplified Chinese fallback. Only app-owned
// labels may be looked up. Never pass a plan, a note or a server reply as a key.
const columns = ['en', 'ja', 'de', 'fr'];
let current = 'zh-CN';
let messages = null;
const formats = new Map();

export function language() { return current; }

export function setLanguage(value) {
  const next = languageOf(value);
  if (current === next) return current;
  current = next;
  const index = columns.indexOf(current);
  messages = null;
  if (index >= 0) {
    const keys = catalog[0].split('\n');
    const values = catalog[index + 1].split('\n');
    messages = Object.create(null);
    for (let i = 0; i < keys.length; i++) messages[keys[i]] = values[i];
  }
  formats.clear();
  return current;
}

// Substitution runs once. A user value containing "{1}" stays literal.
// HTML values still go through the normal escaping at their call site.
export function tr(key, ...values) {
  const message = messages?.[key] ?? key;
  return values.length ? message.replace(/\{(\d+)\}/g, (token, index) => index < values.length ? values[index] : token) : message;
}

export function dateLabel(date, kind) {
  if (!formats.has(kind)) {
    const options = {
      month: { month: 'short' },
      day: { month: 'short', day: 'numeric' },
      weekday: { month: 'short', day: 'numeric', weekday: 'short' }
    };
    formats.set(kind, new Intl.DateTimeFormat(current, options[kind]));
  }
  return formats.get(kind).format(date);
}
