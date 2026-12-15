import { tr } from '../i18n/index.js';
import { assert, AppError } from '../core/errors.js';
import { buildContext, reviewStamp } from './context.js';
import { buildMessages } from './prompt.js';
import { parseDecision } from './parse.js';
export function createAiService(store, client, decisions, clock = Date.now) {
  let active = null;
  return {
    cancel() { const current = active; active = null; current?.abort(); },
    get busy() { return active !== null; },
    previewContext(options = {}) {
      const state = store.getState();
      const built = buildContext(state, new Date(clock()), options.maxChars, options);
      return { ...built, review: reviewStamp(state.settings, built) };
    },
    async generate({ signal, maxChars, includeMemos = false, review } = {}) {
      assert(!active, tr('建议正在生成，请等待或取消'), 'BUSY');
      const controller = new AbortController();
      active = controller;
      const abort = () => controller.abort();
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) controller.abort();
      try {
        if (controller.signal.aborted) throw new AppError('CANCELLED', tr('已取消请求'));
        const state = store.getState();
        const built = buildContext(state, new Date(clock()), maxChars, { includeMemos });
        if (review !== undefined) {
          assert(review === reviewStamp(state.settings, built), tr('发送内容或服务已变化，请重新核对。'), 'REVIEW_CHANGED');
        }
        const response = await client.request(state.settings, buildMessages(built.context, state.settings.language), { signal: controller.signal });
        if (controller.signal.aborted) throw new AppError('CANCELLED', tr('已取消请求'));
        const parsed = parseDecision(response.content, state.plans, clock());
        const decisionId = decisions.save({ result: parsed.result, contextHash: built.contextHash, model: state.settings.model });
        return { decisionId, rejected: parsed.rejected, stats: built.stats };
      } finally {
        signal?.removeEventListener('abort', abort);
        if (active === controller) active = null;
      }
    }
  };
}
