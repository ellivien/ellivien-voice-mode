import test from 'node:test';
import assert from 'node:assert/strict';

import { createBufferedReadAloud, createReadAloud } from '../src/read-aloud.js';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function instantPlayer(log = []) {
  return {
    play: async () => log.push('play'),
    pause: () => log.push('pause'),
    resume: () => log.push('resume'),
    stop: () => log.push('stop'),
  };
}

test('speaks prepared text without changing the visible source', async () => {
  const visible = Object.freeze({ id: 'message-1', text: 'Aster waved.' });
  let providerInput;
  const playerLog = [];
  const readAloud = createReadAloud({
    providers: [
      {
        id: 'primary',
        run: async (input) => {
          providerInput = input;
          return new Uint8Array([1, 2, 3]);
        },
      },
    ],
    prepareText: (text) => text.replace('Aster', 'AS-ter'),
    createPlayer: () => instantPlayer(playerLog),
  });

  await readAloud.speak({ messageId: visible.id, text: visible.text });

  assert.equal(providerInput.text, 'AS-ter waved.');
  assert.equal(visible.text, 'Aster waved.');
  assert.deepEqual(playerLog, ['play']);
  assert.equal(readAloud.snapshot.replayAvailable, true);
});

test('falls back before creating one player', async () => {
  const providers = [];
  let players = 0;
  const readAloud = createReadAloud({
    providers: [
      {
        id: 'first',
        run: async () => {
          providers.push('first');
          throw new Error('unavailable');
        },
      },
      {
        id: 'second',
        run: async () => {
          providers.push('second');
          return 'audio';
        },
      },
    ],
    createPlayer: () => {
      players += 1;
      return instantPlayer();
    },
  });

  await readAloud.speak({ messageId: 'message-1', text: 'Hello' });
  assert.deepEqual(providers, ['first', 'second']);
  assert.equal(players, 1);
});

test('pauses, resumes and finishes the same playback', async () => {
  const completion = deferred();
  const log = [];
  const readAloud = createReadAloud({
    providers: [{ id: 'tts', run: async () => 'audio' }],
    createPlayer: () => ({
      play: () => {
        log.push('play');
        return completion.promise;
      },
      pause: () => log.push('pause'),
      resume: () => log.push('resume'),
      stop: () => log.push('stop'),
    }),
  });

  const speaking = readAloud.speak({ messageId: 'message-1', text: 'Hello' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(readAloud.pause(), true);
  assert.equal(readAloud.snapshot.phase, 'paused');
  assert.equal(readAloud.resume(), true);
  assert.equal(readAloud.snapshot.phase, 'speaking');
  completion.resolve();
  await speaking;

  assert.deepEqual(log, ['play', 'pause', 'resume']);
  assert.equal(readAloud.snapshot.phase, 'idle');
});

test('replays prepared audio without synthesising it again', async () => {
  let synthesisCalls = 0;
  let playCalls = 0;
  const readAloud = createReadAloud({
    providers: [
      {
        id: 'tts',
        run: async () => {
          synthesisCalls += 1;
          return 'audio';
        },
      },
    ],
    createPlayer: () =>
      instantPlayer({
        push: () => {
          playCalls += 1;
        },
      }),
  });

  await readAloud.speak({ messageId: 'message-1', text: 'Again' });
  await readAloud.replay();
  assert.equal(synthesisCalls, 1);
  assert.equal(playCalls, 2);
});

test('stop during synthesis prevents playback and further fallback', async () => {
  let fallbackCalls = 0;
  let playerCalls = 0;
  const readAloud = createReadAloud({
    providers: [
      {
        id: 'slow',
        run: (_input, { signal }) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason), { once: true });
          }),
      },
      {
        id: 'fallback',
        run: async () => {
          fallbackCalls += 1;
          return 'audio';
        },
      },
    ],
    createPlayer: () => {
      playerCalls += 1;
      return instantPlayer();
    },
  });

  const speaking = readAloud.speak({ messageId: 'message-1', text: 'Stop' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(readAloud.stop(), true);
  await assert.rejects(speaking, (error) => error.name === 'AbortError');
  assert.equal(fallbackCalls, 0);
  assert.equal(playerCalls, 0);
  assert.equal(readAloud.snapshot.phase, 'idle');
});

test('observer errors cannot interrupt playback', async () => {
  let played = false;
  const readAloud = createReadAloud({
    providers: [{ id: 'tts', run: async () => 'audio' }],
    createPlayer: () => ({
      ...instantPlayer(),
      play: async () => {
        played = true;
      },
    }),
    onEvent: () => {
      throw new Error('host observer failed');
    },
  });

  await readAloud.speak({ messageId: 'message-1', text: 'Still speak' });
  assert.equal(played, true);
});

test('preserves prepared speech when browser autoplay is blocked', async () => {
  let attempts = 0;
  const readAloud = createReadAloud({
    providers: [{ id: 'tts', run: async () => 'audio' }],
    createPlayer: () => ({
      ...instantPlayer(),
      play: async () => {
        attempts += 1;
        if (attempts === 1) throw new DOMException('Gesture required', 'NotAllowedError');
      },
    }),
  });

  const blocked = await readAloud.speak({ messageId: 'message-1', text: 'Wait' });
  assert.equal(blocked.status, 'ready');
  assert.equal(readAloud.snapshot.phase, 'ready');
  assert.equal(readAloud.snapshot.replayAvailable, true);

  const replayed = await readAloud.replay();
  assert.equal(replayed.status, 'finished');
  assert.equal(attempts, 2);
});

test('buffered Read Aloud synthesises bounded chunks and replays cached audio', async () => {
  const synthesised = [];
  const played = [];
  const progress = [];
  const readAloud = createBufferedReadAloud({
    providers: [{
      id: 'tts',
      run: async ({ text }) => {
        synthesised.push(text);
        return `audio:${text}`;
      },
    }],
    chunkOptions: { minChars: 10, maxChars: 45 },
    onChunkEvent: (event) => progress.push(event),
    createPlayer: (audio) => ({
      play: async () => played.push(audio),
      pause: () => {},
      resume: () => {},
      stop: () => {},
    }),
  });

  const text = 'First sentence is deliberately long. Second sentence is also deliberately long.';
  await readAloud.speak({ messageId: 'message-1', text });
  await readAloud.replay();

  assert.deepEqual(synthesised, [
    'First sentence is deliberately long.',
    'Second sentence is also deliberately long.',
  ]);
  assert.deepEqual(played, [
    'audio:First sentence is deliberately long.',
    'audio:Second sentence is also deliberately long.',
    'audio:First sentence is deliberately long.',
    'audio:Second sentence is also deliberately long.',
  ]);
  assert.deepEqual(
    progress.filter(({ phase }) => phase === 'playing').map(({ index }) => index),
    [0, 1, 0, 1],
  );
});

test('buffered Read Aloud exposes real provider fallback events', async () => {
  const events = [];
  const readAloud = createBufferedReadAloud({
    providers: [
      { id: 'first', run: async () => { throw new Error('offline'); } },
      { id: 'second', run: async () => 'audio' },
    ],
    createPlayer: () => instantPlayer(),
  });
  readAloud.subscribe((event) => events.push(event));
  await readAloud.speak({ messageId: 'message-1', text: 'Fallback still speaks.' });
  const failedIndex = events.findIndex((event) => (
    event.cause === 'provider-failed' && event.providerId === 'first'
  ));
  const playbackIndex = events.findIndex((event) => event.cause === 'playback-started');
  assert.notEqual(failedIndex, -1);
  assert.ok(failedIndex < playbackIndex, 'fallback must resolve before playback is announced');
});
