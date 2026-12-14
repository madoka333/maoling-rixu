import fs from 'node:fs';
import path from 'node:path';

export function validateVersionMetadata(pkg, lock) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(pkg.version || '')) {
    throw new Error('package.json version must be a safe release version');
  }
  if (!Number.isInteger(pkg.androidVersionCode) || pkg.androidVersionCode < 1 || pkg.androidVersionCode > 2100000000) {
    throw new Error('package.json androidVersionCode must be a positive Android version code');
  }
  if (lock.version !== pkg.version || lock.packages?.['']?.version !== pkg.version) {
    throw new Error('package-lock.json version is out of sync; update it with npm version');
  }
  return { version: pkg.version, versionCode: pkg.androidVersionCode };
}

export function readBuildVersion(root) {
  return validateVersionMetadata(
    JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')),
    JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'))
  );
}
