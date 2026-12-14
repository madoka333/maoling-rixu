import { normalizeEndpoint } from '../ai/client.js';
import { escapeHtml } from '../core/dom.js';

// Never echo an invalid address. It might include a credential or query string.
export function requestTarget(settings) {
  if (!settings?.apiBaseUrl?.trim()) return null;
  try {
    const endpoint = new URL(normalizeEndpoint(settings.apiBaseUrl));
    return { host: endpoint.host, url: endpoint.href, model: settings.model?.trim() || '未填模型' };
  } catch { return null; }
}

export function testTargetText(settings) {
  const target = requestTarget(settings);
  if (!target) return '请先填写有效的 HTTPS 服务地址。';
  return '测试将向 ' + target.url + ' 发送一条测试文本，使用模型 ' + target.model + '。';
}

export function renderDestination(settings) {
  const target = requestTarget(settings);
  if (!target) return '<p class="send-destination">请先在设置中填写有效的 HTTPS 服务地址。</p>';
  return '<div class="send-destination" data-send-target><bdi>' + escapeHtml(target.host) +
    '</bdi><span>' + escapeHtml(target.model) + '</span><small dir="ltr">' + escapeHtml(target.url) + '</small></div>';
}
