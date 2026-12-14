const SNAPSHOT_VERSION = 1;

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function wholeTerm(value) {
  const escaped = escapeRegExp(value);
  const word = '[\\p{L}\\p{N}_]';
  const prefix = /^[\p{L}\p{N}_]/u.test(value) ? `(?<!${word})` : '';
  const suffix = /[\p{L}\p{N}_]$/u.test(value) ? `(?!${word})` : '';
  return `${prefix}${escaped}${suffix}`;
}

export function heardAsAliases(value) {
  return (Array.isArray(value) ? value : [value]).flatMap(part =>
    typeof part === 'string' ? part.split(',').map(alias => alias.trim()).filter(Boolean) : []);
}

function matchKey(from, caseSensitive) {
  return caseSensitive ? 'exact:' + from : 'fold:' + from.toLocaleLowerCase();
}

export function normalizeSttFixes(value) {
  if (!Array.isArray(value)) return Object.freeze([]);
  const entries = new Map();
  for (const rule of value) {
    const to = String(rule?.to ?? '').trim();
    if (!to) continue;
    const caseSensitive = rule.caseSensitive === true;
    for (const from of heardAsAliases(rule.from)) {
      const key = matchKey(from, caseSensitive);
      entries.delete(key);
      entries.set(key, Object.freeze({ from, to, caseSensitive }));
    }
  }
  return Object.freeze([...entries.values()]);
}

export function applySttFixes(text, entries = []) {
  const original = String(text ?? '');
  const matches = [];
  for (const { from, to, caseSensitive } of normalizeSttFixes(entries)) {
    const pattern = new RegExp(wholeTerm(from), caseSensitive ? 'gu' : 'giu');
    for (const match of original.matchAll(pattern)) {
      matches.push({ start: match.index, end: match.index + match[0].length, to, caseSensitive });
    }
  }
  // Apply each heard phrase once, preferring the longest alias beginning here.
  // A replacement can contain a shorter alias and must never be re-transcribed.
  matches.sort((a, b) => a.start - b.start || b.end - a.end || Number(b.caseSensitive) - Number(a.caseSensitive));
  let cursor = 0;
  const output = [];
  for (const { start, end, to } of matches) {
    if (start < cursor) continue;
    output.push(original.slice(cursor, start), to);
    cursor = end;
  }
  output.push(original.slice(cursor));
  return output.join('');
}

function entriesFromSnapshot(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object' && Array.isArray(value.entries)) return value.entries;
  return [];
}

export function createSttFixes({ entries = [], persistence, now = () => new Date(), onChange } = {}) {
  if (persistence !== undefined && (
    typeof persistence?.load !== 'function' || typeof persistence?.save !== 'function'
  )) {
    throw new TypeError('persistence requires load and save functions.');
  }
  if (typeof now !== 'function') throw new TypeError('now must be a function.');
  if (onChange !== undefined && typeof onChange !== 'function') {
    throw new TypeError('onChange must be a function when supplied.');
  }

  let current = normalizeSttFixes(entries);
  let revision = 0;
  const observers = new Set(onChange ? [onChange] : []);

  const snapshot = () => Object.freeze({
    version: SNAPSHOT_VERSION,
    revision,
    entries: current,
  });

  const emit = () => {
    const value = snapshot();
    for (const observer of observers) {
      try { observer(value); } catch { /* Observers cannot interrupt edits. */ }
    }
    return value;
  };

  const replace = async (nextEntries) => {
    if (!Array.isArray(nextEntries)) throw new TypeError('entries must be an array.');
    const next = normalizeSttFixes(nextEntries);
    const saved = Object.freeze({
      version: SNAPSHOT_VERSION,
      savedAt: now().toISOString(),
      entries: next,
    });
    await persistence?.save(saved);
    current = next;
    revision += 1;
    return emit();
  };

  return Object.freeze({
    get snapshot() { return snapshot(); },

    subscribe(observer) {
      if (typeof observer !== 'function') throw new TypeError('observer must be a function.');
      observers.add(observer);
      return () => observers.delete(observer);
    },

    apply(text) { return applySttFixes(text, current); },

    async load() {
      if (!persistence) return snapshot();
      const loaded = await persistence.load();
      current = normalizeSttFixes(entriesFromSnapshot(loaded));
      revision += 1;
      return emit();
    },

    replace,

    upsert(entry) {
      const normalized = normalizeSttFixes([entry]);
      if (!normalized.length) throw new TypeError('A fix requires non-empty from and to values.');
      return replace([...current, ...normalized]);
    },

    remove(from, { caseSensitive = false } = {}) {
      const keys = new Set(heardAsAliases(from).map(alias => matchKey(alias, caseSensitive)));
      if (!keys.size) throw new TypeError('remove requires a non-empty from value.');
      return replace(current.filter(item => !keys.has(matchKey(item.from, item.caseSensitive))));
    },

    export() {
      return Object.freeze({ version: SNAPSHOT_VERSION, entries: current });
    },
  });
}
