import test from 'node:test';
import assert from 'node:assert/strict';

import { applySttFixes, createSttFixes, normalizeSttFixes } from '../src/stt-fixes.js';

test('normalises edits without shipping private defaults', () => {
  assert.deepEqual(normalizeSttFixes(), []);
  assert.deepEqual(normalizeSttFixes([
    { from: '  sea plus plus ', to: ' C++ ' },
    { from: '', to: 'ignored' },
    { from: 'SEA PLUS PLUS', to: 'C plus plus' },
  ]), [{ from: 'SEA PLUS PLUS', to: 'C plus plus', caseSensitive: false }]);
});

test('applies whole-term fixes without altering substrings', () => {
  const entries = [{ from: 'reed', to: 'Read' }, { from: 'sea plus plus', to: 'C++' }];
  assert.equal(
    applySttFixes('reed this in sea plus plus, not agreed.', entries),
    'Read this in C++, not agreed.',
  );
});

test('supports explicit case-sensitive fixes', () => {
  const entries = [
    { from: 'us', to: 'U.S.', caseSensitive: true },
    { from: 'cash', to: '$& literal' },
  ];
  assert.equal(applySttFixes('us and US cash', entries), 'U.S. and US $& literal');
});

test('persists a complete snapshot before publishing an edit', async () => {
  const order = [];
  let saved;
  const fixes = createSttFixes({
    persistence: {
      load: async () => saved,
      save: async (value) => { order.push('save'); saved = value; },
    },
    now: () => new Date('2026-11-13T19:00:00.000Z'),
    onChange: () => order.push('change'),
  });

  await fixes.upsert({ from: 'jay son', to: 'JSON' });
  assert.deepEqual(order, ['save', 'change']);
  assert.equal(saved.savedAt, '2026-11-13T19:00:00.000Z');
  assert.equal(fixes.apply('a jay son file'), 'a JSON file');

  const restored = createSttFixes({ persistence: { load: async () => saved, save: async () => {} } });
  await restored.load();
  assert.equal(restored.apply('jay son'), 'JSON');
});

test('does not change live entries when persistence fails', async () => {
  const fixes = createSttFixes({
    entries: [{ from: 'old', to: 'kept' }],
    persistence: { load: async () => null, save: async () => { throw new Error('disk full'); } },
  });
  await assert.rejects(fixes.upsert({ from: 'new', to: 'lost' }), /disk full/);
  assert.equal(fixes.apply('old new'), 'kept new');
});

test('persisted comma aliases work before editing, prefer complete phrases and preserve exact case', async () => {
  const entries = [
    { from: 'moon, moon light, moon lite', to: 'Moon light lamp' },
    { from: 'US', to: 'United States', caseSensitive: true },
    { from: 'us', to: 'ourselves', caseSensitive: true },
  ];
  const fixes = createSttFixes({ persistence: { load: () => ({ entries }), save() {} } });
  await fixes.load();
  assert.equal(fixes.apply('moon light, MOON LITE, moon; moonlit. US or us?'),
    'Moon light lamp, Moon light lamp, Moon light lamp; moonlit. United States or ourselves?');
  await fixes.upsert({ from: 'moon lite, moon beam', to: 'Lamp' });
  assert.equal(fixes.apply('moon lite and moon beam'), 'Lamp and Lamp');
  await fixes.remove('moon lite, moon beam');
  assert.equal(fixes.snapshot.entries.some(entry => entry.to === 'Lamp'), false);
  await fixes.remove('US', { caseSensitive: true });
  assert.equal(fixes.apply('US and us'), 'US and ourselves');
});
