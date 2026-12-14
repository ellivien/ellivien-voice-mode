import { createReadStream } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { audioExtension, createFishTtsRequest } from '../../packages/server-routes/src/server-routes.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const types = new Map(Object.entries({
  '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2',
}));
const maxAudio = 25 * 1024 * 1024;
const maxText = 256 * 1024;
const stages = ['stt', 'model', 'tts'];

class HttpError extends Error {
  constructor(status, code) { super(code); this.status = status; }
}

function providerSettings(env) {
  return Object.fromEntries(stages.map((stage) => {
    const prefix = 'EVM_' + stage.toUpperCase();
    const address = env[prefix + '_URL'];
    const format = env[prefix + '_FORMAT'] || 'adapter';
    if (stage === 'tts' && format === 'fish-audio') {
      if (address) throw new Error('Leave EVM_TTS_URL blank for fish-audio.');
      for (const key of ['EVM_TTS_TOKEN', 'EVM_TTS_VOICE', 'EVM_TTS_MODEL']) {
        if (!env[key]?.trim()) throw new Error(key + ' is required for fish-audio.');
      }
      const fish = createFishTtsRequest({
        apiKey: env.EVM_TTS_TOKEN, voiceId: env.EVM_TTS_VOICE, model: env.EVM_TTS_MODEL,
      });
      return [stage, { url: fish.url, format, fish }];
    }
    if (!address) return [stage, null];
    let url;
    try { url = new URL(address); } catch { throw new Error(prefix + '_URL is invalid.'); }
    const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((!localHttp && url.protocol !== 'https:') || url.username || url.password || url.hash) {
      throw new Error(prefix + '_URL requires HTTPS or a loopback HTTP adapter and no embedded credentials.');
    }
    if (!['adapter', 'openai-compatible'].includes(format)) {
      const supported = stage === 'tts' ? 'adapter, openai-compatible or fish-audio' : 'adapter or openai-compatible';
      throw new Error(prefix + '_FORMAT must be ' + supported + '.');
    }
    const settings = { url, format, token: env[prefix + '_TOKEN'] };
    if (format === 'openai-compatible') {
      const key = stage === 'model' ? 'EVM_CHAT_MODEL' : prefix + '_MODEL';
      settings.model = env[key]?.trim();
      if (!settings.model) throw new Error(key + ' is required for openai-compatible requests.');
      if (stage === 'tts') {
        settings.voice = env.EVM_TTS_VOICE?.trim();
        if (!settings.voice) throw new Error('EVM_TTS_VOICE is required for openai-compatible speech.');
      }
    }
    return [stage, settings];
  }));
}

function publicVoiceSettings(env) {
  const speechLanguage = (env.EVM_SPEECH_LANGUAGE || 'en-GB').trim();
  if (!/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/u.test(speechLanguage)) {
    throw new Error('EVM_SPEECH_LANGUAGE must be a language tag such as en-GB or de-DE.');
  }
  const avatar = (env.EVM_READ_ALOUD_AVATAR_URL || '').trim();
  if (avatar && !/^\/(?!\/)[A-Za-z0-9._~!$&'()*+,;=:@%/-]+$/u.test(avatar)) {
    throw new Error('EVM_READ_ALOUD_AVATAR_URL must be a same-origin path beginning with /.');
  }
  return {
    speechLanguage,
    ...(avatar ? { readAloudAvatarUrl: avatar } : {}),
  };
}

async function readBytes(stream, limit, status) {
  let length = 0;
  const chunks = [];
  for await (const chunk of stream) {
    length += chunk.length;
    if (length > limit) throw new HttpError(status, 'body-too-large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function parsePayload(bytes, status) {
  try { return JSON.parse(bytes.toString('utf8')); } catch { throw new HttpError(status, 'invalid-text'); }
}

function readText(body, status, { allowEmpty = false, chatReply = false } = {}) {
  const text = chatReply ? body?.choices?.[0]?.message?.content : body?.text;
  if (typeof text !== 'string' || (!allowEmpty && !text.trim())) {
    throw new HttpError(status, 'invalid-text');
  }
  return text.trim();
}

function json(response, status, payload) {
  response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(payload));
}

async function forward(stage, settings, request, response, query, fetchImpl) {
  if (!settings) throw new HttpError(503, 'adapter-disabled');
  const type = String(request.headers['content-type'] || '').toLowerCase();
  const audioInput = stage === 'stt';
  if (audioInput ? !/^audio\/[a-z0-9.+-]+(?:;|$)/.test(type) : type.split(';')[0] !== 'application/json') {
    throw new HttpError(415, 'unsupported-content-type');
  }
  const limit = audioInput ? maxAudio : maxText;
  if (Number(request.headers['content-length']) > limit) throw new HttpError(413, 'body-too-large');
  const bytes = await readBytes(request, limit, 413);
  if (!bytes.length) throw new HttpError(400, 'empty-request');
  const url = new URL(settings.url);
  const compatible = settings.format === 'openai-compatible';
  const language = audioInput ? query.get('language') : null;
  if (language !== null && !/^[a-z0-9_-]{1,35}$/i.test(language)) throw new HttpError(400, 'invalid-language');
  let body;
  const headers = { ...settings.fish?.headers };
  if (audioInput && compatible) {
    const extension = audioExtension(type);
    if (!extension) throw new HttpError(415, 'unsupported-content-type');
    body = new FormData();
    body.append('file', new Blob([bytes], { type }), 'recording.' + extension);
    body.append('model', settings.model);
    if (language && language !== 'auto') body.append('language', language);
  } else if (audioInput) {
    body = bytes;
    headers['Content-Type'] = type;
    if (language) url.searchParams.set('language', language);
  } else if (settings.fish) {
    const input = parsePayload(bytes, 400);
    const text = readText(input, 400);
    if (text.length > 5_000) throw new HttpError(413, 'text-too-long');
    body = settings.fish.body(text, input.pronunciationItems);
  } else {
    const text = readText(parsePayload(bytes, 400), 400);
    let payload = { text };
    if (compatible && stage === 'model') {
      payload = { model: settings.model, messages: [{ role: 'user', content: text }] };
    } else if (compatible) {
      payload = { model: settings.model, voice: settings.voice, input: text, response_format: 'mp3' };
    }
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(payload);
  }
  if (settings.token) headers.Authorization = 'Bearer ' + settings.token;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  response.once('close', cancel);
  const timeout = setTimeout(cancel, 60_000);
  try {
    const upstream = await fetchImpl(url, { method: 'POST', redirect: 'error', signal: controller.signal, body, headers });
    if (!upstream.ok || !upstream.body) {
      await upstream.body?.cancel();
      throw new HttpError(upstream.status === 429 ? 429 : 502, 'adapter-failed');
    }
    if (stage === 'tts') {
      let mime = upstream.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      // Both native Fish and compatible speech explicitly request MP3.
      if ((compatible || settings.fish) && mime === 'application/octet-stream') mime = 'audio/mpeg';
      if (!/^audio\/[a-z0-9.+-]+$/.test(mime || '')) {
        await upstream.body.cancel();
        throw new HttpError(502, 'invalid-audio');
      }
      const audio = await readBytes(upstream.body, maxAudio, 502);
      if (!audio.length) throw new HttpError(502, 'invalid-audio');
      response.writeHead(200, { 'Content-Type': mime }).end(audio);
    } else {
      const result = parsePayload(await readBytes(upstream.body, maxText, 502), 502);
      const text = readText(result, 502, {
        allowEmpty: audioInput, chatReply: compatible && stage === 'model',
      });
      json(response, 200, { text });
    }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(controller.signal.aborted ? 504 : 502, 'adapter-unavailable');
  } finally {
    clearTimeout(timeout);
    response.off('close', cancel);
  }
}

function staticPath(path) {
  if (path === '/' || path === '/apps/demo/') return 'apps/demo/index.html';
  const demo = path.replace(/^\/(?:apps\/demo\/)?/, '');
  if (/^(?:index\.html|demo\.css|src\/[\w-]+\.(?:js|css)|assets\/(?:[\w-]+\/)*[\w.-]+\.(?:png|svg|webp|woff2))$/.test(demo)) {
    return 'apps/demo/' + demo;
  }
  if (/^\/packages\/[\w-]+\/src\/[\w-]+\.(?:js|css)$/.test(path)) return path.slice(1);
}

async function serveFile(path, request, response) {
  const name = staticPath(path);
  if (!name) throw new HttpError(404, 'not-found');
  let candidate = root;
  try {
    for (const segment of name.split('/')) {
      candidate = resolve(candidate, segment);
      const entry = await lstat(candidate);
      if (entry.isSymbolicLink() || !candidate.startsWith(root.endsWith(sep) ? root : root + sep)) {
        throw new Error('Outside public tree.');
      }
    }
  } catch { throw new HttpError(404, 'not-found'); }
  response.setHeader('Content-Type', types.get(extname(candidate)));
  if (request.method === 'HEAD') return response.end();
  createReadStream(candidate).on('error', () => response.destroy()).pipe(response);
}

// This server is a loopback development tool. Public hosts supply their own sessions and quotas.
export function createDemoServer({ env = {}, fetchImpl = globalThis.fetch } = {}) {
  const adapters = providerSettings(env);
  const enabled = {
    ...Object.fromEntries(stages.map((stage) => [stage, Boolean(adapters[stage])])),
    ...publicVoiceSettings(env),
  };
  return createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.setHeader('Content-Security-Policy', "default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'none'");
    try {
      const host = request.headers.host;
      if (!['127.0.0.1', 'localhost'].some((name) => host === name + ':' + request.socket.localPort || (request.socket.localPort === 80 && host === name))) {
        throw new HttpError(403, 'unrecognised-host');
      }
      const origin = 'http://' + host;
      const url = new URL(request.url, origin);
      if (url.origin !== origin) throw new HttpError(403, 'invalid-origin');
      if (url.pathname === '/api/config' && request.method === 'GET') return json(response, 200, enabled);
      const stage = stages.find((value) => '/api/' + value === url.pathname);
      if (stage) {
        if (request.method !== 'POST') throw new HttpError(405, 'method-not-allowed');
        if (request.headers.origin !== origin) throw new HttpError(403, 'invalid-origin');
        await forward(stage, adapters[stage], request, response, url.searchParams, fetchImpl);
      } else {
        if (!['GET', 'HEAD'].includes(request.method)) throw new HttpError(405, 'method-not-allowed');
        await serveFile(url.pathname, request, response);
      }
    } catch (error) {
      if (!response.destroyed && !response.headersSent) {
        json(response, error.status || 500, { error: error instanceof HttpError ? error.message : 'request-failed' });
      }
    }
  });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const port = Number(process.env.PORT ?? 4173);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be between 1 and 65535.');
  createDemoServer({ env: process.env }).listen(port, '127.0.0.1', () => {
    console.log('Ellivien Voice Mode demo at http://127.0.0.1:' + port);
  });
}
