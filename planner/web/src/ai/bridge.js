import { tr } from '../i18n/index.js';
import { AppError } from '../core/errors.js';
let sequence = 0;
// Install once at boot. Keep the app's back handler intact.
export function createNativeTransport(host = globalThis) {
  const pending = new Map();
  const bridge = host.RixuBridge ?? (host.RixuBridge = {});
  const previous = bridge.resolve;
  const resolve = (requestId, response) => {
    const entry = pending.get(requestId);
    if (entry) entry.finish(null, response);
    else if (typeof previous === 'function') previous(requestId, response);
  };
  bridge.resolve = resolve;
  return {
    post(url, headers, body, signal) {
      return new Promise((done, fail) => {
        if (signal?.aborted) return fail(new AppError('CANCELLED', tr('已取消请求')));
        if (!host.RixuNative?.postJson) return fail(new AppError('BRIDGE_MISSING', tr('安卓网络桥不可用')));
        const requestId = `req_${Date.now()}_${++sequence}`;
        const abort = () => finish(new AppError('CANCELLED', tr('已取消请求')));
        const finish = (error, response) => {
          pending.delete(requestId);
          signal?.removeEventListener('abort', abort);
          clearTimeout(timer);
          if (error) fail(error); else done(response);
        };
        const timer = setTimeout(() => finish(new AppError('TIMEOUT', tr('请求超时，请重试'))), 75000);
        pending.set(requestId, { finish });
        signal?.addEventListener('abort', abort, { once: true });
        try { host.RixuNative.postJson(requestId, url, JSON.stringify(headers), body); }
        catch { finish(new AppError('NETWORK', tr('原生网络请求失败'))); }
      });
    },
    dispose() {
      for (const entry of pending.values()) entry.finish(new AppError('CANCELLED', tr('网络桥已关闭')));
      if (bridge.resolve === resolve) {
        if (previous) bridge.resolve = previous; else delete bridge.resolve;
      }
    }
  };
}
