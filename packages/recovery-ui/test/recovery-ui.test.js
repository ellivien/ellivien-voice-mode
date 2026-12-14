import test from 'node:test';
import assert from 'node:assert/strict';

import { createRecoveryReview, recoveryReviewView } from '../src/recovery-ui.js';

function harness({ retryRecord } = {}) {
  const records = new Map([
    ['new', { id: 'new', createdAt: '2026-11-13T20:00:00.000Z', language: 'en', recording: 'audio-new' }],
    ['old', { id: 'old', createdAt: '2026-11-13T19:00:00.000Z', language: 'fr', recording: 'audio-old' }],
  ]);
  const removed = [];
  const review = createRecoveryReview({
    store: {
      list: async () => [...records.values()],
      get: async (id) => records.get(id) ?? null,
      remove: async (id) => { removed.push(id); records.delete(id); },
    },
    retryRecord: retryRecord ?? (async () => {}),
  });
  return { review, records, removed };
}

test('lists only safe recovery metadata', async () => {
  const h = harness();
  await h.review.refresh();
  assert.deepEqual(h.review.snapshot.items, [
    { id: 'new', createdAt: '2026-11-13T20:00:00.000Z', language: 'en' },
    { id: 'old', createdAt: '2026-11-13T19:00:00.000Z', language: 'fr' },
  ]);
  assert.equal('recording' in h.review.snapshot.items[0], false);
  assert.match(recoveryReviewView(h.review.snapshot).status, /2 recoverable/);
});

test('successful retry removes the recording only after handoff', async () => {
  const order = [];
  const h = harness({ retryRecord: async (record) => order.push(`retry:${record.id}`) });
  await h.review.refresh();
  await h.review.retry('new');
  order.push(...h.removed.map((id) => `remove:${id}`));
  assert.deepEqual(order, ['retry:new', 'remove:new']);
  assert.equal(h.records.has('new'), false);
});

test('failed retry retains protected audio and reports a safe error', async () => {
  const h = harness({ retryRecord: async () => { throw new Error('private provider body'); } });
  await h.review.refresh();
  await assert.rejects(h.review.retry('new'), /private provider body/);
  assert.equal(h.records.has('new'), true);
  assert.equal(h.review.snapshot.lastError, 'retry-failed');
  assert.doesNotMatch(recoveryReviewView(h.review.snapshot).status, /private provider/);
});

test('discard is explicit and refreshes the remaining list', async () => {
  const h = harness();
  await h.review.refresh();
  await h.review.discard('old');
  assert.deepEqual(h.removed, ['old']);
  assert.deepEqual(h.review.snapshot.items.map(({ id }) => id), ['new']);
});

test('a missing recovery record refreshes instead of retrying stale data', async () => {
  let calls = 0;
  const h = harness({ retryRecord: async () => { calls += 1; } });
  await h.review.refresh();
  assert.equal(await h.review.retry('missing'), false);
  assert.equal(calls, 0);
  assert.equal(h.review.snapshot.phase, 'ready');
});
