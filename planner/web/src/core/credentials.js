import { tr } from '../i18n/index.js';
import { assert } from './errors.js';

const prefix = 'rxk1:';
export const protectedKey = value => typeof value === 'string' && value.startsWith(prefix);
export const keyLimit = value => protectedKey(value) ? 5600 : 4096;

export function chatEndpoint(base) {
  const clean = base.replace(/\/+$/, '');
  assert(clean, tr('请先配置 AI 服务地址'), 'NOT_CONFIGURED');
  const url = clean.endsWith('/chat/completions') ? clean : clean + '/chat/completions';
  assert(url.length <= 2048, tr('服务完整地址过长'));
  return url;
}

// The native app accepts a token once, returning only an opaque envelope.
// For the packaged app, a missing or failing bridge must never enable a plaintext write.
export function protectSettings(settings, host = globalThis) {
  const native = host.RixuNative;
  const key = settings.apiKey;
  if (!key || protectedKey(key)) return settings;
  if (!native?.postJson && !native?.protectApiKey && host.location?.protocol !== 'file:') return settings;
  const url = chatEndpoint(settings.apiBaseUrl);
  let sealed;
  try { sealed = native?.protectApiKey?.(url, key); }
  catch { /* Do not propagate provider or platform details into UI. */ }
  assert(typeof sealed === 'string' && /^rxk1:[a-zA-Z0-9_-]{39,5595}$/.test(sealed),
    tr('设备无法加密密钥，本次设置未保存。请重试，或清空密钥后继续离线使用。'), 'KEY_PROTECTION');
  return { ...settings, apiKey: sealed };
}

export function withoutProvider(settings) {
  return { ...settings, apiKey: '', apiBaseUrl: '', model: '' };
}
