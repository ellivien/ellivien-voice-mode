import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { protectedTermsPath, regularSourceFiles } from './release-files.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const releaseMode = process.argv.includes('--release');
const snapshot = process.argv.includes('--snapshot');
const syntheticTestBearer = ['Bearer', 'openai-server-secret'].join(' ');
const protectedTermsFile = protectedTermsPath(root, process.env.EVM_PRIVATE_PATTERN_FILE);
const textExtensions = new Set([
  '', '.example', '.svg', '.cjs', '.css', '.html', '.js', '.json', '.md', '.mjs', '.txt', '.yml', '.yaml',
]);
const forbiddenFiles = [
  /(^|\/)\.env($|\.)/, /\.(?:pem|p12|key|pfx|jks|mp3|m4a|mp4|wav|ogg|webm|vrm|glb|gltf|sqlite|sqlite3|db)$/i,
  /(^|\/)(?:private|reference-audio|private-assets|node_modules|\.netlify|\.wrangler)(?:\/|$)/i,
];
const forbiddenContent = [
  ['OpenAI-style secret', /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/g],
  ['GitHub fine-grained token', /\bgithub_pat_[a-zA-Z0-9_]{30,}\b/g],
  ['Slack token', /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/g],
  ['Google key', /\bAIza[A-Za-z0-9_-]{35}\b/g],
  ['service token', /\b[A-Za-z0-9_-]{23,28}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{25,}\b/g],
  ['AWS access key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
  ['GitHub token', /\bgh[opsu]_[A-Za-z0-9]{30,}\b/g],
  ['private key', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g],
  ['literal bearer credential', /\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/g],
  ['local user path', /\/Users\/[A-Za-z0-9._-]+\//g],
  ['private portal coupling', /\bDEMO-Netlify\b/g],
];

function gitListedFiles() {
  if (!lstatSync(resolve(root, '.git'), { throwIfNoEntry: false })) return null;
  const top = execFileSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (realpathSync(top.trim()) !== realpathSync(root)) throw new Error('Unexpected source Git root.');
  return execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    { cwd: root, encoding: 'utf8' },
  ).split('\0').filter(Boolean);
}

function directoryListedFiles(directory = root, prefix = '') {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (['.git', '.netlify', '.wrangler'].includes(entry.name) || (snapshot && entry.name === 'node_modules')) {
      throw new Error('Unexpected metadata or dependencies in source copy: ' + entry.name);
    }
    if (!snapshot && ['.DS_Store', 'node_modules'].includes(entry.name)) continue;
    const name = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...directoryListedFiles(resolve(directory, entry.name), name));
    } else if (entry.isFile() || entry.isSymbolicLink()) {
      files.push(name);
    }
  }
  return files;
}

const names = snapshot ? directoryListedFiles() : gitListedFiles() ?? directoryListedFiles();
const listed = regularSourceFiles(root, names).sort();
const candidatePaths = new Set(listed.map(name => resolve(root, name)));
for (const name of listed) {
  let directory = dirname(resolve(root, name));
  while (!candidatePaths.has(directory)) {
    candidatePaths.add(directory);
    if (directory === root) break;
    directory = dirname(directory);
  }
}

const failures = [];
if (!listed.length) failures.push('Empty source candidate.');
let scanned = 0;
let images = 0;
const protectedTerms = protectedTermsFile
  ? readFileSync(resolve(root, protectedTermsFile), 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
  : [];
const escapePattern = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
for (const name of listed) {
  if (protectedTermsFile && resolve(root, protectedTermsFile) === resolve(root, name)) {
    failures.push(`${name}: protected terms file is included in candidate`);
    continue;
  }
  if (name !== '.env.example' && forbiddenFiles.some((pattern) => pattern.test(name))) {
    failures.push(`${name}: forbidden secret-bearing filename`);
    continue;
  }
  const fullPath = resolve(root, name);
  if (!lstatSync(fullPath).isFile()) {
    failures.push(`${name}: expected a regular file`);
    continue;
  }
  if (name.endsWith('.png') && name.startsWith('docs/visual-checks/')) {
    const data = readFileSync(fullPath);
    const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    let offset = signature.length;
    let ended = false;
    let allowed = data.subarray(0, offset).equals(signature);
    while (allowed && offset + 12 <= data.length && !ended) {
      const type = data.toString('ascii', offset + 4, offset + 8);
      // Screenshots must not carry arbitrary text, EXIF, or embedded profiles.
      allowed = ['IHDR', 'IDAT', 'IEND', 'PLTE', 'tRNS', 'sRGB', 'gAMA', 'pHYs', 'cHRM', 'bKGD'].includes(type);
      offset += data.readUInt32BE(offset) + 12;
      ended = type === 'IEND';
    }
    if (!allowed || !ended || offset !== data.length) failures.push(`${name}: malformed PNG or unreviewed metadata`);
    images++;
    continue;
  }
  if (!textExtensions.has(extname(name))) {
    failures.push(`${name}: file type requires a provenance or data review`);
    continue;
  }
  const source = readFileSync(fullPath, 'utf8');
  scanned += 1;
  if (source.includes('\0')) failures.push(`${name}: binary data in text file`);
  if (name === '.env.example' && source.split(/\r?\n/).some((line) =>
    line && !line.startsWith('#') && !/^(?:PORT=\d+|EVM_(?:(?:STT|MODEL|TTS)_(?:URL|TOKEN|FORMAT)|(?:STT|CHAT|TTS)_MODEL|TTS_VOICE|SPEECH_LANGUAGE|DRIVE_(?:WAKE|SEND)_PHRASE|READ_ALOUD_AVATAR_URL)=)$/.test(line))) {
    failures.push('.env.example: template must contain only empty provider settings and a port');
  }
  for (const [label, pattern] of forbiddenContent) {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(source))) {
      if (
        label === 'literal bearer credential' &&
        name === 'packages/server-routes/test/server-routes.test.js' &&
        match[0] === syntheticTestBearer
      ) continue;
      const line = source.slice(0, match.index).split('\n').length;
      failures.push(`${name}:${line}: ${label}`);
    }
  }
  for (const term of protectedTerms) {
    const pattern = new RegExp(`\\b${escapePattern(term)}\\b`, 'giu');
    const match = pattern.exec(source);
    if (!match) continue;
    const line = source.slice(0, match.index).split('\n').length;
    failures.push(`${name}:${line}: locally protected term`);
  }
  if (extname(name) === '.md') {
    for (const match of source.matchAll(/\]\(([^)]+)\)/g)) {
      const rawTarget = match[1].trim().replace(/^<|>$/g, '');
      if (/^(?:https?:|mailto:|#)/i.test(rawTarget)) continue;
      const target = decodeURIComponent(rawTarget.split('#')[0]);
      if (!target) continue;
      if (!candidatePaths.has(resolve(root, dirname(name), target))) {
        const line = source.slice(0, match.index).split('\n').length;
        failures.push(`${name}:${line}: relative Markdown link outside the candidate file set`);
      }
    }
  }
}

const manifests = listed.filter((name) => /(^|\/)package\.json$/.test(name));
const externalPackages = new Set();
for (const name of manifests) {
  const manifest = JSON.parse(readFileSync(resolve(root, name), 'utf8'));
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    for (const dependency of Object.keys(manifest[field] ?? {})) {
      if (!dependency.startsWith('@ellivien/')) externalPackages.add(dependency);
    }
  }
  if (releaseMode) {
    if (String(manifest.version ?? '').includes('private')) {
      failures.push(`${name}: retains a private version in release mode`);
    }
    if (manifest.license !== 'Apache-2.0') {
      failures.push(`${name}: declared licence must match the project licence for release review`);
    }
  }
}

if (releaseMode) {
  for (const required of [
    'LICENSE', 'CONTRIBUTING.md', 'SUPPORT.md', 'BRAND-POLICY.md', 'THIRD-PARTY-NOTICES.md',
  ]) {
    if (!listed.includes(required)) failures.push(`${required}: required for release mode`);
  }
}

if (failures.length) {
  console.error(`Release audit failed with ${failures.length} finding(s):`);
  for (const failure of failures) console.error(`- ${failure}`);
  process.exitCode = 1;
} else {
  console.log(`Release audit passed: ${scanned} text files and ${images} PNG screenshots checked.`);
  console.log(`External runtime or peer packages requiring licence review: ${
    [...externalPackages].sort().join(', ') || 'none'
  }.`);
  if (!releaseMode) {
    console.log('Pre-release mode: private manifests and UNLICENSED status are allowed.');
  }
  if (protectedTermsFile) {
    console.log(`Local protected-term list applied (${protectedTerms.length} entries).`);
  }
}
