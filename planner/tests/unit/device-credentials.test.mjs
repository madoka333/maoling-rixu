import test from 'node:test';
import assert from 'node:assert/strict';
import { createRixu, createStorage, emptyState, STORAGE_KEY } from '../../web/src/index.js';
import { createAiClient } from '../../web/src/ai/client.js';

const endpoint = 'https://service.invalid/v1';
const envelope = 'rxk1:' + 'C'.repeat(66);
function setup() {
  const data = new Map();
  const localStorage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
  const requests = [];
  const host = {
    location: { protocol: 'file:' }, localStorage,
    RixuNative: {
      protectApiKey(url, secret) {
        assert.equal(url, endpoint + '/chat/completions');
        assert.equal(secret, 'sample');
        return envelope;
      },
      postJson(id, url, headers, body) {
        requests.push({ url, headers: JSON.parse(headers), body });
        host.RixuBridge.resolve(id, { ok: true, status: 200, body: JSON.stringify({ choices: [{ message: { content: 'OK' } }] }) });
      }
    }
  };
  const storage = createStorage(() => localStorage, host);
  return { host, storage, data, localStorage, requests, open: () => createRixu({ host, storage }) };
}

test('packaged credentials stay opaque on disk, after reload and on a native request', async () => {
  const f = setup(), app = f.open();
  app.settings.update({ apiBaseUrl: endpoint, apiKey: 'sample', model: 'mock' });
  assert.equal(app.store.getState().settings.apiKey, envelope);
  assert.ok(!f.data.get(STORAGE_KEY).includes('sample'));
  app.dispose();
  const reloaded = f.open();
  const config = reloaded.store.getState().settings;
  assert.equal(config.apiKey, envelope);
  await reloaded.client.testConnection(config);
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].headers.credentialEnvelope, envelope);
  assert.equal(f.requests[0].headers.Authorization, undefined);
  assert.ok(!f.requests[0].body.includes(envelope));
  assert.ok(!reloaded.settings.export().includes(envelope));
  reloaded.settings.import(JSON.stringify(emptyState()));
  assert.equal(reloaded.store.getState().settings.apiKey, envelope);
  reloaded.settings.update({ apiBaseUrl: 'https://elsewhere.invalid/v1' });
  assert.equal(reloaded.store.getState().settings.apiKey, '');
  assert.ok(!f.data.get(STORAGE_KEY).includes(envelope));
  reloaded.dispose();
});

test('missing, throwing and malformed native responses never fall back to a plaintext write', () => {
  for (const result of [undefined, () => '', () => 'sample', () => { throw Error('detail'); }]) {
    const f = setup(), app = f.open();
    f.host.RixuNative.protectApiKey = result;
    app.settings.update({ theme: 'dark' });
    const before = f.data.get(STORAGE_KEY);
    assert.throws(() => app.settings.update({ apiBaseUrl: endpoint, apiKey: 'sample' }), { code: 'KEY_PROTECTION' });
    assert.equal(f.data.get(STORAGE_KEY), before);
    assert.equal(app.store.getState().settings.apiKey, '');
    app.dispose();
  }
});

test('a failed settings save keeps the previous credentials and reports failure', () => {
  const f = setup(), app = f.open();
  app.settings.update({ apiBaseUrl: endpoint, apiKey: 'sample' });
  f.localStorage.setItem = () => { throw Error('quota'); };
  assert.throws(() => app.settings.update({ apiKey: '' }), { code: 'PERSIST_FAILED' });
  assert.equal(app.store.getState().settings.apiKey, envelope);
  app.dispose();
});

test('browser transport never sends a native envelope', async () => {
  let calls = 0;
  const client = createAiClient({ post: () => { calls++; } });
  await assert.rejects(client.testConnection({ apiBaseUrl: endpoint, apiKey: envelope, model: 'mock' }),
    { code: 'KEY_PROTECTION' });
  assert.equal(calls, 0);
});

test('a legacy credential is removed from all upgrade snapshots and protected on first save', () => {
  const f = setup(), old = emptyState();
  old.schemaVersion = 2;
  Object.assign(old.settings, { apiBaseUrl: endpoint, apiKey: 'sample', model: 'mock' });
  f.data.set(STORAGE_KEY, JSON.stringify(old));
  const app = f.open();
  app.settings.update({ theme: 'dark' });
  for (const v of [3, 4, 5, 6]) {
    const saved = JSON.parse(f.data.get(STORAGE_KEY + '.before-v' + v));
    assert.equal(saved.schemaVersion, 2);
    assert.equal(saved.settings.apiKey + saved.settings.model + saved.settings.apiBaseUrl, '');
  }
  assert.ok([...f.data.values()].every(text => !text.includes('sample')));
  app.dispose();
});
