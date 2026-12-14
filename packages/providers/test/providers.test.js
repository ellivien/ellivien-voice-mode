import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createLocalSttProvider,
  createServerSttProvider,
  createServerTtsProvider,
} from '../src/providers.js';

test('server STT posts binary audio to an authenticated host route', async () => {
  let request;
  const recording = new Blob(['voice'], { type: 'audio/webm' });
  const provider = createServerSttProvider({
    id: 'online',
    endpoint: '/api/stt',
    headers: () => ({ 'X-CSRF-Token': 'host-session-token' }),
    fetchImpl: async (url, options) => {
      request = { url, options };
      return { ok: true, json: async () => ({ text: ' Hello ' }) };
    },
  });

  const text = await provider.run(
    { recording, language: 'fr' },
    { signal: new AbortController().signal },
  );
  assert.equal(text, 'Hello');
  assert.equal(request.url, '/api/stt?language=fr');
  assert.equal(request.options.body, recording);
  assert.equal(request.options.credentials, 'same-origin');
  assert.equal(request.options.headers['X-CSRF-Token'], 'host-session-token');
  assert.equal('Authorization' in request.options.headers, false);
});

test('server TTS posts text and returns binary audio', async () => {
  let request;
  const audio = new Blob(['audio'], { type: 'audio/mpeg' });
  const provider = createServerTtsProvider({
    id: 'fish',
    endpoint: '/api/tts/fish',
    buildBody: ({ text }) => ({ text, voice: 'configured-server-alias' }),
    fetchImpl: async (url, options) => {
      request = { url, options };
      return { ok: true, blob: async () => audio };
    },
  });

  const result = await provider.run(
    { text: 'Speak this' },
    { signal: new AbortController().signal },
  );
  assert.equal(result, audio);
  assert.equal(request.url, '/api/tts/fish');
  assert.deepEqual(JSON.parse(request.options.body), {
    text: 'Speak this',
    voice: 'configured-server-alias',
  });
});

test('HTTP errors become stable codes without copying provider bodies', async () => {
  const provider = createServerSttProvider({
    endpoint: '/api/stt',
    fetchImpl: async () => ({
      ok: false,
      status: 429,
      json: async () => ({ error: 'private provider response' }),
    }),
  });

  await assert.rejects(
    provider.run(
      { recording: new Blob(['voice']), language: 'en' },
      { signal: new AbortController().signal },
    ),
    (error) => {
      assert.equal(error.code, 'rate-limited');
      assert.doesNotMatch(error.message, /private provider/);
      return true;
    },
  );
});

test('server STT rejects a malformed transcript instead of coercing it', async () => {
  const provider = createServerSttProvider({
    endpoint: '/api/stt',
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ text: { private: 'provider payload' } }),
    }),
  });

  await assert.rejects(
    provider.run(
      { recording: new Blob(['voice']) },
      { signal: new AbortController().signal },
    ),
    (error) => {
      assert.equal(error.code, 'invalid-response');
      assert.doesNotMatch(error.message, /private provider payload/);
      return true;
    },
  );
});

test('local STT keeps audio on device and receives cancellation', async () => {
  const recording = new Blob(['voice']);
  let received;
  const provider = createLocalSttProvider({
    transcribe: async (audio, context) => {
      received = { audio, context };
      return 'Local words';
    },
  });
  const controller = new AbortController();
  const result = await provider.run(
    { recording, language: 'auto' },
    { signal: controller.signal },
  );
  assert.equal(result, 'Local words');
  assert.equal(received.audio, recording);
  assert.equal(received.context.language, 'auto');
});

test('timeouts abort provider work with a stable code', async () => {
  const provider = createLocalSttProvider({
    timeoutMs: 5,
    transcribe: (_audio, { signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      }),
  });

  await assert.rejects(
    provider.run(
      { recording: new Blob(['voice']) },
      { signal: new AbortController().signal },
    ),
    (error) => error.code === 'timeout',
  );
});

test('the STT deadline includes reading the response body', async () => {
  const provider = createServerSttProvider({
    endpoint: '/api/stt',
    timeoutMs: 10,
    fetchImpl: async (_url, { signal }) => ({
      ok: true,
      json: () => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      }),
    }),
  });
  await assert.rejects(provider.run({ recording: new Blob(['test']) }, {}), { code: 'timeout' });
});

test('a TTS response containing an error document gets a redacted failure', async () => {
  const provider = createServerTtsProvider({
    endpoint: '/api/tts',
    fetchImpl: async () => new Response('<html>upstream details</html>', { headers: { 'Content-Type': 'text/html' } }),
  });
  await assert.rejects(provider.run({ text: 'test' }, {}), { code: 'invalid-response' });
});
