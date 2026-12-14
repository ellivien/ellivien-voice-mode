import test from 'node:test';
import assert from 'node:assert/strict';

import { createDictation, mergeDictationText } from '../src/dictation.js';

function harness({ provider, draft = '', applyFixes, capture } = {}) {
  let currentDraft = draft;
  const order = [];
  const saved = new Map();
  const commits = [];
  const dictation = createDictation({
    capture: capture ?? {
      start: async () => order.push('capture-start'),
      finish: async () => {
        order.push('capture-finish');
        return Object.freeze({ bytes: 'opaque-audio' });
      },
      cancel: async () => order.push('capture-cancel'),
    },
    providers: [
      provider ?? {
        id: 'stt',
        run: async () => {
          order.push('provider');
          return 'spoken words';
        },
      },
    ],
    recoveryStore: {
      save: async (record) => {
        order.push('recovery-save');
        saved.set(record.id, record);
      },
      remove: async (id) => {
        order.push('recovery-remove');
        saved.delete(id);
      },
    },
    getDraft: async () => currentDraft,
    commitDraft: async (change) => {
      order.push('commit');
      commits.push(change);
      currentDraft = change.text;
    },
    applyFixes,
    createId: () => 'recording-1',
    now: () => new Date('2026-11-13T17:00:00.000Z'),
  });
  return {
    dictation,
    order,
    saved,
    commits,
    get draft() {
      return currentDraft;
    },
    set draft(value) {
      currentDraft = value;
    },
  };
}

test('merges without changing existing formatting', () => {
  assert.equal(
    mergeDictationText({
      draft: 'code: foo.bar()\n\ncolour = 2;',
      transcript: 'next thought',
    }),
    'code: foo.bar()\n\ncolour = 2; next thought',
  );
  assert.equal(
    mergeDictationText({
      draft: 'Hello world',
      transcript: 'brave new',
      mode: 'insert',
      selectionStart: 6,
      selectionEnd: 6,
    }),
    'Hello brave new world',
  );
  assert.equal(
    mergeDictationText({ draft: 'Old', transcript: 'New', mode: 'replace' }),
    'New',
  );
});

test('saves audio, then transcript recovery, and clears it after standalone commit', async () => {
  const h = harness({ draft: 'Typed first.' });
  await h.dictation.start();
  const result = await h.dictation.finish();

  assert.equal(result.text, 'Typed first. spoken words');
  assert.deepEqual(h.order, [
    'capture-start',
    'capture-finish',
    'recovery-save',
    'provider',
    'recovery-save',
    'commit',
    'recovery-remove',
  ]);
  assert.equal(h.saved.size, 0);
});

test('can retain the transcript recovery until a composed host handoff completes', async () => {
  const h = harness({ draft: 'Typed first.' });
  await h.dictation.start();
  const result = await h.dictation.finish({ retainRecovery: true });

  assert.equal(result.recoveryRetained, true);
  assert.equal(result.recordingId, 'recording-1');
  assert.equal(h.saved.get('recording-1').transcript, 'spoken words');
  assert.equal(h.dictation.snapshot.recoverable, true);

  assert.equal(await h.dictation.completeRecovery(result.recordingId), true);
  assert.equal(h.saved.size, 0);
  assert.equal(h.dictation.snapshot.recoverable, false);
});

test('preserves edits made while transcription is finishing', async () => {
  let release;
  const providerWait = new Promise((resolve) => {
    release = resolve;
  });
  const h = harness({
    draft: 'Original',
    provider: {
      id: 'slow',
      run: async () => providerWait,
    },
  });

  await h.dictation.start();
  const finishing = h.dictation.finish();
  await new Promise((resolve) => setImmediate(resolve));
  h.draft = 'Edited while waiting';
  release('spoken ending');
  await finishing;

  assert.equal(h.draft, 'Edited while waiting spoken ending');
});

test('applies corrections only to the transcript', async () => {
  const h = harness({
    draft: 'jay son remains typed exactly',
    applyFixes: (text) => text.replace('jay son', 'JSON'),
    provider: { id: 'stt', run: async () => 'jay son parsed' },
  });

  await h.dictation.start();
  await h.dictation.finish();
  assert.equal(h.draft, 'jay son remains typed exactly JSON parsed');
});

test('does not commit when no speech was detected', async () => {
  const h = harness({
    draft: 'Keep me',
    provider: { id: 'stt', run: async () => '   ' },
  });

  await h.dictation.start();
  const result = await h.dictation.finish();
  assert.equal(result.changed, false);
  assert.equal(h.draft, 'Keep me');
  assert.equal(h.commits.length, 0);
});

test('retains the recording when all providers fail', async () => {
  const h = harness({
    provider: {
      id: 'broken',
      run: async () => {
        throw new Error('offline');
      },
    },
  });

  await h.dictation.start();
  await assert.rejects(h.dictation.finish(), /All configured STT providers failed/);
  assert.equal(h.saved.size, 1);
  assert.equal(h.dictation.snapshot.recoverable, true);
  assert.equal(h.dictation.snapshot.phase, 'error');
});

test('a saved recovery record does not deadlock a later dictation', async () => {
  const h = harness({
    provider: {
      id: 'broken',
      run: async () => { throw new Error('offline'); },
    },
  });
  await h.dictation.start();
  await assert.rejects(h.dictation.finish(), /All configured STT providers failed/);
  assert.equal(h.dictation.snapshot.recoverable, true);

  await h.dictation.start();
  assert.equal(h.dictation.snapshot.phase, 'listening');
  await h.dictation.cancel();
  assert.equal(h.dictation.snapshot.phase, 'idle');
  assert.equal(h.dictation.snapshot.recoverable, true);
  assert.equal(h.saved.size, 1);
});

test('cancellation cannot continue into a fallback provider', async () => {
  let fallbackCalls = 0;
  const capture = {
    start: async () => {},
    finish: ({ signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      }),
    cancel: async () => {},
  };
  const h = harness({
    capture,
    provider: {
      id: 'never-reached',
      run: async () => {
        fallbackCalls += 1;
      },
    },
  });

  await h.dictation.start();
  const finishing = h.dictation.finish();
  await new Promise((resolve) => setImmediate(resolve));
  await h.dictation.cancel();
  await assert.rejects(finishing, (error) => error.name === 'AbortError');
  assert.equal(fallbackCalls, 0);
  assert.equal(h.saved.size, 0);
});
