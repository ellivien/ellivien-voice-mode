function providerError(status) {
  const error = new Error('The configured speech service could not complete the request.');
  if (status === 401 || status === 403) error.code = 'unauthorised';
  else if (status === 408) error.code = 'timeout';
  else if (status === 413) error.code = 'recording-too-large';
  else if (status === 429) error.code = 'rate-limited';
  else if (status >= 500) error.code = 'provider-unavailable';
  else error.code = 'request-rejected';
  return error;
}

function timeoutError() {
  const error = new Error('The speech provider timed out.');
  error.name = 'TimeoutError';
  error.code = 'timeout';
  return error;
}

function invalidResponseError() {
  const error = new Error('The configured speech service returned an invalid response.');
  error.code = 'invalid-response';
  return error;
}

async function withTimeout(task, { signal, timeoutMs }) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new TypeError('timeoutMs must be a positive number.');
  }
  if (signal?.aborted) throw signal.reason;

  const controller = new AbortController();
  const forwardAbort = () => controller.abort(signal.reason);
  signal?.addEventListener('abort', forwardAbort, { once: true });
  const timer = setTimeout(() => controller.abort(timeoutError()), timeoutMs);

  try {
    return await task(controller.signal);
  } catch (error) {
    if (controller.signal.aborted) throw controller.signal.reason;
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forwardAbort);
  }
}

function endpointWithLanguage(endpoint, language) {
  const separator = endpoint.includes('?') ? '&' : '?';
  return `${endpoint}${separator}language=${encodeURIComponent(language)}`;
}

function resolveHeaders(headers, input) {
  return typeof headers === 'function' ? headers(input) : { ...(headers ?? {}) };
}

export function createServerSttProvider({
  id = 'server-stt',
  endpoint,
  fetchImpl = globalThis.fetch,
  headers,
  credentials = 'same-origin',
  timeoutMs = 60_000,
} = {}) {
  if (typeof endpoint !== 'string' || endpoint.trim() === '') {
    throw new TypeError('server STT requires an endpoint.');
  }
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch is required.');

  return Object.freeze({
    id,
    async run(input, { signal }) {
      const recording = input?.recording;
      if (recording === undefined || recording === null) {
        throw new TypeError('server STT requires a recording.');
      }
      const language = input.language || 'auto';
      return withTimeout(async (requestSignal) => {
        const response = await fetchImpl(endpointWithLanguage(endpoint, language), {
          method: 'POST',
          credentials,
          headers: resolveHeaders(headers, input),
          body: recording,
          signal: requestSignal,
        });
        if (!response.ok) throw providerError(response.status);
        let payload;
        try { payload = await response.json(); } catch { throw invalidResponseError(); }
        if (typeof payload?.text !== 'string') throw invalidResponseError();
        return payload.text.trim();
      }, { signal, timeoutMs });
    },
  });
}

export function createLocalSttProvider({
  id = 'local-stt',
  transcribe,
  timeoutMs = 240_000,
} = {}) {
  if (typeof transcribe !== 'function') {
    throw new TypeError('local STT requires a transcribe function.');
  }

  return Object.freeze({
    id,
    run(input, { signal }) {
      if (input?.recording === undefined || input.recording === null) {
        throw new TypeError('local STT requires a recording.');
      }
      return withTimeout(
        (requestSignal) =>
          transcribe(input.recording, {
            signal: requestSignal,
            language: input.language || 'auto',
          }),
        { signal, timeoutMs },
      );
    },
  });
}

export function createServerTtsProvider({
  id = 'server-tts',
  endpoint,
  fetchImpl = globalThis.fetch,
  headers,
  credentials = 'same-origin',
  timeoutMs = 60_000,
  buildBody = ({ text }) => ({ text }),
} = {}) {
  if (typeof endpoint !== 'string' || endpoint.trim() === '') {
    throw new TypeError('server TTS requires an endpoint.');
  }
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch is required.');
  if (typeof buildBody !== 'function') throw new TypeError('buildBody must be a function.');

  return Object.freeze({
    id,
    async run(input, { signal }) {
      if (typeof input?.text !== 'string' || input.text.trim() === '') {
        throw new TypeError('server TTS requires non-empty text.');
      }
      return withTimeout(async (requestSignal) => {
        const response = await fetchImpl(endpoint, {
          method: 'POST',
          credentials,
          headers: {
            'Content-Type': 'application/json',
            ...resolveHeaders(headers, input),
          },
          body: JSON.stringify(buildBody(input)),
          signal: requestSignal,
        });
        if (!response.ok) throw providerError(response.status);
        const audio = await response.blob();
        if (!audio.size || (audio.type && !/^(?:audio\/|application\/octet-stream$)/i.test(audio.type))) {
          throw invalidResponseError();
        }
        return audio;
      }, { signal, timeoutMs });
    },
  });
}
