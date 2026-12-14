import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const suites = readdirSync(new URL('../tests/e2e/', import.meta.url))
  .filter(name => name.endsWith('.mjs') && name !== 'fixtures.mjs').sort();
const failed = [];
for (const name of suites) {
  console.log('▶ ' + name);
  const run = spawnSync(process.execPath, ['tests/e2e/' + name], { cwd: root, stdio: 'inherit' });
  if (run.status !== 0) failed.push(name);
}
if (failed.length) {
  console.error('Failed suites: ' + failed.join(', '));
  process.exitCode = 1;
}
