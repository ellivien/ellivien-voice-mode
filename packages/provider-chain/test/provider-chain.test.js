import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ProviderChainError,
  runProviderChain,
} from '../src/provider-chain.js';

test('uses the preferred provider when it succeeds', async () => {
  const events = [];
  const result = await runProviderChain({
    kind: 'tts',
    input: Object.freeze({ text: 'Hello' }),
    providers: [
      { id: 'preferred', run: async ({ text }) => `audio:${text}` },
      { id: 'fallback', run: async () => assert.fail('fallback should not run') },
    ],
    onEvent: (value) => events.push(value),
  });

  assert.equal(result.value, 'audio:Hello');
  assert.equal(result.providerId, 'preferred');
  assert.deepEqual(events.map(({ phase }) => phase), ['started', 'succeeded']);
});

test('retries according to policy before moving to the fallback', async () => {
  const calls = [];
  const input = Object.freeze({ recordingId: 'same-recording' });
  const result = await runProviderChain({
    kind: 'stt',
    input,
    providers: [
      {
        id: 'remote',
        maxAttempts: 2,
        shouldRetry: (error) => error.code === 'temporary',
        run: async (received, { attempt }) => {
          calls.push(['remote', attempt, received]);
          const error = new Error('private upstream response');
          error.code = 'temporary';
          throw error;
        },
      },
      {
        id: 'local',
        run: async (received, { attempt }) => {
          calls.push(['local', attempt, received]);
          return 'Recovered locally';
        },
      },
    ],
  });

  assert.equal(result.value, 'Recovered locally');
  assert.deepEqual(calls.map(([id, attempt]) => [id, attempt]), [
    ['remote', 1],
    ['remote', 2],
    ['local', 1],
  ]);
  assert.ok(calls.every(([, , received]) => received === input));
  assert.deepEqual(result.failures, [
    { providerId: 'remote', attempt: 1, code: 'temporary', retryable: true },
    { providerId: 'remote', attempt: 2, code: 'temporary', retryable: false },
  ]);
});

test('does not try another provider after cancellation', async () => {
  const controller = new AbortController();
  let fallbackCalls = 0;

  await assert.rejects(
    runProviderChain({
      kind: 'tts',
      input: { text: 'Do not continue' },
      signal: controller.signal,
      providers: [
        {
          id: 'preferred',
          run: async () => {
            controller.abort(new DOMException('Stopped', 'AbortError'));
            throw controller.signal.reason;
          },
        },
        {
          id: 'fallback',
          run: async () => {
            fallbackCalls += 1;
          },
        },
      ],
    }),
    (error) => error.name === 'AbortError',
  );

  assert.equal(fallbackCalls, 0);
});

test('returns only redacted failure metadata when all providers fail', async () => {
  await assert.rejects(
    runProviderChain({
      kind: 'stt',
      input: { audio: 'opaque' },
      providers: [
        {
          id: 'one',
          run: async () => {
            const error = new Error('secret provider body and URL');
            error.code = 'rate-limited';
            throw error;
          },
        },
        {
          id: 'two',
          run: async () => {
            throw new Error('another private response');
          },
        },
      ],
    }),
    (error) => {
      assert.ok(error instanceof ProviderChainError);
      assert.equal(error.code, 'PROVIDERS_EXHAUSTED');
      assert.deepEqual(error.failures, [
        { providerId: 'one', attempt: 1, code: 'rate-limited', retryable: false },
        { providerId: 'two', attempt: 1, code: 'provider-failed', retryable: false },
      ]);
      assert.doesNotMatch(JSON.stringify(error.failures), /secret|private|URL/);
      return true;
    },
  );
});

test('validates configuration before calling a provider', async () => {
  await assert.rejects(
    runProviderChain({ kind: 'model', providers: [], input: null }),
    /kind must be stt or tts/,
  );
  await assert.rejects(
    runProviderChain({
      kind: 'stt',
      input: null,
      providers: [
        { id: 'same', run: async () => '' },
        { id: 'same', run: async () => '' },
      ],
    }),
    /duplicated/,
  );
});
