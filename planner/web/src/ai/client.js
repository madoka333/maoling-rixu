import { tr } from '../i18n/index.js';
import { chatEndpoint, protectedKey } from '../core/credentials.js';
import { AppError, assert } from '../core/errors.js';
import { settingsFields } from '../domain/validation.js';
const LIMIT = 1024 * 1024;
const BODY_LIMIT = 2 * 1024 * 1024;
export function normalizeEndpoint(base) {
  return chatEndpoint(settingsFields({ apiBaseUrl: base }).apiBaseUrl);
}
export async function browserPost(url, headers, body, signal, fetchFn = globalThis.fetch) {
  assert(!headers.credentialEnvelope, tr('设备凭证不能通过浏览器发送'), 'KEY_PROTECTION');
  const response = await fetchFn(url, { method: 'POST', headers, body, signal, redirect: 'error',
    credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (Number(response.headers.get('content-length')) > LIMIT) {
    await response.body?.cancel();
    throw new AppError('RESPONSE_TOO_LARGE', tr('AI 响应超过 1 MB，请减少输出长度'));
  }
  assert(response.body, tr('AI 响应为空'), 'AI_RESPONSE');
  const reader = response.body.getReader(), chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > LIMIT) throw new AppError('RESPONSE_TOO_LARGE', tr('AI 响应超过 1 MB'));
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return { ok: response.ok, status: response.status, body: new TextDecoder().decode(bytes) };
}
export function createAiClient({ post = browserPost, timeoutMs = 75000, nativeCredentials = false } = {}) {
  async function request(config, messages, { signal, maxTokens = 1200 } = {}) {
    const settings = settingsFields(config), url = normalizeEndpoint(settings.apiBaseUrl);
    assert(settings.model, tr('请先填写模型名'), 'NOT_CONFIGURED');
    const sealed = protectedKey(settings.apiKey);
    assert(!sealed || nativeCredentials, tr('请在此设备上重新配置密钥'), 'KEY_PROTECTION');
    const controller = new AbortController();
    let timedOut = false, timer;
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) controller.abort();
    const headers = { 'Content-Type': 'application/json' };
    if (sealed) headers.credentialEnvelope = settings.apiKey;
    else if (settings.apiKey) headers.Authorization = `Bearer ${settings.apiKey}`;
    const body = JSON.stringify({ model: settings.model, messages, temperature: 0.2,
      max_tokens: maxTokens, stream: false });
    assert(new TextEncoder().encode(body).length <= BODY_LIMIT, tr('请求体超过 2 MB，请换更小的图片'), 'REQUEST_TOO_LARGE');
    const started = Date.now();
    let abortListener;
    const cancelled = new Promise((_, reject) => {
      abortListener = () => reject(new AppError(timedOut ? 'TIMEOUT' : 'CANCELLED',
        timedOut ? tr('请求超过时限，请检查服务或重试') : tr('已取消请求')));
      controller.signal.addEventListener('abort', abortListener, { once: true });
      if (controller.signal.aborted) abortListener();
    });
    timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    try {
      if (controller.signal.aborted) await cancelled;
      const response = await Promise.race([post(url, headers, body, controller.signal), cancelled]);
      if (controller.signal.aborted) await cancelled;
      if (!response.ok) {
        const status = response.status;
        const code = [401, 403].includes(status) ? 'AUTH' : status === 429 ? 'RATE_LIMIT'
          : status >= 500 ? 'SERVER' : status ? 'HTTP' : 'NETWORK';
        const message = { AUTH: tr('Key 无效或无权限，请检查配置'), RATE_LIMIT: tr('请求过于频繁，请稍后重试'),
          SERVER: tr('AI 服务暂时不可用，请稍后重试'), HTTP: tr('AI 服务拒绝请求，请检查模型和地址'),
          NETWORK: (typeof response.error === 'string' && response.error)
            || tr('网络失败，请检查地址、网络或浏览器跨域配置') }[code];
        throw new AppError(code, message, { status });
      }
      assert(typeof response.body === 'string' && new TextEncoder().encode(response.body).length <= LIMIT,
        tr('AI 响应超过 1 MB 或为空'), 'RESPONSE_TOO_LARGE');
      let payload;
      try { payload = JSON.parse(response.body); } catch { throw new AppError('AI_RESPONSE', tr('服务返回的不是 JSON')); }
      const content = payload?.choices?.[0]?.message?.content;
      assert(typeof content === 'string' && content.trim(), tr('服务未返回有效内容，请检查模型兼容性'), 'AI_RESPONSE');
      return { content, status: response.status, elapsedMs: Date.now() - started };
    } catch (e) {
      if (controller.signal.aborted) throw new AppError(timedOut ? 'TIMEOUT' : 'CANCELLED',
        timedOut ? tr('请求超时，请重试') : tr('已取消请求'));
      if (e instanceof AppError) throw e;
      throw new AppError('NETWORK', tr('请求失败，请检查网络、服务地址或浏览器 CORS 设置'));
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      controller.signal.removeEventListener('abort', abortListener);
    }
  }
  return { request, testConnection: (config, options = {}) =>
    request(config, [{ role: 'user', content: 'Reply OK' }], { ...options, maxTokens: 8 }) };
}
