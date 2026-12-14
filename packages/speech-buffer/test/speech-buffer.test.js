import test from 'node:test';
import assert from 'node:assert/strict';

import { chunkSpeechText, cleanSpeechText, createSpeechBuffer } from '../src/speech-buffer.js';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function playerFor(value, log, completion) {
  return {
    play: async () => { log.push(`play:${value}`); await completion?.promise; },
    pause: () => log.push(`pause:${value}`),
    resume: () => log.push(`resume:${value}`),
    stop: () => { log.push(`stop:${value}`); completion?.resolve(); },
  };
}

test('cleans presentation markup without changing the source', () => {
  const source = '# Heading\n\n- **Hello** <em>there</em> 🔥';
  assert.equal(cleanSpeechText(source), 'Heading\n\nHello there');
  assert.match(source, /\*\*Hello\*\*/);
});

test('chunks at sentence boundaries within the configured limit', () => {
  const text = 'First sentence is useful. Second sentence carries on. Third sentence finishes.';
  const chunks = chunkSpeechText(text, { minChars: 20, maxChars: 55 });
  assert.deepEqual(chunks, [
    'First sentence is useful.',
    'Second sentence carries on.',
    'Third sentence finishes.',
  ]);
  assert.ok(chunks.every((chunk) => chunk.length <= 55));
});

test('plays in source order even when later synthesis finishes first', async () => {
  const first = deferred();
  const second = deferred();
  const log = [];
  const buffer = createSpeechBuffer({
    chunks: ['one', 'two'],
    synthesize: (_text, { index }) => [first, second][index].promise,
    createPlayer: (audio) => playerFor(audio, log),
  });

  const playing = buffer.play();
  second.resolve('audio-two');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(log, []);
  first.resolve('audio-one');
  await playing;
  assert.deepEqual(log, ['play:audio-one', 'play:audio-two']);
});

test('keeps a bounded synthesis window ahead of playback', async () => {
  const firstPlayback = deferred();
  const synthesisCalls = [];
  const buffer = createSpeechBuffer({
    chunks: ['one', 'two', 'three'],
    bufferAhead: 2,
    synthesize: async (_text, { index }) => {
      synthesisCalls.push(index);
      return `audio-${index}`;
    },
    createPlayer: (audio, { index }) => playerFor(audio, [], index === 0 ? firstPlayback : undefined),
  });

  const playing = buffer.play();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(synthesisCalls, [0, 1]);
  firstPlayback.resolve();
  await playing;
  assert.deepEqual(synthesisCalls, [0, 1, 2]);
});

test('pause and resume control the current chunk', async () => {
  const completion = deferred();
  const log = [];
  const buffer = createSpeechBuffer({
    chunks: ['one'],
    synthesize: async () => 'audio-one',
    createPlayer: (audio) => playerFor(audio, log, completion),
  });
  const playing = buffer.play();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(buffer.pause(), true);
  assert.equal(buffer.resume(), true);
  completion.resolve();
  await playing;
  assert.deepEqual(log, ['play:audio-one', 'pause:audio-one', 'resume:audio-one']);
});

test('stop aborts queued synthesis and the current player', async () => {
  const log = [];
  let queuedAborted = false;
  const buffer = createSpeechBuffer({
    chunks: ['one', 'two'],
    synthesize: async (_text, { index, signal }) => {
      if (index === 0) return 'audio-one';
      return new Promise((_resolve, reject) => signal.addEventListener('abort', () => {
        queuedAborted = true;
        reject(signal.reason);
      }, { once: true }));
    },
    createPlayer: (audio) => playerFor(audio, log, deferred()),
  });
  const playing = buffer.play();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(buffer.stop(), true);
  await assert.rejects(playing, (error) => error.name === 'AbortError');
  assert.equal(queuedAborted, true);
  assert.deepEqual(log, ['play:audio-one', 'stop:audio-one']);
});

test('a synthesis failure stops playback and rejects without skipping ahead', async () => {
  const log = [];
  const buffer = createSpeechBuffer({
    chunks: ['one', 'two'],
    synthesize: async (_text, { index }) => {
      if (index === 0) return 'audio-one';
      throw new Error('provider unavailable');
    },
    createPlayer: (audio) => playerFor(audio, log),
  });
  await assert.rejects(buffer.play(), /provider unavailable/);
  assert.deepEqual(log, ['play:audio-one']);
  assert.equal(buffer.snapshot.phase, 'error');
});

test('a pause while awaiting synthesis keeps the new chunk silent until resumed', async () => {
  const audio = deferred();
  const log = [];
  const buffer = createSpeechBuffer({
    chunks: ['one'], synthesize: () => audio.promise,
    createPlayer: (value) => playerFor(value, log),
  });
  const playing = buffer.play();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(buffer.pause(), true);
  audio.resolve('one');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(log, []);
  buffer.resume();
  await playing;
  assert.deepEqual(log, ['play:one']);
});

test('long text without spaces stays within the provider limit and preserves Unicode', () => {
  const text = '声楽𠮷'.repeat(24);
  const chunks = chunkSpeechText(text, { minChars: 3, maxChars: 7 });
  assert.equal(chunks.join(''), text);
  assert.ok(chunks.every(chunk => chunk.length <= 7 && !/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(chunk)));
});

test('a late synthesis after stop cannot interrupt a restarted buffer', async () => {
  const oldAudio = deferred();
  const newAudio = deferred();
  const log = [];
  let requests = 0;
  const buffer = createSpeechBuffer({
    chunks: ['hello'],
    synthesize: () => (++requests === 1 ? oldAudio : newAudio).promise,
    createPlayer: audio => playerFor(audio, log),
  });
  const first = buffer.play();
  await new Promise(resolve => setImmediate(resolve));
  buffer.stop();
  const second = buffer.play();
  oldAudio.resolve('retired');
  await assert.rejects(first, { name: 'AbortError' });
  newAudio.resolve('current');
  await second;
  assert.deepEqual(log, ['play:current']);
  assert.equal(buffer.snapshot.phase, 'finished');
});
