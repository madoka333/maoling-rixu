import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRixu, emptyState, browserPost } from '../../web/src/index.js';
test('真实本地 HTTP：生成、保存、应用、撤回；无真实 API 消费', async () => {
  const now = +new Date(2026, 9, 20, 10);
  let received;
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    received = { path: req.url, headers: req.headers, body: JSON.parse(body) };
    const context = JSON.parse(received.body.messages[1].content);
    const planId = context.plans[0].id;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
      verdict: '先做报告', summary: '', order: [{ plan_id: planId, rank: 1,
        suggested_date: '2026-10-20', suggested_start: '12:30', duration_min: 30, why: '留出时间' }],
      next_action: null, warnings: [], defer: []
    }) } }] }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    // Only this test transport maps the reserved HTTPS origin to a loopback HTTP fixture.
    const post = (url, headers, body, signal) => {
      assert.equal(new URL(url).origin, 'https://model.invalid');
      return browserPost('http://127.0.0.1:' + server.address().port + new URL(url).pathname, headers, body, signal);
    };
    const app = createRixu({ post, clock: () => now,
      storage: { load: () => ({ state: emptyState(), error: null }), save: () => null } });
    app.settings.update({ apiBaseUrl: 'https://model.invalid/v1', apiKey: 'test-only', model: 'mock' });
    app.plans.create({ title: '报告', date: '2026-10-20', start: '11:00', durationMin: 45 });
    const generated = await app.ai.generate();
    assert.equal(received.path, '/v1/chat/completions');
    assert.equal(received.headers.authorization, 'Bearer test-only');
    assert.equal(received.body.model, 'mock');
    assert.ok(!JSON.stringify(received.body).includes('test-only'));
    const token = app.decisions.apply(generated.decisionId);
    assert.equal(app.store.getState().plans[0].start, '12:30');
    app.decisions.undo(token);
    assert.equal(app.store.getState().plans[0].start, '11:00');
    app.dispose();
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
