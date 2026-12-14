import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmdirSync,
  rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { protectedTermsPath, regularSourceFiles } from './release-files.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

function fixture(t) {
  const releases = join(root, 'release');
  const created = mkdirSync(releases, { recursive: true });
  assert.ok(lstatSync(releases).isDirectory());
  const work = mkdtempSync(join(releases, '.audit-test-'));
  t.after(() => {
    rmSync(work, { recursive: true });
    if (created && !readdirSync(releases).length) rmdirSync(releases);
  });
  return work;
}

test('the source list keeps regular files, skips local deletions and rejects linked directories', t => {
  const work = fixture(t);
  mkdirSync(join(work, 'src'));
  writeFileSync(join(work, 'src', 'demo.js'), '');
  assert.deepEqual(regularSourceFiles(work, ['deleted.js', 'src/demo.js']), ['src/demo.js']);
  symlinkSync('src', join(work, 'link'), 'dir');
  assert.throws(() => regularSourceFiles(work, ['link/demo.js']), /regular source files/);
});

test('the history-free audit checks owner terms, relative links and repository metadata', t => {
  const work = fixture(t);
  const copy = join(work, 'copy');
  mkdirSync(join(copy, 'scripts'), { recursive: true });
  for (const name of ['release-audit.mjs', 'release-files.mjs']) {
    copyFileSync(join(root, 'scripts', name), join(copy, 'scripts', name));
  }
  assert.equal(protectedTermsPath(work), undefined);
  const term = 'synthetic-review-marker';
  writeFileSync(join(work, '.release-private-patterns.local'), term);
  const list = protectedTermsPath(work);
  const audit = () => spawnSync(process.execPath, ['scripts/release-audit.mjs', '--snapshot'], {
    cwd: copy, env: { EVM_PRIVATE_PATTERN_FILE: list }, encoding: 'utf8',
  });
  const readme = join(copy, 'README.md');
  writeFileSync(readme, term);
  const privateResult = audit();
  assert.equal(privateResult.status, 1);
  assert.match(privateResult.stderr, /README\.md:1: locally protected term/);
  assert.ok(!privateResult.stderr.includes(term));

  writeFileSync(join(work, 'local.md'), '');
  writeFileSync(readme, '[Missing from copy](../local.md)');
  assert.match(audit().stderr, /outside the candidate file set/);
  writeFileSync(readme, '[Scanner](scripts/release-audit.mjs)');
  const clean = audit();
  assert.equal(clean.status, 0, clean.stderr);

  mkdirSync(join(copy, '.git'));
  assert.match(audit().stderr, /Unexpected metadata/);
});
