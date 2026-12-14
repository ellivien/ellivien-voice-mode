import { execFileSync } from 'node:child_process';
import { constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, renameSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { protectedTermsPath, regularSourceFiles } from './release-files.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const git = (...args) => execFileSync('git', ['--no-optional-locks', ...args], { cwd: root, encoding: 'utf8' });
if (realpathSync(git('rev-parse', '--show-toplevel').trim()) !== realpathSync(root)) {
  throw new Error('Run the review export from the source Git checkout.');
}

// Both audits resolve paths relative to their own source tree.
const auditEnv = { ...process.env };
const terms = protectedTermsPath(root, auditEnv.EVM_PRIVATE_PATTERN_FILE);
if (terms) auditEnv.EVM_PRIVATE_PATTERN_FILE = terms;
const audit = (directory, ...flags) => execFileSync(process.execPath, ['scripts/release-audit.mjs', '--release', ...flags], {
  cwd: directory, env: auditEnv, stdio: 'inherit',
});
audit(root);
const listed = git('ls-files', '--cached', '--others', '--exclude-standard', '-z').split('\0').filter(Boolean);
const names = regularSourceFiles(root, listed);
const allowed = [
  /^(?:\.env\.example|\.gitignore|LICENSE|package\.json|README\.md|AGENTS\.md|SUPPORT\.md|BRAND-POLICY\.md|THIRD-PARTY-NOTICES\.md|CONTRIBUTING\.md)$/,
  /^\.github\/workflows\/verify\.yml$/,
  /^docs\/[A-Z0-9-]+\.md$/, /^guides\/[A-Z0-9-]+\.md$/, /^docs\/visual-checks\/[\w-]+\.png$/,
  /^apps\/demo\/(?:demo\.css|index\.html|server\.mjs|package\.json)$/,
  /^packages\/[\w-]+\/package\.json$/,
  /^(?:apps\/demo|packages\/[\w-]+)\/(?:src|test)\/[\w.-]+\.(?:js|mjs|css)$/,
  /^scripts\/(?:check-demo|export-review|release-audit|release-files(?:\.test)?|test)\.mjs$/,
];
for (const name of names) {
  if (!allowed.some((pattern) => pattern.test(name))) throw new Error('Review unexpected source path before export: ' + name);
}
const releases = join(root, 'release');
git('check-ignore', '--quiet', 'release/review-snapshot/');
mkdirSync(releases, { recursive: true });
if (lstatSync(releases).isSymbolicLink()) throw new Error('Expected release/ inside the checkout.');
const work = mkdtempSync(join(releases, '.in-progress-'));
for (const name of names) {
  const destination = join(work, name);
  mkdirSync(dirname(destination), { recursive: true });
  copyFileSync(join(root, name), destination, constants.COPYFILE_EXCL);
}
audit(work, '--snapshot');
const completed = join(releases, basename(work).replace('.in-progress-', 'source-review-'));
renameSync(work, completed);
console.log('Local review copy: ' + relative(root, completed) + ' (' + names.length + ' files)');
