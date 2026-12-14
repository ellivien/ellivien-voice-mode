import test from 'node:test';
import assert from 'node:assert/strict';

import { createVoiceMode } from '../src/voice-mode.js';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function component(methods) {
  const observers = new Set();
  return {
    subscribe(observer) {
      observers.add(observer);
      return () => observers.delete(observer);
    },
    emit(event) {
      for (const observer of observers) observer(event);
    },
    ...methods,
  };
}

function harness({
  transcript = 'Hello',
  response,
  autoplayBlocked = false,
  recoveryCleanupFails = false,
  finishError,
} = {}) {
  const lifecycle = [];
  const sent = [];
  const completedRecoveries = [];
  const dictation = component({
    snapshot: { recoverable: true },
    start: async () => {},
    finish: async () => {
      if (finishError) throw finishError;
      return {
        transcript,
        recordingId: 'recording-1',
        recoveryRetained: Boolean(transcript),
      };
    },
    cancel: async () => {},
    completeRecovery: async (recordingId) => {
      if (recoveryCleanupFails) throw new Error('IndexedDB cleanup failed');
      completedRecoveries.push(recordingId);
    },
  });
  const readAloud = component({
    speak: async ({ messageId }) => {
      if (autoplayBlocked) {
        readAloud.emit({ cause: 'playback-started', messageId });
        readAloud.emit({ cause: 'autoplay-blocked', messageId });
        return { status: 'ready' };
      }
      readAloud.emit({ cause: 'playback-started', messageId });
      readAloud.emit({ cause: 'playback-finished', messageId });
      return { status: 'finished' };
    },
    pause: () => {
      readAloud.emit({ cause: 'paused' });
      return true;
    },
    resume: () => {
      readAloud.emit({ cause: 'resumed' });
      return true;
    },
    stop: () => {
      readAloud.emit({ cause: 'stopped' });
      return true;
    },
    replay: async () => {
      readAloud.emit({ cause: 'playback-started' });
      readAloud.emit({ cause: 'playback-finished' });
      return { status: 'finished' };
    },
  });
  const host = {
    onLifecycleEvent: (event) => lifecycle.push(event),
    sendTurn: async (input, context) => {
      sent.push(input);
      context.emit({ type: 'response-started', responseId: 'response-1' });
      return {
        completed: response?.promise ?? Promise.resolve({
          id: 'response-1',
          text: 'Companion reply',
        }),
        cancel: response?.cancel,
      };
    },
  };
  const voiceMode = createVoiceMode({
    dictation,
    readAloud,
    host,
    createTurnId: () => 'turn-1',
    now: () => new Date('2026-11-13T18:00:00.000Z'),
  });
  return { voiceMode, dictation, readAloud, host, lifecycle, sent, completedRecoveries };
}

test('composes dictation, host response and Read Aloud into one turn', async () => {
  const h = harness();
  await h.voiceMode.start({ attachments: [{ id: 'image-1', kind: 'image' }] });
  const result = await h.voiceMode.finish();

  assert.equal(result.status, 'finished');
  assert.deepEqual(
    h.lifecycle.map(({ state }) => state),
    [
      'preparing',
      'listening',
      'transcribing',
      'thinking',
      'thinking',
      'replying',
      'speaking',
      'idle',
    ],
  );
  assert.deepEqual(h.sent, [
    {
      id: 'turn-1',
      text: 'Hello',
      attachments: [{ id: 'image-1', kind: 'image' }],
      source: 'voice',
      createdAt: '2026-11-13T18:00:00.000Z',
    },
  ]);
  assert.deepEqual(h.completedRecoveries, ['recording-1']);
});

test('no speech returns to idle without creating a host turn', async () => {
  const h = harness({ transcript: '' });
  await h.voiceMode.start();
  const result = await h.voiceMode.finish();
  assert.equal(result.status, 'no-speech');
  assert.equal(h.sent.length, 0);
  assert.equal(h.voiceMode.snapshot.state, 'idle');
});

test('autoplay refusal enters ready and a user replay completes it', async () => {
  const h = harness({ autoplayBlocked: true });
  await h.voiceMode.start();
  const result = await h.voiceMode.finish();
  assert.equal(result.status, 'ready');
  assert.equal(h.voiceMode.snapshot.state, 'ready');

  await h.voiceMode.playReady();
  assert.equal(h.voiceMode.snapshot.state, 'idle');
});

test('a public error reset returns to idle without discarding recovery', async () => {
  const h = harness({ finishError: new Error('transcription unavailable') });
  await h.voiceMode.start();
  await assert.rejects(h.voiceMode.finish(), /transcription unavailable/);
  assert.equal(h.voiceMode.snapshot.state, 'error');
  assert.equal(h.voiceMode.snapshot.recoverable, true);
  assert.equal(h.voiceMode.resetError(), true);
  assert.equal(h.voiceMode.snapshot.state, 'idle');
  assert.equal(h.voiceMode.snapshot.recoverable, true);
  assert.equal(h.voiceMode.resetError(), false);
});

test('pause, resume and stop remain distinct lifecycle actions', async () => {
  const h = harness({ autoplayBlocked: true });
  await h.voiceMode.start();
  await h.voiceMode.finish();
  h.readAloud.emit({ cause: 'playback-started' });
  assert.equal(h.voiceMode.snapshot.state, 'speaking');
  assert.equal(h.voiceMode.pause(), true);
  assert.equal(h.voiceMode.snapshot.state, 'paused');
  assert.equal(h.voiceMode.resume(), true);
  assert.equal(h.voiceMode.snapshot.state, 'speaking');
  assert.equal(h.voiceMode.stopSpeaking(), true);
  assert.equal(h.voiceMode.snapshot.state, 'idle');
});

test('cancelled host response cannot become late speech', async () => {
  const completion = deferred();
  let cancelled = 0;
  const h = harness({
    response: {
      promise: completion.promise,
      cancel: async () => {
        cancelled += 1;
      },
    },
  });
  await h.voiceMode.start();
  const finishing = h.voiceMode.finish();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.voiceMode.snapshot.state, 'thinking');
  assert.equal(await h.voiceMode.cancelResponse(), true);
  completion.resolve({ id: 'late', text: 'Must not speak' });
  await assert.rejects(finishing, (error) => error.name === 'AbortError');
  assert.equal(cancelled, 1);
  assert.deepEqual(h.completedRecoveries, []);
  assert.equal(h.voiceMode.snapshot.state, 'idle');
  assert.equal(
    h.lifecycle.some(({ state }) => state === 'replying' || state === 'speaking'),
    false,
  );
});

test('failed host completion retains transcript recovery', async () => {
  const completion = deferred();
  const h = harness({ response: { promise: completion.promise } });
  await h.voiceMode.start();
  const finishing = h.voiceMode.finish();
  await new Promise((resolve) => setImmediate(resolve));
  completion.reject(new Error('host persistence failed'));
  await assert.rejects(finishing, /host persistence failed/);
  assert.deepEqual(h.completedRecoveries, []);
});

test('failed recovery cleanup does not suppress a completed host response', async () => {
  const h = harness({ recoveryCleanupFails: true });
  await h.voiceMode.start();
  const result = await h.voiceMode.finish();
  assert.equal(result.status, 'finished');
  assert.deepEqual(h.completedRecoveries, []);
  assert.equal(h.voiceMode.snapshot.state, 'idle');
});

test('maps provider failures onto the shared lifecycle', async () => {
  const h = harness();
  await h.voiceMode.start();
  h.dictation.emit({
    cause: 'provider-failed',
    providerId: 'primary-stt',
    attempt: 1,
  });
  // Provider events before capture finishes are intentionally ignored.
  assert.equal(h.voiceMode.snapshot.state, 'listening');
  await h.voiceMode.cancelListening();
  assert.equal(h.voiceMode.snapshot.state, 'idle');
});

test('closing during transcription suppresses a late transcript and permits a new turn', async () => {
  const pending = deferred();
  const h = harness();
  h.dictation.finish = () => pending.promise;
  await h.voiceMode.start();
  const finishing = h.voiceMode.finish();
  await h.voiceMode.cancel();
  await h.voiceMode.start();
  pending.resolve({ transcript: 'Stale transcript' });
  await assert.rejects(finishing, { name: 'AbortError' });
  assert.equal(h.voiceMode.snapshot.state, 'listening');
  assert.equal(h.sent.length, 0);
});

test('a prepared response replays from idle without creating another host turn', async () => {
  const h = harness();
  h.readAloud.snapshot = { replayAvailable: true };
  await h.voiceMode.start();
  await h.voiceMode.finish();
  await h.voiceMode.replay();
  assert.deepEqual(h.lifecycle.slice(-3).map((event) => event.state), ['replying', 'speaking', 'idle']);
  assert.equal(h.sent.length, 1);
});
