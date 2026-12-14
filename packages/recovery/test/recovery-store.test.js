import test from 'node:test';
import assert from 'node:assert/strict';

import { createRecoveryStore } from '../src/recovery-store.js';

function memoryBackend() {
  const records = new Map();
  return {
    records,
    put: async (record) => records.set(record.id, record),
    get: async (id) => records.get(id),
    getAll: async () => [...records.values()],
    delete: async (id) => records.delete(id),
  };
}

function record(id, createdAt) {
  return Object.freeze({
    id,
    createdAt,
    language: 'en',
    recording: new Blob([id], { type: 'audio/webm' }),
  });
}

test('saves, retrieves and removes an opaque recording', async () => {
  const backend = memoryBackend();
  const store = createRecoveryStore({
    backend,
    now: () => new Date('2026-11-13T18:00:00.000Z'),
  });
  const value = record('one', '2026-11-13T17:00:00.000Z');

  await store.save(value);
  assert.equal(await store.get('one'), value);
  await store.remove('one');
  assert.equal(await store.get('one'), null);
});

test('lists newest recoverable recordings first', async () => {
  const store = createRecoveryStore({
    backend: memoryBackend(),
    now: () => new Date('2026-11-13T18:00:00.000Z'),
  });
  await store.save(record('older', '2026-11-13T16:00:00.000Z'));
  await store.save(record('newer', '2026-11-13T17:00:00.000Z'));
  assert.deepEqual((await store.list()).map(({ id }) => id), ['newer', 'older']);
});

test('expired recordings are removed automatically', async () => {
  const backend = memoryBackend();
  const store = createRecoveryStore({
    backend,
    maxAgeMs: 60 * 60 * 1000,
    now: () => new Date('2026-11-13T18:00:00.000Z'),
  });
  await store.save(record('expired', '2026-11-13T16:00:00.000Z'));
  await store.save(record('current', '2026-11-13T17:30:00.000Z'));

  assert.equal(await store.get('expired'), null);
  assert.equal(await store.purgeExpired(), 0);
  assert.deepEqual((await store.list()).map(({ id }) => id), ['current']);
  assert.equal(backend.records.has('expired'), false);
});

test('purgeExpired reports how many records it removes', async () => {
  const backend = memoryBackend();
  const store = createRecoveryStore({
    backend,
    maxAgeMs: 1000,
    now: () => new Date('2026-11-13T18:00:00.000Z'),
  });
  await store.save(record('one', '2026-11-13T17:00:00.000Z'));
  await store.save(record('two', '2026-11-13T17:30:00.000Z'));
  assert.equal(await store.purgeExpired(), 2);
  assert.equal(backend.records.size, 0);
});

test('refuses malformed records and invalid retention', async () => {
  assert.throws(
    () => createRecoveryStore({ backend: memoryBackend(), maxAgeMs: 0 }),
    /positive/,
  );
  const store = createRecoveryStore({ backend: memoryBackend() });
  await assert.rejects(
    store.save({ id: '', createdAt: 'not-a-date' }),
    /non-empty id/,
  );
});
