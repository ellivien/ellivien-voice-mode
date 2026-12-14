import { lstatSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

export function protectedTermsPath(root, configured) {
  const file = resolve(root, configured || '.release-private-patterns.local');
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!configured && !stat) return undefined;
  if (!stat?.isFile()) throw new Error('Expected a regular protected-term list.');
  return file;
}

// Git can list a tracked file whose working-tree directory has been replaced
// with a link. Inspect each component before accessing anything beneath it.
export function regularSourceFiles(root, names) {
  return names.filter((name) => {
    const parts = name.split('/');
    if (isAbsolute(name) || parts.some(part => !part || part === '.' || part === '..')) {
      throw new Error('Invalid source path in file list.');
    }
    let current = root;
    for (const [index, part] of parts.entries()) {
      current = join(current, part);
      const stat = lstatSync(current, { throwIfNoEntry: false });
      if (!stat) return false; // A tracked file can be deleted locally.
      const regular = index === parts.length - 1 ? stat.isFile() : stat.isDirectory();
      if (!regular) throw new Error('Expected regular source files and directories: ' + name);
    }
    return true;
  });
}
