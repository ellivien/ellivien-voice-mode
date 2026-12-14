import { chunkSpeechText, createSpeechBuffer } from '../../../packages/speech-buffer/src/speech-buffer.js';

function abortError(reason = 'Demo operation cancelled.') {
  if (reason instanceof Error) return reason;
  const error = new Error(String(reason));
  error.name = 'AbortError';
  return error;
}

export function createMemoryRecoveryBackend() {
  const records = new Map();
  return Object.freeze({
    async put(record) { records.set(record.id, record); },
    async get(id) { return records.get(id); },
    async getAll() { return [...records.values()]; },
    async delete(id) { records.delete(id); },
  });
}

export function createJsonStoragePersistence(key, {
  storage = globalThis.localStorage,
} = {}) {
  if (typeof key !== 'string' || key.trim() === '') {
    throw new TypeError('A non-empty storage key is required.');
  }
  if (typeof storage?.getItem !== 'function' || typeof storage?.setItem !== 'function') {
    throw new TypeError('A Storage-compatible object is required.');
  }
  return Object.freeze({
    async load() {
      const value = storage.getItem(key);
      return value === null ? null : JSON.parse(value);
    },
    async save(snapshot) {
      storage.setItem(key, JSON.stringify(snapshot));
    },
  });
}

export function createSimulatedCapture({ getTranscript } = {}) {
  if (typeof getTranscript !== 'function') throw new TypeError('getTranscript must be a function.');
  let active = false;
  return Object.freeze({
    async start() {
      if (active) throw new Error('Simulated capture is already active.');
      active = true;
    },
    async finish() {
      if (!active) throw new Error('Simulated capture is not active.');
      active = false;
      return Object.freeze({ simulatedTranscript: String(await getTranscript()) });
    },
    async cancel() {
      const wasActive = active;
      active = false;
      return wasActive;
    },
  });
}

export function createSpeechSynthesisPlayer(
  text,
  {
    speechSynthesis = globalThis.speechSynthesis,
    voice,
    onPlayback,
    UtteranceClass = globalThis.SpeechSynthesisUtterance,
  } = {},
) {
  if (!speechSynthesis || typeof UtteranceClass !== 'function') {
    throw new Error('Browser speech synthesis is unavailable.');
  }
  let pending = null;
  return Object.freeze({
    play({ signal } = {}) {
      if (pending) throw new Error('Speech synthesis is already active.');
      if (signal?.aborted) return Promise.reject(abortError(signal.reason));
      const utterance = new UtteranceClass(String(text));
      if (voice) utterance.voice = voice;
      return new Promise((resolve, reject) => {
        const cleanup = () => signal?.removeEventListener('abort', cancel);
        const settle = (method, value) => {
          if (!pending) return;
          pending = null;
          cleanup();
          method(value);
        };
        const cancel = () => {
          speechSynthesis.cancel();
          settle(reject, abortError(signal?.reason));
        };
        utterance.onend = () => settle(resolve);
        utterance.onerror = (event) => {
          const error = event.error === 'not-allowed'
            ? new DOMException('Playback requires a tap.', 'NotAllowedError')
            : new Error('Browser speech synthesis failed.');
          settle(reject, error);
        };
        pending = { utterance, reject };
        utterance.onstart = utterance.onresume = () => { if (pending) onPlayback?.('playing'); };
        signal?.addEventListener('abort', cancel, { once: true });
        speechSynthesis.speak(utterance);
      });
    },
    pause() { speechSynthesis.pause(); },
    resume() { speechSynthesis.resume(); },
    stop() {
      speechSynthesis.cancel();
      if (pending) {
        const { reject } = pending;
        pending = null;
        reject(abortError());
      }
    },
  });
}

export function createBufferedSpeechSynthesisPlayer(text, {
  chunkOptions,
  bufferAhead = 2,
  onEvent,
  createPlayer = (chunk) => createSpeechSynthesisPlayer(chunk),
} = {}) {
  const chunks = chunkSpeechText(text, chunkOptions);
  if (chunks.length === 0) throw new TypeError('Buffered speech requires non-empty text.');
  const buffer = createSpeechBuffer({
    chunks,
    bufferAhead,
    synthesize: async (chunk) => chunk,
    createPlayer,
    onEvent,
  });
  return Object.freeze({
    play: (options) => buffer.play(options),
    pause: () => buffer.pause(),
    resume: () => buffer.resume(),
    stop: () => buffer.stop(),
  });
}

export function createNeutralDemoHost({
  onResponse,
  delayMs = 250,
  setTimer = globalThis.setTimeout,
  clearTimer = globalThis.clearTimeout,
} = {}) {
  if (onResponse !== undefined && typeof onResponse !== 'function') {
    throw new TypeError('onResponse must be a function when supplied.');
  }
  return Object.freeze({
    sendTurn(input, { signal, emit }) {
      let timer;
      let rejectCompletion;
      const completed = new Promise((resolve, reject) => {
        rejectCompletion = reject;
        const cancel = () => {
          clearTimer(timer);
          reject(abortError(signal.reason));
        };
        if (signal.aborted) return cancel();
        signal.addEventListener('abort', cancel, { once: true });
        emit({ type: 'response-started', responseId: `reply-${input.id}` });
        timer = setTimer(() => {
          signal.removeEventListener('abort', cancel);
          const attachmentNote = input.attachments.length
            ? ` I also received ${input.attachments.length} prepared photo attachment${input.attachments.length === 1 ? '' : 's'}.`
            : '';
          const response = Object.freeze({
            id: `reply-${input.id}`,
            text: `I heard “${input.text}”.${attachmentNote}`,
          });
          onResponse?.(response);
          resolve(response);
        }, delayMs);
      });
      return Object.freeze({
        completed,
        cancel() {
          clearTimer(timer);
          rejectCompletion?.(abortError());
        },
      });
    },
  });
}
