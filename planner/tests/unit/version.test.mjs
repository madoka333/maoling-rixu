import test from 'node:test';
import assert from 'node:assert/strict';
import { validateVersionMetadata } from '../../scripts/version.mjs';
const pkg = { version: '1.2.0', androidVersionCode: 5 };
const lock = { version: '1.2.0', packages: { '': { version: '1.2.0' } } };
test('release metadata agrees across package and lockfile', () => {
  assert.deepEqual(validateVersionMetadata(pkg, lock), { version: '1.2.0', versionCode: 5 });
});
test('build rejects metadata drift and unsafe output names', () => {
  assert.throws(() => validateVersionMetadata(pkg, { ...lock, version: '1.1.0' }), /out of sync/);
  assert.throws(() => validateVersionMetadata(pkg, { ...lock, packages: { '': { version: '1.1.0' } } }), /out of sync/);
  assert.throws(() => validateVersionMetadata({ ...pkg, version: '../bad' }, lock), /safe release/);
  assert.throws(() => validateVersionMetadata({ ...pkg, androidVersionCode: 0 }, lock), /version code/);
  assert.throws(() => validateVersionMetadata({ ...pkg, androidVersionCode: 5.5 }, lock), /version code/);
});
