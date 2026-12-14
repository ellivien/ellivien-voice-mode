const SNAPSHOT_VERSION = 1;
const ARPABET_PREFIX = /^ARPABET:\s*/i;
const PHONEME_TAGS = /^<\|phoneme_start\|>(.*?)<\|phoneme_end\|>$/i;

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function pronunciationPattern(value, caseSensitive) {
  const escaped = escapeRegExp(value);
  const word = '[\\p{L}\\p{N}_]';
  const prefix = /^[\p{L}\p{N}_]/u.test(value) ? `(?<!${word})` : '';
  const suffix = /[\p{L}\p{N}_]$/u.test(value) ? `(?!${word})` : '';
  return new RegExp(`${prefix}${escaped}${suffix}`, caseSensitive ? 'gu' : 'giu');
}

export function getArpabet(speakAs) {
  const value = String(speakAs ?? '').trim();
  if (ARPABET_PREFIX.test(value)) return value.replace(ARPABET_PREFIX, '').trim();
  return value.match(PHONEME_TAGS)?.[1]?.trim() ?? '';
}

export function normalizeTtsPronunciations(value) {
  if (!Array.isArray(value)) return Object.freeze([]);
  const seen = new Set();
  const entries = [];

  for (let index = value.length - 1; index >= 0; index -= 1) {
    const match = String(value[index]?.match ?? value[index]?.from ?? '').trim();
    const speakAs = String(value[index]?.speakAs ?? value[index]?.to ?? '').trim();
    const caseSensitive = value[index]?.caseSensitive === true;
    if (!match || !speakAs) continue;
    const key = `${caseSensitive ? '1' : '0'}:${match.toLocaleLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    entries.unshift(Object.freeze({ match, speakAs, caseSensitive }));
  }
  return Object.freeze(entries);
}

export function applyTtsPronunciations(text, entries = []) {
  let output = String(text ?? '');
  for (const entry of normalizeTtsPronunciations(entries)) {
    if (getArpabet(entry.speakAs)) continue;
    output = output.replace(
      pronunciationPattern(entry.match, entry.caseSensitive),
      () => entry.speakAs,
    );
  }
  return output;
}

export function buildProviderPronunciationItems(entries = [], text) {
  return Object.freeze(normalizeTtsPronunciations(entries).flatMap((entry) => {
    const phonemes = getArpabet(entry.speakAs);
    if (!phonemes || (typeof text === 'string' && !pronunciationPattern(entry.match, entry.caseSensitive).test(text))) return [];
    return [Object.freeze({
      key: entry.match,
      value: phonemes,
      caseSensitive: entry.caseSensitive,
    })];
  }));
}

function entriesFromSnapshot(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object' && Array.isArray(value.entries)) return value.entries;
  return [];
}

export function createTtsPronunciations({
  entries = [],
  persistence,
  now = () => new Date(),
  onChange,
} = {}) {
  if (persistence !== undefined && (
    typeof persistence?.load !== 'function' || typeof persistence?.save !== 'function'
  )) {
    throw new TypeError('persistence requires load and save functions.');
  }
  if (typeof now !== 'function') throw new TypeError('now must be a function.');
  if (onChange !== undefined && typeof onChange !== 'function') {
    throw new TypeError('onChange must be a function when supplied.');
  }

  let current = normalizeTtsPronunciations(entries);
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
    const next = normalizeTtsPronunciations(nextEntries);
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

    apply(text) { return applyTtsPronunciations(text, current); },
    providerItems(text) { return buildProviderPronunciationItems(current, text); },

    async load() {
      if (!persistence) return snapshot();
      current = normalizeTtsPronunciations(entriesFromSnapshot(await persistence.load()));
      revision += 1;
      return emit();
    },

    replace,

    upsert(entry) {
      const normalized = normalizeTtsPronunciations([entry]);
      if (normalized.length !== 1) {
        throw new TypeError('A pronunciation requires non-empty match and speakAs values.');
      }
      const next = normalized[0];
      const key = next.match.toLocaleLowerCase();
      return replace([
        ...current.filter((item) => (
          item.match.toLocaleLowerCase() !== key || item.caseSensitive !== next.caseSensitive
        )),
        next,
      ]);
    },

    remove(match, { caseSensitive = false } = {}) {
      const key = String(match ?? '').trim().toLocaleLowerCase();
      if (!key) throw new TypeError('remove requires a non-empty match value.');
      return replace(current.filter((item) => (
        item.match.toLocaleLowerCase() !== key || item.caseSensitive !== caseSensitive
      )));
    },

    export() { return Object.freeze({ version: SNAPSHOT_VERSION, entries: current }); },
  });
}
