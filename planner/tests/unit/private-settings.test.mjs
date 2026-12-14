import assert from 'node:assert/strict';
import test from 'node:test';
import { createRixu, createStorage, emptyState, parseBackup } from '../../web/src/index.js';

function planner() {
  const data = new Map();
  const storage = createStorage(() => ({ getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) }));
  const app = createRixu({ storage, host: {} });
  app.settings.update({ apiBaseUrl: 'https://first.invalid/v1', apiKey: 'fixture', model: 'mock' });
  return app;
}

test('only reuse the stored credential for the saved address', () => {
  const app = planner();
  app.settings.update({ model: 'other' });
  assert.equal(app.store.getState().settings.apiKey, 'fixture');
  app.settings.update({ apiBaseUrl: 'https://first.invalid/another-service' });
  assert.equal(app.store.getState().settings.apiKey, '');
  app.settings.update({ apiBaseUrl: 'https://second.invalid/v1', apiKey: 'replaced' });
  assert.equal(app.store.getState().settings.apiKey, 'replaced');
  assert.throws(() => app.settings.update({ apiBaseUrl: 'http://host.invalid' }), /HTTPS/);
  assert.equal(app.store.getState().settings.apiBaseUrl, 'https://second.invalid/v1');
  app.dispose();
});

test('old backup content survives without the remote configuration', () => {
  const app = planner();
  const backup = emptyState();
  backup.settings = { ...backup.settings, apiBaseUrl: 'http://legacy.invalid', apiKey: 'legacy', model: 'other' };
  backup.memos = [{ id: 'me_fixture', body: '旧备份示例', pinned: false, createdAt: 1, updatedAt: 2 }];
  const input = JSON.stringify(backup);
  assert.equal(parseBackup(input).settings.apiBaseUrl, '');
  app.settings.import(input);
  assert.equal(app.store.getState().memos[0].body, '旧备份示例');
  assert.equal(app.store.getState().settings.apiBaseUrl, 'https://first.invalid/v1');
  assert.equal(app.store.getState().settings.apiKey, 'fixture');
  const { settings } = JSON.parse(app.settings.export());
  assert.equal(settings.apiKey, '');
  assert.equal(settings.apiBaseUrl, '');
  assert.equal(settings.model, '');
  app.dispose();
});
