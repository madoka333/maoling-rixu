import { assert, AppError } from '../core/errors.js';
import { buildContext } from './context.js';
import { buildMessages } from './prompt.js';
import { parseDecision } from './parse.js';
export function createAiService(store, client, decisions, clock = Date.now) {
  let active = null;
  return {
    cancel() { const current = active; active = null; current?.abort(); },
    get busy() { return active !== null; },
    previewContext: options => buildContext(store.getState(), new Date(clock()), options?.maxChars),
    async generate({ signal, maxChars } = {}) {
      assert(!active, '裁决正在生成，请等待或取消', 'BUSY');
      const controller = new AbortController();
      active = controller;
      const abort = () => controller.abort();
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) controller.abort();
      try {
        if (controller.signal.aborted) throw new AppError('CANCELLED', '已取消请求');
        const state = store.getState();
        const built = buildContext(state, new Date(clock()), maxChars);
        const response = await client.request(state.settings, buildMessages(built.context), { signal: controller.signal });
        if (controller.signal.aborted) throw new AppError('CANCELLED', '已取消请求');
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
