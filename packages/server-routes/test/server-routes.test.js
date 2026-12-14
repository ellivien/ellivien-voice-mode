import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createElevenLabsTtsHandler,
  createFishTtsHandler,
  createFishTtsRequest,
} from '../src/server-routes.js';
import {
  createServerTtsProvider,
} from '../../providers/src/providers.js';

const authenticate = async () => Object.freeze({ id: 'user-1' });
const authorizeUsage = async () => ({ allowed: true, reservation: 'quota-1' });

function jsonRequest(url, payload, headers = {}) {
  return new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(payload),
  });
}

test('route factories require both authentication and a usage policy', () => {
  assert.throws(() => createFishTtsHandler({
    apiKey: 'server-secret', voiceId: 'voice', model: 's2-pro', authorizeUsage,
  }), /authenticate/);
  assert.throws(() => createFishTtsHandler({
    apiKey: 'server-secret', voiceId: 'voice', model: 's2-pro', authenticate,
  }), /authorizeUsage/);
});

test('authentication fails before provider work or usage reservation', async () => {
  let providerCalls = 0;
  let usageCalls = 0;
  const handler = createElevenLabsTtsHandler({
    apiKey: 'server-secret',
    voiceId: 'server-voice',
    model: 'eleven_v4',
    authenticate: async () => null,
    authorizeUsage: async () => { usageCalls += 1; return true; },
    fetchImpl: async () => { providerCalls += 1; return new Response(); },
  });
  const response = await handler(jsonRequest('https://host.test/api/tts', { text: 'Hello' }));
  assert.equal(response.status, 401);
  assert.equal(providerCalls, 0);
  assert.equal(usageCalls, 0);
  assert.deepEqual(await response.json(), { error: { code: 'unauthorised' } });
});

test('usage policy denies a request before a provider can incur cost', async () => {
  let providerCalls = 0;
  const handler = createFishTtsHandler({
    apiKey: 'server-secret',
    voiceId: 'server-voice',
    model: 's2.1-pro-free',
    authenticate,
    authorizeUsage: async ({ estimated }) => ({
      allowed: estimated.characters < 5,
      retryAfterSeconds: 30,
    }),
    fetchImpl: async () => { providerCalls += 1; return new Response(); },
  });
  const response = await handler(jsonRequest('https://host.test/api/tts', { text: 'Too long' }));
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('retry-after'), '30');
  assert.equal(providerCalls, 0);
});

test('Fish uses only server-selected voice, model and format', async () => {
  let upstream;
  const handler = createFishTtsHandler({
    apiKey: 'fish-server-secret',
    voiceId: 'configured-voice',
    model: 's2.1-pro-free',
    format: 'mp3',
    providerOptions: { latency: 'balanced' },
    authenticate,
    authorizeUsage,
    fetchImpl: async (url, options) => {
      upstream = { url, options };
      return new Response(new Uint8Array([4, 5]), { headers: { 'Content-Type': 'audio/mpeg' } });
    },
  });
  const response = await handler(jsonRequest('https://host.test/api/tts/fish', {
    text: 'Speak safely',
    voiceId: 'client-override',
    model: 'paid-client-override',
  }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'audio/mpeg');
  assert.equal(upstream.options.headers.Authorization, 'Bearer fish-server-secret');
  assert.equal(upstream.options.headers.model, 's2.1-pro-free');
  assert.deepEqual(JSON.parse(upstream.options.body), {
    latency: 'balanced',
    text: 'Speak safely',
    reference_id: 'configured-voice',
    format: 'mp3',
  });
});

test('Fish host handlers opt in to validated phonemes without accepting voice overrides', async () => {
  for (const allowPronunciationItems of [false, true]) {
    let sent;
    const handler = createFishTtsHandler({
      apiKey: 'example', voiceId: 'test-voice', model: 's2-pro', allowPronunciationItems, authenticate, authorizeUsage,
      fetchImpl: async (url, request) => {
        sent = JSON.parse(request.body);
        return new Response(Uint8Array.of(12));
      },
    });
    const response = await handler(jsonRequest('https://host.test/api/tts', {
      text: 'A GIF.', reference_id: 'client-value',
      pronunciationItems: [null, { key: 'GIF', value: '<invalid>' }, { key: 'Absent', value: 'X' }, { key: 'GIF', value: 'JH IH1 F' }],
    }));
    assert.equal(response.status, 200);
    assert.equal(sent.reference_id, 'test-voice');
    assert.deepEqual(sent.pronunciation_dictionary, allowPronunciationItems
      ? [{ items: [{ key: 'GIF', value: 'JH IH1 F', case_sensitive: false }] }] : undefined);
  }
});

test('Fish rejects an unknown model instead of falling through to a paid default', () => {
  assert.throws(() => createFishTtsHandler({
    apiKey: 'secret', voiceId: 'voice', model: 's2.1-pro-fre', authenticate, authorizeUsage,
  }), /supported Fish TTS model/);
});

test('Fish accepts the current S3 Pro free model without changing the selected route', () => {
  const request = createFishTtsRequest({
    apiKey: 'secret', voiceId: 'voice', model: 's3-pro-free',
  });
  assert.equal(request.headers.model, 's3-pro-free');
  assert.deepEqual(JSON.parse(request.body('Hello.')), {
    text: 'Hello.', reference_id: 'voice', format: 'mp3',
  });
});

test('Fish rejects the deprecated s1 model in a fresh configuration', () => {
  assert.throws(() => createFishTtsHandler({
    apiKey: 'secret', voiceId: 'voice', model: 's1', authenticate, authorizeUsage,
  }), /model is not a supported Fish TTS model/);
});

test('ElevenLabs keeps its API key, voice and model at the server boundary', async () => {
  let upstream;
  const handler = createElevenLabsTtsHandler({
    apiKey: 'eleven-server-secret',
    voiceId: 'voice/with space',
    model: 'eleven_v4',
    outputFormat: 'mp3_44100_128',
    providerOptions: { seed: 42 },
    authenticate,
    authorizeUsage,
    fetchImpl: async (url, options) => {
      upstream = { url, options };
      return new Response(new Uint8Array([6, 7]), { headers: { 'Content-Type': 'audio/mpeg' } });
    },
  });
  const response = await handler(jsonRequest('https://host.test/api/tts/eleven', {
    text: 'Hello', voice_id: 'client-voice', model_id: 'client-model',
  }));
  assert.equal(response.status, 200);
  assert.equal(
    upstream.url,
    'https://api.elevenlabs.io/v1/text-to-speech/voice%2Fwith%20space?output_format=mp3_44100_128',
  );
  assert.equal(upstream.options.headers['xi-api-key'], 'eleven-server-secret');
  assert.deepEqual(JSON.parse(upstream.options.body), {
    seed: 42,
    text: 'Hello',
    model_id: 'eleven_v4',
  });
});

test('provider errors are stable and never copy secret response bodies', async () => {
  const handler = createFishTtsHandler({
    apiKey: 'secret', voiceId: 'voice', model: 's2-pro', authenticate, authorizeUsage,
    fetchImpl: async () => new Response('private provider failure and secret data', { status: 503 }),
  });
  const response = await handler(jsonRequest('https://host.test/api/tts', { text: 'Hello' }));
  assert.equal(response.status, 503);
  const body = JSON.stringify(await response.json());
  assert.match(body, /provider-unavailable/);
  assert.doesNotMatch(body, /private|secret data/);
});

test('usage settlement failure does not encourage a paid provider retry', async () => {
  const handler = createElevenLabsTtsHandler({
    apiKey: 'secret', voiceId: 'voice', model: 'eleven_v4', authenticate, authorizeUsage,
    recordUsage: async () => { throw new Error('ledger unavailable after reservation'); },
    fetchImpl: async () => new Response(new Uint8Array([1]), { headers: { 'Content-Type': 'audio/mpeg' } }),
  });
  const response = await handler(jsonRequest('https://host.test/api/tts', { text: 'One call' }));
  assert.equal(response.status, 200);
});

test('routes reject non-POST methods without invoking authentication', async () => {
  let authCalls = 0;
  const handler = createFishTtsHandler({
    apiKey: 'secret', voiceId: 'voice', model: 's2-pro',
    authenticate: async () => { authCalls += 1; return { id: 'user' }; },
    authorizeUsage,
  });
  const response = await handler(new Request('https://host.test/api/tts'));
  assert.equal(response.status, 405);
  assert.equal(response.headers.get('allow'), 'POST');
  assert.equal(authCalls, 0);
});

test('existing browser TTS adapter receives reference route audio', async () => {
  const handler = createFishTtsHandler({
    apiKey: 'secret', voiceId: 'voice', model: 's2-pro', authenticate, authorizeUsage,
    fetchImpl: async () => new Response(new Uint8Array([8, 9]), {
      headers: { 'Content-Type': 'audio/mpeg' },
    }),
  });
  const provider = createServerTtsProvider({
    endpoint: '/api/tts/fish',
    fetchImpl: (url, options) => handler(new Request(`https://host.test${url}`, options)),
  });
  const audio = await provider.run(
    { text: 'Adapter-compatible speech' },
    { signal: new AbortController().signal },
  );
  assert.equal(audio.type, 'audio/mpeg');
  assert.deepEqual([...new Uint8Array(await audio.arrayBuffer())], [8, 9]);
});
