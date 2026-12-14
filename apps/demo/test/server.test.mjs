import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';

import { createDemoServer } from '../server.mjs';
import { createDemoProviders } from '../src/demo-providers.js';
import { createTtsPronunciations } from '../../../packages/tts-pronunciations/src/tts-pronunciations.js';

const host = 'localhost:4173';
const origin = 'http://' + host;
const voiceDefaults = {
  speechLanguage: 'en-GB',
};

async function dispatch(server, path, { method = 'GET', headers, data, onResponse } = {}) {
  const request = Object.assign(Readable.from(data === undefined ? [] : [Buffer.from(data)]), {
    url: path, method, headers: { host, ...headers }, socket: { localPort: 4173 },
  });
  const response = new EventEmitter();
  const fields = {};
  response.setHeader = (name, value) => { fields[name] = value; };
  response.writeHead = (status, fieldsToAdd) => {
    Object.assign(fields, fieldsToAdd);
    response.status = status;
    return response;
  };
  response.end = (body) => { response.body = body; };
  onResponse?.(response);
  await server.listeners('request')[0](request, response);
  return { status: response.status ?? 200, body: response.body, headers: fields };
}

test('the demo starts offline and serves only the browser interface', async () => {
  const server = createDemoServer({ fetchImpl: () => assert.fail('unexpected provider call') });
  const config = await dispatch(server, '/api/config');
  assert.deepEqual(JSON.parse(config.body), { stt: false, model: false, tts: false, ...voiceDefaults });
  for (const path of ['/', '/apps/demo/', '/demo.css', '/src/main.js', '/packages/core/src/lifecycle.js']) {
    assert.equal((await dispatch(server, path, { method: 'HEAD' })).status, 200);
  }
  for (const path of ['/.env', '/.git/config', '/apps/demo/server.mjs', '/packages/server-routes/test/server-routes.test.js']) {
    assert.equal((await dispatch(server, path)).status, 404);
  }
  const off = await dispatch(server, '/api/model', { method: 'POST', headers: { origin } });
  assert.equal(off.status, 503);
});

test('enabled adapters forward only the agreed fields and server credentials', async () => {
  const injected = 'test-only';
  const calls = [];
  const env = {};
  for (const name of ['STT', 'MODEL', 'TTS']) {
    env['EVM_' + name + '_URL'] = origin + '/adapters/' + name.toLowerCase();
    env['EVM_' + name + '_TOKEN'] = injected;
  }
  const server = createDemoServer({
    env,
    async fetchImpl(url, options) {
      calls.push({ url, options });
      if (url.pathname.endsWith('/tts')) return new Response('synthetic', { headers: { 'Content-Type': 'audio/wav' } });
      return Response.json({ text: ' hello ', ignored: true });
    },
  });
  const config = await dispatch(server, '/api/config');
  assert.deepEqual(JSON.parse(config.body), { stt: true, model: true, tts: true, ...voiceDefaults });
  for (const name of ['stt', 'model', 'tts']) {
    const jsonInput = name !== 'stt';
    const reply = await dispatch(server, '/api/' + name + '?language=en&unexpected=1', {
      method: 'POST', headers: { origin, 'content-type': jsonInput ? 'application/json' : 'audio/webm' },
      data: jsonInput ? JSON.stringify({ text: ' Hi ', extra: 'ignored' }) : 'synthetic audio',
    });
    assert.equal(reply.status, 200);
    const { options, url } = calls.at(-1);
    assert.equal(options.headers.Authorization, 'Bearer ' + injected);
    assert.equal(options.redirect, 'error');
    assert.equal(url.search, jsonInput ? '' : '?language=en');
    if (jsonInput) assert.deepEqual(JSON.parse(options.body), { text: 'Hi' });
    else assert.equal(options.body.toString(), 'synthetic audio');
    if (name === 'tts') assert.equal(reply.headers['Content-Type'], 'audio/wav');
    else assert.deepEqual(JSON.parse(reply.body), { text: 'hello' });
  }
});

test('public speech configuration is multilingual, bounded and contains no provider secret', async () => {
  const env = {
    EVM_SPEECH_LANGUAGE: 'de-DE',
    EVM_READ_ALOUD_AVATAR_URL: '/apps/demo/assets/companion.png',
  };
  const config = JSON.parse((await dispatch(createDemoServer({ env }), '/api/config')).body);
  assert.deepEqual(config, {
    stt: false, model: false, tts: false,
    speechLanguage: 'de-DE',
    readAloudAvatarUrl: '/apps/demo/assets/companion.png',
  });
  assert.throws(() => createDemoServer({ env: { EVM_SPEECH_LANGUAGE: 'not a tag!' } }), /language tag/);
  assert.throws(() => createDemoServer({ env: { EVM_READ_ALOUD_AVATAR_URL: 'https://example.com/private.png' } }), /same-origin path/);
});

test('a configured Aster turn reaches compatible transcription, chat and speech endpoints', async (t) => {
  const env = {
    EVM_STT_URL: origin + '/v1/audio/transcriptions', EVM_STT_MODEL: 'test-stt',
    EVM_MODEL_URL: origin + '/v1/chat/completions', EVM_CHAT_MODEL: 'test-chat',
    EVM_TTS_URL: origin + '/v1/audio/speech', EVM_TTS_MODEL: 'test-tts', EVM_TTS_VOICE: 'test-voice',
    EVM_STT_FORMAT: 'openai-compatible', EVM_MODEL_FORMAT: 'openai-compatible', EVM_TTS_FORMAT: 'openai-compatible',
    EVM_MODEL_TOKEN: 'test-only',
  };
  const requests = [];
  const replyAudio = Uint8Array.of(4, 5, 6);
  const server = createDemoServer({
    env,
    async fetchImpl(url, options) {
      requests.push(url.pathname);
      assert.equal(options.redirect, 'error');
      assert.equal(url.search, '');
      if (url.pathname === '/v1/audio/transcriptions') {
        assert.equal(options.headers.Authorization, undefined);
        assert.equal(options.headers['Content-Type'], undefined, 'fetch must generate the multipart boundary');
        assert.equal(options.body.get('model'), 'test-stt');
        assert.equal(options.body.get('language'), 'en');
        const file = options.body.get('file');
        assert.equal(file.name, 'recording.mp4');
        assert.equal(file.type, 'audio/mp4');
        assert.deepEqual(new Uint8Array(await file.arrayBuffer()), Uint8Array.of(1, 2, 3));
        return Response.json({ text: 'Test turn' });
      }
      if (url.pathname === '/v1/chat/completions') {
        assert.equal(options.headers.Authorization, 'Bearer ' + env.EVM_MODEL_TOKEN);
        assert.deepEqual(JSON.parse(options.body), { model: 'test-chat', messages: [{ role: 'user', content: 'Test turn' }] });
        return Response.json({ choices: [{ message: { role: 'assistant', content: 'Ready.' } }] });
      }
      assert.equal(url.pathname, '/v1/audio/speech');
      assert.equal(options.headers.Authorization, undefined);
      assert.deepEqual(JSON.parse(options.body), { model: 'test-tts', voice: 'test-voice', input: 'Ready.', response_format: 'mp3' });
      return new Response(replyAudio, { headers: { 'Content-Type': 'application/octet-stream' } });
    },
  });
  // Run the browser provider modules through the same Node routes as a tab,
  // including fetch's real Blob content-type handling. Both hops stay in memory.
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    const request = new Request(new URL(path, origin), options);
    const result = await dispatch(server, path, {
      method: request.method,
      headers: { ...Object.fromEntries(request.headers), origin },
      data: request.body ? await request.arrayBuffer() : undefined,
    });
    return new Response(result.body, { status: result.status, headers: result.headers });
  });
  const config = await (await fetch('/api/config')).json();
  assert.deepEqual(config, { stt: true, model: true, tts: true, ...voiceDefaults });
  const { stt, host, tts } = createDemoProviders({ config, getTranscript: () => '' });
  const recording = new Blob([Uint8Array.of(1, 2, 3)], { type: 'audio/mp4' });
  const context = { signal: new AbortController().signal, emit() {} };
  const text = await stt.run({ recording, language: 'en' }, context);
  const reply = await host.sendTurn({ id: 'first', text }, context).completed;
  const audio = await tts.run(reply, context);
  assert.deepEqual(new Uint8Array(await audio.arrayBuffer()), replyAudio);
  assert.equal(audio.type, 'audio/mpeg');
  assert.deepEqual(requests, ['/v1/audio/transcriptions', '/v1/chat/completions', '/v1/audio/speech']);
});

test('compatible requests require server-selected models and speech voice', () => {
  for (const [stage, modelKey] of [['STT', 'EVM_STT_MODEL'], ['MODEL', 'EVM_CHAT_MODEL'], ['TTS', 'EVM_TTS_MODEL']]) {
    const env = { ['EVM_' + stage + '_URL']: origin, ['EVM_' + stage + '_FORMAT']: 'openai-compatible' };
    assert.throws(() => createDemoServer({ env }), new RegExp(modelKey + ' is required'));
    if (stage === 'TTS') {
      assert.throws(() => createDemoServer({ env: { ...env, [modelKey]: 'test' } }), /EVM_TTS_VOICE is required/);
    }
  }
  assert.throws(() => createDemoServer({ env: { EVM_MODEL_URL: origin, EVM_MODEL_FORMAT: 'unknown' } }), /EVM_MODEL_FORMAT/);
});

const fishConfig = {
  EVM_TTS_FORMAT: 'fish-audio', EVM_TTS_TOKEN: 'fixture-token',
  EVM_TTS_VOICE: 'fixture-voice', EVM_TTS_MODEL: 's2-pro',
};

test('a Fish voice requires explicit selection and complete local configuration', async () => {
  const { EVM_TTS_FORMAT, ...unselected } = fishConfig;
  const offline = createDemoServer({ env: unselected, fetchImpl: () => assert.fail('unexpected Fish call') });
  assert.deepEqual(JSON.parse((await dispatch(offline, '/api/config')).body), { stt: false, model: false, tts: false, ...voiceDefaults });
  assert.equal((await dispatch(offline, '/api/tts', { method: 'POST', headers: { origin } })).status, 503);
  for (const key of Object.keys(unselected)) {
    const incomplete = { ...fishConfig, [key]: '' };
    assert.throws(() => createDemoServer({ env: incomplete }), new RegExp(key + ' is required'));
  }
  assert.throws(() => createDemoServer({ env: { ...fishConfig, EVM_TTS_MODEL: 'unknown' } }), /supported Fish TTS model/);
  assert.throws(() => createDemoServer({ env: { ...fishConfig, EVM_TTS_URL: origin } }), /Leave EVM_TTS_URL blank/);
});

test('Fish playback sends only the local voice settings and reply text, and redacts failures', async () => {
  let calls = 0;
  const server = createDemoServer({
    env: fishConfig,
    async fetchImpl(url, options) {
      calls++;
      assert.equal(url.href, 'https://api.fish.audio/v1/tts');
      assert.equal(options.method, 'POST');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.Authorization, 'Bearer ' + fishConfig.EVM_TTS_TOKEN);
      assert.equal(options.headers.model, fishConfig.EVM_TTS_MODEL);
      assert.deepEqual(JSON.parse(options.body), { text: 'Hello.', reference_id: fishConfig.EVM_TTS_VOICE, format: 'mp3' });
      if (calls === 2) return new Response('private provider details', { status: 403 });
      return new Response(Uint8Array.of(1, 2), { headers: { 'Content-Type': 'application/octet-stream' } });
    },
  });
  assert.deepEqual(JSON.parse((await dispatch(server, '/api/config')).body), { stt: false, model: false, tts: true, ...voiceDefaults });
  const request = {
    method: 'POST', headers: { origin, 'content-type': 'application/json' },
    data: JSON.stringify({ text: 'Hello.', reference_id: 'ignored', model: 'ignored', format: 'wav' }),
  };
  const denied = await dispatch(server, '/api/tts', { ...request, headers: { ...request.headers, origin: 'null' } });
  assert.equal(denied.status, 403);
  const large = await dispatch(server, '/api/tts', { ...request, data: JSON.stringify({ text: 'x'.repeat(5001) }) });
  assert.equal(large.status, 413);
  assert.equal(calls, 0);
  const success = await dispatch(server, '/api/tts', request);
  assert.equal(success.status, 200);
  assert.equal(success.headers['Content-Type'], 'audio/mpeg');
  assert.deepEqual([...success.body], [1, 2]);
  const failure = await dispatch(server, '/api/tts', request);
  assert.equal(failure.status, 502);
  assert.deepEqual(JSON.parse(failure.body), { error: 'adapter-failed' });
  assert.equal(calls, 2);
});

test('Fish read-aloud receives only the phonemes matched in the spoken chunk', async t => {
  const pronunciations = createTtsPronunciations({ entries: [
    { match: 'GIF', speakAs: 'ARPABET: JH IH1 F', caseSensitive: true },
    { match: 'API', speakAs: 'ARPABET: EY1 P IY1 AY1' },
    { match: 'SQL', speakAs: 'sequel' },
  ] });
  const upstream = [];
  const server = createDemoServer({ env: fishConfig, fetchImpl: async (url, request) => {
    upstream.push(JSON.parse(request.body));
    return new Response(Uint8Array.of(12), { headers: { 'Content-Type': 'audio/mpeg' } });
  } });
  t.mock.method(globalThis, 'fetch', async (path, request) => {
    const result = await dispatch(server, path, {
      method: 'POST', headers: { origin, 'content-type': 'application/json' }, data: request.body,
    });
    return new Response(result.body, { status: result.status, headers: result.headers });
  });
  const { tts } = createDemoProviders({
    config: { tts: true }, getTranscript: () => '', getPronunciationItems: text => pronunciations.providerItems(text),
  });
  for (const text of ['A GIF from SQL.', 'A gift and a gif.']) {
    await tts.run({ text: pronunciations.apply(text) }, {});
  }
  assert.deepEqual(upstream, [
    { text: 'A GIF from sequel.', reference_id: fishConfig.EVM_TTS_VOICE, format: 'mp3',
      pronunciation_dictionary: [{ items: [{ key: 'GIF', value: 'JH IH1 F', case_sensitive: true }] }] },
    { text: 'A gift and a gif.', reference_id: fishConfig.EVM_TTS_VOICE, format: 'mp3' },
  ]);
});

test('auto language is omitted and each stage can use its own protocol', async () => {
  const server = createDemoServer({
    env: {
      EVM_STT_URL: origin + '/transcribe', EVM_STT_FORMAT: 'openai-compatible', EVM_STT_MODEL: 'test',
      EVM_MODEL_URL: origin + '/reply',
    },
    fetchImpl: async (url, { body }) => {
      if (url.pathname === '/transcribe') {
        assert.equal(body.get('language'), null);
        return Response.json({ text: '' });
      }
      assert.deepEqual(JSON.parse(body), { text: 'Test turn' });
      return Response.json({ text: 'Test reply' });
    },
  });
  const stt = await dispatch(server, '/api/stt?language=auto', {
    method: 'POST', headers: { origin, 'content-type': 'audio/webm;codecs=opus' }, data: 'sample',
  });
  assert.equal(stt.status, 200);
  assert.deepEqual(JSON.parse(stt.body), { text: '' });
  const model = await dispatch(server, '/api/model', {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, data: '{"text":"Test turn","model":"ignore"}',
  });
  assert.equal(model.status, 200);
  assert.deepEqual(JSON.parse(model.body), { text: 'Test reply' });
});

test('disconnecting cancels the compatible provider request', async () => {
  let signal;
  let connection;
  const server = createDemoServer({
    env: { EVM_MODEL_FORMAT: 'openai-compatible', EVM_MODEL_URL: origin, EVM_CHAT_MODEL: 'test' },
    async fetchImpl(url, options) {
      signal = options.signal;
      connection.emit('close');
      signal.throwIfAborted();
    },
  });
  const result = await dispatch(server, '/api/model', {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, data: '{"text":"Test"}',
    onResponse: response => { connection = response; },
  });
  assert.equal(signal.aborted, true);
  assert.equal(result.status, 504);
  assert.deepEqual(JSON.parse(result.body), { error: 'adapter-unavailable' });
});

test('compatible chat bounds streamed input and upstream output', async () => {
  let calls = 0;
  const oversized = 'a'.repeat(256 * 1024 + 1);
  const server = createDemoServer({
    env: { EVM_MODEL_FORMAT: 'openai-compatible', EVM_MODEL_URL: origin, EVM_CHAT_MODEL: 'test' },
    fetchImpl: async () => { calls++; return Response.json({ choices: [{ message: { content: oversized } }] }); },
  });
  const request = { method: 'POST', headers: { origin, 'content-type': 'application/json' } };
  const input = await dispatch(server, '/api/model', { ...request, data: JSON.stringify({ text: oversized }) });
  assert.equal(input.status, 413);
  assert.equal(calls, 0);
  const output = await dispatch(server, '/api/model', { ...request, data: '{"text":"Test"}' });
  assert.equal(output.status, 502);
  assert.deepEqual(JSON.parse(output.body), { error: 'body-too-large' });
  assert.equal(calls, 1);
});

test('adapter failures are redacted and requests must originate in the local demo', async () => {
  let count = 0;
  const server = createDemoServer({
    env: { EVM_MODEL_URL: origin + '/adapter' },
    fetchImpl: async () => { count++; return new Response('sensitive details', { status: 401 }); },
  });
  const request = { method: 'POST', headers: { origin, 'content-type': 'application/json' }, data: '{"text":"test"}' };
  for (const headers of [{ origin: 'null' }, { host: 'example.invalid' }]) {
    assert.equal((await dispatch(server, '/api/model', { ...request, headers: { ...request.headers, ...headers } })).status, 403);
  }
  assert.equal((await dispatch(server, '/api/model', { ...request, data: '{}' })).status, 400);
  assert.equal(count, 0);
  const reply = await dispatch(server, '/api/model', request);
  assert.equal(reply.status, 502);
  assert.deepEqual(JSON.parse(reply.body), { error: 'adapter-failed' });
  assert.equal(count, 1);
});
