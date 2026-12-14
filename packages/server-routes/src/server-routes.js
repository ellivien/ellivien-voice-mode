const NO_STORE_HEADERS = Object.freeze({
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
});
const FISH_MODELS = new Set([
  's2-pro',
  's2.1-pro',
  's2.1-pro-free',
  's3-pro',
  's3-pro-free',
  'drama-3',
]);
const FISH_FORMATS = new Set(['wav', 'pcm', 'mp3', 'opus']);
const ELEVEN_FORMAT = /^[a-z0-9]+_[0-9]+(?:_[0-9]+)?$/;

class RouteError extends Error {
  constructor(status, code, headers) {
    super(code);
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

function nonEmpty(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${label} must be a non-empty string.`);
  }
  return value.trim();
}

function validateBoundary({ authenticate, authorizeUsage, fetchImpl, timeoutMs }) {
  if (typeof authenticate !== 'function') {
    throw new TypeError('authenticate must be supplied so routes fail closed.');
  }
  if (typeof authorizeUsage !== 'function') {
    throw new TypeError('authorizeUsage must be supplied so cost limits fail closed.');
  }
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch is required.');
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new TypeError('timeoutMs must be a positive number.');
  }
}

function json(status, code, extraHeaders) {
  return Response.json(
    { error: { code } },
    { status, headers: { ...NO_STORE_HEADERS, ...extraHeaders } },
  );
}

function methodGuard(request) {
  if (!(request instanceof Request)) throw new TypeError('handler requires a Request.');
  if (request.method !== 'POST') throw new RouteError(405, 'method-not-allowed', { Allow: 'POST' });
}

async function authenticateRequest(request, authenticate) {
  let subject;
  try {
    subject = await authenticate(request);
  } catch {
    throw new RouteError(401, 'unauthorised');
  }
  if (subject === null || subject === undefined || subject === false) {
    throw new RouteError(401, 'unauthorised');
  }
  return subject;
}

async function authorize(request, subject, authorizeUsage, operation, estimated) {
  let decision;
  try {
    decision = await authorizeUsage(Object.freeze({
      operation,
      subject,
      estimated: Object.freeze(estimated),
      request,
    }));
  } catch {
    throw new RouteError(503, 'usage-policy-unavailable');
  }
  const allowed = decision === true || decision?.allowed === true;
  if (!allowed) {
    const retryAfter = Number.isInteger(decision?.retryAfterSeconds)
      ? String(Math.max(1, decision.retryAfterSeconds))
      : undefined;
    throw new RouteError(429, 'usage-limit-reached', retryAfter ? { 'Retry-After': retryAfter } : undefined);
  }
  return decision === true ? undefined : decision?.reservation;
}

async function readBoundedBytes(request, maxBytes) {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new RouteError(413, 'request-too-large');
  }
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new RouteError(413, 'request-too-large');
    }
    chunks.push(value);
  }
  const output = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

async function readJson(request, maxBytes) {
  const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') throw new RouteError(415, 'unsupported-content-type');
  const bytes = await readBoundedBytes(request, maxBytes);
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new RouteError(400, 'invalid-json');
  }
}

function textInput(payload, maxTextChars) {
  const text = typeof payload?.text === 'string' ? payload.text.trim() : '';
  if (!text) throw new RouteError(400, 'text-required');
  if (text.length > maxTextChars) throw new RouteError(413, 'text-too-long');
  return text;
}

function providerFailure(status) {
  if (status === 408 || status === 504) return new RouteError(504, 'provider-timeout');
  if (status === 413) return new RouteError(413, 'provider-request-too-large');
  if (status === 429) return new RouteError(429, 'provider-rate-limited');
  if (status >= 500) return new RouteError(503, 'provider-unavailable');
  return new RouteError(502, 'provider-rejected-request');
}

async function providerFetch(fetchImpl, url, options, { timeoutMs, requestSignal }) {
  const controller = new AbortController();
  const forwardAbort = () => controller.abort(requestSignal.reason);
  requestSignal?.addEventListener('abort', forwardAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...options, redirect: 'error', signal: controller.signal });
  } catch {
    if (requestSignal?.aborted) throw new RouteError(408, 'request-cancelled');
    if (controller.signal.aborted) throw new RouteError(504, 'provider-timeout');
    throw new RouteError(503, 'provider-unavailable');
  } finally {
    clearTimeout(timer);
    requestSignal?.removeEventListener('abort', forwardAbort);
  }
}

function audioResponse(response, fallbackType) {
  const contentType = response.headers?.get?.('content-type') || fallbackType;
  const headers = new Headers(NO_STORE_HEADERS);
  headers.set('Content-Type', contentType);
  return new Response(response.body, { status: 200, headers });
}

async function recordUsageSafely(recordUsage, value) {
  try { await recordUsage?.(value); } catch { /* A settled response must not trigger paid retry. */ }
}

async function handleErrors(task) {
  try {
    return await task();
  } catch (error) {
    if (error instanceof RouteError) return json(error.status, error.code, error.headers);
    return json(500, 'route-failed');
  }
}

export function audioExtension(contentType) {
  const type = contentType.split(';')[0].trim().toLowerCase();
  const extensions = {
    'audio/flac': 'flac',
    'audio/mpeg': 'mp3',
    'audio/mp4': 'mp4',
    'audio/mpga': 'mpga',
    'audio/x-m4a': 'm4a',
    'audio/ogg': 'ogg',
    'audio/wav': 'wav',
    'audio/webm': 'webm',
    'application/octet-stream': 'webm',
  };
  return extensions[type];
}

function createTtsBoundary({
  operation,
  authenticate,
  authorizeUsage,
  recordUsage,
  fetchImpl,
  timeoutMs,
  maxTextChars,
  maxBodyBytes,
  requestProvider,
}) {
  validateBoundary({ authenticate, authorizeUsage, fetchImpl, timeoutMs });
  if (!Number.isInteger(maxTextChars) || maxTextChars < 1) {
    throw new TypeError('maxTextChars must be a positive integer.');
  }
  if (!Number.isInteger(maxBodyBytes) || maxBodyBytes < maxTextChars) {
    throw new TypeError('maxBodyBytes must be an integer no smaller than maxTextChars.');
  }
  if (recordUsage !== undefined && typeof recordUsage !== 'function') {
    throw new TypeError('recordUsage must be a function when supplied.');
  }

  return async (request) => handleErrors(async () => {
    methodGuard(request);
    const subject = await authenticateRequest(request, authenticate);
    const payload = await readJson(request, maxBodyBytes);
    const text = textInput(payload, maxTextChars);
    const reservation = await authorize(
      request,
      subject,
      authorizeUsage,
      operation,
      { characters: text.length },
    );
    const { response, contentType } = await requestProvider(text, request, payload);
    if (!response.ok) throw providerFailure(response.status);
    await recordUsageSafely(recordUsage, Object.freeze({
      operation,
      subject,
      reservation,
      actual: Object.freeze({ characters: text.length }),
    }));
    return audioResponse(response, contentType);
  });
}

function fishPronunciations(text, items) {
  if (!Array.isArray(items)) return {};
  const dictionary = [];
  for (const item of items.slice(0, 500)) {
    const key = typeof item?.key === 'string' ? item.key.trim() : '';
    const value = typeof item?.value === 'string' ? item.value.trim() : '';
    if (!key || key.length > 256 || !value || value.length > 1024 || /[<>|\p{Cc}]/u.test(key + value)) continue;
    const caseSensitive = item.caseSensitive === true;
    if (!(caseSensitive ? text.includes(key) : text.toLowerCase().includes(key.toLowerCase()))) continue;
    dictionary.push({ key, value, case_sensitive: caseSensitive });
  }
  return dictionary.length ? { pronunciation_dictionary: [{ items: dictionary }] } : {};
}

// Both the authenticated host handler and the loopback demo use this wire format.
export function createFishTtsRequest({
  apiKey,
  voiceId,
  model,
  format = 'mp3',
  endpoint = 'https://api.fish.audio/v1/tts',
  providerOptions = {},
} = {}) {
  const secret = nonEmpty(apiKey, 'apiKey');
  const referenceId = nonEmpty(voiceId, 'voiceId');
  const selectedModel = nonEmpty(model, 'model');
  nonEmpty(endpoint, 'endpoint');
  if (!FISH_MODELS.has(selectedModel)) throw new TypeError('model is not a supported Fish TTS model.');
  if (!FISH_FORMATS.has(format)) throw new TypeError('format is not a supported Fish audio format.');
  if (!providerOptions || typeof providerOptions !== 'object' || Array.isArray(providerOptions)) {
    throw new TypeError('providerOptions must be an object.');
  }
  const contentTypes = { mp3: 'audio/mpeg', wav: 'audio/wav', pcm: 'audio/pcm', opus: 'audio/ogg' };
  return {
    url: endpoint,
    contentType: contentTypes[format],
    headers: {
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
      model: selectedModel,
    },
    body: (text, items) => JSON.stringify({
      ...providerOptions, ...fishPronunciations(text, items), text, reference_id: referenceId, format,
    }),
  };
}

export function createFishTtsHandler({
  authenticate,
  authorizeUsage,
  recordUsage,
  allowPronunciationItems = false,
  fetchImpl = globalThis.fetch,
  maxTextChars = 5_000,
  maxBodyBytes = 32_768,
  timeoutMs = 60_000,
  ...providerSettings
} = {}) {
  const fish = createFishTtsRequest(providerSettings);
  return createTtsBoundary({
    operation: 'tts:fish', authenticate, authorizeUsage, recordUsage, fetchImpl,
    timeoutMs, maxTextChars, maxBodyBytes,
    requestProvider: async (text, request, payload) => ({
      contentType: fish.contentType,
      response: await providerFetch(fetchImpl, fish.url, {
        method: 'POST',
        headers: { ...fish.headers },
        body: fish.body(text, allowPronunciationItems ? payload.pronunciationItems : undefined),
      }, { timeoutMs, requestSignal: request.signal }),
    }),
  });
}

export function createElevenLabsTtsHandler({
  apiKey,
  voiceId,
  model,
  outputFormat = 'mp3_44100_128',
  authenticate,
  authorizeUsage,
  recordUsage,
  fetchImpl = globalThis.fetch,
  endpoint = 'https://api.elevenlabs.io/v1/text-to-speech',
  providerOptions = {},
  maxTextChars = 5_000,
  maxBodyBytes = 32_768,
  timeoutMs = 60_000,
} = {}) {
  const secret = nonEmpty(apiKey, 'apiKey');
  const selectedVoice = nonEmpty(voiceId, 'voiceId');
  const selectedModel = nonEmpty(model, 'model');
  const baseEndpoint = nonEmpty(endpoint, 'endpoint').replace(/\/$/, '');
  if (!ELEVEN_FORMAT.test(outputFormat)) throw new TypeError('outputFormat is invalid.');
  if (!providerOptions || typeof providerOptions !== 'object' || Array.isArray(providerOptions)) {
    throw new TypeError('providerOptions must be an object.');
  }
  const url = `${baseEndpoint}/${encodeURIComponent(selectedVoice)}?output_format=${encodeURIComponent(outputFormat)}`;
  const contentType = outputFormat.startsWith('mp3_') ? 'audio/mpeg' : 'application/octet-stream';

  return createTtsBoundary({
    operation: 'tts:elevenlabs', authenticate, authorizeUsage, recordUsage, fetchImpl,
    timeoutMs, maxTextChars, maxBodyBytes,
    requestProvider: async (text, request) => ({
      contentType,
      response: await providerFetch(fetchImpl, url, {
        method: 'POST',
        headers: { 'xi-api-key': secret, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...providerOptions, text, model_id: selectedModel }),
      }, { timeoutMs, requestSignal: request.signal }),
    }),
  });
}
