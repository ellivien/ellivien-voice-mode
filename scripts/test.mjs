// Scope discovery to the workspace. Review copies under release/ contain
// their own tests and may represent an older snapshot.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const files = [];
for (const workspace of ['apps', 'packages']) {
  for (const name of readdirSync(join(root, workspace))) {
    const directory = join(root, workspace, name, 'test');
    if (!existsSync(directory)) continue;
    for (const file of readdirSync(directory)) {
      if (/\.test\.(?:js|mjs|cjs)$/.test(file)) files.push(join(directory, file));
    }
  }
}
if (!files.length) throw new Error('No workspace tests found.');
files.push(join(root, 'scripts', 'release-files.test.mjs'));
const child = spawnSync(process.execPath, ['--test', ...process.argv.slice(2), ...files.sort()], { cwd: root, stdio: 'inherit' });
if (child.error) throw child.error;
process.exitCode = child.status ?? 1;
