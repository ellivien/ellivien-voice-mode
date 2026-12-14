import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyTtsPronunciations,
  buildProviderPronunciationItems,
  createTtsPronunciations,
  normalizeTtsPronunciations,
} from '../src/tts-pronunciations.js';

test('starts with neutral empty defaults and accepts legacy field names', () => {
  assert.deepEqual(normalizeTtsPronunciations(), []);
  assert.deepEqual(normalizeTtsPronunciations([{ from: 'SQL', to: 'sequel' }]), [
    { match: 'SQL', speakAs: 'sequel', caseSensitive: false },
  ]);
});

test('changes only spoken text and respects whole terms', () => {
  const written = 'Read SQL, then PostgreSQL.';
  const spoken = applyTtsPronunciations(written, [{ match: 'SQL', speakAs: 'sequel' }]);
  assert.equal(spoken, 'Read sequel, then PostgreSQL.');
  assert.equal(written, 'Read SQL, then PostgreSQL.');
  assert.equal(
    applyTtsPronunciations('cash', [{ match: 'cash', speakAs: '$& literal' }]),
    '$& literal',
  );
});

test('keeps phoneme entries out of plain-text substitutions', () => {
  const entries = [
    { match: 'GIF', speakAs: 'ARPABET: JH IH1 F' },
    { match: 'API', speakAs: '<|phoneme_start|>EY1 P IY1 AY1<|phoneme_end|>' },
    { match: 'GUI', speakAs: 'gooey' },
  ];
  assert.equal(applyTtsPronunciations('GIF API GUI', entries), 'GIF API gooey');
  assert.deepEqual(buildProviderPronunciationItems(entries), [
    { key: 'GIF', value: 'JH IH1 F', caseSensitive: false },
    { key: 'API', value: 'EY1 P IY1 AY1', caseSensitive: false },
  ]);
});

test('edits, removes and restores persisted pronunciations', async () => {
  let saved;
  const persistence = {
    load: async () => saved,
    save: async (snapshot) => { saved = snapshot; },
  };
  const pronunciations = createTtsPronunciations({ persistence });
  await pronunciations.upsert({ match: 'JSON', speakAs: 'jay son' });
  assert.equal(pronunciations.apply('JSON'), 'jay son');

  const restored = createTtsPronunciations({ persistence });
  await restored.load();
  assert.equal(restored.apply('JSON'), 'jay son');
  await restored.remove('json');
  assert.equal(restored.apply('JSON'), 'JSON');
});

test('does not publish a pronunciation when persistence rejects it', async () => {
  const pronunciations = createTtsPronunciations({
    entries: [{ match: 'CLI', speakAs: 'C L I' }],
    persistence: { load: async () => null, save: async () => { throw new Error('no space'); } },
  });
  await assert.rejects(
    pronunciations.upsert({ match: 'URL', speakAs: 'you are ell' }),
    /no space/,
  );
  assert.equal(pronunciations.apply('CLI URL'), 'C L I URL');
});
